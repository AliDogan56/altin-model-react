/**
 * Arayüzde görünen her sayı, fiyat, yüzde, tarih ve saat BU modülden geçer. Bileşenlerde `toLocaleString`,
 * `Intl.*`, `toFixed` ya da elle eklenen `%`, `₺`, `$` yazılmaz (`src/app/formatGuard.test.ts` reddeder).
 *
 * Kurallar: binlik nokta, ondalık virgül; para ve yüzde imi sayının önünde, işaret imin önünde (`+%1,33`,
 * `−$120`); eksi tipografik eksidir (U+2212), kısa tire değil; saatler saniyesiz ve Türkiye saatiyle
 * (cihaz saati değil: aynı yorumun üretim saati her okuyucuda aynı görünür); metin içi tarihte gün başında
 * sıfır yok (`5 Aralık 2026`); rakamlı `gün.ay` yalnız grafik eksenlerinde.
 */
const MINUS = '−';
const tr = (options: Intl.NumberFormatOptions) => {
  const formatter = new Intl.NumberFormat('tr-TR', options);
  return { format: (v: number) => formatter.format(v).replace('-', MINUS) };
};

export const money = (v: number) => tr({ style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);
export const money2 = (v: number) => tr({ style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
export const tryMoney = (v: number) => tr({ style: 'currency', currency: 'TRY', maximumFractionDigits: 0 }).format(v);
export const tryAmount = (v: unknown) => tr({ maximumFractionDigits: 0 }).format(Math.max(0, Number(v) || 0));
export const tryRate = (v: unknown) => tr({ minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(v) || 0);
/** Kur fiyatı, imiyle: `₺51,6239`. */
export const tryPrice = (v: unknown) => `₺${tryRate(v)}`;
/** İşaretli dolar: `+$110`, `−$53`. */
export const signedMoney = (v: number) => `${v >= 0 ? '+' : MINUS}${money(Math.abs(v))}`;
export const signedMoney2 = (v: number) => `${v >= 0 ? '+' : MINUS}${money2(Math.abs(v))}`;

/** Tam sayıya yuvarlanmış yüzde: `%91`. */
export const pct0 = (v: number) => tr({ style: 'percent', maximumFractionDigits: 0 }).format(v);
export const pct = (v: number) => tr({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);

/** Hata metrikleri binde mertebesinde; tek ondalık iki farklı sayıyı aynı gösteriyordu. */
export const pct2 = (v: number) => tr({ style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

/** İşaretli yüzde; yüzde imi Türkçe yazımdaki gibi sayının önünde (`+%1,33`). */
/** İşaretli yüzde, tek ondalık: `+%17,0`, `−%2,1`. */
export const signedPct = (v: number) => `${v >= 0 ? '+' : ''}${pct(v)}`;
export const signedPct2 = (v: number) => `${v >= 0 ? '+' : ''}${pct2(v)}`;

/** Sabit ondalıklı düz sayı. Arayüzde `toFixed` kullanılmaz: nokta ayracı basar
 *  ve aynı ekranda `%70.1` ile `%0,7` yan yana düşer. */
export const num = (v: number, digits = 0) => tr({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const signedNum = (v: number, digits = 0) => `${v > 0 ? '+' : ''}${num(v, digits)}`;

/** En çok `max` ondalık, sondaki sıfırlar atılır: `1,75`, `7,2`, `36`. */
export const numUpTo = (v: number, max: number) => tr({ maximumFractionDigits: max }).format(v);
export const signedNumUpTo = (v: number, max: number) => `${v > 0 ? '+' : ''}${numUpTo(v, max)}`;
/** Değer zaten yüzde biriminde (0,02 değil 2): `%2,32`. */
export const pctValue = (v: number, digits = 2) => `%${num(v, digits)}`;

export const points = (v: number) => `${v >= 0 ? '+' : ''}${num(v, 2)} puan`;


/** Eksen etiketi. Intl'in tr-TR kısa biçimi ortama göre '14/08' verebiliyor;
 *  eksende nokta ayracı bekleniyor, bu yüzden ISO parçalarından kuruluyor.
 *  Ayrıca `new Date(iso)` UTC ayrıştırıp günü kaydırma riskini de ortadan kaldırır. */
export const shortDate = (iso: string, withYear = false) => {
  const [year, month, day] = iso.split('-');
  return withYear ? `${day}.${month}.${year.slice(2)}` : `${day}.${month}`;
};

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** ISO gün → '5 Aralık 2026'. Saat dilimi yok: gün dizeden okunur. Bozuksa girdi aynen döner. */
export const longDate = (iso: string) => {
  const [year, month, day] = iso.slice(0, 10).split('-');
  const name = AYLAR[Number(month) - 1];
  return name && day ? `${Number(day)} ${name} ${year}` : iso;
};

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

/* Türkiye kalıcı UTC+3, yaz saati yok. Anı üç saat kaydırıp UTC alanlarını okumak,
   cihazın saat diliminden bağımsız ve `Intl` saat dilimi verisine muhtaç olmayan bir çevrimdir. */
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;
type Instant = Date | string | number | null | undefined;
const istanbul = (value: Instant) => {
  if (value == null || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const t = new Date(ms + ISTANBUL_OFFSET_MS);
  const two = (n: number) => String(n).padStart(2, '0');
  return { day: t.getUTCDate(), month: t.getUTCMonth(), year: t.getUTCFullYear(), clock: `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}` };
};

/** Saat, saniyesiz: '13:37'. Bozuk girdi boş dize (aşağıdaki an biçimleyicilerinin hepsi öyle). */
export const clock = (value: Instant) => istanbul(value)?.clock ?? '';
/** Gün ve saat, yılsız: '24 Ara, 11:08'. */
export const textDayTime = (value: Instant) => { const t = istanbul(value); return t ? `${t.day} ${AYLAR_KISA[t.month]}, ${t.clock}` : ''; };
/** Zaman damgası: '24 Ara 2026, 11:08'. */
export const textDateTime = (value: Instant) => { const t = istanbul(value); return t ? `${t.day} ${AYLAR_KISA[t.month]} ${t.year}, ${t.clock}` : ''; };
/** Bir anın Türkiye günü, kısa: '24 Ara'. */
export const textDayOf = (value: Instant) => { const t = istanbul(value); return t ? `${t.day} ${AYLAR_KISA[t.month]}` : ''; };
/** Uzun zaman damgası: '15 Eylül 2026, 15:54'. Sunucudaki `commentary_page` ile aynı kural. */
export const longDateTime = (value: Instant) => { const t = istanbul(value); return t ? `${t.day} ${AYLAR[t.month]} ${t.year}, ${t.clock}` : ''; };
/** Bir anın Türkiye günü, uzun: '16 Eylül 2026'. */
export const longDateOf = (value: Instant) => { const t = istanbul(value); return t ? `${t.day} ${AYLAR[t.month]} ${t.year}` : ''; };

/** Pivot dönemi kimliği → okunur ad: '2026-11' → 'Kasım 2026', '2026-12-14' → '14 Ara 2026 haftası'. */
export const periodLabel = (id: string) => {
  const [year, month, day] = id.split('-');
  if (day) return `${textDate(id, true)} haftası`;
  const name = AYLAR[Number(month) - 1];
  return name ? `${name} ${year}` : id;
};
