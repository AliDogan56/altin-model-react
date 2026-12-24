import { describe, expect, it } from 'vitest';
import { longDate, num, pct, pct2, points, shortDate, signedNum, signedPct2, textDate, textDateTime, periodLabel, tryAmount } from './format';

describe('biçimlendirme', () => {
  it('pct tek, pct2 iki ondalık gösterir', () => {
    // %0,71 ile %0,74 tek ondalıkta aynı görünüp kartı kendisiyle çelişkiye düşürmüştü.
    expect(pct(0.0071)).toBe(pct(0.0074));
    expect(pct2(0.0071)).not.toBe(pct2(0.0074));
    expect(pct2(0.0071)).toContain('0,71');
  });

  it('signedPct2 işareti korur ve Türkçe ayraç kullanır', () => {
    expect(signedPct2(0.0133)).toBe('+%1,33');
    expect(signedPct2(-0.0133)).toBe('-%1,33');
  });

  it('points puan sonekiyle işaretli yazar', () => {
    expect(points(1.5)).toBe('+1,50 puan');
    expect(points(-1.5)).toBe('-1,50 puan');
  });

  it('num ondalığı virgülle, binliği noktayla yazar', () => {
    expect(num(70.12, 1)).toBe('70,1');
    expect(num(1234.5)).toBe('1.235');
    expect(signedNum(0.52, 2)).toBe('+0,52');
    expect(signedNum(-0.03, 2)).toBe('-0,03');
    expect(signedNum(0, 1)).toBe('0,0');
  });

  it('metin içi tarih ay adını kısaltır, ISO basmaz', () => {
    expect(textDate('2026-12-24')).toBe('24 Ara');
    expect(textDate('2026-09-05', true)).toBe('5 Eyl 2026');
    expect(textDate('2026-12-24T09:16:11Z', true)).toBe('24 Ara 2026');
    expect(textDate('bozuk')).toBe('bozuk');
    expect(textDateTime(new Date(2026, 11, 24, 9, 5))).toBe('24 Ara 2026, 09:05');
    expect(textDateTime('bozuk')).toBe('');
    expect(periodLabel('2026-11')).toBe('Kasım 2026');
    expect(periodLabel('2026-12-14')).toBe('14 Ara 2026 haftası');
  });

  it('tryAmount negatif ve geçersiz girdiyi sıfırlar', () => {
    expect(tryAmount(-5)).toBe('0');
    expect(tryAmount('abc')).toBe('0');
  });
});

describe('tarih biçimleri', () => {
  it('kısa biçim gün.ay, uzun biçim yıl içerir', () => {
    expect(shortDate('2026-08-14')).toBe('14.08');
    expect(shortDate('2026-08-14', true)).toBe('14.08.26');
    expect(longDate('2026-08-14')).toContain('2026');
  });

  it('ISO tarihi yerel saat diliminde gün kaydırmaz', () => {
    // 'T00:00:00' olmadan UTC olarak ayrıştırılıp bir gün geri gidiyordu.
    expect(shortDate('2026-01-01')).toBe('01.01');
  });
});
