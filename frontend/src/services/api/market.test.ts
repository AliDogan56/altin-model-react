import { describe, expect, it } from 'vitest';
import { parseLiveQuotes } from './market';

const ons = { bid: 3656.81, ask: 3657.32, price: 3657.07, as_of: '2026-12-24T08:00:27+00:00', source: 'swissquote', kind: 'spot', stale: false };
const usdTry = { bid: 51.6274, ask: 51.6287, price: 51.628, as_of: '2026-12-24T08:00:25+00:00', stale: false };
const ziynet = { as_of: '2026-12-24T08:00:02+00:00', stale: false, quotes: {
  ALTIN: { alis: 6069.21, satis: 6070.1 }, CEYREK_YENI: { alis: 9951, satis: 10051 } } };

describe('parseLiveQuotes', () => {
  it('ons, kur ve ziyneti alış/satış olarak çevirir', () => {
    const out = parseLiveQuotes({ ons, usd_try: usdTry, ziynet })!;
    expect(out.ons).toMatchObject({ alis: 3656.81, satis: 3657.32, stale: false });
    expect(out.ons.asOf.toISOString()).toBe('2026-12-24T08:00:27.000Z');
    expect(out.usdTry).toMatchObject({ alis: 51.6274, satis: 51.6287 });
    expect(out.ziynet.CEYREK_YENI).toEqual({ alis: 9951, satis: 10051 });
    expect(out.ziynetAsOf?.toISOString()).toBe('2026-12-24T08:00:02.000Z');
  });

  it('ons bozuksa null döner', () => {
    expect(parseLiveQuotes(null)).toBeNull();
    expect(parseLiveQuotes({ usd_try: usdTry, ziynet })).toBeNull();
    expect(parseLiveQuotes({ ons: { ...ons, ask: '3657' } })).toBeNull();
    expect(parseLiveQuotes({ ons: { ...ons, bid: 3700 } })).toBeNull();
    expect(parseLiveQuotes({ ons: { ...ons, as_of: 'dün' } })).toBeNull();
  });

  it('kur ve ziynet yoksa ons yine döner', () => {
    const out = parseLiveQuotes({ ons: { ...ons, stale: true }, usd_try: null, ziynet: { quotes: {}, as_of: null, stale: true } })!;
    expect(out.ons.stale).toBe(true);
    expect(out.usdTry).toBeNull();
    expect(out.ziynet).toEqual({});
    expect(out.ziynetAsOf).toBeNull();
  });

  it('bozuk ziynet satırını atlar, bayat tabloyu hiç almaz', () => {
    const bozuk = { ...ziynet, quotes: { ...ziynet.quotes, YARIM_YENI: { alis: 0, satis: 20090 }, TEK_YENI: { alis: 40100, satis: 40033 } } };
    expect(Object.keys(parseLiveQuotes({ ons, ziynet: bozuk })!.ziynet)).toEqual(['ALTIN', 'CEYREK_YENI']);
    expect(parseLiveQuotes({ ons, ziynet: { ...ziynet, stale: true } })!.ziynet).toEqual({});
  });
});
