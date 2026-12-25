import { describe, expect, it } from 'vitest';
import { clock, longDate, longDateOf, longDateTime, num, numUpTo, pct, pct0, pct2, pctValue, points, shortDate, signedMoney, signedNum, signedPct2, textDate, textDateTime, textDayTime, periodLabel, tryAmount, tryPrice } from './format';

describe('biçimlendirme', () => {
  it('pct tek, pct2 iki ondalık gösterir', () => {
    // %0,71 ile %0,74 tek ondalıkta aynı görünüp kartı kendisiyle çelişkiye düşürmüştü.
    expect(pct(0.0071)).toBe(pct(0.0074));
    expect(pct2(0.0071)).not.toBe(pct2(0.0074));
    expect(pct2(0.0071)).toContain('0,71');
  });

  it('signedPct2 işareti korur ve Türkçe ayraç kullanır', () => {
    expect(signedPct2(0.0133)).toBe('+%1,33');
    expect(signedPct2(-0.0133)).toBe('−%1,33');   // tipografik eksi, kısa tire değil
  });

  it('points puan sonekiyle işaretli yazar', () => {
    expect(points(1.5)).toBe('+1,50 puan');
    expect(points(-1.5)).toBe('−1,50 puan');
  });

  it('num ondalığı virgülle, binliği noktayla yazar', () => {
    expect(num(70.12, 1)).toBe('70,1');
    expect(num(1234.5)).toBe('1.235');
    expect(signedNum(0.52, 2)).toBe('+0,52');
    expect(signedNum(-0.03, 2)).toBe('−0,03');
    expect(signedNum(0, 1)).toBe('0,0');
  });

  it('metin içi tarih ay adını kısaltır, ISO basmaz', () => {
    expect(textDate('2026-12-24')).toBe('24 Ara');
    expect(textDate('2026-09-05', true)).toBe('5 Eyl 2026');
    expect(textDate('2026-12-24T09:16:11Z', true)).toBe('24 Ara 2026');
    expect(textDate('bozuk')).toBe('bozuk');
    expect(textDateTime('2026-12-24T06:05:00Z')).toBe('24 Ara 2026, 09:05');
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
    expect(longDate('2026-08-14')).toBe('14 Ağustos 2026');
    expect(longDate('2026-12-05')).toBe('5 Aralık 2026');   // gün başında sıfır yok
  });

  it('ISO tarihi yerel saat diliminde gün kaydırmaz', () => {
    // 'T00:00:00' olmadan UTC olarak ayrıştırılıp bir gün geri gidiyordu.
    expect(shortDate('2026-01-01')).toBe('01.01');
  });
});

describe('tek kaynak kuralları', () => {
  it('para ve yüzde imi önde, işaret imin önünde, eksi tipografik', () => {
    expect(signedMoney(110)).toBe('+$110');
    expect(signedMoney(-53)).toBe('−$53');
    expect(tryPrice(51.6239)).toBe('₺51,6239');
    expect(pct0(0.914)).toBe('%91');
    expect(pctValue(2.318)).toBe('%2,32');
    expect(num(-75.8, 1)).toBe('−75,8');
    expect(numUpTo(7.2, 3)).toBe('7,2');
    expect(numUpTo(1.75, 3)).toBe('1,75');
  });

  it('saatler saniyesiz ve cihazdan bağımsız olarak Türkiye saatiyle yazılır', () => {
    expect(clock('2026-12-25T10:37:12Z')).toBe('13:37');
    expect(clock(new Date('2026-12-25T21:30:00Z'))).toBe('00:30');
    expect(textDayTime('2026-12-25T21:30:00Z')).toBe('26 Ara, 00:30');   // gün de Türkiye günü
    expect(longDateTime('2026-09-15T12:54:39+00:00')).toBe('15 Eylül 2026, 15:54');
    expect(longDateOf('2026-09-15T22:30:00Z')).toBe('16 Eylül 2026');
    expect(clock(null)).toBe('');
    expect(clock('bozuk')).toBe('');
  });
});
