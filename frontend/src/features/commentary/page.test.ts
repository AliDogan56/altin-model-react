import { describe, expect, it } from 'vitest';
import { parseCommentary } from '../../services/api/commentary';
import { DESCRIPTION_MAX, commentaryHeading, pageDescription, turkishDateTime } from './page';

describe('/yorum sayfası yardımcıları', () => {
  it('tarihi Türkiye saatinde ve Türkçe ay adıyla yazar', () => {
    expect(turkishDateTime('2026-09-15T12:54:39+00:00')).toBe('15 Eylül 2026, 15:54');
    expect(turkishDateTime('2026-09-15T22:30:00Z')).toBe('16 Eylül 2026, 01:30');   // gün UTC+3 ile döner
    expect(turkishDateTime('bozuk')).toBe('');
    expect(turkishDateTime(null)).toBe('');
  });

  it('açıklamayı kelime sınırında keser, kısa özeti olduğu gibi bırakır', () => {
    const uzun = Array(30).fill('Piyasa temkinli.').join(' ');
    const desc = pageDescription(uzun);
    expect(desc.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(desc.endsWith('…')).toBe(true);
    expect(desc).not.toMatch(/ …$/);
    expect(pageDescription('Kısa   özet.')).toBe('Kısa özet.');
    expect(pageDescription(null)).toContain('yeniden yazılır');
  });

  it('sayfa başlığı sabit kalıpta ve Türkiye gününü taşır', () => {
    expect(commentaryHeading('2026-09-15T12:54:39+00:00')).toBe('Ons Altın Yorumu: 15 Eylül 2026');
    expect(commentaryHeading('2026-09-15T22:30:00Z')).toBe('Ons Altın Yorumu: 16 Eylül 2026');
    expect(commentaryHeading(null)).toBe('Ons Altın Yorumu');
  });

  it('bülten türünü ve güncellemenin altındaki temel bülteni okur', () => {
    const section = { id: 'giris', title: 'Bugün ne oldu', text: 'Metin.' };
    const raw = { version: 'v2', title: 'T', headline: 'H', summary: 'S', disclaimer: 'D', sections: [{ id: 'degisim', title: 'Ne değişti', text: 'Metin.' }],
      edition: 'guncelleme', edition_label: 'Gün içi güncelleme',
      base: { version: 'v1', generated_at: '2026-12-23T06:05:00+00:00', edition: 'bulten', edition_label: 'Sabah bülteni', headline: 'BH', summary: 'BS', sections: [section] } };
    const parsed = parseCommentary(raw);
    expect(parsed?.edition).toBe('guncelleme');
    expect(parsed?.editionLabel).toBe('Gün içi güncelleme');
    expect(parsed?.base?.sections).toEqual([section]);
    expect(parsed?.base?.editionLabel).toBe('Sabah bülteni');
    // Eski sürüm (tür alanı yok) bülten sayılır; bozuk temel bülten yorumu düşürmez.
    const old = parseCommentary({ ...raw, edition: undefined, edition_label: undefined, base: undefined });
    expect(old?.edition).toBe('bulten'); expect(old?.editionLabel).toBe(''); expect(old?.base).toBeNull();
    expect(parseCommentary({ ...raw, base: { version: 'v1' } })?.base).toBeNull();
    expect(parseCommentary({ ...raw, edition: 'bulten' })?.base).toBeNull();
  });
});
