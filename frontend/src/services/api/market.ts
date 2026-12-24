import { marketApi } from '../config';
import { fetchJson } from '../http';

export type NewsArticle = { title: string; url: string; source?: string; published?: string };
export type XauPoint = { d: string; c: number; h: number; l: number };

export const fetchXauHistory = async () =>
  (await fetchJson<{ points: XauPoint[] }>(`${marketApi()}/v1/market/xau`)).points;

export const fetchNews = async (): Promise<NewsArticle[]> =>
  (await fetchJson<{ articles?: NewsArticle[] }>(`${marketApi()}/v1/market/news`)).articles || [];


/** Servisin canlı fiyat yoklaması: ons (gerçek spot), USD/TRY ve Türkiye altın fiyatları.
 *  Canlı soket susunca başlığı ve ziynet kartlarını bu besler. */
export type LivePair = { alis: number; satis: number; asOf: Date; stale: boolean };
export type LiveQuotes = {
  ons: LivePair;
  usdTry: LivePair | null;
  /** Arayüzün ziynet kodlarıyla (`ALTIN`, `CEYREK_YENI`…) alış/satış, TL. */
  ziynet: Record<string, { alis: number; satis: number }>;
  ziynetAsOf: Date | null;
};

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

const parsePair = (raw: unknown): LivePair | null => {
  const body = raw as { bid?: unknown; ask?: unknown; as_of?: unknown; stale?: unknown } | null;
  if (!body || !positive(body.bid) || !positive(body.ask) || body.ask < body.bid) return null;
  const asOf = new Date(String(body.as_of));
  if (!Number.isFinite(asOf.getTime())) return null;
  return { alis: body.bid, satis: body.ask, asOf, stale: body.stale === true };
};

/** Ons bozuksa `null` döner: yanlış bir sayı göstermektense fiyat boş kalır.
 *  Kur ve ziynet isteğe bağlıdır; bozuk satır atlanır, bayat tablo hiç alınmaz. */
export const parseLiveQuotes = (raw: unknown): LiveQuotes | null => {
  const body = raw as { ons?: unknown; usd_try?: unknown; ziynet?: { quotes?: unknown; as_of?: unknown; stale?: unknown } } | null;
  const ons = parsePair(body?.ons);
  if (!ons) return null;
  const ziynet: LiveQuotes['ziynet'] = {};
  const table = body?.ziynet;
  const tableAt = new Date(String(table?.as_of));
  const usable = !!table && table.stale !== true && Number.isFinite(tableAt.getTime());
  if (usable && table.quotes && typeof table.quotes === 'object') {
    Object.entries(table.quotes as Record<string, { alis?: unknown; satis?: unknown }>).forEach(([code, row]) => {
      if (row && positive(row.alis) && positive(row.satis) && row.satis >= row.alis) ziynet[code] = { alis: row.alis, satis: row.satis };
    });
  }
  return { ons, usdTry: parsePair(body?.usd_try), ziynet, ziynetAsOf: usable ? tableAt : null };
};

export const fetchLiveQuotes = async (): Promise<LiveQuotes | null> =>
  parseLiveQuotes(await fetchJson(`${marketApi()}/v1/market/live`));
