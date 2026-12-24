const tr = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat('tr-TR', options);

export const money = (v: number) => tr({ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);
export const money2 = (v: number) => tr({ style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
export const tryMoney = (v: number) => tr({ style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(v);
export const tryAmount = (v: unknown) => tr({ maximumFractionDigits: 0 }).format(Math.max(0, Number(v) || 0));
export const tryRate = (v: unknown) => tr({ minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(v) || 0);

export const pct = (v: number) => tr({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

/** Hata metrikleri binde mertebesinde; tek ondalık iki farklı sayıyı aynı gösteriyordu. */
export const pct2 = (v: number) => tr({ style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/** İşaretli yüzde; yüzde imi Türkçe yazımdaki gibi sayının önünde (`+%1,33`). */
export const signedPct2 = (v: number) => `${v >= 0 ? '+' : ''}${pct2(v)}`;

/** Sabit ondalıklı düz sayı. Arayüzde `toFixed` kullanılmaz: nokta ayracı basar
 *  ve aynı ekranda `%70.1` ile `%0,7` yan yana düşer. */
export const num = (v: number, digits = 0) => tr({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const signedNum = (v: number, digits = 0) => `${v > 0 ? '+' : ''}${num(v, digits)}`;

export const points = (v: number) => `${v >= 0 ? '+' : ''}${num(v, 2)} puan`;

const fullDate = new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' });

/** Eksen etiketi. Intl'in tr-TR kısa biçimi ortama göre '14/08' verebiliyor;
 *  eksende nokta ayracı bekleniyor, bu yüzden ISO parçalarından kuruluyor.
 *  Ayrıca `new Date(iso)` UTC ayrıştırıp günü kaydırma riskini de ortadan kaldırır. */
export const shortDate = (iso: string, withYear = false) => {
  const [year, month, day] = iso.split('-');
  return withYear ? `${day}.${month}.${year.slice(2)}` : `${day}.${month}`;
};

/** Yerel takvim günü, ISO biçiminde ('2026-12-24'); `toISOString` UTC'ye çevirip günü kaydırabilir. */
export const localIsoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const longDate = (iso: string) => fullDate.format(new Date(`${iso}T00:00:00`));

const AYLAR_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

/** Metin içi tarih: '24 Ara', yıl istenirse '24 Ara 2026'. Rakamlı `gün.ay` yalnız
 *  grafik eksenlerinde (`shortDate`) kalır; ISO tarih arayüze hiç basılmaz.
 *  Girdi ISO gün ya da zaman damgasının ilk on karakteri; bozuksa girdi aynen döner. */
export const textDate = (iso: string, withYear = false) => {
  const [year, month, day] = iso.slice(0, 10).split('-');
  const name = AYLAR_KISA[Number(month) - 1];
  if (!name || !day) return iso;
  return `${Number(day)} ${name}${withYear ? ` ${year}` : ''}`;
};

/** Zaman damgası, cihazın yerel saatiyle: '24 Ara 2026, 11:08'. Bozuk girdi boş dize. */
export const textDateTime = (value: Date | string | number) => {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getDate()} ${AYLAR_KISA[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
};

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** Pivot dönemi kimliği → okunur ad: '2026-11' → 'Kasım 2026', '2026-12-14' → '14 Ara 2026 haftası'. */
export const periodLabel = (id: string) => {
  const [year, month, day] = id.split('-');
  if (day) return `${textDate(id, true)} haftası`;
  const name = AYLAR[Number(month) - 1];
  return name ? `${name} ${year}` : id;
};
