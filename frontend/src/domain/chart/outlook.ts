import type { Candle } from '../indicators';
import { trendLine, type Trend } from './trend';

/**
 * Altı aylık teknik görünüm: bir analistin günlük grafikte sırayla baktığı
 * şeylerin kural hâline getirilmiş özeti.
 *
 *  1. Tepe ve dip dizisi — tepeler ve dipler yükseliyor mu, alçalıyor mu
 *  2. Hareketli ortalamalar — fiyat 50 ve 200 günlük ortalamanın neresinde,
 *     iki ortalama birbirine göre nerede
 *  3. Kanal — altı ayın regresyon doğrusu ve fiyatın ona uzaklığı
 *  4. Ana hareket ve geri alım (Fibonacci) — dönemin tepesinden dibine (ya da
 *     tersine) giden hareketin ne kadarı geri alındı
 *  5. İzlenen iki seviye — görünümü bozacak ve sürdürecek kırılımlar
 *
 * Elle çizilen her şeyin yerine tekrarlanabilir bir kural konur: tepe/dip için
 * oynaklığa bağlı zikzak, kanal için log fiyat regresyonu. Modül saftır.
 */

export type Vote = -1 | 0 | 1;
export type SwingKind = 'high' | 'low';
export type Swing = {
  /** Pencere içindeki sıra. */
  index: number; date: string; price: number; kind: SwingKind;
  /** Henüz karşı yönde yeterli hareketle teyit edilmedi. */
  pending: boolean;
};
export type Structure = 'up' | 'down' | 'mixed' | 'unknown';
export type SignalId = 'structure' | 'ma50' | 'ma200' | 'cross' | 'channel';
export type Signal = { id: SignalId; vote: Vote };
export type Verdict = 'strong-up' | 'up' | 'neutral' | 'down' | 'strong-down';
export type FibLevel = { ratio: number; price: number };
export type Extreme = { index: number; date: string; price: number };

export type Outlook = {
  rows: Candle[];
  price: number;
  asOf: string;
  /** Pencerenin ilk kapanışından son kapanışa değişim. */
  change: number;
  ma50: (number | null)[];
  ma200: (number | null)[];
  lastMa50: number | null;
  lastMa200: number | null;
  /** Pencere içindeki son 50/200 kesişimi. */
  cross: { kind: 'golden' | 'death'; date: string } | null;
  swings: Swing[];
  structure: Structure;
  /** Tepe/dip sayılması için gereken ters hareket (oran). */
  swingThreshold: number;
  high: Extreme;
  low: Extreme;
  /** Ana hareketin yönü: tepe dipten önceyse aşağı. */
  leg: 'up' | 'down';
  fib: FibLevel[];
  /** Ana hareketin geri alınan kısmı, 0–1 (aşılırsa 1'den büyük). */
  retraced: number;
  trend: Trend | null;
  /** Fiyatın regresyon doğrusuna oransal uzaklığı. */
  trendGap: number | null;
  signals: Signal[];
  score: number;
  verdict: Verdict;
  /** Aşılırsa aşağı görünümü bozan / yukarı görünümü teyit eden seviye. */
  upLevel: number | null;
  /** Kırılırsa yukarı görünümü bozan / aşağı görünümü sürdüren seviye. */
  downLevel: number | null;
};

export const WINDOW_MONTHS = 6;
export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618];
const MIN_ROWS = 40;

const valid = (c: Candle) =>
  Number.isFinite(c.c) && Number.isFinite(c.h) && Number.isFinite(c.l) && c.c > 0 && c.l > 0;

/**
 * Kapalı piyasanın mumu: kaynak tatil gününde önceki kapanışı tekrar eden,
 * neredeyse aralıksız bir satır veriyor (ölçüldü: 25 Aralık, aralık 1,11 $).
 * Gözlem sayılırsa son tepe/dip ve ortalamalar bir gün kayar.
 */
