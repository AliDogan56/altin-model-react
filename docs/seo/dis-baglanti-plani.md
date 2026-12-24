# Dış bağlantı planı (2026-12-24)

Durum: Search Console'da siteye bağlantı veren alan adı sayısı **0**. Ortalama konum
Ağustos'ta ~18 iken Aralık'ta ~40. Bu belge iki şey içerir: bağlantı alabilecek tek
özgün varlığımız olan **karne sayfasının taslağı** ve onu götüreceğimiz **hedef listesi**.

Sınır: hedefler dört web aramasıyla toplandı; hiçbirinin kuralları, bağlantı türü
(takip edilen / `nofollow`) ya da bugünkü etkinliği tek tek doğrulanmadı. "Doğrula"
sütunu bu yüzden var.

## 1. Neden karne

Bir siteye bağlantı verilmesi için başkasının kendi yazısında kaynak gösterebileceği bir
şey gerekir. Rehber yazılarımız bunu sağlamıyor (aynı konuyu yüzlerce site anlatıyor).
Sağlayan tek şey, başka yerde olmayan veri: **modelin yayımlanan isabet ölçümü**.
Türkçe altın yorumlarının neredeyse hiçbiri geçmiş isabetini yayımlamıyor; aramada
bulunan "geçmiş performans" paylaşımları kişisel beyan, bağımsız ölçüm değil.

Bugün bu veri yalnız panelin Model sekmesinde, kendi URL'i yok. Kaynak gösterilebilmesi
için tek başına duran, sayıları her eğitimde güncellenen bir sayfa gerekiyor.

## 2. Karne sayfası taslağı

> Durum (24 Aralık 2026): sayfa yazıldı (`/karne`); aşağıdaki taslak uygulamanın çıkış noktasıdır.

**URL:** `/karne` · **Başlık etiketi:** Altın Tahmin Modelinin İsabet Karnesi |
Ons Altın Analiz · **h1:** Ons Altın Tahmin Karnesi: Model Ne Kadar Tutturuyor?

**Açıklama (148 karakter):** Ons altın tahmin modelimizin ölçülmüş isabeti: vade vade
ortalama yanılma, yönü bilme oranı ve tahmin yapmamaya göre üstünlük. Tutmayanlar dahil.

### Giriş (sayfanın ilk ekranı)

> Bu sayfa modelimizin geçmişte ne kadar yanıldığını gösterir. Sayılar modelin eğitimde
> görmediği günlerde ölçülmüştür ve her yeniden eğitimde güncellenir. İyi çıkmayan
> vadeleri de yazıyoruz: 7 günlük tahmin bugün kapalı, çünkü "fiyat değişmez" demekten
> daha iyi sonuç vermiyor.

### Tablo (canlı, `/v1/learning/metrics`; 24 Aralık 2026 değerleri)

| Vade | Ölçülen gün | Ortalama yanılma | Yönü bilme | "Değişmez" kuralına üstünlük | Durum |
|---|---|---|---|---|---|
| 7 gün | 537 | %2,43 | — | %0,0 | Görüş yok |
| 14 gün | 535 | %3,16 | %62,1 | %2,1 | Görüş yok (ağırlık 0,14) |
| 30 gün | 529 | %4,53 | %70,1 | %17,0 | Görüş var (ağırlık 0,37) |

Aktif model: `xauusd-mlp-20260903T201722Z`.

### Bölümler

1. **Bu sayılar ne demek** — üç sütunun düz dille açıklaması. "Ortalama yanılma %4,53"
   3.600 dolarlık onsta yaklaşık 163 dolar eder; okuyucu bunu görmeli.
2. **Nasıl ölçüyoruz** — model geleceği görmeden sınanır: geçmişin bir kısmıyla
   eğitilir, sonraki günlerde denenir, pencere ileri kaydırılır. Kat sınırında hedef
   örtüşmesi temizlenir. Teknik ayrıntı `/yazar` sayfasına bağlanır.
3. **Neden bazı vadelerde susuyoruz** — ağırlık 0,2'nin altındaysa tahmin gösterilmez.
   7 günlük vadenin 3 Eylül'de nasıl kapandığı (aynı verinin yeniden eğitimi ağırlığı
   0,92'den 0,00'a indirdi) dürüstçe anlatılır; bu, sayfanın en çok alıntılanacak kısmı.
4. **Bu karne neyi söylemez** — geçmiş isabet gelecek için garanti değildir; örneklem
   ~530 gün; tek bir piyasa rejimini kapsıyor olabilir.
5. **Bu veriyi kullanmak isteyenler için** — sayıların alıntılanabileceği, kaynak
   gösterme biçimi ve iletişim adresi. Bağlantı isteyen tek cümle burada.

### Uygulama notları

- Veri zaten var; sayfa `SitePageView` + karne bölümünün mevcut bileşeniyle kurulabilir.
  Ön render'da sayılar derleme anındaki değerle basılmalı (Google JS'siz de görsün).
- `Dataset` şeması eklenmeli (ölçüm tarihi, değişkenler); `/yazar` ve
  `yapay-zeka-altin-tahmini` rehberi buraya bağlanmalı.
- Açık soru: geçmiş karneleri (21 Ağustos ve 3 Eylül artefaktları) tarihçe olarak
  göstermek sayfayı güçlendirir ama veriyi git geçmişinden çıkarmak gerekir.

