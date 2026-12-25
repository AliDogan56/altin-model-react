import { useMemo } from 'react';
import DataState from '../../components/ui/DataState';
import Disclosure from '../../components/ui/Disclosure';
import { useMinVisible } from '../../app/useMinVisible';
import { buildOutlook, type Outlook, type SignalId, type Verdict } from '../../domain/chart/outlook';
import { money, pct, pct0, pctValue, textDate } from '../../lib/format';
import { useDashboard } from '../dashboard/DashboardContext';
import TrendChart from './TrendChart';

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  'strong-up': { label: '↑ Güçlü yükseliş eğilimi', tone: 'up' },
  up: { label: '↑ Yükseliş eğilimi', tone: 'up' },
  neutral: { label: '→ Kararsız görünüm', tone: 'flat' },
  down: { label: '↓ Düşüş eğilimi', tone: 'down' },
  'strong-down': { label: '↓ Güçlü düşüş eğilimi', tone: 'down' },
};

const SIGNAL_NAME: Record<SignalId, string> = {
  structure: 'Tepe ve dip dizisi',
  ma50: '50 günlük ortalama',
  ma200: '200 günlük ortalama',
  cross: 'Ortalamaların sırası',
  channel: 'Altı aylık kanal',
};

const OK: Record<string, string> = { '1': '↑', '0': '→', '-1': '↓' };
const TON: Record<string, string> = { '1': 'up', '0': 'flat', '-1': 'down' };

/** Fiyatın bir ortalamaya göre yeri: "ortalamanın %5,1 altında ($3.833)". */
const ortalamaMetni = (price: number, ma: number | null) => {
  if (ma === null) return 'Bu ortalama için yeterli geçmiş yok';
  const fark = price / ma - 1;
  if (Math.abs(fark) < 0.0005) return `Fiyat ortalamanın üzerinde duruyor (${money(ma)})`;
  return `Fiyat ortalamanın ${pct(Math.abs(fark))} ${fark > 0 ? 'üstünde' : 'altında'} (${money(ma)})`;
};

const sinyalMetni = (id: SignalId, o: Outlook): string => {
  switch (id) {
    case 'structure':
      return o.structure === 'up' ? 'Yükselen tepeler, yükselen dipler'
        : o.structure === 'down' ? 'Alçalan tepeler, alçalan dipler'
          : o.structure === 'mixed' ? 'Tepeler ve dipler aynı yönü göstermiyor'
            : 'Karşılaştıracak kadar tepe ve dip oluşmadı';
    case 'ma50': return ortalamaMetni(o.price, o.lastMa50);
    case 'ma200': return ortalamaMetni(o.price, o.lastMa200);
    case 'cross': {
      if (o.lastMa50 === null || o.lastMa200 === null) return 'İki ortalama karşılaştırılamıyor';
      const ustte = o.lastMa50 > o.lastMa200;
      const tarih = o.cross && (o.cross.kind === 'golden') === ustte ? `; ${textDate(o.cross.date)} kesişiminden beri` : '';
      return `50 günlük, 200 günlüğün ${ustte ? 'üstünde' : 'altında'}${tarih}`;
    }
    case 'channel': {
      if (!o.trend || o.trendGap === null) return 'Kanal hesaplanamadı';
      const egim = o.trend.direction === 'up' ? 'Yukarı eğimli' : o.trend.direction === 'down' ? 'Aşağı eğimli' : 'Yatay';
      const yer = Math.abs(o.trendGap) < 0.005 ? 'fiyat orta çizginin üzerinde'
        : `fiyat orta çizginin ${pct(Math.abs(o.trendGap))} ${o.trendGap > 0 ? 'üstünde' : 'altında'}`;
      const dis = Math.abs(o.trend.lastZ) > 2 ? ', kanalın dışında' : '';
      return `${egim}; ${yer}${dis}`;
    }
  }
};

const ADET = ['', 'biri', 'ikisi', 'üçü', 'dördü', 'beşi de'];