const closedMarket = (c: Candle, prev: Candle | undefined) =>
  !!prev && c.c === prev.c && (c.h - c.l) / c.c < 0.001;

export const cleanCandles = (candles: readonly Candle[]): Candle[] => {
  const out = candles.filter(valid);
  while (out.length > 1 && closedMarket(out[out.length - 1], out[out.length - 2])) out.pop();
  return out;
};

/** ISO günden `months` ay öncesi; ay sonu taşmaları ayın son gününe çekilir. */
export const monthsBefore = (iso: string, months: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
};

const smaSeries = (values: number[], n: number): (number | null)[] => {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
};

/**
 * Zikzak: fiyat son uçtan `threshold` kadar ters yöne gidince o uç tepe ya da
 * dip olarak teyit edilir. Son uç teyitsiz (`pending`) döner.
 */
export const findSwings = (rows: readonly Candle[], threshold: number): Swing[] => {
  if (rows.length < 2) return [];
  const out: Swing[] = [];
  let dir: Vote = 0;
  let hi = { i: 0, p: rows[0].h };
  let lo = { i: 0, p: rows[0].l };
  const push = (e: { i: number; p: number }, kind: SwingKind, pending = false) =>
    out.push({ index: e.i, date: rows[e.i].date, price: e.p, kind, pending });

  for (let i = 1; i < rows.length; i++) {
    const { h, l } = rows[i];
    if (dir >= 0 && h > hi.p) hi = { i, p: h };
    if (dir <= 0 && l < lo.p) lo = { i, p: l };
    if (dir >= 0 && hi.i < i && l <= hi.p * (1 - threshold) && (dir === 1 || hi.i >= lo.i)) {
      push(hi, 'high'); dir = -1; lo = { i, p: l };
    } else if (dir <= 0 && lo.i < i && h >= lo.p * (1 + threshold) && (dir === -1 || lo.i >= hi.i)) {
      push(lo, 'low'); dir = 1; hi = { i, p: h };
    }
  }
  if (dir === 1) push(hi, 'high', true);
  else if (dir === -1) push(lo, 'low', true);
  return out;
};

/**
 * Son iki tepe ile son iki dibin karşılaştırması. Teyitsiz uç yalnız diziyi
 * **uzatıyorsa** sayılır: düşerken önceki dibin altına inmiş bir dip "daha düşük
 * dip"tir, üstünde duran bir dip ise henüz "yükselen dip" değildir.
 */
export const readStructure = (swings: readonly Swing[]): Structure => {
  const pick = (kind: SwingKind) => {
    const all = swings.filter(s => s.kind === kind);
    const confirmed = all.filter(s => !s.pending);
    const tail = all[all.length - 1];
    if (tail?.pending && confirmed.length) {
      const prev = confirmed[confirmed.length - 1].price;
      const extends_ = kind === 'low' ? tail.price < prev : tail.price > prev;
      return extends_ ? all : confirmed;
    }
    return confirmed;
  };
  const step = (list: Swing[]): Vote => {
    if (list.length < 2) return 0;
    const d = list[list.length - 1].price - list[list.length - 2].price;
    return d > 0 ? 1 : d < 0 ? -1 : 0;
  };
  const highs = pick('high'), lows = pick('low');
  if (highs.length < 2 && lows.length < 2) return 'unknown';
  const h = step(highs), l = step(lows);
  if (h >= 0 && l >= 0 && h + l > 0) return 'up';
  if (h <= 0 && l <= 0 && h + l < 0) return 'down';
  return 'mixed';
};

const side = (a: number | null, b: number | null): Vote =>
  a === null || b === null ? 0 : a > b ? 1 : a < b ? -1 : 0;

export const verdictOf = (score: number): Verdict =>
  score >= 4 ? 'strong-up' : score >= 2 ? 'up' : score <= -4 ? 'strong-down' : score <= -2 ? 'down' : 'neutral';

