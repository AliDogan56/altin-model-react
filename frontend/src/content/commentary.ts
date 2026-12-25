/** AI yorumu düğmesi ve penceresinin metinleri; üçüncü taraf adları burada çevrilir. */
export const COMMENTARY_TEXT = {
  button: 'AI yorumu',
  kicker: 'Yapay zekâ masasının okuması',
  title: 'Ons AI yorumu',
  close: 'Kapat',
  pending: 'Masa ilk yorumu hazırlıyor; fiyat verisi toplanıp uzman rolleri sırayla yazınca burada görünecek.',
  error: 'Yorum servisi şu an yanıt vermiyor; biraz sonra tekrar deneyin.',
  loading: 'Yorum yükleniyor',
  generatedAt: 'Son yorum',
  live: 'Canlı fiyat',
  writtenAt: 'Yorum yazılırken',
  sinceThen: 'o zamandan beri',
  driftNote: 'Fiyat yorum yazıldığından beri yarım yüzdeden fazla oynadı. Metindeki sayılar yazıldığı anın sayılarıdır; hareket günün olağan dalgalanmasına göre belirginse masa kısa bir güncelleme yazar.',
  fix: 'Resmi fiks',
  vsFix: 'fikse göre',
  newBadge: 'Yeni yorum var',
  newLabel: 'Yeni yorum',
  updatedLabel: 'Güncellendi',
  arrivedToast: 'Masa yeni bir yorum yazdı',
  arrivedUpdated: 'Yorum güncellendi',
  liveAnnounce: 'Yeni yorum hazır; sağ alttaki AI yorumu düğmesinden okuyabilirsiniz.',
  legal: 'İstatistiksel yorum · yatırım tavsiyesi değildir',
  listen: 'Dinle', pause: 'Duraklat', resume: 'Devam et', stop: 'Durdur',
  speakingStatus: 'Yorum cihazın sesiyle okunuyor; okunan bölüm vurgulanır.',
  narratingStatus: 'Anlatıcı sesiyle okunuyor; okunan bölüm vurgulanır.',
  narrationLoading: 'Ses yükleniyor',
  pausedStatus: 'Okuma duraklatıldı.',
  /* /yorum sayfası. Şeffaflık paragrafı sunucu parçasıyla (`commentary_page.DISCLOSURE`) aynı. */
  fullPage: 'Yorumu tam sayfada oku',
  pendingTitle: 'Bugünkü ons altın yorumu hazırlanıyor',
  pageEyebrow: 'Yapay zekâ masası',
  disclosure: 'Bu metni bir yapay zekâ masası yazdı: takvim ve haber gözcüsü, makro analist, baş analist, anlatıcı ve editör. Metindeki her sayı o an ölçülmüş veri paketinden gelir ve yayımlanmadan önce paketle karşılaştırılır. Masa sabah bir bülten, akşam bir gün sonu özeti yazar; gün içinde fiyat belirgin oynadığında ya da önemli bir veri açıklandığında kısa bir güncelleme ekler. Piyasa kapalıyken yeni metin yazılmaz.',
  baseFallback: 'Önceki yorum',
  liveOnPanel: 'Canlı fiyat ve model görüşü panelde.',
  guideEyebrow: 'Yorumu nasıl okumalı',
  guideTitle: 'Ons altın yorumu: bugün model ne diyor?',
  guideSummary: 'Bir yorumun taşıması gereken üç sayı, bu sitedeki görüşün dayandığı ölçümler ve okurken üç uyarı işareti.',
  guideLink: 'Rehberi aç',
  updatedAt: 'Son güncelleme',
} as const;

/** Servisin `live.source` alanı kaynak kodu taşır; arayüzde ad değil çerçeve yazılır. */
export const liveSourceLabel = (source: string): string => {
  const s = source.toUpperCase();
  if (s.includes('SPOT KOTASYON')) return 'spot altın';
  if (s.includes('PAXG')) return 'spot izleyen seri';
  if (s.includes('GC=F') || s.includes('VADELI') || s.includes('VADELİ')) return 'vadeli altın';
  return 'canlı seri';
};

/** Üretim yaşı: masa sabah bülteni ile gün sonu özeti arasında en çok ~13 saat bırakır; 16 saatten sonra "eski" sayılır
 *  (hafta sonu ve tatilde yeni metin yazılmaz, o zaman bu etiket doğrudur). */
export const COMMENTARY_STALE_MS = 16 * 60 * 60 * 1000;