/** Kartın başındaki iki-üç cümlelik okuma. */
const ozet = (o: Outlook): string[] => {
  const yon = Math.abs(o.change) < 0.005 ? 'neredeyse aynı yerde'
    : `${pct(Math.abs(o.change))} ${o.change > 0 ? 'yükseldi' : 'geriledi'}`;
  const asagi = o.signals.filter(s => s.vote < 0).length;
  const yukari = o.signals.filter(s => s.vote > 0).length;
  const cok = Math.max(asagi, yukari);
  const sayim = asagi === yukari ? 'İşaretler ikiye bölünmüş durumda'
    : `Beş işaretin ${ADET[cok]} ${asagi > yukari ? 'aşağıyı' : 'yukarıyı'} gösteriyor`;
  const hareket = o.leg === 'down'
    ? `${textDate(o.high.date)} tepesinden (${money(o.high.price)}) ${textDate(o.low.date)} dibine (${money(o.low.price)}) inen düşüşün ${pct0(Math.max(0, o.retraced))} kadarı geri alındı.`
    : `${textDate(o.low.date)} dibinden (${money(o.low.price)}) ${textDate(o.high.date)} tepesine (${money(o.high.price)}) çıkan yükselişin ${pct0(Math.max(0, o.retraced))} kadarı geri verildi.`;
  return [`Ons altın son altı ayda ${yon}. ${sayim}.`, hareket];
};

/** Geri alımın bir sonraki eşiği: fiyatın henüz geçmediği ilk seviye. */
const sonrakiEsik = (o: Outlook) => o.fib.find(f => f.ratio > o.retraced) ?? null;

const seviyeler = (o: Outlook) => {
  const asagiGorunum = o.verdict === 'down' || o.verdict === 'strong-down';
  const yukariGorunum = o.verdict === 'up' || o.verdict === 'strong-up';
  return {
    ust: {
      baslik: asagiGorunum ? 'Düşüş görünümünü bozacak seviye' : yukariGorunum ? 'Yükselişi teyit edecek seviye' : 'Yukarıda izlenen seviye',
      not: asagiGorunum ? 'Son tepe. Üstünde günlük kapanış alçalan tepe dizisini bozar.'
        : 'Son tepe. Üstünde günlük kapanış yeni bir yüksek tepe demektir.',
      yok: 'Fiyat dönemin son tepesinin üstünde.',
    },
    alt: {
      baslik: asagiGorunum ? 'Düşüşü sürdürecek seviye' : yukariGorunum ? 'Yükseliş görünümünü bozacak seviye' : 'Aşağıda izlenen seviye',
      not: yukariGorunum ? 'Son dip. Altında günlük kapanış yükselen dip dizisini bozar.'
        : 'Son dip. Altında günlük kapanış yeni bir düşük dip demektir.',
      yok: 'Fiyat dönemin son dibinin altında.',
    },
  };
};

/**
 * Altı aylık teknik görünüm kartı. Yeni bir uç yok: panelin zaten çektiği günlük
 * seri kullanılır. Okuma `domain/chart/outlook` içinde, burada yalnız dile çevrilir.
 */