## 3. Hedef listesi

Öncelik sırasıyla. İlk iki grup bağlantı için, son ikisi trafik ve keşif için.

### A. Kaynak gösterebilecek yazarlar (en değerli, en yavaş)

| Hedef | Neden | Yaklaşım | Doğrula |
|---|---|---|---|
| Altın tahmininde makine öğrenmesi çalışan akademisyenler (DergiPark'ta 2024–2025 makaleleri var: rassal orman, MARS, XGBoost karşılaştırmaları) | Aynı problemi çalışıyorlar; canlıda ölçülen, kapalı vadesi de yayımlanan bir örnek ilgilerini çeker | Kısa e-posta: karne bağlantısı + yöntem özeti; bağlantı istemeden, geri bildirim isteyerek | Yazar e-postaları makalelerde; ders sayfası ya da kaynakça bağlantısı verip vermedikleri |
| Veri bilimi / yazılım blog yazarları (Türkçe) | "Tahmin modelimi neden kapattım" hikâyesi teknik okuyucuya ilginç | Kendi blogunda/LinkedIn'de teknik yazı (aşağıda C) ve onu paylaşma | — |
| Ekonomi muhabirleri ("yapay zekâ altın tahmini" haberleri yapılıyor) | Haberlerde ticari dil modellerinin tahminleri aktarılıyor; ölçülmüş isabet farklı bir açı | Tek paragraflık bilgi notu + karne; yıl sonu / yeni yıl tahmin haberleri dönemi uygun | Hangi yayınların dış bağlantı verdiği |

### B. Kendi yayınlarımız (kontrol bizde)

| Hedef | Neden | Doğrula |
|---|---|---|
| LinkedIn'de proje yazısı (yaratıcının profili sitede zaten bağlı) | İlk gerçek paylaşım; bağlantı `nofollow` ama keşif ve marka araması getirir | — |
| GitHub'da yöntem deposu ya da README (kod açılmasa da ölçüm yöntemi + karne verisi CSV) | Akademik ve teknik yazarların atıf yapabileceği kalıcı adres; depo sayfasındaki site bağlantısı | Kodun/verinin ne kadarının açılacağı senin kararın |
| Teknik yazı: "7 günlük altın tahminini neden kapattık" (Medium / kişisel blog) | A grubuna gönderilecek asıl içerik | — |

### C. Topluluklar (bağlantı zayıf, trafik gerçek)

| Hedef | Not | Doğrula |
|---|---|---|
| DonanımHaber forumu, altın/döviz başlıkları (çok uzun soluklu ana konular var) | Bağlantılar büyük olasılıkla `nofollow`; reklam sayılırsa silinir. Yalnız soruya cevap olarak ve karneyle | Forum kuralları, site tanıtımı izni |
| Technopat Sosyal, altın/finans etiketleri | Aynı | Aynı |
| TradingView Türkçe fikirler (XAUUSD) | Profil bağlantısı ve fikir paylaşımı; site bağlantısı kuralları sıkı | Dış bağlantı kuralı |
| Türkçe üretici toplulukları (ör. YAPIMLOG) ve girişim vitrinleri | Proje tanıtımı için; etkinlikleri doğrulanmadı | Hâlâ aktif mi, kabul koşulu |

### D. Yapılmayacaklar

- Satın alınan bağlantı, bağlantı takası, dizin siteleri, yorum spam'i: YMYL kategorisinde
  ceza riski kazançtan büyük.
- Forumlara toplu paylaşım: silinir ve alan adını işaretletir.

## 4. Sıra ve ölçüm

1. `/karne` sayfasını yap ve yayımla (yarım gün; kod işi).
2. Teknik yazıyı yaz, LinkedIn'de paylaş (B).
3. 5–10 akademisyen ve 3–5 muhabire kişisel e-posta (A). **E-postaları sen gönderirsin;**
   taslakları hazırlayabilirim.
4. Topluluklarda yalnız ilgili soru çıktığında cevap ver (C).

Ölçüm: Search Console → Bağlantılar raporunda bağlantı veren alan adı sayısı (bugün 0),
ve "ons altın analiz" marka aramasının gösterimi. İlk bakış 4 hafta sonra.

Beklenti dürüst olsun: bu yolla ilk üç ayda birkaç bağlantıdan fazlası gelmez. Ama
sıfırdan beşe çıkmak, bu büyüklükteki bir sitede konumu en çok oynatacak adımdır.

## Kaynaklar (hedef araştırması)

- https://forum.donanimhaber.com/altin-doviz-tahmin--163132334
- https://www.technopat.net/sosyal/etiket/altin
- https://tr.tradingview.com/ideas/goldanaliz/
- https://discover.circle.so/products/yapimlog
- https://dergipark.org.tr/en/pub/sosyoekonomi/article/1459115
- https://avesis.hacettepe.edu.tr/yayin/33206657-0a79-4787-bb54-743f0679b7e9/altin-fiyatlarini-belirleyen-faktorlerin-makine-ogrenmesi-tabanli-karsilastirmali-analizi
- https://www.gzt.com/ekonomi/dev-analiz-sirketi-ve-yapay-zekadan-birbirinden-farkli-altin-tahminleri-hangi-rakamlari-gorecek-3802246
