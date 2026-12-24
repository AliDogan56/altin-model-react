import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { model } from '../../data/artifact';
import type { Candle } from '../../domain/indicators';
import type { FeatureMap } from '../../domain/model/types';
import { fetchNews, fetchXauHistory, fetchLiveQuotes, type NewsArticle } from '../../services/api/market';
import { fetchMomentum, type Momentum } from '../../services/api/momentum';
import { fetchLatestFeatures } from '../../services/api/model';
import { fetchScorecard, type Scorecard } from '../../services/api/metrics';
import { subscribeHarem } from '../../services/realtime/harem';
import type { Quote, RateState, SpotState, Tick } from '../../services/realtime/types';

/** `busy`: bir çekim sürüyor — panel başlığında spinner bunu gösterir. */
export type Status = { type: 'ok' | 'warn'; text: string; busy?: boolean };

const SOURCES = 3;
/** Sunucudaki saatlik job veri setini tazeliyor; sekme de arada bir yetişmeli. */
const REFRESH_MS = 10 * 60 * 1000;
/** Bu süreden uzun gizli kalan sekme, görünür olur olmaz yeniden çeker. */
const STALE_AFTER_MS = 5 * 60 * 1000;
/** Soket bu kadar süredir ons vermediyse fiyat servisten sorulur. */
const SOCKET_SILENT_MS = 90 * 1000;
/** Servis spot kotasyonunu 5 sn önbellekler; 10 sn'de bir sormak fiyatı güncel tutar. */
const LIVE_POLL_MS = 10 * 1000;
/** Açılışta sokete tanınan süre; sağlıklı soket ilk fiyatı bundan önce yollar. */
const SOCKET_GRACE_MS = 2500;

export type MarketData = {
  live: FeatureMap; lastClose: number | null;
  history: [string, number][]; candles: Candle[]; news: NewsArticle[];
  momentum: Momentum | null;
  status: Status; spot: SpotState; harem: RateState; usdTry: RateState;
  ziynet: Record<string, Quote>; haremTicks: Tick[];
  /** Modelin katman dışı karnesi; servis erişilemezse null. */
  scorecard: Scorecard | null;
  /** Girdilerin ait olduğu veri seti tarihi. */
  featuresDate: string | null;
  refresh: () => Promise<void>;
};

/** Tüm piyasa verisi tek yerde toplanır: REST ile açılış anlık görüntüsü,
 *  ardından Harem ONS soketiyle canlı XAU/USD akışı. */