function TrendSection() {
  const { candles, status } = useDashboard();
  const busy = useMinVisible(candles.length === 0 && !!status.busy);
  const o = useMemo(() => buildOutlook(candles), [candles]);

  const verdict = o ? VERDICT[o.verdict] : null;
  const lv = o ? seviyeler(o) : null;
  const esik = o ? sonrakiEsik(o) : null;

  return (
    <section id="feature-trend" className="panel block chart-block trend-block terminal-trend">
      <div className="chart-head">
        <div>
          <h2>Altı aylık trend görünümü</h2>
          <p>Günlük grafikte bir analistin sırayla baktığı beş işaret: tepeler ve dipler, ortalamalar, kanal.</p>
        </div>
      </div>

      {busy || !o || !verdict || !lv
        ? <DataState variant="block" className="trend-placeholder" loading={busy} label="Fiyat serisi bekleniyor">{candles.length === 0 ? 'Fiyat serisine şu anda ulaşılamıyor.' : 'Altı aylık okuma için yeterli veri yok.'}</DataState>
        : <>
            <div className="trend-context">
              <strong className={verdict.tone}>{verdict.label}</strong>
              <span>{textDate(o.asOf, true)} kapanışı · {o.rows.length} işlem günü</span>
            </div>
            <div className="trend-summary">{ozet(o).map(p => <p key={p}>{p}</p>)}</div>

            <TrendChart outlook={o}/>

            <div className="chart-legend">
              <span><i className="history-key"/>Günlük mumlar</span>
              <span><i className="ma-key m50"/>50 günlük ortalama</span>
              <span><i className="ma-key m200"/>200 günlük ortalama</span>
              {o.trend && o.trend.sigma > 0 && <span><i className="trend-key band"/>Kanal</span>}
              <span><i className="fib-key"/>Geri alım seviyeleri</span>
              <span><b className="swing-key">T · D</b>Tepe ve dip</span>
            </div>

            <ul className="trend-signals">
              {o.signals.map(s => (
                <li key={s.id} className={TON[String(s.vote)]}>
                  <b aria-hidden="true">{OK[String(s.vote)]}</b>
                  <span>{SIGNAL_NAME[s.id]}</span>
                  <em>{sinyalMetni(s.id, o)}</em>
                </li>))}
            </ul>

            <dl className="trend-metrics">
              <div><dt>{lv.ust.baslik}</dt><dd>{o.upLevel === null ? '—' : money(o.upLevel)}
                <small>{o.upLevel === null ? lv.ust.yok : lv.ust.not}</small></dd></div>
              <div><dt>{lv.alt.baslik}</dt><dd>{o.downLevel === null ? '—' : money(o.downLevel)}
                <small>{o.downLevel === null ? lv.alt.yok : lv.alt.not}</small></dd></div>
              <div><dt>{o.leg === 'down' ? 'Düşüşün geri alınan kısmı' : 'Yükselişin geri verilen kısmı'}</dt>
                <dd>{pct0(Math.max(0, o.retraced))}
                  <small>{esik
                    ? `Sıradaki eşik ${pctValue(esik.ratio * 100, 1)}: ${money(esik.price)}`
                    : 'Hareketin yarısından fazlası geri alındı; ana hareket zayıfladı.'}</small></dd></div>
            </dl>

            <Disclosure className="chart-help" summary="Bu okuma nasıl yapılıyor?">
              <div className="chart-help-content">
                <p><b>Tepe ve dip dizisi.</b> Yükselen bir piyasada her tepe öncekinden yüksek, her dip
                  öncekinden yüksektir; düşen piyasada tersi olur. Grafikteki T ve D işaretleri, fiyatın
                  son uçtan en az {pct(o.swingThreshold)} ters yöne gitmesiyle teyit edilen tepe ve
                  diplerdir. Bu eşik sabit değil, dönemin günlük oynaklığından hesaplanır. İçi boş
                  işaret henüz teyit edilmemiş son uçtur.</p>
                <p><b>Ortalamalar.</b> 50 günlük ortalama orta vadeli, 200 günlük ortalama uzun vadeli
                  yönün ölçüsü sayılır. Fiyatın ortalamanın üstünde olması yukarı, altında olması aşağı
                  işarettir. 50 günlüğün 200 günlüğü yukarı kesmesine altın kesişim, aşağı kesmesine
                  ölüm kesişimi denir.</p>
                <p><b>Kanal.</b> Elle çizilen trend kanalının kuralla çizilen karşılığıdır: altı ayın
                  kapanışlarına uydurulan doğru ve fiyatın o doğru etrafındaki tipik sapması. Kanalın
                  dışına çıkmak tek başına dönüş işareti değildir.</p>
                <p><b>Geri alım.</b> Dönemin en uç tepesi ile dibi arasındaki hareketin ne kadarının
                  geri alındığıdır. %23,6, %38,2, %50 ve %61,8 analistlerin en çok izlediği Fibonacci
                  oranlarıdır; düşen piyasada direnç, yükselen piyasada destek gibi okunur.</p>
                <p>Mum gövdesi önceki kapanıştan günlük kapanışa uzanır, fitil günün en yüksek ve en
                  düşük fiyatını gösterir. Bu kart klasik teknik analiz kurallarının özetidir, tahmin
                  değildir; bu kuralların isabeti bu sitede <b>ölçülmedi</b>. Modelin ölçülmüş tahmini
                  model görünümünde yer alır. Yatırım tavsiyesi değildir.</p>
              </div>
            </Disclosure>
          </>}
    </section>
  );
}

export default TrendSection;
