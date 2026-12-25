import { describe, expect, it } from 'vitest';
import type { Candle } from '../indicators';
import { buildOutlook, cleanCandles, findSwings, monthsBefore, readStructure, verdictOf, type Swing } from './outlook';

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
const bar = (i: number, c: number, range = 0.004): Candle =>
  ({ date: day(i), c, h: c * (1 + range), l: c * (1 - range) });
/** Köşe noktaları arasında doğrusal giden seri. */
const path = (points: [number, number][]): Candle[] => {
  const out: Candle[] = [];
  for (let k = 1; k < points.length; k++) {
    const [i0, p0] = points[k - 1], [i1, p1] = points[k];
    for (let i = k === 1 ? i0 : i0 + 1; i <= i1; i++) out.push(bar(i, p0 + (p1 - p0) * (i - i0) / (i1 - i0)));
  }
  return out;
};
const swing = (kind: 'high' | 'low', price: number, pending = false): Swing =>
  ({ index: 0, date: day(0), price, kind, pending });

describe('altı aylık görünüm', () => {
  it('ay hesabı ay sonunu taşırmaz', () => {
    expect(monthsBefore('2026-12-24', 6)).toBe('2026-06-24');
    expect(monthsBefore('2026-08-31', 6)).toBe('2026-02-28');
    expect(monthsBefore('2026-03-15', 6)).toBe('2025-09-15');
  });

  it('kapalı piyasanın tekrar eden son mumunu atar, bozuk mumu atlar', () => {
    const rows = [bar(0, 100), bar(1, 101), { date: day(2), c: 101, h: 101.03, l: 101 }];
    expect(cleanCandles(rows)).toHaveLength(2);
    expect(cleanCandles([bar(0, 100), { date: day(1), c: NaN, h: 1, l: 1 }, bar(2, 102)])).toHaveLength(2);
    // Kapanış aynı ama gün içi aralık gerçekse mum kalır.
    expect(cleanCandles([bar(0, 100), bar(1, 100)])).toHaveLength(2);
  });

  it('zikzak tepe ve dipleri sırayla bulur, son ucu teyitsiz bırakır', () => {
    const rows = path([[0, 100], [20, 120], [35, 105], [55, 130], [65, 118]]);
    const swings = findSwings(rows, 0.05);
    expect(swings.map(s => s.kind)).toEqual(['high', 'low', 'high', 'low']);
    expect(swings.map(s => s.index)).toEqual([20, 35, 55, 65]);
    expect(swings.map(s => s.pending)).toEqual([false, false, false, true]);
    // Eşikten küçük dalgalar tepe/dip sayılmaz.
    expect(findSwings(rows, 0.5).filter(s => !s.pending)).toHaveLength(0);
  });

  it('yapı: yükselen ve alçalan tepe/dip dizisi', () => {
    expect(readStructure([swing('high', 110), swing('low', 100), swing('high', 120), swing('low', 108)])).toBe('up');
    expect(readStructure([swing('high', 120), swing('low', 100), swing('high', 112), swing('low', 95)])).toBe('down');
    expect(readStructure([swing('high', 120), swing('low', 100), swing('high', 112), swing('low', 104)])).toBe('mixed');
    expect(readStructure([swing('high', 120)])).toBe('unknown');
  });

  it('teyitsiz dip yalnız önceki dibin altındaysa sayılır', () => {
    const base = [swing('high', 120), swing('low', 100), swing('high', 112), swing('low', 95)];
    // Önceki dibin üstünde duran teyitsiz dip "yükselen dip" sayılmaz.
    expect(readStructure([...base, swing('high', 105), swing('low', 97, true)])).toBe('down');
    expect(readStructure([...base, swing('high', 105), swing('low', 90, true)])).toBe('down');
  });

  it('karar eşikleri', () => {
    expect([5, 4, 3, 2, 1, 0, -1, -2, -4].map(verdictOf)).toEqual(
      ['strong-up', 'strong-up', 'up', 'up', 'neutral', 'neutral', 'neutral', 'down', 'strong-down']);
  });

  it('düşen seride beş işaret de aşağıdır ve geri alım dipten ölçülür', () => {
    const rows = path([[0, 100], [200, 160], [260, 130], [280, 140], [330, 110], [345, 118], [360, 112]]);
    const o = buildOutlook(rows)!;
    expect(o.rows[0].date >= monthsBefore(o.asOf, 6)).toBe(true);
    expect(o.structure).toBe('down');
    expect(o.signals.find(s => s.id === 'ma50')!.vote).toBe(-1);
    expect(o.signals.find(s => s.id === 'channel')!.vote).toBe(-1);
    expect(o.verdict === 'down' || o.verdict === 'strong-down').toBe(true);
    expect(o.leg).toBe('down');
    expect(o.high.index).toBeLessThan(o.low.index);
    // %50 seviyesi tepe ile dibin tam ortasıdır; seviyeler dipten yukarı sıralanır.
    expect(o.fib[2].price).toBeCloseTo((o.high.price + o.low.price) / 2, 6);
    expect(o.fib[0].price).toBeLessThan(o.fib[3].price);
    expect(o.retraced).toBeCloseTo((o.price - o.low.price) / (o.high.price - o.low.price), 6);
    expect(o.upLevel!).toBeGreaterThan(o.price);
  });

  it('yükselen seride yön yukarı ve ana hareket yukarıdır', () => {
    const rows = path([[0, 100], [200, 110], [240, 130], [255, 122], [300, 150], [315, 141], [360, 170]]);
    const o = buildOutlook(rows)!;
    expect(o.structure).toBe('up');
    expect(o.verdict).toBe('strong-up');
    expect(o.leg).toBe('up');
    expect(o.fib[0].price).toBeGreaterThan(o.fib[3].price);
    expect(o.downLevel!).toBeLessThan(o.price);
  });

  it('200 günlük ortalama yokken o işaretler oy vermez; az veride sonuç yok', () => {
    const o = buildOutlook(path([[0, 100], [120, 130]]))!;
    expect(o.lastMa200).toBeNull();
    expect(o.signals.find(s => s.id === 'ma200')!.vote).toBe(0);
    expect(o.signals.find(s => s.id === 'cross')!.vote).toBe(0);
    expect(buildOutlook(path([[0, 100], [20, 101]]))).toBeNull();
  });

  it('trende uzaklık regresyon doğrusunun son değerine göredir', () => {
    const o = buildOutlook(path([[0, 100], [200, 160], [360, 110]]))!;
    expect(o.trendGap).toBeCloseTo(o.price / o.trend!.last - 1, 10);
  });
});