export const useMarketData = (): MarketData => {
  const [live, setLive] = useState<FeatureMap>({});
  const [lastClose, setLastClose] = useState<number | null>(null);
  const [history, setHistory] = useState<[string, number][]>(model.history);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [status, setStatus] = useState<Status>({ type: 'warn', text: 'Canlı veriler bekleniyor', busy: true });
  const [spot, setSpot] = useState<SpotState>({ price: model.latestPrice, change: 0, secondChange: 0, time: null, live: false });
  const [harem, setHarem] = useState<RateState>({ alis: null, satis: null, time: null, live: false });
  const [usdTry, setUsdTry] = useState<RateState>({ alis: null, satis: null, time: null, live: false });
  const [ziynet, setZiynet] = useState<Record<string, Quote>>({});
  const [haremTicks, setHaremTicks] = useState<Tick[]>([]);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [featuresDate, setFeaturesDate] = useState<string | null>(null);
  /* Gün içi momentum; 5 dakikalık mumlardan hesaplanır, piyasa servisinden gelir. */
  const [momentum, setMomentum] = useState<Momentum | null>(null);

  const running = useRef(false);
  const lastFetchedAt = useRef(0);

  const refresh = useCallback(async () => {
    if (running.current) return;          // üst üste binen çağrılar veriyi karıştırıyordu
    running.current = true;
    setStatus({ type: 'warn', text: 'Canlı veriler alınıyor…', busy: true });
    const next: FeatureMap = {};

    const gold = (async () => {
      const points = await fetchXauHistory();
      const close = points.map(v => +v.c);
      setCandles(points.map(v => ({ date: v.d, h: +v.h, l: +v.l, c: +v.c })));
      setHistory(points.map(v => [v.d, +v.c]));
      setLastClose(close[close.length - 1]);
      const previous = close.at(-2) || close.at(-1)!;
      const current = close.at(-1)!;
      setSpot({ price: current, change: (current / previous - 1) * 100, secondChange: 0,
        time: new Date(`${points.at(-1)!.d}T00:00:00Z`), live: true });
    })();

    /* Model girdileri servisten alınır: eğitim setiyle birebir aynı formül.
       Tarayıcı FRED serilerini artık hiç indirmiyor. */
    const inputs = (async () => {
      const latest = await fetchLatestFeatures();
      Object.assign(next, latest.features);
      setFeaturesDate(latest.date);
    })();
    /* Karne artefakttan değil servisten gelir; tarayıcıdaki nötr yedek onu üretemiyordu. */
    const karne = fetchScorecard().then(setScorecard).catch(() => setScorecard(null));
    const headlines = fetchNews().then(setNews);
    /* Seans yeni başladıysa servis 503 verir; bu arıza değil, veri henüz
       yetmiyor demektir. Bölüm o an gizlenir. */
    const pulse = fetchMomentum().then(setMomentum).catch(() => setMomentum(null));

    await pulse;
    const settled = await Promise.allSettled([gold, inputs, headlines]);
    await karne;
    setLive(v => ({ ...v, ...next }));
    const ok = settled.filter(x => x.status === 'fulfilled').length;
    setStatus(ok === SOURCES
      ? { type: 'ok', text: `Canlı · ${new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` }
      : { type: 'warn', text: `Kısmi canlı · ${ok}/${SOURCES} kaynak` });
    lastFetchedAt.current = Date.now();
    running.current = false;
  }, []);

  /* Veriler yalnız sayfa açılışında çekiliyordu: gün boyu açık kalan bir sekme
     bayat girdilerle tahmin gösteriyordu. Artık periyodik olarak ve sekme
     yeniden görünür olduğunda tazelenir. */
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastFetchedAt.current < STALE_AFTER_MS) return;
      void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  /* Canlı fiyat yedeği. Soket 2026-12-24'te bağlantıyı reddetmeye başladı ve
     başlık ile ziynet kartları boş kaldı; soket sustuğunda ons (gerçek spot),
     USD/TRY ve Türkiye altın fiyatları piyasa servisinden alınır. Soket geri
     gelirse kendi tikleri yine öncelik taşır. */
  const socketOnsAt = useRef(0);
  const serviceFeeding = useRef(false);
  useEffect(() => {
    let cancelled = false;
    let busy = false;
    const poll = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      if (Date.now() - socketOnsAt.current < SOCKET_SILENT_MS) return;
      busy = true;
      const quotes = await fetchLiveQuotes().catch(() => null);
      busy = false;
      if (cancelled || Date.now() - socketOnsAt.current < SOCKET_SILENT_MS) return;
      if (!quotes) {
        serviceFeeding.current = false;
        setHarem(h => ({ ...h, live: false }));
        setUsdTry(r => ({ ...r, live: false }));
        return;
      }
      serviceFeeding.current = true;
      const { ons, usdTry: rate } = quotes;
      setHarem({ alis: ons.alis, satis: ons.satis, time: ons.asOf, live: !ons.stale });
      setSpot(previous => ({ ...previous, price: ons.satis, time: ons.asOf, live: true }));
      setHaremTicks(t => (t.at(-1)?.time === ons.asOf.getTime() ? t
        : [...t.slice(-89), { time: ons.asOf.getTime(), price: ons.satis }]));
      if (rate) setUsdTry({ alis: rate.alis, satis: rate.satis, time: rate.asOf, live: !rate.stale });
      const codes = Object.keys(quotes.ziynet);
      if (codes.length) {
        const time = quotes.ziynetAsOf ? quotes.ziynetAsOf.toLocaleTimeString('tr-TR') : '';
        /* Kaynak gün aralığı ve önceki kapanış vermiyor; sıfır "doğrulanamadı" demektir
           (`domain/quotes.readQuote`), kart o satırları göstermez. Yön son yoklamaya göre. */
        setZiynet(prev => Object.fromEntries(codes.map(code => {
          const row = quotes.ziynet[code];
          const before = prev[code]?.satis;
          const dir = before == null || before === row.satis ? prev[code]?.dir ?? '' : row.satis > before ? 'up' : 'down';
          return [code, { ...row, dir, low: 0, high: 0, prev: 0, time }];
        })));
      }
    };
    const first = window.setTimeout(() => { void poll(); }, SOCKET_GRACE_MS);
    const timer = window.setInterval(() => { void poll(); }, LIVE_POLL_MS);
    const onVisible = () => { void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => subscribeHarem(
    update => {
      if (Object.keys(update.quotes).length) setZiynet(prev => ({ ...prev, ...update.quotes }));
      if (update.ons) {
        socketOnsAt.current = Date.now();
        serviceFeeding.current = false;
        setHarem({ ...update.ons, time: new Date(), live: true });
        setSpot(previous => ({ ...previous, price: update.ons!.satis, time: new Date(), live: true }));
        setHaremTicks(t => [...t.slice(-89), { time: Date.now(), price: update.ons!.satis }]);
      }
      if (update.usdTry) setUsdTry({ ...update.usdTry, time: new Date(), live: true });
    },
    () => {
      /* Fiyatı servis besliyorsa soketin her yeniden bağlanma hatası "canlı" durumunu söndürmesin. */
      if (serviceFeeding.current) return;
      setHarem(h => ({ ...h, live: false }));
      setUsdTry(r => ({ ...r, live: false }));
    },
  ), []);

  return useMemo(
    () => ({ live, lastClose, history, candles, news, momentum, status, spot, harem, usdTry, ziynet, haremTicks, scorecard, featuresDate, refresh }),
    [live, lastClose, history, candles, news, momentum, status, spot, harem, usdTry, ziynet, haremTicks, scorecard, featuresDate, refresh]);
};
