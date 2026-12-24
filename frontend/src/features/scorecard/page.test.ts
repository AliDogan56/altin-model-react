import { describe, expect, it } from 'vitest';
// @ts-expect-error — .mjs modülü; tipleri scripts/karne-view.d.ts içinde
import { headerMarks, punch, punchSvg, rulerPercent, stampDate } from '../../../scripts/karne-view.mjs';
import { KARNE_PAGE, KARNE_SNAPSHOT, hasView, karneCells, karneFromScorecard } from './page';

describe('/karne sayfası', () => {
  it('hücreleri sütun sırasıyla ve Türkçe biçimle üretir', () => {
    const cells = karneCells({ horizon: 30, mae: 0.04529976, direction: 0.70132325, skill: 0.17019344, weight: 0.365, oofRows: 529 });
    expect(cells).toEqual(['30 gün', '529', '%4,53', '%70,1', '+%17,0', 'Görüş var']);
    expect(cells).toHaveLength(KARNE_PAGE.columns.length);
  });

  it('yönü ölçülmeyen ve ağırlığı eşiğin altındaki vadeyi "görüş yok" gösterir', () => {
    const row = { horizon: 7, mae: 0.02432592, direction: null, skill: 0, weight: 0, oofRows: 537 };
    expect(karneCells(row)).toEqual(['7 gün', '537', '%2,43', '—', '%0,0', 'Görüş yok']);
    expect(hasView({ ...row, weight: 0.19 })).toBe(false);
    expect(hasView({ ...row, weight: 0.2 })).toBe(true);
  });

  it('depodaki anlık görüntü dolu ve sıralı', () => {
    expect(KARNE_SNAPSHOT.rows.length).toBeGreaterThan(0);
    expect(KARNE_SNAPSHOT.measuredAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const horizons = KARNE_SNAPSHOT.rows.map(r => r.horizon);
    expect(horizons).toEqual([...horizons].sort((a, b) => a - b));
  });

  it('canlı karneyi aynı satır biçimine indirger', () => {
    const live = karneFromScorecard({ version: 'm1', measuredDays: 10, rows: [{ horizon: 14, mae: 0.03, direction: 0.6, skill: 0.02,
      skillBasis: 'MSE', error80: 0.05, within2pp: 0.4, weight: 0.14, confident: false, oofRows: 10, activeFraction: null,
      directionalRows: null, evaluationVersion: null }] });
    expect(live).toEqual({ measuredAt: null, model: 'm1', rows: [{ horizon: 14, mae: 0.03, direction: 0.6, skill: 0.02, weight: 0.14, oofRows: 10 }] });
  });

  it('açıklama arama sonucuna sığar', () => {
    expect(KARNE_PAGE.summary.length).toBeGreaterThanOrEqual(130);
    expect(KARNE_PAGE.summary.length).toBeLessThanOrEqual(160);
  });

  it('damga geometrisi: sekizgen kare, kartuş etiketle genişler, oval köşesiz', () => {
    expect(punch('oct', 'OA', 34)).toMatchObject({ w: 34, h: 34 });
    expect(punch('rect', 'GÖRÜŞ VAR', 32).w).toBeGreaterThan(punch('rect', 'OA', 32).w);
    expect(punch('oval', '24·12·26', 34).points).toBeNull();
    expect(punch('rect', '529 GÜN', 34).points.split(' ')).toHaveLength(8);
  });

  it('vurulmamış damga ayrı sınıf taşır ve etiketini erişilebilir ad olarak verir', () => {
    expect(punchSvg('rect', 'GÖRÜŞ YOK', 32, false)).toContain('class="hallmark is-blank"');
    expect(punchSvg('rect', 'GÖRÜŞ VAR', 32)).toContain('aria-label="GÖRÜŞ VAR"');
  });

  it('başlık damgaları: en küçük örneklem ve gün·ay·yıl', () => {
    expect(stampDate('2026-12-24')).toBe('24·12·26');
    expect(headerMarks(KARNE_SNAPSHOT.rows, '2026-12-24')).toEqual([['oct', 'OA'], ['rect', `${Math.min(...KARNE_SNAPSHOT.rows.map(r => r.oofRows))} GÜN`], ['oval', '24·12·26']]);
  });

  it('cetvel işareti 0–100 arasında kalır', () => {
    expect([rulerPercent(-1), rulerPercent(0.365), rulerPercent(2)]).toEqual([0, 36.5, 100]);
  });
});