export const buildOutlook = (candles: readonly Candle[]): Outlook | null => {
  const all = cleanCandles(candles);
  if (all.length < MIN_ROWS) return null;
  const asOf = all[all.length - 1].date;
  const from = monthsBefore(asOf, WINDOW_MONTHS);
  const start = Math.max(0, all.findIndex(c => c.date >= from));
  const rows = all.slice(start);
  if (rows.length < MIN_ROWS) return null;

  const closes = all.map(c => c.c);
  const ma50 = smaSeries(closes, 50).slice(start);
  const ma200 = smaSeries(closes, 200).slice(start);
  const lastMa50 = ma50[ma50.length - 1];
  const lastMa200 = ma200[ma200.length - 1];
  const price = rows[rows.length - 1].c;

  let cross: Outlook['cross'] = null;
  for (let i = 1; i < rows.length; i++) {
    const a = side(ma50[i - 1], ma200[i - 1]), b = side(ma50[i], ma200[i]);
    if (a !== 0 && b !== 0 && a !== b) cross = { kind: b > 0 ? 'golden' : 'death', date: rows[i].date };
  }

  /* Tepe/dip eşiği oynaklıktan: ortalama günlük gerçek aralığın üç katı, en az %3.
     Sabit yüzde sakin dönemde hiçbir şeyi, çalkantılı dönemde her şeyi tepe sayardı. */
  let tr = 0;
  for (let i = 1; i < rows.length; i++) {
    const p = rows[i - 1].c;
    tr += (Math.max(rows[i].h, p) - Math.min(rows[i].l, p)) / p;
  }
  const swingThreshold = Math.max(0.03, 3 * tr / (rows.length - 1));
  const swings = findSwings(rows, swingThreshold);
  const structure = readStructure(swings);

  let high: Extreme = { index: 0, date: rows[0].date, price: rows[0].h };
  let low: Extreme = { index: 0, date: rows[0].date, price: rows[0].l };
  rows.forEach((r, index) => {
    if (r.h > high.price) high = { index, date: r.date, price: r.h };
    if (r.l < low.price) low = { index, date: r.date, price: r.l };
  });
  const leg: Outlook['leg'] = high.index <= low.index ? 'down' : 'up';
  const span = high.price - low.price;
  const fib = FIB_RATIOS.map(ratio => ({
    ratio, price: leg === 'down' ? low.price + ratio * span : high.price - ratio * span,
  }));
  const retraced = span > 0 ? (leg === 'down' ? price - low.price : high.price - price) / span : 0;

  const trend = trendLine(rows.map(r => r.c));
  const trendGap = trend && trend.last > 0 ? price / trend.last - 1 : null;

  const signals: Signal[] = [
    { id: 'structure', vote: structure === 'up' ? 1 : structure === 'down' ? -1 : 0 },
    { id: 'ma50', vote: side(price, lastMa50) },
    { id: 'ma200', vote: side(price, lastMa200) },
    { id: 'cross', vote: side(lastMa50, lastMa200) },
    { id: 'channel', vote: trend ? (trend.direction === 'up' ? 1 : trend.direction === 'down' ? -1 : 0) : 0 },
  ];
  const score = signals.reduce((a, s) => a + s.vote, 0);

  const lastOf = (kind: SwingKind) => {
    const list = swings.filter(s => s.kind === kind);
    return list.length ? list[list.length - 1].price : null;
  };
  const lastHigh = lastOf('high'), lastLow = lastOf('low');

  return {
    rows, price, asOf, change: price / rows[0].c - 1,
    ma50, ma200, lastMa50, lastMa200, cross,
    swings, structure, swingThreshold, high, low, leg, fib, retraced,
    trend, trendGap, signals, score, verdict: verdictOf(score),
    upLevel: lastHigh !== null && lastHigh > price ? lastHigh : null,
    downLevel: lastLow !== null && lastLow < price ? lastLow : null,
  };
};
