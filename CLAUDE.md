# Proje İndeksi

Ons altın (XAU/USD) tahmin ve analiz platformu. React SPA + API Gateway + Market Service +
Model Service + Commentary Service (LLM yorum, 2026-09-14). Tahmin, eğitim ve hata ölçümü **yalnız XAU/USD günlük serisine** dayanır;
PAXG/Binance kaynağı ve eski fallback modeli projeden tamamen çıkarılmıştır.

Son tam tarama: **2026-09-14**. Bu dosya 7 Eylül'de teknik analiz taşımasıyla birlikte
`8443c0f` sürümüne geri döndü; o günden sonra eklenen bölümler tarihlidir, tarihsiz sayılar
21 Ağustos ölçümüdür ve 14 Eylül'de doğrulananlar ayrıca işaretlidir.

## Akış

```
Tarayıcı → web nginx (:8080) → api-gateway (:8000) → market-service     (:8001)
                                                   → model-service      (:8002)
                                                   → commentary-service (:8003)
Canlı ONS / USDTRY / ziynet: tarayıcıdan doğrudan Harem Socket.IO
```

Gateway yalnız yol adına bakar: `/market-service/*`, `/model-service/*` ve
`/commentary-service/*` öneki soyulup ilgili servise iletilir (`api-gateway/app/services/router_service.py`).

### Uçlar

| Servis | Uç | Not |
|---|---|---|
| market | `GET /v1/market/xau` | xaus.com günlük OHLC, 300 sn önbellek, **yedek kaynaklı** |
| market | `GET /v1/market/fred?id=` | FRED CSV (curl_cffi ile), 900 sn önbellek, son 800 gün |
| market | `GET /v1/market/news` | Google News RSS, 10 başlık |
| market | `GET /v1/market/xau/intraday` | Yahoo 5 günlük 5 dakikalık mumlar, 60 sn önbellek; vadeli akış 60 dk susarsa spot izleyen yedek (`fallback`, `primary_age_minutes`) |
| market | `GET /v1/market/xau/momentum` | gün içi momentum, seviye merdiveni ve kırılım gücü; `feed` bloğu hangi akıştan hesaplandığını söyler |
| model | `GET /v1/features/latest` | **tahmin girdilerinin tek kaynağı** — eğitim setiyle birebir |
| model | `POST /v1/predict` | `{price, features}` → getiri, bant, `feature_effects`, `weights`, `confident`, `clipped_features` |
| model | `GET /v1/learning/metrics` | aktif model + katman dışı metrikler |
| model | `POST /v1/training/run` | elle yeniden eğitim |
| model | `GET /v1/learning/job` | saatlik job durumu |
| commentary | `GET /v1/commentary/latest` | son okuyucu için Türkçe yorum; **üretim tetiklemez**, diskten okur (1–4 ms) |
| commentary | `GET /v1/commentary/latest/text` | aynı içerik düz metin |
| commentary | `GET /v1/commentary/job` | fiyat izleme işi: son kontrol/karar/üretim, hata, LLM zincirleri |
| commentary | `POST /v1/commentary/regenerate` | yönetici (`COMMENTARY_ADMIN_TOKEN`), sonraki döngüde zorla üretim |
| commentary | `GET /v1/commentary/latest/page/{head,body,lastmod}` | `/yorum` sayfasının SSI parçaları (web nginx çağırır); yorum yokken de 200, `noindex` |

Model-service'te SQLite yok; `db.py` ve `gold_repository.py` kaldırıldı. Snapshot/observations
tabloları ve `/v1/snapshots` ucu artık mevcut değil.

## XAU/USD veri seti

Üretici: `backend/model-service/app/services/xau_dataset_service.py` →
`backend/model-service/data/xauusd_training_5y.csv`

- Kaynak: `https://xaus.com/api/v1/history` (günlük yüksek/düşük/kapanış)
- FRED serileri her satırın tarihinde bilinen son değerle (`as_of`) eşlenir — sızıntı yok
- Kullanılan FRED serileri: DGS10, DGS2, DFII10, DTWEXBGS, DCOILWTICO, VIXCLS, CPILFESL
- **19 özellik**: 8 teknik (getiri 1/5/20g, 50g ortalamadan sapma, merkezlenmiş RSI, ATR,
  20g oynaklık, 60g zirveden düşüş) + 11 makro (reel faiz 5/20g, dolar 5/20g, breakeven 20g,
  getiri eğrisi, VIX seviye + 5g, çekirdek TÜFE yıllık, petrol 5/20g)
- **Hedefler**: 7, 14 ve 30 takvim günü sonrasının ilk işlem günündeki getirisi
- Henüz vadesi dolmamış hedefler boş bırakılır; ilgili ufkun eğitiminde o satır atlanır
- Güncel dosya: **1197 satır**, 2021-11-16 → 2026-08-21

## Fiyat kaynağı ve yedeği

Birincil kaynak `xaus.com/api/v1/history`. **2026-08-31'de bir saatten uzun 503
döndü**; `/v1/market/xau` 502 verdi (grafik boş kaldı) ve model-service'in saatlik
job'u `HTTP Error 503` ile düştü (veri seti dondu). İki yol da aynı kaynağa
doğrudan bağlıydı.

Artık ikisinde de yedek var: `query1.finance.yahoo.com/.../GC=F?range=5y&interval=1d`.

- Yedek gövdeyi birincil kaynağın şemasına çevirir (`d, c, h, l`); tüketicilerde
  değişiklik gerekmedi. market-service yanıta `source` ve `fallback` alanları ekler
- **Kaynak harmanlanmaz**: yedeğe düşüldüğünde serinin tamamı Yahoo'dan gelir,
  yani seri kendi içinde tutarlıdır — spot ile vadeliyi uç uca eklemek yok
- `GC=F` vadeli fiyat; spot'tan ~%0,6 farklı. 19 girdinin tamamı getiri/oran
  olduğu için model seviye farkından etkilenmez
- Eksik günler (boş `close/high/low`) atlanır, satırlar tarih sırasına sokulur
- Testler: market-service `test_xau_fallback.py` (8), model-service
  `test_dataset_fallback.py` (10)

## Eğitim ve yeniden öğrenme

`backend/model-service/app/services/trainer.py`

- Her ufuk **bağımsız** eğitilir; ortak ağ yok
- Ağ: `MLPRegressor(hidden_layer_sizes=(8, 4), activation="tanh", solver="lbfgs", alpha=0.08)`
- 3 tohumlu (17/42/91) topluluk, tahmin ortalaması
- **Purge'lü genişleyen walk-forward**: katlar %55/%70/%85'te başlar, eğitim penceresi
  `start - horizon` ile kesilir → kat sınırında hedef örtüşmesi temizlenir
- Ölçekleme **yalnız ilgili eğitim katından** hesaplanır
- **Ağırlık kısma**: `weight` = katman dışı tahminin regresyon eğimi, [0, 1]'e kırpılmış
  (merkezlenmiş toplamlarla; ddof karışıklığı yok). Bu ağırlıkla **servis edilen** tahmin
  sıfır-getiri bazını yenemezse ağırlık sıfırlanır ve o ufuk fiilen "tahmin yok" der
- Belirsizlik bandı: ağırlıklı katman dışı artığın **80. yüzdeliği**, tahmin anında
  güncel/eğitim oynaklık oranıyla (0,75–2,0 arası kırpılı) ölçeklenir
- Otomatik job veri setini saatlik tazeler; en az `RETRAIN_EVERY_NEW_ROWS` (varsayılan 5)
  yeni satır oluşunca yeniden eğitir ve `RETRAIN_MINIMUM_ROWS`'u (300) uygular
- **Build sırasında eğitim yapılmaz.** Dockerfile önceden imaja bir model gömüyordu;
  sonucu şuydu: imaj her kurulduğunda model yeniden eğitiliyor ve hangi ufukların açık
  olduğu değişebiliyordu — yani modeli eğitim takvimi değil **deploy takvimi**
  belirliyordu. 2026-09-03'te bir frontend dağıtımı 7 günlük ufku sessizce kapattı
  (ağırlık 0,92 → 0,00). Eğitim artık yalnız `automatic_learning_service`'te
- **Soğuk açılış:** model yokken `previous_rows = 0` olduğu için eşik kendiliğinden
  aşılır ve iş ilk turunda (başlangıçtan 2 sn sonra) eğitir. İzole konteynerde ölçüldü:
  **6. saniyede** model hazır ve `/models` içine `active.json` + artefakt yazılmış;
  yeniden başlatmada aynı sürüm volume'dan okundu, yeniden eğitilmedi. O ~6 saniyelik
  boşlukta `/v1/predict` **503** döner ve arayüz nötr yedeğe düşer
- Yan fayda: artefakt kalıcılığı da bu değişiklikle fiilen çalışır hâle geldi; önceden
  `/models` boş kalıyor ve servis her açılışta imaja gömülü modele düşüyordu
- **Artefakt `MODEL_DIR` volume'una** yazılır, yanına `active.json` işaretçisi konur ve
  en yeni `KEEP_ARTIFACTS` (5) tanesi saklanır. İmaja gömülen `data/xauusd_model.joblib`
  yalnız volume boşken kullanılan yedektir
- Yüklenen artefaktın `features`/`horizons` listesi koddakiyle birebir doğrulanır;
  uymayan artefakt yüklenmez ve `/v1/learning/job` içinde `rejected_artifacts` olarak raporlanır
- Docker imajı build sırasında sürümlenen CSV'den yedek modeli üretir

### Aktif modelin karnesi (canlı, 14 Eylül 2026: `xauusd-mlp-20260903T201722Z`)

| Ufuk | OOF satır | MAE | Yön | MSE beceri | error80 | Ağırlık | Görüş |
|---|---|---|---|---|---|---|---|
| 7g | 537 | %2,43 | — | %0,0 | %3,6 | **0,00** | yok |
| 14g | 535 | %3,16 | %62,1 | %2,1 | %4,9 | 0,14 | yok (<0,2) |
| 30g | 529 | %4,53 | %70,1 | %17,0 | %7,3 | 0,37 | var |

3 Eylül soğuk açılışında eğitilen artefakt; **7 günlük ufuk kapalı** (aynı verinin yeniden
eğitimi ağırlığı 0,92'den 0,00'a düşürdü — 7g becerisi eğitim tohum/kesitine bu kadar
duyarlı). Arayüz varsayılanı 30 gün olduğu için sayfa açılışında görüş var. 21 Ağustos
artefaktının tablosu (7g 0,92 / 14g 0,13 / 30g 0,64) git geçmişinde.

## Frontend

`frontend/src/` — katmanlı, App.tsx monoliti kaldırıldı. En büyük dosya `features/chart/ForecastChart.tsx`
406 satır, ardından `MomentumSection.tsx` 201 (14 Eylül ölçümü).

```
lib/        saf yardımcılar (math, format, meta) — React bilmez
domain/     saf iş mantığı; model.json'u import etmez, artefakt parametre olarak geçer
services/   ağ katmanı (api/, realtime/, config, http)
features/   ekran bölümleri + veri kancaları (parametre formu kaldırıldı)
components/ paylaşılan bileşenler (SiteNav, SiteFooter, Collapsible, LegalModal, ErrorBoundary, Spinner, ThemeToggle)
components/ui/  DataTimestamp, InfoTooltip, SegmentedControl, TabIcon
pages/      DashboardRoute (sağlayıcı + panel, tembel), DashboardPage, ArticlePage, GuideHubPage, PanelHubPage, SitePageView
app/        App (react-router), routes.ts, ScrollToTop, useDocumentMeta
content/    tek kaynak: makaleler, panel özellikleri, parametre grupları, site metinleri
```

- **Rota**: react-router. `app/routes.ts` uygulama yollarını, `scripts/site-routes.mjs`
  sitemap'i **aynı JSON'lardan** üretir; `routes.test.ts` ikisinin birebir aynı olduğunu doğrular
- **Durum**: `DashboardProvider` (Context). Alt kancalar `useMarketData`, `useForecastModel`,
  `usePanelSettings`, `useFeatureFocus`. Panel durumu yalnız panel rotalarında kurulur —
  rehber sayfaları soket açmaz
- **Tahmin**: `useForecastModel` 700 ms debounce ile `/v1/predict` çağırır. `modelStatus`
  üç değerli: `loading` / `live` / `fallback`. Backend yoksa `data/model.json` devreye girer;
  bu artefakt **nötr** (tüm ağırlıklar sıfır, `fallback: true`) — eski bir ağı çalıştırmaz,
  yalnız geçmiş seriyi ve ölçekleri taşır
- **Yanıt doğrulama**: `services/api/model.ts` → `parseForecast` sunucu yanıtını arayüze
  sokmadan doğrular; bozuk şema `null` döner ve `fallback`'e geçilir
- **Hata sınırı**: her panel bölümü kendi `ErrorBoundary`'si içinde. Sınır yokken bozuk bir
  tahmin yanıtı `forecast.horizons.indexOf(...)` üzerinden fırlıyor ve **tüm sayfayı boşaltıyordu**
- **Ufuk çözümleme**: `domain/model/horizon.ts` → `resolveHorizon`. `Math.max(0, indexOf(x))`
  kalıbı, listede olmayan ufukta sessizce ilk ufka düşüyordu; artık en yakınına düşer ve
  tam eşleşme olup olmadığını bildirir. Katkı kartı ve işlem bölgeleri seçili ufku izler
- **Tazeleme**: `useMarketData` 10 dakikada bir ve sekme yeniden görünür olduğunda
  (5 dakikadan uzun gizli kaldıysa) yeniden çeker; üst üste binen çağrılar engellenir
- **Grafik** (`features/chart/`): viewBox ölçülen piksel kutusuyla birebir (ResizeObserver,
  saran div üzerinde — `<svg>` için ResizeObserver tetiklenmiyor), ölçek tam 1. Sürükle-kaydır,
  iki parmakla ve tekerlekle yakınlaştırma, dokun-sabitle ipucu, ok tuşlarıyla gezinme,
  `<title>/<desc>` + `aria-describedby` ile destek-direnç açıklamasına bağlı
- **Grafik kartı acemi okuyucuya göre sadeleştirildi**: 16 kontrol → 7 (ne kadar geçmiş /
  kaç gün sonrası), 1200px → 1028px. Destek ve direnç artık ince çizgi değil **etiketli
  bölge** (`sr-zone`, fiyatın ±%0,35'i) ve grafiğin altında sade dille anlatılıyor.
  Kaldırılanlar: işlem bölgeleri katmanı (kendi bölümünde duruyor), momentum eşiği,
  zoom düğmeleri, dört efsane anahtarı, günlük tahmin tablosu (karne bölümü bunu
  çok daha geniş örneklemle yapıyor). Modelin geçmiş beklentisi tek bir anahtarla,
  varsayılan kapalı
- **Yazı tipi bilinçli sistem yığını; web font yüklenmez.** Önceden `Inter` bildiriliyor
  ama hiçbir yerde yüklenmiyordu (ölçüldü: `document.fonts.size = 0`). Sonuç, Inter'in
  kurulu olduğu makinede bir yüz, Android ve Windows'ta başka bir yüzdü — marka yazı tipi
  kullanıcıların çoğuna hiç ulaşmıyordu (trafiğin %76'sı mobil, çoğu Android). Sistem
  yığını seçildi çünkü sitenin birinci sorunu yük ve Inter marka karakteri katmayan bir
  varsayılan; maliyeti ödeyip özgünlük kazanılmıyordu. Karakter istenirse doğru yer gövde
  değil, **başlıklar için ayrı bir display yüz**. Sıra platformun kendi arayüz yüzünü
  önceler ve hepsi Türkçe diyakritikleri karşılar. Doğrulandı: sıfır font ağ isteği,
  375 ve 780 px'te HTML kırpılması 0, gövde taşması 0
- **İki tema var, varsayılan aydınlık.** Palet `styles/_tokens.scss` içinde **74 token** (14 Eylül sayımı)
  olarak tanımlı; aydınlık palet `:root`'ta, koyu palet `:root[data-theme="dark"]`'ta ve
  ikisi birebir aynı anahtarları taşır. Sistem tercihine göre otomatik geçiş **yok** —
  varsayılanın aydınlık olması ürün kararı. Seçim `localStorage['oaa-theme']`'de saklanır;
  `index.html` içindeki satır içi betik damgayı **ilk boyamadan önce** basar (React'e
  bırakılırsa koyu tema seçen kullanıcı bir kare aydınlık ekran görüyor)
- **SCSS'te sabit renk yok.** 324 kullanım token'a çevrildi; `_tokens.scss` dışında hiçbir
  dosyada hex kalmadı. Alfalı renkler `-rgb` üçlüsü üzerinden kullanılır
  (`rgb(var(--surface-rgb) / .67)`) — böylece yarı saydam katmanlar özgün alfasını korur
- **Renk geçişi (`transition:color` / `border-color`) kullanılmıyor.** Özel değişkene bağlı
  renk geçişi tema değişiminde hesaplanan değeri **bir tema geriden** bırakıyor (Chrome;
  ziynet fiyatı ve tahmin kartı kenarlığında ölçüldü). `.theme-switching` sınıfı geçişi
  bastırıyor ama sınıf kalkınca hata geri geliyordu; çözüm renk geçişini kaldırmak oldu.
  Ziynet tik parlaması zaten `@keyframes` ile yapılıyor
- **Yükleme göstergesi projeye özgü** (`components/Spinner.tsx` + `styles/_spinner.scss`):
  uygulama ikonundaki altın sikke aşağıdan yukarı **doluyor**, üstünde ikonun analiz oku
  çiziliyor, kenarında dönen yay var. Boyutlar `xs 12 / sm 16 / md 22 / lg 44`; 16 pikselin
  altında ok çamura döndüğü için gizlenir. Gradyan ve kırpma yolu kimlikleri `useId` ile
  üretilir — sabit id'ler aynı sayfadaki ikinci spinner'ı dolgusuz bırakıyordu
- **Spinner en az bir dolum boyunca ekranda kalır** (`lib/hold.ts` + `app/useMinVisible.ts`).
  Veri 80 ms'de gelince gösterge tek karede görünüp kayboluyor, dolum hiç okunmuyordu.
  Asgari süre 1150 ms — `spinner-fill` döngüsünün sikkenin dolduğu anı. Karar mantığı saf
  ve test edilir (`hold.test.ts`, 8 test); kanca yalnız ince bir sarmalayıcı.
  Ölçüldü: tamponsuz tek kare → tamponla ~1 sn.
  **Tuzak:** `nextHold` değişiklik yokken **aynı nesneyi** döndürmeli. Yeni nesne dönmek,
  durumu effect içinde güncelleyen kancada sonsuz render döngüsü yaratıyor
  (React #185, "Maximum update depth exceeded"); grafik ilk yüklemede bu yüzden patladı.
  `hold.test.ts` bunu nesne kimliğiyle doğrular
- **Spinner nerede dönüyor** (14 Eylül sayımı, sekmeli düzen sonrası daraldı): rota
  yüklenirken `App` yedeği, TL getirisi ve işlem bölgeleri. Panel başlığı spinner kullanmaz;
  boş değeri "—" ve `DataTimestamp` durumuyla ("Veri bekleniyor / Canlı / Gecikmeli veri")
  anlatır. Model servisi çevrimdışıysa `terminal-status` satırı durumu yazar
- **Kontrast ölçülüyor.** Her iki temada tüm görünür metinler WCAG AA'ya göre denetlendi
  (anasayfa 418, rehber 132, kurumsal 59 öge): sıfır hata. Aydınlık temada `--text-dim`,
  `--gold`, `--teal`, `--blue` bu denetim sonucu koyulaştırıldı
- **`.skip-link` özgüllük hatası düzeltildi**: `.site-nav a` rengi eziyordu, atlama bağlantısı
  altın zemin üzerinde okunmuyordu (koyu temada kontrast 1,13)
- **Bölüm sırası DOM sırasıdır.** `_panel-shell.scss` içinde App.tsx monolitinden kalma
  `.content > .chart-block { order:2 }` / `.cards { order:3 }` gibi kurallar vardı; `.content`
  grid olduğu için bunlar DOM sırasını eziyor, **grafik ve tahmin kartları "Ayrıntılar"ın
  altına düşüyordu**. Kurallar kaldırıldı — sıra artık yalnız `DashboardPage`'ten gelir.
  Sıra değişikliği doğrulanırken DOM sırası yetmez, ekrandaki dikey konum ölçülmelidir
- **Parametre formu kaldırıldı.** Sol kenar çubuğu (19 girdinin elle düzenlendiği form) ve
  "Parametreleri göster" düğmesi silindi; girdiler artık `/v1/features/latest`'ten geldiği
  için elle değiştirme anlamını yitirmişti. Yerleşim tek sütun (`.layout{display:block}`),
  `wideChart` durumu ve `resetFields` de kalktı
- **Grafikte mum görünümü var** (`domain/chart/candles.ts` + `ForecastChart`).
  **Veri kısıtı:** fiyat kaynağı (xaus.com) yalnız tarih, kapanış, gün içi yüksek ve
  düşük veriyor — **açılış yok** (uçtan doğrulandı: alanlar `d, c, h, l`). Bu yüzden
  gövde "açılış → kapanış" değil **önceki kapanış → kapanış**, yani günün net hareketi;
  fitil ise gerçek gün içi aralık. Her sayı ölçülmüş veridir, farklı olan gövdenin
  tanımıdır ve grafiğin altında düz dille yazılıdır
- **Mum modu ayrıntıları**: `Görünüm: Çizgi / Mum` anahtarı, varsayılan çizgi (acemi
  okuyucu için sade). Fitiller `computeDomain`'in çekirdek kümesine katılır, yoksa
  kırpılırlardı. Mum genişliği gün başına pikselden türer, 1–14 px arası kırpılı
  (1 yılda 2,55 px, 1 ayda 12,5 px — ölçüldü). `candles` boşken (servis erişilemez)
  mum düğmesi kapalı ve grafik çizgiye düşer; aksi hâlde grafik bomboş kalıyordu.
  İpucu kartı mum modunda **gün içi aralık** satırı ekler ve altındaki karşılaştırma
  satırlarını 21 px kaydırır
- **Mobilde tek parmak seçim yapar, kaydırmaz.** Önceden tek parmak grafiği kaydırıyordu
  ve bir günün değerini görmek için **tam o güne dokunmak** gerekiyordu; 90 mumun 250
  piksele sığdığı ekranda gün başına ~3 piksel düşüyor, bu pratikte imkânsızdı. Artık
  parmağı gezdirmek imleci gün gün taşır ve ipucu açık kalır. Kaydırma ve yakınlaştırma
  **iki parmağa** taşındı (orta noktanın kayması kaydırma, açıklığın değişmesi zoom)
- **Yakınlaştırılmışken kaydırmanın üç yolu var**: iki parmakla sürükleme; tek parmakla
  çizim alanının kenarına (34 px) gitmek — orada grafik kendiliğinden kayar; ve gün
  gezinme çubuğunun okları (`focusPoint` seçim pencereden çıkınca kaydırır)
- **Gün gezinme çubuğu** (`.day-stepper`): imleç sabitlendiğinde grafiğin altında
  `‹ tarih › Kapat` olarak çıkar, dokunmatik hedefleri 34 px. Sürükleme kabaca yaklaştırır,
  oklar tam güne oturtur; klavye okları da aynı `step`'i kullanır.
  **Tuzak:** çubuk SVG'nin dışında olduğu için "dışarı dokunma sabitlemeyi bozar" kuralı
  düğmelere basınca ipucunu kapatıyordu; hareket kancasına `keepRef` (chart-wrap) eklendi
- **Canlı fiyat grafikte kendi çizgisiyle işaretli.** Önce yalnız 5 piksellik bir nokta
  vardı (aydınlık temada `--teal` koyu yeşil) ve mum modunda çizgi gizlendiği için anlık
  fiyat hiç okunmuyordu. Artık: plot boyunca **kesikli yatay çizgi** (2 px, 7-5 desen,
  `--teal-fill`), sol ucunda **CANLI** etiketi, noktada atan hale (`now-pulse`, `scale`
  ile — CSS'te SVG `r` her tarayıcıda canlandırılamıyor) ve efsanede kendi anahtarı.
  Destek çizgileri de yeşil olduğu için ayrım **kesikli desen + etiket + kalınlık**la
  yapılır; CANLI etiketi çizginin **altına** yazılır, S/R etiketleri üstte durur
- **Destek/direnç tek kaynaktan gelir.** Grafik ve pivot kartı aynı `buildLadder` çıktısını
  kullanır; grafikte yedi seviye de kendi adıyla çizilir (S1–S3, P, R1–R3) ve S1/R1 belirgin,
  S3/R3 soluk gösterilir. Önceden grafik `domain/supportResistance.ts` ile fiyatın fiilen
  döndüğü noktaları kümeliyordu; iki bölüm farklı sayı gösterip kafa karıştırıyordu
  (grafik DESTEK $4.529 ↔ pivot P $4.525 gibi). O modül kaldırıldı. Pivot dönemi/yöntemi
  Ayrıntılar'daki karttan seçilir, grafik anında onu izler; varsayılan **haftalık + Fibonacci**.
  Seviyeler `computeDomain`'in **kırpılabilir** kümesinde: S3/R3 fiyattan %10 uzakta
  olabildiği için çekirdek kümeye konsa fiyat çizgisi düz bir hat olurdu (ölçüm: geçmiş
  çizgisi yüksekliğin %64'ünü kullanıyor)
- **Pivot dönemi takvimle belirlenir** (`domain/pivots.ts`). `lastCompletePeriod` koşulsuzca
  sondan bir önceki grubu alıyordu: cuma kapanışı gelmiş olsa bile içinde bulunulan hafta
  "devam ediyor" sayılıyor, seviyeler bir hafta bayat kalıyordu. 22 Ağustos cumartesi kart
  10–14 Ağustos haftasını kullanıyor, altın o günden beri %5 yükseldiği için **R3 dahil tüm
  seviyeler fiyatın altında** kalıyordu. Artık hafta cumartesiden, ay da bittiğinde
  tamamlanmış sayılır; `computePivots(candles, today)` ile test edilebilir
- **Dikey ölçek** (`domain/chart/scale.ts`): belirsizlik bandı çekirdek serileri ezmesin diye
  pay sınırıyla dahil edilir (çekirdek en az %50), taşan uç kırpılır
- Panel yerleşimi **sekmeli çalışma alanı** (bkz. "Sekmeli çalışma alanı" bölümü); eski
  "ana görünüm + Ayrıntılar akordiyonu" düzeni yok
- **Vade her yerde `horizonDays`'e bağlı.** Tahmin kartları, grafik, parametre katkısı,
  işlem bölgeleri ve TL getirisi aynı ufku gösterir. TL kartı 3/6/9 **ay** sunuyor ve
  30 günlük tahmini `days/30` kadar üstel olarak uzatıyordu (9 ayda bant ±%32); artık
  yalnız modelin ölçüldüğü 7/14/30 gün. Finansman maliyeti aylık girilir, gün sayısına
  göre bileşik ölçeklenir; taksitli kredi (annüite) formülü kaldırıldı — tek dönemde
  taksit yok. Getiri pozitif değilse başa baş oran **yoktur** (eskiden `%0,00` yazıyordu)
- **İsabet karnesi Ayrıntılar sekmesinde** ve servisten gelir (`/v1/learning/metrics` →
  `services/api/metrics.ts`). Kapalıyken en iyi vadenin isabetini özet olarak gösterir;
  açıldığında vade başına üç sayı: ortalama yanılma, yönü bilme, basit kurala üstünlük.
  Tarayıcı artefaktından üretiliyordu; artefakt nötr yedeğe dönünce (`fallback: true`)
  koşul hiç sağlanmadı ve bölüm **hiçbir dağıtımda görünmedi**. Şimdi her ufuk için
  katman dışı MAE, yön, naif kurala göre beceri ve gün sayısı listelenir
- **Ziynet kartı kaynağın güvenilir alanları üzerine kuruludur** (`domain/ziynet.ts`).
  Harem `dusuk` alanını çeyrek/yarım/tam altında ₺5–₺20 gibi imkânsız değerlerle,
  `kapanis`i ise bayat veriyor; bunlar doğrulanınca (`domain/quotes.ts`) kart neredeyse
  boş kalıyordu. Kart artık her üründe **her zaman** var olan üç şeyden konuşuyor:
  alış, satış ve ürünün saf altın içeriği (`ZIYNET_SPECS`: gram × milyem). Bunlardan
  **ham altın değeri** (canlı ons × USD/TL ÷ 31,1035 × saf gram) ve **işçilik + satıcı
  payı** hesaplanır — ölçülen değerler gram %0,1, ziynet ürünleri %1–2. Gün aralığı ve
  günlük yüzde yalnız kaynağın verisi doğrulanırsa ek bilgi olarak görünür

### Ufuk ağırlıkları

`/v1/predict` her ufuk için `weight` ve `confident` döner. Ağırlığı 0,2'nin altındaki ufukta
ağın katkısı neredeyse tamamen kısılmıştır; çıktı "sıfıra yakın tahmin" değil **"görüş yok"**
olarak sunulmalıdır. Bugünkü örnek: 7g %0,61 (ağırlık 0,92) · 14g %0,06 (**0,13**) · 30g %0,72
(0,64) — ufuklar arası eğri bu yüzden monoton değil.

### Donmuş girdiler tahmine katılmaz

`services/freshness.py` — bir makro girdi son **15 işlem gününde hiç değişmediyse**
tahmin anında eğitim ortalamasına çekilir (ölçekli uzayda sıfırlanır) ve yanıtta
`neutralized_features` olarak bildirilir. Karar sunucuda verilir; istemciye
bırakılsa çağıran atlayıp eski davranışa dönebilirdi.

**Neden:** `core_cpi_yoy` aylık yayımlandığı için 2026-08-03'ten beri sabitti
(20 işlem günü). Buna rağmen 30 günlük tahminin +%3,54'ünün **+3,02 puanını**
tek başına taşıyordu ve değeri 2,15, eğitim penceresinin **mutlak minimumu** —
model hiç görmediği bölgede ekstrapolasyon yapıyordu. Nötrleme sonrası aynı
girdiyle 30 günlük tahmin **+%3,58 -> +%0,70**.

Eşik ölçümle seçildi: 2026-08-31'de diğer makro girdilerin en uzun sabit kalma
süresi 4 gün, `core_cpi_yoy` 20 gün. 15 ikisini ayırır, normal yayın
gecikmelerini yakalamaz.

**Girdiyi eğitimden çıkarmak denendi ve geri alındı:** 18 girdiyle yeniden
eğitim ölçülen beceriyi yarıya indirdi (30g +%26,3 -> +%11,8; 14g tamamen
devre dışı) ve yönü **hiç değiştirmedi** (+%3,58 -> +%3,70) — ağ aynı rejimi
`vix_level` ve `yield_curve` üzerinden yeniden öğrendi. Nötrleme modeli
değiştirmez, yalnız bilgi taşımayan girdiye dayanmamasını sağlar.

**Ödünleşim:** servis edilen tahmin, karnede ölçülen tahminden farklılaşır;
İsabet Karnesi nötrlemesiz modeli ölçer. Arayüz hangi göstergenin hesaba
katılmadığını katkı kartında yazar.

### Parametre katkısı hakkında

`domain/model/impacts.ts` ve backend'in `feature_effects`'i **ablation** yapar: girdiyi kendi
eğitim ortalamasına çekip çıktı farkını ölçer. Bu bir **model duyarlılığı** ölçüsüdür,
nedensellik ya da "parametre ağırlığı" değildir — ağ doğrusal olmadığı için satırlar toplanmaz.

Kart ("Model Bu Tahmini Neden Verdi?") sade dille konuşur: etkiler **dolar** cinsinden,
*yukarı itenler* / *aşağı çekenler* olarak ayrılmış, her satırda göstergenin ne işe yaradığı
ve bugün sıra dışı olup olmadığı yazılı. Etiketler `content/parameters.ts` → `IMPACT_LABELS`
içinde ve **19 girdinin tamamını** kapsar; eskiden 14'lük bir liste vardı ve en büyük etki
(60 günlük zirveden düşüş) kartta hiç görünmüyordu. Dolar karşılığı 1$'ın altında kalan
satırlar listelenmez ama toplamlara dahildir.

## Gün içi momentum ve kırılım gücü

`backend/market-service/app/services/momentum_service.py` (saf modül, I/O yok) +
`frontend/src/features/momentum/MomentumSection.tsx`. Soru "fiyat çıkıyor mu iniyor mu"
değil: **mevcut hareket ilk seviyeyi kırmaya yetiyor mu.**

Girdi Yahoo'nun 5 günlük / 5 dakikalık mumları (`/v1/market/xau/intraday`), seviye
merdiveni ise **günlük OHLC** serisinden kurulur.

- **Sabit eşik yok.** Her gösterge o seansın mum getirisi standart sapması biriminde
  işaretli bir sayıya çevrilir; aynı 10 dolarlık hareket sakin seansta güçlü,
  çalkantılı seansta zayıf okunur. Kümeleme toleransı ve "seviye test ediliyor"
  marjı da aynı sigmadan türer
- Bileşen ağırlıkları eşik değil **editoryal tercih**: hız 0,25 · sürüklenme 0,20 ·
  ivme 0,20 · hacim 0,15 · RSI 0,10 · MACD 0,10. Eksik bileşenin ağırlığı kalanlara
  dağıtılır; hacim yoksa bu yanıtta `has_volume: false` olarak bildirilir
- **Güç** = sinyalin büyüklüğü × göstergelerin hemfikirliği, lojistikle 0-100'e
  sıkıştırılmış. **Yön** ayrı bir sorudur ve iki koşul ister: `|t| >= 1` **ve**
  fiyatın kendisinin rastgele yürüyüşten sapması; sağlanmazsa `NEUTRAL`
- **Sapma iki zaman ölçeğinden baskın olana bakar**: son bir saatlik *hız* ya da
  seans açılışından beri biriken *sürüklenme*. Önce yalnız hıza bakılıyordu ve gün
  boyu süren yavaş trendler görünmüyordu — ölçüldü (2026-09-01): son 1 saat
  z = −0,83 iken seansın tamamı −96 $ ve z = −1,65, bölüm "yön yok" diyordu.
  Sürüklenme n ile birikirken gürültü yalnız √n ile büyüdüğü için uzun pencere
  aynı eşikte daha güçlü bir testtir; **duyarlılık eşik gevşetilerek değil, tahmin
  edici güçlendirilerek** artırıldı. Aynı düzeltmeden sonra canlı veri
  `NEUTRAL · 6` yerine `DOWN · 60` verdi. Seansta bir pencereden az mum varsa
  sürüklenme hiç katılmaz
- **Kırılım gücü** iki şeyin geometrik ortalaması: seviyeye *ulaşmak* (beklenen
  hareket ÷ uzaklık, **1'de doyurulur**) ve onu kırmaya yetecek momentum

### Vadeli akış susunca spot izleyen yedek (2026-09-07)

Ölçüldü: ABD İşçi Bayramı'nda vadeli 5 dk akışın son mumu cuma 20:55 UTC'de kaldı, 58 saat
boyunca yeni mum gelmedi (piyasa pazar gecesi açılmış, günlük kayıt 4.436–4.481 aralığında
işlem gösteriyordu); momentum kartı cuma seansında dondu ve "Yönsüz" dedi. Son dört seansın
5 dakikalık tekrarı algoritmanın çalıştığını gösterdi: 1.004 adımın %41'inde yön var, yönlü
koşular 30–120 dk, doğrudan yukarı↔aşağı zıplama 1. Yani sorun kaynaktı.

`market_data_service.xau_intraday` artık: birincil (Yahoo GC=F) erişilemez **ya da son mumu
60 dakikadan eskiyse** spot izleyen yedek seriye (Yahoo PAXG-USD, 7/24) bakar ve yalnız daha
taze mum taşıyorsa onu kullanır; kaynak harmanlanmaz, pencerenin tamamı tek kaynaktan gelir.
Yanıt `source`, `fallback`, `fallback_reason` (`primary_stale` / `primary_unavailable`),
`primary_as_of`, `primary_age_minutes`, `stale` taşır; `/xau/momentum` bunları `feed` bloğu
olarak ekler (eski gövde değişmedi). Yedek de yoksa birincil `stale: true` ile döner; ikisi de
yoksa birincilin hatası yükselir. Hafta sonu da aynı kural işler: cuma 21:00 UTC'den bir saat
sonra kart spot izleyen serinin hafta sonu hareketini okur. Seviye farkı (~%1) sonucu
değiştirmez, momentum oransaldır. Arayüz `feed.fallback`/`stale` için not yazar
(`content/momentum.feedNote`: "Vadeli fiyat akışı 58 saattir mum vermiyor; bu okuma spot
izleyen bir seriden hesaplandı"). Yön kapısı (1σ) değişmedi; alternatifler ölçüldü
(0,75σ %52, 0,5σ %63 yönlü adım) ama uygulanmadı. Testler `tests/test_intraday_fallback.py` (9).

### Ölçümle düzeltilen üç tasarım hatası

1. **Gücü t istatistiğine bağlamak.** Bileşenler birlikte sıfıra çöktüğünde t yüksek
   kalıyor ve çalkantılı seans sakin seanstan güçlü okunuyordu (72 > 63). Büyüklük ×
   tutarlılığa geçince 3 < 51 oldu
2. **Yalnız t'ye bakıp yön vermek.** Sürüklenmesiz seride küçük ama tutarlı bileşenler
   t'yi 1'in üstüne çıkarıp sahte yön üretiyordu (hız 0,00 iken "UP"). `|hız| >= 1`
   ikinci kapı olarak eklendi
3. **Ham ulaşma oranı.** Fiyat seviyeye 0,2 sigma yakınken oran 88'e fırlıyor ve her şey
   `STRONG` çıkıyordu. Oran 1'de doyuruldu; seviyenin dibinde olmak onu kırmak değildir
4. **Yönü tek pencereye bağlamak.** Yalnız son bir saate bakılıyordu; gün boyu süren
   trend görünmüyordu (yukarıdaki −96 $ örneği). Seans sürüklenmesi hem bileşen hem
   yön kapısı olarak eklendi. Sahte yön üreten senaryolar korundu: sürüklenmesiz seri
   ve aynı sürüklenmenin çalkantılı hâli hâlâ `NEUTRAL`; güç sıralaması
   zayıf 48 < orta 77 < güçlü 93

### Seviye merdiveni üç çerçeveden gelir

İlk sürümde merdiven gün içi akışın **önceki seansından** türetiliyordu ve iki ayrı
kusur veriyordu (2026-09-01'de ölçüldü):

- Akışın önceki seansı **kırpık** geliyor: türetilen aralık 32,14 $, günlük mumun
  gerçek aralığı 56,0 $. Seviyeler olduğu gibi yanlıştı (S2 4413,47 yerine 4380,30)
- Fiyat merdivenin ucuna gelince bölüm **susuyordu**. Oysa bir sonraki anlamlı seviye
  vardı: haftalık S2 4314,50 ve 14 Ağustos salınım dibi 4315,00

Artık pivotlar **günlük mumdan** hesaplanır ve üç çerçeve tek merdivende birleşir:
günlük pivotlar, **haftalık** pivotlar (hafta cumartesi girince tamamlanmış sayılır —
pivot kartıyla aynı kural) ve son 40 günün **salınım tepe/dipleri** (iki komşusunu aşan
fraktal). Birbirine tolerans kadar yakın seviyeler tek seviyede toplanır ve kaç kaynağın
oraya işaret ettiği `sources` ile bildirilir — yukarıdaki 4314,75 iki kaynak taşır,
yani teyitlidir. Devam eden günün mumu merdivene **girmez**.

### Üzerinde durulan seviye hedef değildir

Kullanıcı bildirdi: gösterilen seviye çoktan kırılmıştı. Fiyat bir seviyenin gürültü
kadar yakınındaysa o seviye "kırılacak" değil **test ediliyor** demektir. Bu yüzden
`support`/`resistance`/`breakout` bu marjın içindeki seviyeleri **atlar** ve hedef bir
sonraki gerçek seviye olur; temas edilen seviye ayrıca `touching` alanında döner ve
arayüzde ayrı bir not olarak yazılır.

### Arayüz

- Bölüm "Ayrıntılar" içinde `Collapsible`; panel özelliği `altin-momentum-gucu`,
  çapa `feature-momentum`. `altin-destek-direnc` rehberi (başlığı zaten "Destek, Direnç
  ve Momentum") buraya bağlanır
- **Momentum grafiğe çizilmez** (denendi, kalabalıklaştı, geri alındı). 5 Eylül'den beri özet,
  Genel bakış sekmesinin sağ rayında `MomentumSummary` (güç ölçeği + yön + eğilim + `DataTimestamp`,
  15 dk sonra "gecikmeli", yedek akış notu); tam bölüm Teknik analiz sekmesinde. Yön rengi:
  yukarı yeşil, aşağı kırmızı, yönsüz nötr. Eski `.snapshot-card.momentum-card` yok
- **Seviyeler tek kaynaktan: panelin pivot merdiveni.** Hem özet kart hem Ayrıntılar'daki
  momentum bölümü `pivotLadder`'ı ve kartların fiyatını kullanır; momentum servisi yalnız
  **yön, güç, trend ve seansın beklenen hareketini** sağlar. Önce ikisi servisin kendi
  merdivenini gösteriyordu ve aynı ekranda iki farklı "ilk direnç" çıkıyordu
  (ölçüldü: kart $4.398 ↔ momentum hedefi $4.436)
- **Hedef yönden çıkar**: yukarı yönlüyse *ilk direnç*, aşağı yönlüyse *ilk destek*;
  `NEUTRAL` iken hedef verilmez — yön belirsizken "şu seviyeyi kırar" demek uydurma olur.
  Seçim ve hesap `domain/momentum/breakPotential.ts` içinde, iki bileşen de oradan okur
- **Hesap oransaldır.** Momentum gün içi vadeliden (Yahoo `GC=F`), kartlar spottan (Harem)
  besleniyor; aradaki ~%1 seviye farkı ancak oranda sadeleşir. Testle sabit: fiyat
  çerçevesi %0,95 ötelenince skor 10 ondalığa kadar değişmiyor. Formül servisinkiyle
  aynı — doyurulmuş ulaşma × güç, geometrik ortalama
- Servisin `support`/`resistance`/`touching`/`breakout`/`ladder` alanları API'de duruyor
  ama **arayüz onları kullanmaz**; istemci (`services/api/momentum.ts`) yalnız momentum
  büyüklüklerini çevirir
- Etiket sözlüğü tek kaynakta: `content/momentum.ts` (`DIRECTION`, `TREND`, `BREAK`,
  `BREAK_SHORT`); hem momentum bölümü hem özet kart oradan okur
- Yanıt `services/api/momentum.ts` → `parseMomentum` ile doğrulanır; bozuk şema `null`
  döner ve bölüm hiç görünmez. Kullanılmayan seviye alanları bozuk gelse bölüm yine ayakta

## Altı aylık trend görünümü (2026-12-25, commit edilmedi)

Bu bölüm aşağıdaki "Trend grafiği kartı" bölümünü geçersiz kılar: beş periyotlu regresyon kartı kalktı
(`features/trend/ranges.ts`, `domain/chart/aggregate.ts` silindi). Kart artık son altı takvim ayının günlük
mumlarını, bir analistin videoda sırayla baktığı beş işaretle okur (kullanıcı isteği). Çapa `feature-trend` ve
panel sayfası `altin-trend-grafigi` aynı; panel metni yeni karta göre yeniden yazıldı.

- **Neden değişti (aynı gün ölçüldü):** eski kart R²'yi "trendi yakından izliyor" diye anlatıyordu (aylıkta R² %88,
  fiyat trendin %21 altında); haftalık seri zirveden %35 düşmüşken başlık "Yükseliş eğilimi" idi; devam eden dönem
  tam gözlem sayılıyordu (3 aylıkta konum −1,57σ, son nokta çıkınca −0,29σ)
- **Hesap `domain/chart/outlook.ts` (saf, 10 test), beş işaret, her biri −1 / 0 / +1 oy:** tepe ve dip dizisi,
  fiyat ↔ 50 günlük ortalama, fiyat ↔ 200 günlük ortalama, 50 ↔ 200 sırası, altı aylık regresyon doğrusunun yönü.
  Toplam ≥ 4 güçlü yükseliş, 2–3 yükseliş, −1…1 kararsız, simetriği düşüş (`verdictOf`)
- **Tepe ve dipler zikzakla** (`findSwings`): fiyat son uçtan eşik kadar ters yöne gidince uç teyit edilir. Eşik
  dönemin ortalama günlük gerçek aralığının üç katı, en az %3 (bugün %7,1). Son uç teyitsizdir (`pending`, grafikte
  içi boş) ve yalnız diziyi **uzatıyorsa** sayılır: önceki dibin üstündeki teyitsiz dip "yükselen dip" değildir
- **Kapalı piyasa mumu atılır** (`cleanCandles`): kaynak tatilde önceki kapanışı tekrar eden aralıksız satır veriyor
  (25 Aralık: aralık 1,11 $). Yalnız bu kartta; diğer tüketiciler ham seriyi kullanmaya devam ediyor
- **Geri alım (Fibonacci):** pencerenin en uç tepesi ile dibi arasındaki ana hareket; %23,6 / 38,2 / 50 / 61,8.
  **İzlenen iki seviye** son tepe ve son dip (pivot kartının seviyeleriyle aynı değildir, kart ve panel metni
  farkı yazar). Kanal eski `trendLine`'dan gelir; kart σ yerine doğruya **yüzde uzaklığı** yazar, R² gösterilmez
- **Bu kuralların isabeti ölçülmedi**; kart ve panel metni bunu yazar. Kanal sinyali yeniden ölçüldü (250 günlük
  regresyon, 30 işlem günü): koşulsuz +%2,29, 1σ altında +%1,36, 32 bağımsız pencere; panel metnindeki sayılar bu
- Canlı veriyle (24 Aralık kapanışı, 130 gün): güçlü düşüş, beş işaretin beşi aşağı; tepe 4.755 $ (25 Ağu), dip
  3.430 $ (25 Kas), geri alım %16; bozacak seviye 3.846 $, sürdürecek 3.570 $. Geçmiş tarihlerde sınandı:
  Mart 2026 ve Ekim 2025 güçlü yükseliş, Haziran 2026 kararsız
- Ölçüldü (1024 ve 375 px): taşma 0, kırpılan öge 0, konsolda yeni hata yok. **Açık:** dar ekranda geri alım
  etiketi tepe işaretiyle çakışabiliyor (bugün %38,2 ↔ son T); koyu tema ve ön render'ın JavaScript'siz hâli
  gözle kontrol edilmedi; `ons-altin-yil-sonu-tahmini` rehberi bu kartı hâlâ "uzun vadenin ne yaptığı" diye bağlıyor

## Trend grafiği kartı

`frontend/src/features/trend/` — tahmin grafiğinin yanına ikinci bir kart. Sorusu farklı:
tahmin grafiği modelin **beklentisini**, bu kart geçmişin **genel yönünü** gösterir.

- Yeni uç yok: panelin zaten çektiği günlük OHLC serisi seçilen aralığa toplanır
  (`domain/chart/aggregate.ts`). Kova anahtarları takvimle uyumlu — hafta pazartesiye
  çekilir, çeyrek ve yarıyıl takvim sınırlarından
- Aralıklar `features/trend/ranges.ts` içinde: **Günlük** (90 mum, varsayılan) ·
  Haftalık (104) · Aylık (60) · 3 Aylık (24) · 6 Aylık (12). Günlük mum, diğerleri çizgi
- Trend çizgisi noktaları birleştirmez: **log fiyat üzerinde en küçük kareler**
  (`domain/chart/trend.ts`). Log uzayında sabit yüzde büyüme düz bir doğrudur, o yüzden
  eğim "dönem başına yüzde kaç" olarak okunur ve serinin başı ile sonu eşit ağırlık taşır
- Kart beş sayı verir: yön, eğim (dönem başına), **gerçekleşen** değişim, kanaldaki
  konum ve uyum (r²)
- **Regresyon kanalı**: artıkların ±1σ ve ±2σ bandı. Sigma log uzayında hesaplandığı
  için bant fiyat ekseninde **çarpımsal** açılır — %8'lik sapma yüksek fiyatta daha çok
  dolar eder ve bant öyle görünmelidir. Kanal yönle renklendirilmez; bir iddia değil,
  trend etrafındaki tipik sapmadır ve r²'yi görünür kılar
- **Kanalın dışına çıkmak dönüş sinyali sayılmaz.** Denendi ve ölçüldü: 250 günlük
  regresyona göre fiyat trendin 1σ altındayken sonraki 30 günün ortalama getirisi
  +%1,81, koşulsuz ortalama ise +%3,12 — yani sapma *aleyhte* çıktı. Üstelik elde
  üst üste binmeyen yalnız **33 adet** 30 günlük pencere var; bu farklar o örneklemde
  gürültüdür. Kanal bu yüzden yalnız betimleyici olarak sunulur, sinyal olarak değil
- Tasarım dili paylaşılan sınıflardan gelir (`chart-block`, `chart-head`, `segmented`,
  `chart-wrap`, `market-snapshot`); ölçüldü: kabuk, başlık, özet kartı, eksen yazısı,
  ızgara ve pasif düğme hesaplanan değerleri mevcut kartla birebir aynı

### Ölçümle düzeltilen iki şey

1. **Yön eşiği adım başına eğime bakıyordu.** Kova uzunluğu değişince anlamı kayıyordu:
   günlük mumda %0,1/gün yılda %28 (çok kaba), 6 aylık kovada hiçbir şey (çok ince).
   Ölçüldü: 90 günde **−%6,37** olan gerçek seri "Yatay" görünüyordu. Karar artık
   **dönem boyu toplam değişimden** verilir (eşik %1), her kovada aynı anlamı taşır
2. **Kartta trend çizgisinin uçları yazıyordu.** 60 aylık seride ham değişim %148,14 iken
   trend uçları %202,91 — okuyucu bunu fiyat değişimi sanardı. Kart artık **gerçekleşen**
   değişimi gösterir; trendin kendi uçları grafikte zaten çizili

Sabit seride kayan nokta yüzünden `syy` sıfır yerine ~1e-31 çıkıyor ve r² **1 yerine 0**
oluyordu; log uzayında 1e-10'un altındaki yayılım düz kabul edilerek düzeltildi
(`trend.test.ts` bunu doğrular). Toplam 42 test.

### SEO tarafı

Kartın panel karşılığı `altin-trend-grafigi` ve **içerik taşıdığı için** sitemap'e girer
(kural: `sections` yoksa `noindex`). Ön render'da 783 özgün kelime, render sonrası
`PanelIntro` aynı metni gösterir — ikisi tutarlı. `ons-altin-yil-sonu-tahmini` rehberi
buraya bağlandı: o makale uzun vadeli tahminin neden verilmediğini anlatıyor, bu kart
ise uzun vadenin fiilen ne yaptığını gösteriyor.

Panel sayfasında `h1` (panel başlığı) ile kartın `h2`'si aynı metni taşır ama aralarında
~4.100 piksel var; okuyucu ikisini birlikte görmez, ikincisi canlı aracın etiketi olarak
çalışır.

## Makale verisi ana pakette değil

`seo-articles.json` 313,6 KB ham / 84,4 KB gzip ve tamamı giriş paketine giriyordu —
anasayfaya gelen herkes 37 makalenin **tam metnini** indiriyordu. Oysa anasayfa, rehber
dizini, footer ve gezinme yalnız başlık ve özet gösteriyor.

- `scripts/build-article-index.mjs` gövdesiz bir indeks üretir (**15,8 KB ham / 4,5 KB
  gzip**) → `src/data/articles-index.json`. Dosya **depoya işlenir** ki `vite dev` ön adım
  gerektirmesin; `build` betikleri onu her seferinde yeniden üretir
- `content/articles.ts` yalnız indeksi statik içe aktarır. Gövde iki yoldan gelir:
  **(1) organik iniş** — ön render edilen sayfa gövdeyi `<script type="application/json"
  id="makale-verisi">` olarak taşır ve `useState` başlangıç değeri olarak **eşzamanlı**
  okunur; **(2) uygulama içi gezinme** — tam veri bir kez tembel yüklenir
- Ölçülen sonuç: giriş paketi **219 → 140,3 KB gzip (−%36)**; makale gövdeleri ayrı
  `seo-articles-*.js` chunk'ına taşındı

**Gömme neden şart:** React hidrasyonda ön render edilen metni atar. Veri gelene kadar
yükleniyor gösterilseydi organik inişte içerik bir an kaybolurdu — sayfanın tek işi
okunmak olduğu için bu kabul edilemezdi. Ölçüldü: 6 saniye boyunca 250 ms aralıkla
örneklendi, bölüm sayısı **10'da sabit kaldı**, yükleniyor durumu hiç görünmedi ve
makale chunk'ı **hiç istenmedi**. Gömülü veri sayfaya 3,3 KB gzip ekliyor, ek istek yok.

`</script>` enjeksiyonuna karşı `<` karakteri `\u003c` olarak kaçırılır.

**Ayrışma riski ve testi:** indeks üretilmiş ama işlenmiş bir dosya; kaynak değişip
yeniden üretilmezse ikisi ayrışır. `content/articles.test.ts` bunu yakalar: aynı kimlikler
aynı sırada, özet alanları birebir, indekste gövde alanı yok, indeks kaynağın onda
birinden küçük. Bu testlerin koşması için `vite.config.ts` içindeki vitest `include`
listesine `src/content/**` eklendi.

**Yolda görülen:** panelde bazı iç bağlantılar react-router `<Link>` değil düz `<a href>`
(`ZiynetSection` gibi). Bunlar tam sayfa yeniden yüklemesi yapıyor; çalışıyor ama SPA
gezinmesinden yavaş.

## Rota bazlı kod bölme (2026-09-04)

Makale verisini ayırdıktan sonra giriş paketi hâlâ 145 KB gzip'ti ve rehber
sayfasına organik gelen okuyucu panelin tamamını (grafik, socket.io, 12 bölüm)
indiriyordu. Sayfa türleri artık `app/App.tsx` içinde `React.lazy` ile ayrı parça:
`pages/DashboardRoute.tsx` (sağlayıcı + panel, socket.io burada), `ArticlePage`,
`GuideHubPage`, `PanelHubPage`, `SitePageView`.

| sayfa | önce | sonra (4 Eylül) | 14 Eylül |
|---|---|---|---|
| rehber makalesi | 145 KB | **~99 KB** (giriş 96 + makale 1,3 + footer 1,1) | giriş 96 + makale 1,3 |
| panel / anasayfa | 145 KB | 144 KB (giriş 96 + panel 48) | 152 KB (giriş 96 + panel 56; CSS 24) |

Giriş paketindeki 96 KB React 19 + react-router + ortak kabuk (SiteNav, LegalModal,
makale indeksi); panele ait hiçbir şey kalmadı (imza dizeleriyle doğrulandı).

- **Organik inişte metin kaybolmaz.** Ön render `#root` içinde ve React render'ı
  onu siler; parça gelene kadar `Suspense` yedeği olarak **ön render edilmiş HTML'in
  kendisi** gösterilir (`app/prerender.ts`, modül render'dan önce yakalar). Yalnız
  iniş yolunda ve tek sefer: uygulama içi gezinmede başka sayfanın metni yedek
  olarak görünmesin diye sınır çözülünce `prerenderConsumed` çağrılır.
  Ölçüldü: 4 sn boyunca 250 ms'de bir örneklendi, kelime sayısı 1380–1399, h1 sabit,
  spinner hiç görünmedi
- **Ek gidiş-dönüş yok.** `vite.config.ts` manifest üretir; `generate-seo-pages.mjs`
  her ön render edilmiş sayfaya kendi rota parçasının `modulepreload` bağlantısını
  basar (giriş paketinin zaten yüklediği ortak parçalar atlanır). Manifestte parça
  yoksa build **hata verir**, sessizce preload'suz kalmaz
- Doğrulandı: makale sayfası yalnız `index + ArticlePage + SiteFooter` istiyor,
  panel parçası hiç inmiyor; anasayfa `DashboardRoute` alıyor, makale parçasını
  almıyor; uygulama içi gezinme ve geri tuşu çalışıyor, konsol hatası yok

## SEO

- 38 rehber makalesi (`data/seo-articles.json`; 24 Aralık'ta işlem saatleri eklendi), 12 panel özelliği (`data/panel-features.json`),
  4 kurumsal sayfa (`data/site-pages.json`: hakkımızda, yazar, iletişim, gizlilik)
- `scripts/generate-seo-pages.mjs` build sonrası: 37 rehber + `/rehber` dizini + 5 dizine açık panel
  sayfası + `/panel` dizini + 4 kurumsal sayfa + ön render edilmiş anasayfa + `/yorum` kabuğu (içerik
  SSI ile, bkz. yorum servisi bölümü) + **50 URL'lik sitemap**
- **Güven sayfaları (E-E-A-T).** YMYL kategorisinde Google'ın aradığı sinyaller sitede hiç
  yoktu. Dört sayfa `SitePageView` şablonuyla render edilir, ön render edilir ve her ön
  render edilmiş footer'dan (`LEGAL` sabiti) linklenir. Article şemasının `author`'ı artık
  `/yazar`'a bakar. `SitePageView` başlığa site adını bir kez ekler — `useDocumentMeta`
  zaten ekliyordu, iki kez markalanıyordu
- **Makale derinliği.** 30 makalenin **tamamı** ~210 kelimeden 1101–1468 kelimeye çıkarıldı;
  her biri 7-8 bölüm ve 8 SSS taşır, hepsinde bir tablo, 25'inde ayrıca liste var.
  Ortalama 1218 kelime / 631 benzersiz kelime, şablon payı %21. Makaleler modelin
  **kendi ölçülmüş sayılarını** kaynak olarak kullanır (MAE, yön, beceri, ağırlık) —
  rakiplerin kopyalayamayacağı tek içerik bu
- **Makaleler arası tekrar yok.** Aynı SSS sorusu birden fazla makalede geçince sayfalar
  aynı snippet için birbiriyle yarışıyordu; 8 soru ve 10 bölüm başlığı ayrıştırıldı.
  30 tablo başlığının hepsi benzersiz
- **Makale şemasında tablo ve liste var** (`SeoTable`, `SeoList` — `content/types.ts`).
  Sayısal içerik düz paragrafta kayboluyordu. Tablo `.article-table-wrap` içinde ve
  `overflow-x:auto`; mobilde tablo kendi içinde kayar, sayfa taşmaz (ölçüldü: 375 px
  ekranda gövde taşması 0, 336 px'lik tablo 293 px'lik saran divde)
- **Ön render ile React işaretlemesi ayrışmıştı.** `generate-seo-pages.mjs` tabloyu saran
  div ve sınıflar olmadan basıyordu: ön render edilen tablo hem stilsiz kalıyor hem de
  yatay taşma koruması taşımıyordu. Google'ın gördüğü HTML bu olduğu için üretici
  `ArticlePage` ile birebir eşitlendi (`article-table-wrap`, `article-table`, `article-list`)

### 2026-09-01'de eklenen sekiz makale

Anahtar kelime araştırması sonucu iki boşluk kapatıldı; ikisi de yeni kategori:

- **Gram Altın ve Kur** (4 makale) — site ons/USD ekseninde kuruluydu, Türkçe arama talebi
  gram/TL ekseninde. Makaleler gram hareketini **ons katkısı** ve **kur katkısı** olarak
  ayırır. Kritik sınır: model yalnız XAU/USD tahmin eder, **USD/TRY tahmini yok**; bu yüzden
  gram tarafında fiyat hedefi değil senaryo tablosu verilir
- **Hesaplama ve İşçilik** (4 makale) — bilezik ve ziynet işçilik hesabı. Panelin canlı
  ölçtüğü değerlere dayanır (gram %0,1, ziynet %1–2) ve `ZIYNET_SPECS` milyem tablosunu
  kullanır; rakiplerin statik örnek hesaplarından ayrıştığı yer burası

Kalite kapıları makineyle denetlendi: 854–1211 kelime, 7–8 bölüm, 8 SSS, 6 madde, özet
130–160 karakter, her makalede tablo. Site genelinde **SSS soruları, bölüm başlıkları
ve tablo başlıklarının tamamı benzersiz** — aynı snippet için yarışan sayfa yok.

### Search Console ölçümü planı düzeltti (2026-09-01)

İlk plan SERP kompozisyonuna dayanıyordu ve sıralaması **yanlış çıktı**. Mülkün ilk
verisi (13–29 Ağustos, 16 gün, 44 tıklama, 1.161 gösterim, 132 sorgu) şunu gösterdi:

| tema | tıklama | gösterim | ort. konum |
|---|---|---|---|
| destek-direnç / teknik | **19** | 153 | 13,5 |
| yorum / analiz talebi | 3 | 124 | 25,0 |
| çeyrek / gram çevrimi | 0 | 113 | **80,9** |
| FED / faiz | 0 | 60 | 24,4 |
| **gram altın / kur** | 0 | **0** | — |

- Planın 1. kümesi (gram/kur) **hiç gösterim almadı**; 5. kümesi (teknik) sorgu bazlı
  tıklamaların **%73'ünü** getirdi. 132 sorgunun tamamı ons eksenli — Google siteyi
  "ons altın teknik analiz" olarak sınıflandırmış
- Çeyrek/gram çevrimi alanında site **80. sırada**; alan kuyumcu ve hesap makinesi
  siteleriyle doymuş. Bu küme donduruldu
- `ons-altin-yorum` makalesi bu ölçümden çıktı: `ons altın yorum` sorgusu 60 gösterim
  ve **konum 11,5** ile ilk sayfanın hemen altında, sıfır tıklamayla duruyordu ve sitede
  "yorum" kelimesini hedefleyen tek bir sayfa yoktu
- Trafiğin **%76'sı mobil**, mobil TO masaüstünün iki katı (%4,21 / %2,48)

### İndeksleme durumu (Coverage raporu, 28 Ağustos 2026)

Sitenin **48 URL'sinin 31'i dizinde, 17'si değil** ve sayı **22 Ağustos'tan beri sabit** —
indeksleme yayla yapmış. Dizine eklenmeyenlerin dökümü:

| sebep | sayfa |
|---|---|
| Bulunamadı (404) | 1 |
| Keşfedildi, henüz taranmadı | 10 |
| Tarandı, dizine eklenmedi | 6 |

- **404'ün kaynağı bulundu:** `paxg-usdt-nedir`. PAXG kaynağı projeden çıkarılırken makale
  de silinmiş ama URL Google'ın hafızasında kalmıştı. `frontend/nginx.conf` içine konu
  olarak en yakın sayfaya **301** eklendi (`fiziki-altin-mi-dijital-altin-mi`); 404
  bırakmak birikmiş sinyali çöpe atardı. Kural `location =` ile yazıldı, tam eşleşme
  `^~ /rehber/` kuralından önce değerlendirilir
- "Keşfedildi ama taranmadı" 10 sayfa, yeni sitelerde tarama bütçesinin dar olmasından
  gelir; "tarandı ama eklenmedi" 6 sayfa ise kalite/benzerlik sinyalidir
- **Sonuç:** 48 URL'nin %35'i dizinde değilken sayfa eklemek, hareket etmeyen bir kuyruğa
  eklemek demek

### Dizine eklenmeyenlerin tamamı panel sayfaları (drilldown, 28 Ağustos)

URL dökümü çekildiğinde tek bir örüntü çıktı: **16 sayfanın 11'i `/panel/*`** ve o tarihte
sitede **12 panel URL'i vardı (hub + 10 slug + hub'ın kendisi)** — yani panel bölümünün
**tamamı** dizin dışı. Kalan 5: `/hakkimizda`, `/iletisim` ve üç rehber
(`bir-ons-altin-kac-gram`, `gram-altin-fiyati-nasil-belirlenir`, `merkez-bankalari-altin-alimi`).

**Sebebi ölçüldü — ince ve şablon içerik:**

| | panel sayfası | rehber sayfası |
|---|---|---|
| gövde metni | ~350 kelime | ~1.300–1.500 kelime |
| metin satırı | 47 | — |
| **başka panelle ortak satır** | **42** | — |
| **sayfaya özgü kelime** | **121** | 1.478 |

Yani her panel sayfasının **%89'u diğer on paneille birebir aynı**; özgün kısmı başlık,
özet ve tek bir giriş paragrafından ibaret. Google dördünü tarayıp indekslememiş,
yedisini taramaya bile değer görmemiş. Bu, "Tarandı - dizine eklenmedi" durumunun
ders kitabı tanımı.

**Üç gram sayfası tek sayfada birleştirildi.** `bir-ons-altin-kac-gram` ve
`gram-altin-fiyati-nasil-belirlenir` aynı konuyu (formül, ayar/milyem, kuyumcu farkı)
üçüncü kez anlatıyordu; Google dizinde yalnız `ons-gram-altin-hesaplama`'yı tutmuştu.
Başka yerde olmayan içerik — troy ons ile normal ons ayrımı ve külçe ölçüleri — hayatta
kalan sayfaya bir bölüm olarak taşındı, kümenin en çok aranan sorusu (`1 ons altın kaç
gram?`) SSS'ye eklendi ve iki URL `nginx.conf` içinde **301** ile oraya yönlendirildi.
`ZiynetSection` içindeki iç link de doğrudan hedefe çevrildi; iç bağlantının
yönlendirmeden geçmesi gereksiz.

### Asıl sebep ince içerik değil, yinelenen içerikti

Ön render'a metin eklemek işe yaramazdı. `app/App.tsx` içinde `/panel/:slug`
**`<Dashboard focus={slug}/>`** render eder; yani React hidrasyonunda ön render edilen
metin tamamen atılır ve 11 URL de aynı panoyu gösterir. Deneyle ölçüldü
(`/panel/altin-tl-getirisi`, JS sonrası): `.seo-prerender` **yok**, h1
**"Canlı Ons Altın Tahmin ve Senaryo Analiz Paneli"** — yani panelin değil panonun
başlığı. Anasayfa `/` aynı panonun kanonik hâli ve dizinde; Google birini seçip
kalanını elemiş.

**Çözüm — `PanelIntro`:** panel özelliği isteğe bağlı `sections` taşır. Taşıyorsa
`DashboardPage` panonun **üstüne** o panele ait blok basar (kendi `h1`'i, özeti,
bölümleri) ve `PanelHeader` başlığını `h2`'ye indirir — sayfada tek `h1` kalır.
Aynı bölümler ön render'da da basılır, böylece ön render ile render **aynı** şeyi
gösterir. Taşımıyorsa sayfa `noindex,follow` alır ve `scripts/site-routes.mjs`
onu sitemap'e koymaz. Yani **dizine girmenin koşulu içerik taşımaktır**; ayrı bir
bayrak yok, unutulamaz.

- İçerik yazılan paneller ölçümün kazanan dediği kümeden: `altin-pivot-seviyeleri`,
  `altin-momentum-gucu`, `ons-altin-tahmini`, `altin-teknik-gostergeler` ve
  `altin-trend-grafigi`
- Ön render'daki özgün kelime **121 → 594-786**; sitemap 57 → **50 URL**, panel 12 → 4
- `routes.test.ts` değişti: sitemap artık uygulama rotalarının **alt kümesi**.
  Ters yön hâlâ hata (sitemap'te olup rotada olmayan yol 404 verir) ve ayrı bir test
  sitemap'teki panel listesinin tam olarak `sections` taşıyanlar olduğunu doğrular
- **Ölçüm tuzağı:** `.panel-intro` kendisi bir `<section>`. `intro.querySelector('section p')`
  ata birleştiricisi yüzünden lede'yi yakalıyor; bölüm paragrafını ölçmek için
  `:scope > section p` gerekir. İlk ölçümde punto yanlış okundu
- Atlama bağlantısı metnin **başında**: okuyucu panoyu kullanmaya geliyor, 1500 piksel
  metin kaydırmak zorunda kalmasın
- `enflasyon-fed-altin` **yerinde yeniden yazıldı** (id ve URL korundu, birikmiş konum
  kaybolmasın diye). Sorguların tamamı "nasıl etkiler" kalıbında geliyordu; başlık ve
  anahtar kelime o dile çevrildi. Asıl boşluk **tutanaklardı**: `fed tutanakları altını
  nasıl etkiler` sorgusu konum **9,8**'de duruyordu ama sayfada tutanaklar hiç geçmiyordu.
  Sayfa artık FED döngüsünü dört ayrı olay olarak ele alıyor (beklenti · karar metni ·
  basın toplantısı · tutanaklar). Komşu makalelerle iş bölümü: onlar **mekanizmayı**
  (reel faiz, dolar endeksi, enflasyon), bu sayfa **olayı** anlatır
- **Uyarı:** 8 yeni gram/işçilik makalesi bu ölçümden sonra yayımlandı, indekslenmediler.
  Veri onların potansiyelini yanlışlamaz; ölçüm 3–4 hafta sonra tekrarlanmalı
- Çözümleyici repoda: `tools/gsc_analiz.py`. GSC dışa aktarımını (ZIP ya da CSV) okuyup
  sorguları yukarıdaki temalara göre gruplar, fırsat ve eşleşmeyen sorguları listeler.
  Bağımlılığı yok; `python3 tools/gsc_analiz.py --self-test` ile 15 sınaması var
- **İki tuzak sınamayla sabitlendi:** GSC Türkçe dışa aktarımı konum sütununu `Pozisyon`
  adıyla verir (`Ortalama konum` değil) ve yerel ayara göre sayı biçimi değişir —
  `1.240` binlik ayraçtır, `8,4` ondalıktır. İlk sürüm `1.240`'ı 1,24 okuyordu ve
  1.240 gösterimlik bir sorgu **1 gösterim** görünüyordu
- Zamanlanmış hatırlatıcı: `~/.claude/scheduled-tasks/onsaltinanaliz-gsc-olcum/`,
  28 Eylül 2026'da bir kez çalışır ve ölçümü yukarıdaki temelle karşılaştırır
- Meta açıklamaları 130–160 karakter aralığında (bazıları 75 karakterdi)
- **Her rehber, canlı karşılığı olan panel bölümüne bağlanır.** `seo-articles.json` içindeki
  `panel` alanı hedef slug'ı verir; hem `ArticlePage` hem `generate-seo-pages.mjs` bir CTA
  basar. Ön render edilen sürümde bulunması şart — Google'ın indekslediği ve JavaScript
  çalışmadan görülen HTML o. Öncesinde makalelerden panele **tek bir link bile yoktu**
- nginx `absolute_redirect off` + `/panel` ve `/rehber` için ayrı `location =` blokları
  (protokol düşüren 301 sorunu bu yüzden çözüldü)
- `/panel/<slug>` ile gelindiğinde ilgili bölüm açılır, yerleşim durulunca tek yumuşak
  kaydırma yapılır ve kısa süre vurgulanır (`useFeatureFocus`)
- **Başlık kartının üç yuvası seçilebilir** (2026-09-07): USD/TRY sabit; kalan üç yuva
  `features/dashboard/tickerOptions.ts` listesinden seçilir — "Canlı piyasa" grubu Harem ziynet
  ürünleri (`services/realtime/harem.ZIYNET`, satış fiyatı + milyem notu), "Makro" grubu
  `/v1/features/latest` girdilerinden altı tanesi (dolar endeksi, reel faiz, VIX, petrol, getiri
  eğrisi, çekirdek TÜFE). Yuva `dt` içinde yerel `<select>` (24 px dokunma hedefi, 12 px punto,
  sağda CSS ok); aynı gösterge iki yuvada olamaz, seçilince **yer değiştirir** (`applySlot`).
  Seçim `localStorage['oaa-ticker-slots']`'ta, bozuk/eksik kayıt varsayılanla tamamlanır
  (`normalizeSlots`); varsayılan kartın eski sabit hâli. Saf modül test edildi (`tickerOptions.test.ts`,
  4 test) — bunun için `vite.config.ts` vitest `include` listesine `src/features/**` eklendi.
  Ölçüldü: 1280 ve 375 px'te taşma 0, mobilde 2×2 ızgara, select 117 px ve kırpılmıyor; seçim
  yenilemede korunuyor
- **Mobilde sekmeler alt gezinme çubuğu** (2026-09-07; teknik analiz taşıması geri alındıktan
  sonra yeniden uygulandı): 640 px altında `.workspace-tabs` `position:fixed; bottom:0` (güvenli alan
  payı), her sekmede üstte ikon (`components/ui/TabIcon.tsx`: pano karoları, mumlar, ağ düğümleri,
  sikkeler, dallanan yol; satır içi SVG, `currentColor`) ve altta **kısa ad** (`VIEWS` dördüncü
  sütun: Özet / Teknik / Model / Piyasalar / Senaryolar — 5 sekmeye 73 px düşüyor, "Genel bakış"
  sığmıyordu); erişilebilir ad `aria-label` ile tam ad. Seçili sekme altın renk + ikon arkasında
  `--gold-bg-strong` hap; zemin `--surface`, `--line-strong` üst çizgi ve gölge, altbilgiyle
  karışmasın diye. `.terminal-app` alt dolgusu 84 px. Ölçüldü (375 px): çubuk 65 px, sekme 56 px,
  hiçbir kısa ad kırpılmıyor, iki temada da okunur. **Tuzak:** `.tab-label` bloğu ile onu gizleyen
  kural aynı özgüllükteydi ve iki etiket alt alta basıldı; gizleme `.tab-label.tab-label-full`
  (0,3,0) ile, masaüstündeki geri açma da aynı özgüllükle yazılır, yoksa masaüstünde yalnız
  numara kalıyor. 640 px'ten itibaren eski hâli (başlık altında yapışkan, `top:60px`, ikonsuz,
  numara + tam ad).
  `useFeatureFocus` kaydırma payını çubuğun **ölçülen** konumundan seçer (altta 72, üstte 132 px).
  Ölçüldü (375 px): çubuk 57 px, sayfa sonunda da 755–812'de sabit, altbilgi 736'da bitiyor yani
  görünür, `/panel/altin-pivot-seviyeleri` bölümü 72 px'e oturuyor; 1280 px'te `sticky`, `top:60px`,
  taşma 0

### Panel sayfalarına iç bağlantı (2026-12-24, Search Console ölçümü)

Ölçüm (23 Eylül–22 Aralık): 37 tıklama, günde ~42 gösterim (Ağustos: 83), ortalama konum ~40
(Ağustos ~18), dış bağlantı **0**; 38 sayfa dizinde, 19 değil. Panel sayfalarının hiçbiri gösterim
almadı. Tarama dökümü (3–21 Aralık, 100 HTML isteği): 27'si üç **noindex** panel sayfasına gitti.
Canlı 50 sayfanın ön render'ı sayıldı: `/panel` dizinine **0** sayfadan bağlantı vardı, pivot 3,
momentum 4, teknik göstergeler 6; noindex `ziynet-altin-fiyatlari` 17. React tarafında panel
bağlantıları yalnız menü **açıkken** DOM'da, yani Google'ın işlediği sayfada hiç yoktu.

- `content/panel.ts` → `INDEXED_PANEL_FEATURES` (`sections` taşıyanlar) ve `shortPanelTitle`
  (başlığın iki noktadan önceki kısmı). `SiteFooter` "Canlı analizler" sütunu bunları ve `/panel`'i
  basar; üreticideki `PANEL_NAV` aynı listeyi **her** ön render edilmiş altbilgiye koyar
- Ön render'da anasayfa listesi ve panel sayfalarının "diğer bölümler" listesi yalnız dizine açık
  panelleri gösterir (önceden ilk 5 panel, çoğu noindex). Rehberlerin kendi panel CTA'sı değişmedi
- Altbilgi ızgarası dört bağlantı sütunu: 375 px 2×2, 600 px 3 sütun, 760 px 4 sütun (tanıtım bloğu
  üstte tam satır), 1020 px'ten itibaren tanıtım + 4. Ölçüldü (375/620/800/1280): taşma 0, kırpılan
  bağlantı 0
- Sonuç (dist sayımı): `/panel` ve beş dizine açık panel **56** sayfadan bağlantı alıyor; noindex
  paneller 2–11
- `hafta-sonu-altin-fiyati` 1 Aralık'ta "tarandı, dizine eklenmedi"ye düştü; canlı test temiz
  (200, kaynaklar tam, konsol boş), teknik sebep bulunamadı

### Eşikteki sayfaların başlıkları sorgulara göre yazıldı (2026-12-24)

Sayfa bazlı sorgu dökümü (son 3 ay) konum 8–12'de duran ama tıklanmayan sayfaları gösterdi; başlık
etiketi (`seoTitle`), açıklama (`summary`) ve `updated` değişti, URL'ler ve gövde aynı:

- `dolar-endeksi-altin`: "dolar endeksi düşerse altın ne olur" (18 gösterim, konum 7,6) ve "dxy
  yükselirse altın ne olur" (12; 7,8) sıfır tıklama alıyordu, sayfada **DXY kelimesi hiç geçmiyordu**.
  Başlık "Dolar Endeksi (DXY) Düşerse Altın Ne Olur?"; ilk bölüme kısaltma, ilk SSS cevabına ters yön eklendi
- `altin-destek-direnc`: sorgular "seviyeleri / noktaları" diyor; `h1` "Ons Altın Destek ve Direnç
  Seviyeleri" oldu ve `panel` hedefi momentumdan **pivot sayfasına** çevrildi (arayan güncel seviyeyi istiyor)
- `yapay-zeka-altin-tahmini`: "yapay zeka altın tahmini" 54 gösterim, konum 9,6, 0 tıklama. Başlık
  sorgunun yazımıyla ("zeka", şapkasız) ve soruyla: "Yapay Zeka Altın Tahmini Ne Kadar Tutuyor?"
- `bilezik-mi-gram-altin-mi`: "bilezik gramı ile gram altın arasındaki fark" konum 9–11; açıklama o kalıbı taşıyor
- `ons-altin-tahmini` rehberi **değiştirilmedi**: 6 sorgu, her biri 1 gösterim; karar verecek veri yok
  ve `/panel/ons-altin-tahmini` ile aynı başlığa kayma riski var
- Başlık etiketi 57–63 karakter, açıklama 142–146. Etki ölçümü: aynı sorguların tıklama oranı, en erken 3–4 hafta sonra

### "Yorum" sorgularında üç sayfanın iş bölümü (2026-12-24)

Ölçüm (içinde "yorum" geçen sorgular, sayfa kırılımı): 16–31 Ağustos anasayfa 92 gösterim / konum 21,8;
1–14 Eylül anasayfa 40 / 49,3 (**düşüş `/yorum` yayına girmeden önce**); 16 Ekim–22 Aralık anasayfa
45 / 65,0, `/yorum` 27 / 55,8, rehber 23 / 47,8. Üç sayfa aynı sorguda dönüşümlü çıkıyordu; başlıklar
neredeyse aynıydı ("Ons Altın Yorumu" ↔ "Ons Altın Yorumu Bugün") ve `/yorum`'un `h1`'i her üretimde değişen
LLM manşetiydi.

- **`/yorum` günün yorumunun sahibi.** `h1` sabit kalıpta: "Ons Altın Yorumu: 24 Aralık 2026"
  (`commentary_page.page_heading` ↔ `features/commentary/page.commentaryHeading`, ikisi aynı kural);
  LLM manşeti altında `h2` (`.ai-headline`), üst yazı "Yapay zekâ masası · tarih, saat". Başlık etiketi değişmedi
- **Rehber başka sorguya çekildi:** `ons-altin-yorum` başlığı "Ons Altın Yorumu Nasıl Okunur?", açıklamadan
  "bugünkü" çıktı; URL ve gövde aynı, yönlendirme yok
- **Bağlantı metinleri hedefi söylüyor:** menü "Ons Altın Yorumu" (önce "AI Yorumu"), altbilgi ve ön render
  "Bugünkü ons altın yorumu". Pencere düğmesi "AI yorumu" olarak kaldı (kullanıcı kararı, bkz. yorum servisi)
- **Yolda düzeltilen:** `index.html` açıklaması "1, 3 ve 6 aylık tahminler", ön render anasayfa metni
  "1 haftalık, 1 aylık ve 3 aylık" diyordu; model 7/14/30 gün verir. İkisi de düzeltildi
- Dağıtım sırası: `h1` değişikliği iki tarafta; önce commentary-service, sonra web. Yeniden başlatma tam tur
  atmaz (`_seed_from_store`). Menü 770 ve 1024 px'te ölçüldü: taşma 0, satır kırılması 0

### `/karne`: isabet karnesi kendi adresinde (2026-12-24)

Search Console'da siteye bağlantı veren alan adı **0**. Kaynak gösterilebilecek tek özgün veri modelin
ölçülmüş isabeti ve yalnız panelin Model sekmesindeydi, URL'i yoktu. Plan: `docs/seo/dis-baglanti-plani.md`.

- Sayfa `pages/ScorecardPage.tsx` (ayrı parça, rota `/karne`, tür `scorecard`); metin `data/scorecard-page.json`,
  saf yardımcılar `features/scorecard/page.ts` (`karneCells`, `hasView`; 5 test)
- **Tablo iki kaynaktan:** tarayıcıda canlı `/v1/learning/metrics`; ön render ve ilk boyama depodaki
  `data/scorecard-snapshot.json`. Derleme ağa çıkmaz (imaj kurulumu üçüncü bir servise bağlanmasın diye);
  anlık görüntü elle tazelenir: `node scripts/snapshot-scorecard.mjs`. **Model yeniden eğitilince çalıştır**,
  yoksa Google'ın gördüğü tablo eski kalır (sayfa ölçüm tarihini yazar). Hücre kuralı üreticide (`karneCells`)
  ve React'te aynı
- Metinde bugünkü duruma bağlı iki cümle var ("7 günlük vade kapalı", "görüş bildirdiğimiz tek vade 30 gün");
  yeniden eğitim bunu değiştirirse `scorecard-page.json` da güncellenmeli
- Şema WebPage + **Dataset** + BreadcrumbList; sitemap 51 URL, `lastmod` metnin ya da anlık görüntünün en yenisi
- İç bağlantı: her ön render edilmiş altbilgi ("Site bilgileri"), React altbilgisi, paneldeki karne bölümü,
  `yapay-zeka-altin-tahmini` rehberinde `liveCta` kartı; dist sayımı **58** sayfa
- Ölçüldü (375 px): taşma 0; "Ölçülen gün" sütunu 560 px altında gizlenir, aksi hâlde en önemli sütun (Durum)
  kaydırmanın arkasında kalıyordu (tablo 403 px, kutu 327 px). 1280 px'te altı sütun, koyu temada okunur

### Eskiyen örnek sayılar ve yıl başlığı (2026-12-24)

- Altı rehberdeki örnek hesap ons 3.400 $ / kur 41,00 üzerinden yazılmıştı (gram 4.482 TL); canlı değerler ~3.650 $ / ~51,6.
  Örnek **ons 3.600 $ / kur 51,00 → gram 5.903 TL** oldu (22 ayar 5.407, çeyrek 9.463, yarım 18.925, tam 37.850, Ata 39.019).
  Sayılar altı makalede aynı zincirden gelir; biri değişirse hepsi değişmeli: `ons-gram-altin-hesaplama`,
  `ceyrek-altin-kac-gram`, `ata-yarim-tam-altin-farki`, `has-altin-milyem-nedir`, `canli-ons-altin-fiyati`, `xauusd-nedir`
- `gram-altin-2026-senaryolari`: başlık, anahtar kelime ve metin **2027**'ye çevrildi, **URL aynı kaldı** (yönlendirme yok).
  Senaryo tablosu 3.800–5.000 $ × 45–60 TL idi ve güncel seviyeyi içermiyordu; artık 3.200–4.400 $ × 50–65 TL
- **Model sayıları canlı karneyle eşitlendi (aynı gün):** 14 rehberde Ağustos artefaktının sayıları duruyordu (7g yön %60–63,
  30g beceri +%26,3 / +%21,3, ağırlık 0,92/0,64/0,13/0,08, bant ±%6,8). Hepsi `xauusd-mlp-20260903T201722Z` karnesine çekildi:
  7g MAE %2,43 · yön yok · ağırlık 0 (kapalı); 14g %3,16 · %62,1 · +%2,1 · 0,14; 30g %4,53 · %70,1 · +%17,0 · 0,37 · bant ±%7,3.
  "Bugün 14 gün görüş yok" cümleleri "7 ve 14 gün" oldu. **Bu sayılar statik metindir**: model yeniden eğitilince
  `scorecard-snapshot.json` ile birlikte bu rehberler de taranmalı (arama deseni: `%70,1`, `%4,53`, `±%7,3`, `0,14`, `+%17,0`)

### Rehberlerde metin içi bağlantı (2026-12-24)

Ölçüm: 37 rehberin hiçbirinde paragraf içinde bağlantı yoktu; her rehber yalnız listelerden, tam 7 sayfadan bağlantı alıyordu.

- **Biçim:** bölüm paragrafında `[görünen metin](/site-içi-yol)`. Ayrıştırıcı tek kaynak: `scripts/inline-links.mjs`
  (`parseInline`, `plainInline`, `inlineLinks`); hem `ArticlePage` (react-router `Link`) hem `generate-seo-pages.mjs`
  (`inlineHtml`) onu kullanır, ön render ile render aynı bağlantıyı taşır. Yalnız `/` ile başlayan yollar bağlantı olur
- **Yalnız bölüm paragraflarında ayrıştırılır.** Özet, giriş, SSS, liste ve tablo düz basılır; oraya yazılan işaretleme ekranda
  köşeli parantez olarak çıkar (SSS ayrıca şemaya girer). `content/inlineLinks.test.ts` (10 test) bunu, hedefin var olan bir rota
  olduğunu, kendine bağlanmamayı, paragraf başına 1 / rehber başına 4 sınırını ve yinelenen hedefi denetler
- **117 bağlantı**, 30 hedef: 25 rehber, beş dizine açık panelin dördü ve `/karne`. Hedef başına en çok 7; en çok alanlar makas,
  işçilik, dolar endeksi (7'şer). Hiç metin içi bağlantı almayanlar: `xauusd-nedir`, `canli-ons-altin-fiyati`,
  `altin-fiyatini-etkileyen-faktorler`, `gram-altin-tahmini`, `altin-mi-dolar-mi`, `altin-alirken-nelere-dikkat`, `/yorum`
  (metinlerde doğal geçen ifade bulunamadı; zorlama cümle yazılmadı)
- Stil `.article-page .standalone-body section > p a`: altın renk + altı çizili, renk geçişi yok. Ölçüldü (375 px): kontrast
  aydınlık 5,34, koyu 8,62; taşma 0; hidrasyondan sonra ham işaretleme yok; tıklama uygulama içi gezinme yapıyor

### `ons-altin-islem-saatleri` rehberi (2026-12-24)

Search Console (son 3 ay): "ons altın piyasası saat kaçta açılıyor" 25 gösterim, "ons altın işlem saatleri" 11 gösterim, konum ~65;
sitede bu soruya ayrılmış sayfa yoktu. 38. rehber, kategori "Temel Kavramlar", panel hedefi `altin-momentum-gucu`; 1.309 kelime,
8 bölüm, 8 SSS, iki tablo. Sitemap 52 URL.

- **Saatler kaynaktan doğrulandı:** vadeli borsanın takvimi New York saatiyle pazar 18:00 → cuma 17:00, her gün 17:00–18:00 ara;
  Londra referans fiyatı 10:30 ve 15:00 (Londra saati). Türkiye saatiyle açılış pazartesi 01:00 (ABD yaz) / 02:00 (kış),
  kapanış cumartesi 00:00 / 01:00. Projenin kendi ölçümüyle tutarlı (cuma 21:00 UTC kapanış, yaz)
- **Komşu rehberlerdeki hata düzeltildi:** `hafta-sonu-altin-fiyati` (paragraf + SSS) ve `canli-ons-altin-fiyati` (seans tablosu)
  "Cuma 23:00 – Pazar 01:00" diyordu; ikisi de yukarıdaki saatlere çekildi, hafta sonu rehberi yeni sayfaya bağlanıyor
- Sayfanın sitemize özgü bölümü: kapalı piyasada panelin ne gösterdiği ("Gecikmeli veri", momentumun yedek seri notu, günlük
  kapanışla çalışan model). Bu davranışlar değişirse o bölüm de güncellenmeli
- **Açık:** tatil takvimi genel anlatıldı (25 Aralık, 1 Ocak, Paskalya öncesi cuma kapalı; diğer ABD tatillerinde kısa seans);
  yıla özgü saatler yazılmadı

### `ons-altin-yil-sonu-tahmini` 2027 banka tahminleri sayfası oldu (2026-12-25, commit edilmedi)

Ölçüm: "ons altın tahmini", "ons altın yıl sonu tahmini", "2027 altın tahmini" sorgularında ilk sayfanın tamamı bankaların 2027
hedeflerini veren haberler; sitede hedeflerin kendisi yoktu. Rehber **yerinde** yeniden yazıldı (URL, kimlik, panel hedefi aynı;
adreste yıl olmadığı için her aralıkta güncellenebilir). Başlık "2027 Altın Tahminleri: Bankalar Ne Diyor, Ne Kadar Tuttu?",
anahtar kelime "2027 altın tahmini"; 8 bölüm, 8 SSS, dört tablo, ~1.320 kelime. Plan ve gerekçe: `docs/seo/2027-tahmin-sayfasi-taslak.md`.

- **Sayfanın ayırt edici bölümü geçen yılın karnesi:** 2026 için yıl ortalaması veren kurumlar tuttu (%0–1), yıl sonu / son çeyrek
  verenler %22–35 yukarıda kaldı; "fiyat değişmez" kuralı %19 saptı. "Gerçekleşen" sütunu **kendi günlük serimizden**
  (25 Aralık: 2026 ortalaması 4.397 $, son çeyrek ortalaması 3.889 $, kapanış 3.637 $, yıl başı 4.330 $, 29 Ocak gün içi zirve
  5.586 $ / kapanış 5.318 $). Bir yıllık değişim: 1.007 başlangıç günü, ortanca %23,7, beşte bir %42,7 üstü (pencereler üst üste biner)
- **Tabloya giriş kuralı:** hedef en az iki ayrı haberde aynı sayıyla geçmeli. Kasım sonu derlemesindeki 14 kurumdan UOB, Helaba,
  LBBW, Standard Chartered (tek kaynak), OCBC ve State Street (iki haber iki sayı) alınmadı; Bank of America, ING, J.P. Morgan ve
  Morgan Stanley Aralık'ta indirmişti, eski sayılar kullanılmadı. Kurumların kendi raporlarına erişilmedi; sayfa bunu yazar
- **Bakım (statik metin, bayatlar):** üç ayda bir tablolar yenilenir. **31 Aralık kapanışından sonra** 2026 gerçekleşen sayıları
  (kapanış, yıl ve son çeyrek ortalaması, sapmalar) kesinleştirilmeli. Her Aralık yıl değişir, eski hedefler "geçen yıl" tablosuna iner
- Sayfa kendi hedefimizi vermez; gram/çeyrek sorusunu `gram-altin-2026-senaryolari`'na, isabeti `/karne`'ye bağlar. Model sayıları
  (%4,53, %70,1, +%17,0, 529 gün) burada da statik
- Ölçüldü (yerel, 375 px): taşma 0, beş sütunlu tablo kendi kutusunda kayar (415/327 px), ham bağlantı işaretlemesi yok

### Kısa açıklamalar uzatıldı (2026-12-24)

Dizine açık 13 sayfanın (rehberler hariç) dokuzunda açıklama 84–124 karakterdi; hepsi 136–160 aralığına çekildi: üç panel
(`altin-pivot-seviyeleri`, `altin-teknik-gostergeler`, `ons-altin-tahmini`), dört kurumsal sayfa, `/panel` ve `/rehber` dizinleri.
`summary` aynı zamanda sayfada görünen giriş cümlesidir. noindex panellere dokunulmadı.

- **Dizin sayfalarında ön render ile React ayrışmıştı:** React açıklaması "31 rehber" diyordu (gerçek 38), iki taraf "beş başlık"
  yazıyordu (gerçek 7). Artık `content/site.ts` → `guidesDescription(n, kategori)` / `panelHubDescription(n)` ve üreticideki aynı
  cümle sayıdan türer; iki dizinin `og:description` ve `twitter:description`'ı da kendi açıklamasını taşır (önce anasayfanınkini)
- **Açık:** `/panel` dizininin başlığı ön render'da "Panel Bölümleri", React'te "Canlı Altın Paneli Özellikleri"
- **Gizlilik sayfası yeniden yazıldı (aynı gün), koddan ve sunucudan doğrulanarak:** erişim kaydı IP, tarayıcı bilgisi ve
  yönlendiren adresi de içerir (eski metin yalnız zaman/yol/kod/süre diyordu); host nginx 14 gün, konteyner günlükleri 3 × 10 MB
  tutar, metin "birkaç hafta" der. `localStorage`'da üç anahtar var (`oaa-theme`, `oaa-ticker-slots`, `oaa-commentary-seen-at`);
  **yeni bir anahtar eklenirse sayfa güncellenmeli**. Canlı fiyat sunucudan gelir, ama panel hâlâ üçüncü taraf sokete bağlanmayı
  dener; metin bunu istisna olarak yazar (soket kodu kaldırılırsa o paragraf da kalkmalı). Sunucu çerez göndermez (dört uçta
  ölçüldü). Hukuki yeterlilik (KVKK aydınlatma metni biçimi) değerlendirilmedi

## Sekmeli çalışma alanı ("terminal" yerleşimi, 2026-09-05; 14 Eylül'de koddan yeniden indekslendi)

`DashboardPage` (137 satır) beş sekmeli bir çalışma alanı: **01 Genel bakış** (tahmin kartları +
grafik; sağda "ray": ilk destek/direnç, `PriceLadder` merdiveni, `MomentumSummary`; altta
`OverviewInsights`) · **02 Teknik analiz** (trend, pivot + momentum, göstergeler) · **03 Model**
(katkı, karne; vade seçici) · **04 Piyasalar** (ziynet, bülten) · **05 Senaryolar** (TL getirisi,
işlem bölgeleri; vade seçici). Altta `terminal-status` satırı (model bağlantısı, yasal uyarı).

- Sekme `?view=` sorgu parametresinde; rol `tablist/tab/tabpanel`, ok tuşları ve Home/End
  çalışır. Panel içeriği **ziyaret edildiğinde** bağlanır (`visited` kümesi), sonra `hidden`
  ile saklanır — bir sekmeye dönmek yeniden yüklemez
- `/panel/:slug` ve `#feature-*` çapaları `ANCHOR_VIEW` ile doğru sekmeye çözülür
  (`feature-pivot` → technical, `feature-karne` → model…); görünmeyen düğüm için kaydırma atlanır
- `Collapsible` bir `AnalysisPresentation` bağlamı okur: çalışma alanında `'section'` değerini
  alır ve **düz bölüm** olarak render olur (akordiyon yok); bağlam dışında eski akordiyon durur
- `PanelHeader` **piyasa özeti**: `h1` "Ons altın" + `XAU / USD`, büyük canlı fiyat (Harem),
  günlük kapanış hareketi, dört yuvalı `dl` (USD/TRY sabit + üç seçilebilir yuva, bkz.
  "Başlık kartının üç yuvası seçilebilir"), `DataTimestamp` ve Yenile. `demoted` ile `h1` → `h2`
- `PanelIntro` (panel sayfalarının anlatısı) çalışma alanının **altında**, `SeoContent`'ten önce;
  ön render sırası aynı değil (bkz. bilinen sorunlar)
- Stil: `_terminal.scss` + `_terminal-tables/-analysis/-charts/-editorial.scss` (**995 satır**,
  14 Eylül) `index.scss`'in **en sonunda** `@use` edilir; eski modüllerin üstüne yazılan bir
  **override katmanı**. Mobile-first; kırılma noktaları 380/420/560/640/900/1024 px.
  `_tokens.scss` 74 token, iki tema aynı anahtarları taşır
- Mobilde sekmeler ikonlu alt gezinme çubuğu (ayrıntı yukarıda, SEO bölümündeki madde)

## Hız sınırı ve dokunma hedefleri (2026-09-03)

- **API hız sınırı konteyner nginx'inde** (`frontend/nginx.conf`), Python bağımlılığı yok.
  `limit_req_zone` / `limit_conn_zone` dosyanın en üstünde — `conf.d/*.conf` `http`
  bağlamına dahil edildiği için geçerli (sunucuda `nginx -t` ile doğrulandı). Yalnız
  `/(market-service|model-service)` proxy bloğuna uygulanır; statik varlıklar sınırsız.
  Değerler: **10 istek/sn, burst 40 nodelay, 20 eşzamanlı bağlantı**, aşımda **429**.
  Cömert seçildi: trafiğin %76'sı mobil ve Türkiye'de mobil kullanıcıların çoğu operatör
  NAT'ı arkasında — tek IP'yi çok kullanıcı paylaşır, dar sınır önce gerçek kullanıcıyı
  keser. Ölçüldü: 6 istekli sayfa açılışı ve 10 statik istek tamamen geçer; 80 istekli
  ardışık selin 31'i 429 alır
- **Konteyner gerçek istemci IP'sini `X-Real-IP`'den okur** (`set_real_ip_from
  172.16.0.0/12` + `real_ip_header X-Real-IP`). İlk dağıtımda ölçüldü: konteyner her
  isteği docker ağ geçidi `172.18.0.1` olarak görüyordu, yani sınır kişi başına değil
  **site geneli** uygulanıyordu. Host nginx zaten `X-Real-IP` gönderiyor ve konteynere
  yalnız o ulaşıyor (`127.0.0.1:8080`); `X-Forwarded-For` değil `X-Real-IP` seçildi
  çünkü tek değer taşır, zincirle sahtelenemez. Doğrulama: A 80 istekte 33 kez 429
  yerken B aynı anda 200 aldı. Canlı: 80 istek 20 paralel → 27 tanesi 429
- **Ardışık curl ile sınır tetiklenmez**: TLS üzerinden istek başına ~0,2 sn, yani
  ~5 istek/sn. Canlıda sınamak için paralel gönder (`xargs -P 20`)
- **Punto tabanı 12 px** (2026-09-04). Mobilde ~1.000 metin düğümünün ~350'si 9–11,5 px
  arasındaydı (eyebrow 9, olasılık bandı 11). SCSS'te 12'nin altındaki 122 `font-size`
  kuralı 12'ye çekildi; grafik SVG metinleri (eksen, seviye etiketi, CANLI) kapsam dışı,
  onlar piksel alanıyla sınırlı. `_base.scss` içinde `small{font-size:12px}` tabanı var:
  tarayıcı varsayılanı `smaller` ile 10 px'e düşüyordu. Ölçüldü: 375 px'de 12 px altı
  **0**, taşma 0, kırpılan metin 0
- **Çıplak `header` seçicisi tuzağı:** `_legacy-responsive.scss` mobilde `header
  { flex-direction:column }` diyordu ve bu, ziynet kart başlığı gibi **her** `header`
  öğesine sızıyordu (başlık ortalanmış sütuna dönüyordu). Kural `.app > header` ile
  sınırlandı. `_base.scss`'teki `header{display:flex…}` de çıplak; kart başlıkları kendi
  düzenini yazdığı için şimdilik zararsız, yeni bir `header` eklerken hatırla
- **Marka görselleri `alt=""` taşır ve bu doğru:** üst menü ve altbilgideki logo
  hemen yanında "Ons Altın Analiz" metniyle duruyor, bağlantının kendisi adlandırılmış.
  Alt metin eklemek ekran okuyucuya adı iki kez okuturdu; "alt'sız görsel" sayımı boş
  alt'ı eksik saymıştı
- **Dokunma hedefleri WCAG 2.2 SC 2.5.8 (AA, 24×24) uyumlu.** 375 px'de 123 kontrolün
  **18'i** 24 px'in altındaydı; neredeyse tamamı footer bağlantıları (11 px punto,
  17 px yükseklik) ve "Yasal uyarının tamamı" düğmesi (113×18). Punto korundu,
  yükseklik `min-height:24px` + `inline-flex` ile verildi; negatif yatay marj
  metni sütun hizasında tutar (ölçüldü: metin solu = başlık solu). Satır ritmi
  değişmedi: masaüstünde `gap` 9→2, mobilde 11→4, ikisinde de eski toplam
  (26 / 28 px). **Sonuç 18 → 0**, gövde taşması 0

## Yorum servisi (commentary-service, 2026-09-14)

Bağımsız `altin-analiz-masasi` projesinden taşındı; platform kalıplarına (config/database/
controllers/services, `run.py` profilleri, gateway öneki, compose sağlık ve sınırlar) uyar.
Ayrıntı: `backend/commentary-service/README.md`.

- **İstek başına üretim yok.** `commentary_job_service` 5 dakikada bir canlı fiyata bakar
  (PAXG spot vekili, yoksa GC=F); `regeneration_policy.should_regenerate` saf fonksiyondur:
  fiyat son üretimden **%0,5** oynadıysa **ve** en az **60 dk** geçtiyse üret; **240 dk**
  geçtiyse fiyat oynamasa da tazele; ilk üretim ve yönetici `force` her zaman geçer.
  Üretim `asyncio.to_thread` içinde koşar, API bloklanmaz.
- **Beş LLM rolü, sıralı yedek zinciri** (`llm.toml`): teknik ve takvim Groq
  (`openai/gpt-oss-120b`, `reasoning_effort=low`, 8k TPM sınırı), makro / baş analist /
  metin yazarı Gemini (`gemini-3.6-flash`, yedek `3.5-flash-lite`). Sağlayıcı türleri
  `anthropic` (isteğe bağlı SDK) / `openai_compatible` / `mock`. Ölçüm: tam tur ≈ 23 bin
  token, ≈ 3,5 dk, 0 dolar (ücretsiz katman). Claude Code ajan turu 436 bin token idi.
- **Sayılar yalnız betikten gelir.** `snapshot_service` LBMA fiks, Yahoo, FRED, CFTC, fed
  funds vadelisi ve takvimi `DATA_DIR/latest/*.json` paketine yazar; `output_audit`
  metindeki her sayının pakette olmasını (yuvarlama payıyla) ve yasak jargonu (ATR, Fed,
  FOMC, VIX…) denetler; ihlalde tek düzeltme turu, yine ihlalde üretim hata verir ve
  eski sürüm yayında kalır.
- **Türkçe anahtarlar bilinçli:** istem paketleri ve LLM şemaları Türkçe (model Türkçe
  yazar, denetim aynı anahtarları okur); dış sözleşme (`api_models.CommentaryOut`) ve
  tüm tanımlayıcılar İngilizce.
- **Açılış doğrulaması:** `llm.toml` zincirindeki her sağlayıcının anahtarı ortamda yoksa
  servis `RuntimeError` ile **kalkmaz**. Anahtarlar `backend/commentary-service/.env.secrets`
  (git dışı; `run.py` yükler, compose `env_file`). Doğrulama betiği:
  `scripts/check_llm.py [--ping]`.
- **Sürümler diskte:** `DATA_DIR/versions/<UTC damgası>/commentary.json`, `current`
  sembolik bağı atomik değişir (`os.replace`), `KEEP_VERSIONS` (20) ötesi silinir;
  `DATA_DIR/ledger/commentary_runs.csv` her turun token ve süre kaydı. Compose'da
  `gold-commentary:/data` volume'u.
- Sürümler platformla aynı: fastapi 0.141.1, uvicorn 0.52.4, pydantic 2.13.4, numpy 2.5.2,
  httpx 0.28.1, curl_cffi 0.16.1, pytest 9.1.1; ek olarak pandas 3.0.5 (teknik hesaplar).
- **Arayüz entegrasyonu (2026-09-14): sağ altta sabit "AI yorumu" düğmesi + animasyonlu pencere**
  (`features/commentary/CommentaryDock.tsx`, `useCommentary.ts`, `services/api/commentary.ts`,
  `content/commentary.ts`, `styles/_commentary.scss`). Düğme mobilde alt sekme çubuğunun 12 px
  üstünde (`bottom: 65 + 12 px + güvenli alan`), masaüstünde 24/24 px; kıvılcım ikonu, altın ışıltı
  halkası (3 nefes, sonra durur; okunmamış sürümde sürekli + kırmızı rozet). Pencere `?yorum=1`
  sorgusunda (paylaşılabilir, geri tuşu kapatır); mobilde alttan yükselir, 640 px'ten itibaren
  ortada açılır; odak tuzağı, Esc ve arka plan kapatır, kapanınca odak düğmeye döner, gövde
  kaydırması kilitlenir. Metin blokları `--i` sırasıyla 70 ms gecikmeli belirir; `prefers-reduced-motion`
  hepsini kapatır. Kanca 10 dakikada bir ve açılışta tazeler; `404` = "hazırlanıyor" durumu, ağ
  hatasında eldeki yorum kalır. `parseCommentary` şemayı doğrular, `usage`/model adlarını taşımaz;
  `live.source` sözlükle "spot izleyen seri"/"vadeli altın"a çevrilir (üçüncü taraf adı kuralı).
  **Okunmamış yorum (2026-09-15, yalnız tarayıcı):** `features/commentary/unread.ts` saf kural — son
  **görülen yorumun üretim zamanı** `localStorage['oaa-commentary-seen-at']`'ta (cihaz saati değil, saat
  kayması etkilemez); sunucudaki yorumun `generated_at`'i ondan büyükse yeni. İlk ziyarette damga yoktur ve
  rozet **yanar** (kullanıcı kararı: yeni okuyucu yorumun varlığını görsün); ilk okumadan sonra yalnız daha
  yeni üretimler yeni sayılır. **Düğme etiketi değişmez** ("AI yorumu" kalır; kullanıcı kararı — etiket
  değişince düğme tanınmaz oluyordu); yeni durumu **rozet** anlatır: sağ üstte 18 px kırmızı nokta
  (`--red`, 3 px yüzey çerçevesi, `--red-fill` halesi) ve dışarı yayılan `ai-ping` halkası
  (`prefers-reduced-motion`'da halka yok, nokta kalır), altın zemin + ışıltı; erişilebilir ad
  "AI yorumu · Yeni yorum · 12 dk" (hızlı turda "Güncellendi"). Okundu sayılma: pencere 5 sn açık kaldı **ya da** metnin yarısı
  geçildi **ya da** dinleme başladı (`shouldMarkSeen`), bir saniyelik açıp kapama sayılmaz. Yoklama 2 dk'da
  bir ve sekme görünür olunca (`If-None-Match` gönderilir; sunucu ETag vermediği için bugün hep 200, 5,6 KB).
  Sayfa açıkken yeni sürüm gelince düğmenin üstünde 8 sn'lik balon ("Masa yeni bir yorum yazdı · Oku") ve
  `aria-live` duyurusu; `storage` olayıyla diğer sekmelerin rozeti de söner. Ölçüldü (375 px): ilk ziyaret
  ve eski damgada etiket "AI yorumu", rozet 18×18 px düğmenin sağ üst köşesinde, iki temada okunur, taşma 0;
  açılıştan 6 sn sonra damga güncel ve rozet söndü; sahte yeni
  sürümde balon 631 px'te düğmenin üstünde, "Oku" pencereyi açıp balonu kapattı.
  **Dizine açık `/yorum` sayfası (2026-09-15, SEO):** yorum yalnız pencerede ve tarayıcıda olduğu için
  Google'ın gördüğü bir URL'i yoktu; "ons altın yorum" sorgusunda 11,5. sırada duran rehberin son bölümü
  bile "bugünkü görüş bu sayfada değil" diyordu. Metin 1–4 saatte bir değiştiği için derleme anındaki ön
  render işe yaramaz; çözüm **nginx SSI**: `generate-seo-pages.mjs` yalnız kabuğu basar
  (`dist/yorum/index.html`: sabit başlık "Ons Altın Yorumu Bugün", canonical, içerik yolu, ilgili sayfalar,
  yasal altbilgi, `CommentaryPage` parçasına modulepreload) ve iki `<!--# include virtual="/_yorum/…" -->`
  bırakır; `nginx.conf` `location = /yorum` (`ssi on`, `ssi_silent_errors on`) bunları `location ^~ /_yorum/`
  (`internal`, gateway üzerinden `…/latest/page/`, `Accept-Encoding ""` — gzip'li gövde yapıştırılmasın)
  ile her istekte doldurur. Parçalar `app/services/commentary_page.py`: `head` (açıklama = özetin kelime
  sınırında 155 karakteri, og/twitter, `article:modified_time`, Article + BreadcrumbList şeması; yazar
  Organization), `body` (`<article>`: üst yazı "Ons altın yorumu · 15 Eylül 2026, 15:54", `h1` manşet,
  özet, veri kartı `dl.yorum-facts` — yazıldığı fiyat, resmi fiks, saat —, yapay zekâ masası şeffaflık
  paragrafı, bölümler `h2`, sorumluluk notu, panel ve rehber bağlantıları + React'in hidrasyonda eşzamanlı
  okuduğu `#yorum-verisi` JSON'u, `usage`/`durations_seconds` hariç), `lastmod` (W3C tarih; sitemap'teki
  `/yorum` girdisinin `<lastmod>`'u da SSI ile canlı, `location = /sitemap.xml` `ssi_types text/xml application/xml` —
  **tuzak:** nginx `.xml`'i `text/xml` sunar; ilk dağıtımda yalnız `application/xml` yazıldığı için direktif ham
  XML yorumu olarak çıktı ve lastmod boş kaldı, ikinci dağıtımda düzeltildi).
  LLM metni `html.escape` ile, JSON `<` ile kaçırılır. Yorum yokken parçalar yine 200 döner (SSI hata
  metni basmasın) ama `noindex`; başlık kabukta olduğu için servis düşerse sayfa başlıksız kalmaz, yalnız
  açıklamasız. React tarafı `pages/CommentaryPage.tsx` (rota `/yorum`, ayrı parça): `useCommentary(initial)`
  gömülü JSON'la başlar, `standalone-article` kabuğu + pencerenin veri kartı ve Dinle düğmeleri; canlı
  Harem fiyatı yok (panel sağlayıcısı dışında), 5 sn sonra okundu damgası yazılır. Saf yardımcılar
  `features/commentary/page.ts` (`turkishDateTime`, `pageDescription` — sunucuyla aynı kural, 2 test).
  İç bağlantı: menü "AI Yorumu", altbilgi "Bugünkü AI yorumu", her ön render edilmiş altbilgi (37 rehber
  + 12 panel + anasayfa), pencerede "Yorumu tam sayfada oku", `ons-altin-yorum` rehberinin son bölümü
  yeniden yazıldı ("Bugünkü yorum nerede: yapay zekâ masası") + `liveCta` kartı (`SeoArticle.liveCta`,
  ArticlePage ve üretici aynı işaretleme), iki SSS cevabı güncellendi, `updated` 2026-09-15. Sitemap 50 URL,
  `/yorum` `hourly` 0,9. Doğrulandı: sunucuda geçici konteynerde `nginx -t` (compose ağı, SSI modülü var);
  yerelde SSI taklidiyle (`proxy9.py`) 375 px'te taşma 0, hidrasyon sonrası `.seo-prerender` yok, şema
  Article + BreadcrumbList, konsol hatası 0. **Dağıtım sırası: önce commentary-service, sonra web** —
  ters sırada SSI parçaları 404 alır ve sayfa boş kabuk olarak çıkar. Günlük arşiv (`/yorum/2026-09-15`)
  bilinçli olarak yapılmadı: ölçekli içerik riski ve `KEEP_VERSIONS` 20; 4 haftalık Search Console
  ölçümünden sonra değerlendirilecek.
  **Canlı fiyat açılış anınındır, üretim anının değil** (`drift.ts`): kartta "Canlı fiyat" Harem
  kotasyonu (`DataTimestamp` ile), "Yorum yazılırken" servisin `live.price`'ı ve o zamandan beri
  yüzde fark; fark %0,5'i (servisin `TRIGGER_MOVE_PCT`) aşınca "masa bir sonraki kontrolde yeniden
  yazar, metindeki sayılar yazıldığı anın sayılarıdır" notu. Metnin içindeki fiyatlar değiştirilemez,
  LLM çıktısıdır. Üretim sıklığı sabit değil: 5 dk'da bir kontrol, ≥%0,5 hareket **ve** ≥60 dk →
  yeniden yaz; 240 dk dolunca fiyat oynamasa da yaz; yani pratikte 1–4 saatte bir, tur ≈3,5 dk.
  **Anlatıcı sesi sunucuda üretilir** (2026-09-15, `app/services/narration_service.py`): kullanıcı
  cihaz sentezleyicisini "doğal değil, vurgular bozuk" diye reddetti. Metin üretildikten sonra
  **bir kez** Gemini konuşma modeliyle (`TTS_MODEL` gemini-3.1-flash-tts-preview, `TTS_VOICE` Kore,
  anlatıcı yönergesi `STYLE`) seslendirilir; 24 kHz PCM `lameenc` ile 48 kbps mono MP3'e sıkıştırılıp
  sürüm klasörüne `commentary.mp3` + `narration.json` olarak yazılır (ffmpeg imajda yok). Tek istek,
  bölüm zamanları karakter oranıyla **tahmin** (`estimated: true`). Ölçüldü: 2.697 karakter → 201 sn ses,
  1,18 MB, üretim 116 sn; 394 karakterlik örnek 17 sn. Ses metinden bağımsız: TTS düşerse metin yayında
  kalır, hata `job.last_narration_error`'da. `AUTO_NARRATE=false` kapatır; 429/503'te `retry-after`
  ile 3 deneme. Uçlar: `/latest` yanıtına `narration` (ses, süre, bölüm zamanları), `/latest/audio`
  MP3 (`ETag` = sürüm, 1 gün önbellek), ses yoksa 404. Arayüz (`useNarration.ts`) sesi `?v=<sürüm>`
  ile `<audio>` olarak çalar, `timeupdate` ile okunan bölümü vurgular; ses yoksa ya da yüklenemezse
  aynı düğme cihaz sentezleyicisine düşer. Doğrulandı (yerel): MP3 1,2 MB 12 ms'de geldi, cihaz
  sentezleyicisi hiç çalışmadı, vurgu 9. saniyede manşetten özete geçti, duraklat/devam/durdur çalıştı.
  **Kota bütçesi** (2026-09-15, `app/services/budget.py`): sağlayıcı sınırlarına güvenilmez, servis
  kendi sayar. Ölçüldü: Groq gpt-oss-120b 1.000 istek/gün, 8.000 token/dk (yanıt başlıkları);
  Gemini ücretsiz katman sayıları yalnız AI Studio panosunda, önizleme modellerinde dar. Canlıda ilk
  12 saatte 6 metin üretildi (≈12/gün). Ayarlar (`.env.*`): `MAX_TEXT_RUNS_PER_DAY` 12 (metin; aşılınca
  karar "günlük metin sınırı doldu", `force` geçer), `MAX_NARRATIONS_PER_DAY` 8 ve
  `NARRATE_MIN_INTERVAL_MINUTES` 90 (ses), `NARRATE_RETRY_MINUTES` 15 (sesi olmayan yayındaki sürüm her
  kontrolde bu aralıkla yeniden denenir — `retry_narration_if_missing`), `NARRATE_COOLDOWN_MINUTES` 60
  (TTS 429 → `QuotaExhausted` → soğuma), `QUOTA_RESET_TZ` America/Los_Angeles (Gemini günlük sayaç
  Pasifik gece yarısında sıfırlanır; Groq için de tutucu). Sayaçlar defterlerden: metin
  `ledger/commentary_runs.csv`, ses `ledger/narration_runs.csv` (başarısız deneme de sayılır, kota
  harcar). `/v1/commentary/job` → `budget` bloğu (bugünkü sayılar, izin, engel sebebi, soğuma) ve
  `last_narration_skip`. Ses bütçe yüzünden atlanınca metin yine yayınlanır, arayüz cihaz sesine düşer.
  **Sesli okuma, cihaz yedeği** (`features/commentary/speech.ts` + `useSpeech.ts`): tarayıcının `speechSynthesis`'i,
  sunucu yok; pencere başlığında Dinle / Duraklat / Devam et / Durdur, okunan blok `is-speaking` ile
  vurgulanır, pencere kapanınca susar. Metin bölüm bölüm okunur (tek uzun utterance bazı tarayıcılarda
  15 sn'de kesiliyor). Ses seçimi yerel `tr-TR` > uzak `tr-TR` > başka `tr` > tarayıcı varsayılanı
  `lang=tr-TR` ile. Destek yoksa düğme hiç görünmez. Ölçüldü (gömülü tarayıcı, 0 ses kurulu):
  durum makinesi çalışıyor; gerçek ses cihaza bağlı, iOS'ta ilk okuma dokunuşla başlamalı — düğme
  bunu sağlar. `frontend/nginx.conf` proxy deseni
  commentary-service'i kapsar. Ölçüldü (yerel dist + üretimsiz yerel servis): 375 px'te düğme
  683–735, çubuk 747; pencere 788 px, taşma 0, konsol hatası 0; 1280 px'te 691×743 ortada.
- **Kalite ve token turu (2026-09-15, iki aşama):** ölçüm canlı 6 turda tur başı 22,4k giriş / 5k çıkış,
  LLM süresi ortalama 145 sn (temiz turda 38 sn; farkı 429 bekleyişleri, denetim düzeltme turu ve roller arası 4 sn
  sabit duraklar), ardışık sürüm benzerliği %9–17 (aynı piyasa her saat sıfırdan yazılıyordu), teknik ve takvim notu
  eski ajan talimatını ("reports/latest/…md yaz") yankılıyor, baş analistin yön/güven kuralları ile anlatıcının
  bölüm tablosu atılan `## Çıktılar` başlığında kaldığı için modele hiç gitmiyordu; manşette saat, seviye
  cümlesinde yön hatası, "ADX = korku ölçüsü" uydurması görüldü.
  **1. aşama, istem ve denetim:** beş istem çalışma zamanı için yeniden yazıldı (araç/dosya kalıntısı yok, kurallar
  modele giden bölümlerde, anlatıcıya bölüm başına kelime bütçesi + sayısız üslup örneği, manşet/özette saat yasağı,
  tekrar yasağı, seviye-yön kuralı); ortak kurallar tek `NO_TOOLS_NOTE`; teknik role 11 satırlık gösterge sözlüğü
  (`SOZLUK`); yasak terim denetimi tam kelime (`YASAK_RX`, "Dowding"/"FedWatch" takılmaz); kaynak kodları pakete
  girmeden sadeleşir (`plain_source`: PAXG → "spot izleyen seri"); yeni denetim kuralı: metinde sayı varsa canlı
  fiyat da geçmeli; bölüm bütçesinin %70 altı düzeltme turu ister (`budget_problems`).
  **2. aşama, zincir ve plan:** takvim gözcüsü JSON döner (`TAKVIM_SCHEMA`), baş analist kırpılmış teknik not +
  takvim JSON + makro kart okur, anlatıcı 4 başlık alır; sağlayıcıya `json_schema` (400'de `json_object` + istemde
  şema, sağlayıcı başına hatırlanır `_SCHEMA_MODE`); `LLM_PAUSE_SECONDS` 4 → 1; **tur planlayıcı**
  (`run_planner.py`): fiyat dışı girdilerin parmak izi (takvim, faiz, enflasyon, pozisyon, makro seri, ilk 6 başlık)
  değişmediyse ve son tam tur `FULL_RUN_MAX_AGE_MINUTES` (240) içindeyse yalnız anlatıcı yeniden yazar (hızlı tur);
  3+ yeni başlık ya da herhangi bir girdi değişimi tam tur; parmak izi `latest/run_log.json`'da, yeniden başlatmada
  okunur; `/job` → `last_run_plan`. Brif `yazildi_utc` taşır, 20 dk'dan eskiyse anlatıcıya "fiyatlar eski olabilir"
  notu gider. **Aynı girdiyle ölçüm:** tam tur 19.024 → **17.763** giriş token, 198 → **50 sn**, düzeltme turu
  0; hızlı tur **4.529 giriş / 35 sn**. Metin 302 kelime (hedef 380+, model JSON kipinde kısa yazıyor; %70 emniyeti
  ağır kısalmayı yakalar). Testler 40.
- **Yorumcu gözcüsü (2026-09-16, altıncı rol, zincir dışı, adsız):** kullanıcı "ünlü altın yorumcularının son
  sözleri masaya özet olarak gelsin, videolara da bakabilir mi" diye sordu. Yapılabilirlik ölçümü: yorumcuların
  TV/YouTube sözleri saatler içinde onlarca habere dönüşüyor (Google News RSS, "İslam Memiş altın": 48 saatte 13,
  7 günde 27 başlık); YouTube altyazısı bulut IP'lerinden engelli (Hetzner dahil, konut proxy gerekir); Gemini'ye
  YouTube URL'i vermek ücretsiz katmanda günde 8 saat ama düşük çözünürlükte saniyede ~100 token, 15 dk video ≈ 90k
  token = masanın bir günlük tüketimi. Karar: **haber yolu**, video yok.
  Uygulama: `yorumcular.toml` (üç isim: İslam Memiş, Mehmet Ali Yıldırımtürk, Atilla Yeşilada; seçim 30 günlük
  "isim + altın" başlık sayısıyla: ~100+ / 5 / 22, Selçuk Geçer 4 yedek aday, Enver Erkan/Özgür Demirtaş/Turşucu/
  Paksoy 0–4 ile elendi), `app/services/commentator_service.py` (RSS → pencere `COMMENTATOR_WINDOW_HOURS` 72 →
  kelime kümesi Jaccard ≥ 0,6 tekilleştirme, **Türkçe küçültme `İ→i` şart**: Python `lower()` "VERDİ"yi "verdi̇"
  yapıyor, kopyalar eşleşmiyordu → `commentator_scout` rolü tek çağrı, `YORUMCU_SCHEMA` → `latest/yorumcular.json`),
  iş döngüsünde `refresh_commentators_if_due` (`COMMENTATOR_REFRESH_MINUTES` 360, hata 15 dk sonra yeniden; üretimden
  önce koşar), `prepare_inputs` → `commentators` (24 sa'ten eski özet gitmez), parmak izine `yorumcular` girdi
  (görüş değişince tam tur). **Adsız aktarım (kullanıcı kararı: tek ismi öne çıkarmamak):** masaya giden görünüm
  `for_desk` etiketli (`Yorumcu 1..n`, liste sırası) + `desk_summary` (izlenen, konuşan, yön dağılımı, baskın yön);
  baş analist brife zorunlu `piyasa_sesleri` (sayım sözcükle, "haberlere yansıyan tanınmış yorumcular", tek kişi
  konuştuysa ayrışma yok); anlatıcı önce "Büyük resim"de tek cümle yazıyordu, kullanıcı canlıda fark edemedi →
  **sekizinci bölüm** `sesler` / "Piyasa ne diyor" (büyük resim ile takvim arasında, 30–45 kelime; `OPSIYONEL_BOLUM`,
  `BOLUM_SIRA`, `section_problems`: brif doluysa bölüm şart, boşsa yasak; normalleyici 7 ya da 8 bölüm kabul eder ve
  sırayı sabitler; sese ~15 sn ekler; arayüz ve sayfa bölümleri genel okuduğu için değişmedi); `attribution_problems` metinde
  listedeki bir ad geçerse düzeltme ister. Kayıtta ad durur (tekilleştirme, ileride yorumcu karnesi).
  **Sayı sızıntısı iki yerde kapatıldı:** ilk gerçek turda gözcü `ana_iddia`ya "4.400 dolara" yazdı; `strip_numbers`
  özetten sayıyı "…" yapar ve anlatıcıya giden brifin `piyasa_sesleri`si de temizlenir — aksi hâlde brif denetim
  havuzunda olduğu için yorumcunun hedefi "girdideki sayı" sayılıp metne sızardı. **İstem örneği sızıntısı:** anlatıcı
  istemdeki somut örnek cümleyi ("biri kısa vadede yükseliş bekliyor") tek yorumcu konuşmuşken olduğu gibi kopyaladı;
  örnek yer tutucuya çevrildi ("«brifteki yön»") ve "brifte olmayan ayrışma uydurma" kuralı eklendi. Yön kararı
  başlıkların çoğunluğundan (aynı 8 başlıkta iki turda temkinli/yukselis salınımı görüldü). Ölçüldü (yerel, gerçek
  LLM): gözcü 8 başlık, ~1,9k giriş / 350–480 çıkış token, 2–3 sn (Groq); tam tur 53–120 sn (bütçe düzeltme
  turu varsa iki anlatıcı çağrısı), 18–24k giriş token; metin: "Haberlere yansıyan tanınmış yorumcular da bu hafta
  temkinli…", adlar metinde yok, 4.400 yok. Testler `test_commentators.py` (12); `ROLES`'e `commentator_scout`
  eklendi, mock `llm.toml` üreten testler rolü tanımlar. `llm.toml`: Groq gpt-oss-120b, Gemini yedek, 900 token.
  Dağıtım yalnız commentary-service (Dockerfile `yorumcular.toml` kopyalar). **Gemini kotası ölçüldü (16 Eylül):**
  `gemini-3.6-flash` ücretsiz katmanda `generate_content_free_tier_requests, limit: 20` ile 429 verdi; pencere
  belirsiz: "retry in 57 s" dedi ama bir dakika sonra da kapalıydı, 10:23 UTC'deki canlı tam turda baş analist ve
  anlatıcı yine 3.6-flash'ı kullanabildi, makro analist o anda `3.5-flash-lite` yedeğine düştü. Yani günlük sabit
  kota değil, kısa pencereli ve yoğunlukta kapanan bir sınır; zincirdeki yedek sessizce devreye giriyor. Yerel
  doğrulama turları üretimle **aynı anahtarı** kullanır (16 Eylül'de dört yerel tur bu 429'u tetikledi); yerel tam
  tur atma, gözcü tek başına (Groq) ucuz. İkinci aşama (isteğe bağlı): yorumcu karnesi (yön
  çağrılarını 7/30 gün sonra puanlama; isabeti ölçülen yorumcu makro karta duyarlılık sürücüsü olabilir), günde
  bir YouTube videosunu Gemini'ye vermek, `/yorum` sayfasında "piyasadaki sesler" kartı — yapılmadı.
- **Yeniden başlatma artık tam tur atmıyor (2026-09-16):** son üretim zamanı ve fiyatı yalnız bellekteydi; her
  deploy'da ilk döngü "first_generation" deyip tam tur atıyor, bir metin turu ve çoğu zaman bir ses harcıyordu (16
  Eylül'de üç kez; bir seferinde yeni metin 90 dk'lık ses aralığına takılıp 7 dk sessiz kaldı). `_seed_from_store`
  açılışta yayındaki sürümün `generated_at` ve `live.price` değerini okur; sürüm yoksa ya da bozuksa ilk döngü yine
  ilk üretimdir. Yaş 240 dk'yı aştıysa politika zaten "azami yaş doldu" der. Ses atlama mesajı aşağı yuvarlanır
  (89,6 dk "90 dk geçti (< 90)" yazıyordu). Testler `test_restart_state.py` (3).
- **14 Eylül taraması (kod okunarak doğrulandı):** ortam değişkenleri `CHECK_INTERVAL_SECONDS`
  300, `TRIGGER_MOVE_PCT` 0,5, `MIN_INTERVAL_MINUTES` 60, `MAX_AGE_MINUTES` 240 (0 = kapalı),
  `PIPELINE_MODE` full|fast (fast = yalnız metin yazarı, son `brif.json` ile), `KEEP_VERSIONS` 20,
  `LLM_PAUSE_SECONDS` 4. Beş rol sırayla: teknik → takvim/haber → makro → baş analist → metin
  yazarı; her rolün zinciri `llm.toml`'da, hata olunca sıradaki sağlayıcıya geçilir, kısa/kesik
  yanıtta bir tekrar, bozuk JSON'da bir onarım çağrısı. `regenerate` yalnız bayrak koyar, üretim
  sonraki döngüde ve **`AUTO_GENERATE=false` iken hiç** koşmaz. `run_cycle` üretim hatasını
  yutar; hata yalnız `/v1/commentary/job` içindeki `last_error`'da görünür ve başarısız zorlama
  her döngüde yeniden denenir. SQLite yalnız `service_registry` kalp atışı içindir. Testler ağa
  ve gerçek anahtara çıkmaz (`conftest` geçici `DATA_DIR`, sahte LLM). **Canlıda (2026-09-14, `ff12f0d`):** beş konteyner sağlıklı; ilk üretim açılıştan 185 sn
  sonra bitti (LLM 181 sn). `.env.secrets` sunucuda `chmod 600`, repoda değil — GitHub'ın anahtar
  koruması bu dosyayı içeren bir push'u reddetti, dosya scp ile taşındı. Dağıtımda `up --no-deps`
  kullanıldı: gateway compose'da yorum servisine bağlı olduğu için anahtar eksikken tam `up` gateway'i
  de düşürür. Prompt başlığı ve denetim eşiği bulguları açık.

- **Vadeli günlük seri fiksten ayrıldı (2026-12-24):** Londra fiks kaynağı 30 Eylül'den beri 403 dönüyordu
  (bu makineden ve sunucudan ölçüldü). `update_prices` fiksi ve vadeli seriyi aynı adımda çekip tek dosyaya
  yazdığı, `build_snapshot` da hatayı yutup diskteki tabloyu okuduğu için `prices_daily.csv` **86 gün** dondu:
  seviyeler, trend, momentum ve oynaklık 29 Eylül verisinden hesaplanıyor (ilk direnç 4.294 $, canlı fiyat
  3.628 $), metin "fikse göre yüzde 12,85 geriledi" yazıyordu; sayı pakette olduğu için denetimden geçiyordu,
  `last_error` boştu. Artık vadeli seri her turda tazelenir; fiks alınamazsa diskteki son fiks korunur
  (`attrs["spot_error"]`, tur kaydında "fiks alınamadı"). Fiks `FIX_MAX_AGE_DAYS` (4) günden eskiyse
  `reference_series` referansın **tamamını** vadeli kapanış × baz yapar (harman yok); `spot_lbma_pm`,
  `resmi_fiks`, `fikse_gore_*` ve `official_fix` boş kalır, kart satırı çıkmaz, iki istem "fiks boşsa söz etme"
  der. Tazelik uyarıları kısaltmasız ve modele talimat gibi yazılır; vadeli seri 4 günden eskiyse ayrı uyarı.
  Gerçek veriyle ölçüldü: son bar 23 Aralık, dirençler +%1,3 / +%3,3 / +%6,1, destekler −%1,6 / −%5,0 / −%8,3.
  Baz, fiks dönene kadar 29 Eylül'deki 0,9961'de sabit. **Açık:** fiks için başka kaynak aranmadı; bayat
  vadeli seri üretimi durdurmaz, yalnız uyarır. Testler `test_price_refresh.py` (6).

- **Canlı fiyat gerçek spottan (2026-12-24):** yorum canlı fiyatı spot izleyen seriden alıyordu; aynı dakikada ölçüldü:
  yorum 3.625,96 $, panelin spotu 3.651,02 $ (−%0,69). Seviyeler vadeli × baz ile spot düzeyinde olduğu için dirence uzaklık
  büyük, desteğe uzaklık küçük görünüyordu. `live_price_service._platform_spot` artık market-service'in `/v1/market/xau/live`
  ucunu sorar (`MARKET_SERVICE_URL`, compose'da tanımlı; boşsa sorulmaz) ve yalnız `kind == "spot"` yanıtı kabul eder; vekil
  serilerden %3'ten fazla sapan kotasyon atılır. Sıra: spot kotasyon → goldprice → spot izleyen seri → vadeli × baz; tetik
  fiyatı (`current_price`) aynı sırayı izler. "Önceki kapanışa göre" yüzdesi tek serinin kendi oranıdır (spot ÷ vekilin
  kapanışı değil). Kaynak etiketi "spot kotasyon" → sayfada ve pencerede "spot altın". Yorum servisi piyasa servisine
  **yumuşak** bağlıdır: uç yanıt vermezse eski zincir çalışır. Dağıtımdan sonraki ilk kontrolde kayıtlı fiyat eski
  çerçevede olduğu için ~%0,6 "hareket" görülür ve 60 dk dolmuşsa bir tur yazılır. Testler `test_price_refresh.py` (11)

- **Gizli değerler hata metninden ayıklanır (2026-12-24):** ses isteği anahtarı sorgu dizesinde (`?key=`) gönderiyordu; 429'da
  httpx hata metni adresi taşıdığı için anahtar herkese açık `/v1/commentary/job` → `last_narration_error` alanında ve
  `ledger/narration_runs.csv`'de göründü (defterde ilk kayıt 28 Eylül, 234 satır). Artık anahtar `x-goog-api-key` başlığında;
  `app/services/redact.py` (`redact`, `redact_optional`) sorgu anahtarlarını, `Bearer` değerlerini, anahtar başlıklarını ve
  ortamdaki `*KEY*/*TOKEN*/*SECRET*` değerlerinin kendisini `***` yapar; hata atanırken, deftere yazılırken, günlüğe basılırken
  ve `status()` çıktısında uygulanır. **Yeni bir sağlayıcı eklerken anahtarı adrese koyma; dışarı giden her hata metni `redact`'ten
  geçmeli.** Metin sağlayıcıları anahtarı zaten `Authorization` başlığında gönderiyordu. Sunucudaki eski defter satırları
  temizlenmedi; anahtarın yenilenmesi kullanıcıda. Testler `test_redact.py` (4)

## Yorum servisi: bülten türleri, hafıza ve tekrar kapısı (2026-12-25, commit edilmedi, dağıtılmadı)

Bu bölüm yukarıdaki yorum servisi bölümünde geçen "fiyat %0,5 oynadıysa ve 60 dk geçtiyse üret; 240 dk geçtiyse tazele",
"beş LLM rolü" ve "tur planlayıcı" anlatımlarını geçersiz kılar. Kullanıcı şikâyeti: metinler kendini tekrar ediyor; gerekirse
günlük üretim azalsın, kalite artsın.

- **Ölçüm (25 Aralık, canlı):** piyasa tatilde kapalıyken "azami yaş doldu" kuralı 21,6 bin giriş token'lık tam tur attırdı;
  metin %0,02'lik hareket için satış baskısı hikâyesi yazdı, 314 kelimeydi (hedef 380+), "makroelonomik" yazım hatası,
  "takvim boş, olasılık hesaplanamamıştır" cümlesi okuyucuya sızmış, istemdeki örnek cümleler aynen kopyalanmıştı. Ardışık
  sürümlerde 4 kelimelik dizi örtüşmesi %5–16
- **Üç bülten türü** (`edition_policy.py`, saf; `decide` → karar, tür, sebep): `bulten` sabah 09:00 TR sonrası günde bir
  (7 bölüm + `sesler`); `guncelleme` yalnız olay olunca (takvim olayı açıklandı +15 dk / izlenen ilk direnç-destek geçildi /
  hareket ≥ günlük olağan dalgalanma × 0,5; dalgalanma bilinmiyorsa sabit %0,5), 3 kısa bölüm, günde en çok 4; `kapanis`
  22:00 TR sonrası (5 bölüm; cuma "hafta sonu özeti"). **Piyasa kapalıyken üretim yok** (`market_open`: New York pazar
  18:00 → cuma 17:00, 17–18 ara, `calendar.toml` `[[tatil]]`). `regeneration_policy.py` ve `MAX_AGE_MINUTES`,
  `FULL_RUN_MAX_AGE_MINUTES` kaldırıldı
- **Derin / sığ tur:** bülten ve özet her zaman derin (gözcü → makro → baş analist → anlatıcı → editör); güncelleme, ölçülen
  veriler (faiz, enflasyon, pozisyon, makro seri) değişmediyse sığ (anlatıcı → editör). **Teknik analist rolü kaldırıldı**;
  gösterge sözlüğü baş analiste gider. Editör `OPTIONAL_ROLES`'ta: `llm.toml`'da yoksa atlanır
- **Hafıza** (`edition_memory.py`): önceki sürümün sayıları silinmiş görünümü + betikle ölçülen fark (süre, fiyat, geçilen
  seviyeler, yeni başlıklar) anlatıcıya ve baş analiste gider. İzlenen seviyeler ve olağan dalgalanma her sürümde `watch`
  alanına yazılır; sonraki güncellemenin tetiği oradan okunur
- **Tekrar kapısı** (`repetition.py`): sayılar maskeli 4 kelimelik dizi örtüşmesi (son 3 sürüm, eşik 0,12) + aynı açılış
  cümlesi (4 kelimeden kısa selam atlanır); yalnız tek düzeltme turu ister, yayını durdurmaz. Önerdiğim 0,30 eşiği gerçek
  veride hiç tetiklenmezdi; 0,12 yedi sürümle kalibre edildi (az örnek)
- **Editör sayıya dokunamaz:** alan bazında sayı eşleşmeleri birebir aynı olmalı, bölüm kimlikleri ve başlıklar korunur;
  yalnız **kendi getirdiği** denetim sorunu çıktısını attırır (anlatıcıdan kalan kısa bölüm editörü düşürmez)
- **Başlıkları kod seçer** (`section_titles`, `day_mood`): "Bugün neden sakin" / "Neden düştü" / "Neden yükseldi"
- **Depo ve API:** `commentary_store.recent()`; sürümde `edition`, `edition_label`, `watch`, `quality`, güncellemede `base`
  (son tam metin); `ledger/quality_runs.csv`. `/yorum` SSI gövdesi ve React (`CommentaryBaseBlock`) güncellemenin altında
  temel bülteni aynı işaretlemeyle basar; `watch` ve `quality` sayfaya gömülmez. Şeffaflık metni iki tarafta aynı
  (`DISCLOSURE` ↔ `content/commentary.disclosure`); gizlilik/hakkımızda metinleri taranmadı
- **Ses yalnız bülten ve özet için** (`NARRATED_EDITIONS`); `MAX_NARRATIONS_PER_DAY` 4. Güncellemede arayüz cihaz sesine düşer
- **Hata sonrası geri çekilme:** başarısız tur deftere yazılmadığı için günlük sınır onu saymıyordu, kalıcı bir denetim
  hatası beş dakikada bir tam tur harcardı. Artık 15 dk bekler, her ardışık hatada ikiye katlanır (en çok 120); `/job` →
  `failures`, `retry_after`, `market_open`, `last_edition`
- **Takvim 2027:** 6 faiz toplantısı (Ocak–Eylül), 12 enflasyon ve 12 istihdam günü, 3 tatil. **Ekim–Aralık 2027 faiz
  toplantıları yazılmadı** (kaynaklar çelişti); kısa seanslı tatiller yok
- **Doğrulama:** pytest 88 (yeni `test_editions.py` 11); sahte modelle gerçek iş döngüsü yedi adımda koşuldu: ilk üretim
  bülten (derin) → tatilde "piyasa kapalı" → fiyat aynı / %0,4: üretim yok → %1,0: güncelleme (sığ, temel bülten var) →
  direnç geçildi: güncelleme → akşam: özet (derin). Arayüz 375 px'te sahte uçla ölçüldü (`/yorum` ve pencere): tür etiketi
  ve temel bülten yerinde, taşma 0; ekran görüntüleri soluk çıktı, gözle renk kontrolü yapılmadı
- **Gerçek modelle bir tur atıldı (25 Aralık, yerel, kullanıcı onayıyla; piyasa kapalıyken elle zorlandı):** bülten 291 kelime,
  355 sn (model 305 sn), ~23 bin giriş token (anlatıcı 11,4 bin, düzeltme turu dahil); güncelleme 99 kelime, 206 sn, sığ tur,
  tekrar oranı 0,087, editör "düzeltildi". Düzelenler: yazım hatası yok, "veri yok" cümlesi sızmadı, istem örnekleri
  kopyalanmadı; güncelleme fiyat oynamamışken "anlamlı bir kırılma yaşanmadı" dedi. **Kalanlar:** model düzeltme turundan
  sonra da kısa yazıyor ("neden" 65 kelime, alt sınır 90; hedef 380'e karşı 291); açılışta "hareketli bir günün ardından" ile
  "yatay seyir" yan yana; süre uzun (kota beklemeleri, makro analist ve editör yedek modele düştü). Bu turda bulunan iki
  kusur düzeltildi: `day_mood` yönü aynı serinin kapanışına göre yüzdeden alır (dalgalanma katı vekil serinin farkını
  taşıyordu: yüzde +0,02 iken kat −0,35, başlık "Neden düştü"), editör karşılaştırması sorun metnindeki sayıları silerek
  yapılır (kısa bölüm bir kelime daha kısalınca "yeni sorun" sayılıyordu). Düzeltmelerden sonra gerçek tur yinelenmedi
- **Kelime aralıkları gerçeğe indirildi (aynı gün, kullanıcı kararı):** sekiz gerçek sürümde bölüm ortancaları giris 35,
  neden 72, masa 47, seviyeler 43, buyuk_resim 39, takvim 27, kapanis 21. Bülten aralıkları artık 30–50 / 60–90 / 40–60 /
  35–55 / 35–55 / sesler 25–40 / takvim 25–40 / kapanis 18–30; güncelleme 35–55 / 25–45 / 20–35; özet 30–50 / 45–75 / 30–50 /
  25–40 / 18–30 (`EDITION_SECTIONS`, tek kaynak: istemdeki tablo da buradan basılır). Düzeltme yine alt sınırın %70'inin
  altında istenir. Eski sınırlarla model aynı uzunlukta yeniden yazıyor, tur başına ~5,7 bin giriş token'ı boşa gidiyordu.
  Bülten ~300 kelime kalır; yukarıdaki "hedef 380+" ifadeleri geçersiz. Yeni sınırlarla gerçek tur atılmadı
- **Canlıda ilk bülten (25 Aralık 18:35, `cb96740`, konteyner içinde tek seferlik `_generate("force", "bulten")`):** sunucuda
  `COMMENTARY_ADMIN_TOKEN` tanımlı değil, `/regenerate` 503 döner; zorla üretim için tek yol bu. Çalışan süreçteki parmak izi
  güncellenmez (sonraki güncelleme bir kez gereksiz derin tur atabilir). Sonuç: 224 kelime, 310 sn, ~24 bin giriş token;
  **bütün Gemini rolleri yedek modele düştü** (aynı gün atılan yerel turlar kotayı tüketmişti), editör sayı değiştirdiği için
  atıldı, tekrar oranı düzeltmeden sonra 0,142. Başlık doğru seçildi ("Bugün neden sakin"), fiyat gerçek spottan geldi.
  **Hata yayına çıktı:** "8 Ocak 2027 Perşembe" (o gün cuma)
- **Canlı bültenin sorunlarına karşılık (aynı gün, commit edilmedi, dağıtılmadı; testler 90):**
  - **Gün adı kodla onarılır.** `output_audit.repair_weekdays` tarihin yanındaki yanlış gün adını takvimdeki doğrusuyla
    değiştirir ("8 Ocak 2027 Perşembe" → "Cuma"; "Cuma günü 8 Ocak", "Cuma, 8 Ocak" kalıpları; yıl yoksa bugüne en yakın
    gelecek tarih). Anlatıcının ve editörün çıktısına uygulanır (`repair_dates`), düzeltme turu ya da üretim hatası
    gerektirmez. `weekday_problems` denetimi `audit_text`'te kalır: onarılamayanı (geçersiz tarih) yakalar. **Tuzak:**
    "7 Ocak Perşembe, 8 Ocak Cuma" içindeki Perşembe önceki tarihe aittir (`_owned`); bu bakılmazsa onarım doğru metni bozar.
    Takvim olayları pakete `gun_adi` ve `tarih_turkce` ("8 Ocak Cuma") ile gelir; istem gün adını hesaplamayı yasaklar ve
    paketteki ölçü adlarını ("olağan dalgalanmanın katı") metne taşımamayı söyler
  - **Editör alan bazında kabul edilir.** Sayısı değişen alan anlatıcının hâline döner, diğer alanlardaki düzeltme kalır
    (not: "düzeltildi (1 alan sayı değiştiği için geri alındı)"). Önceden tek alandaki değişiklik bütün çağrıyı boşa çıkarıyordu
  - **Ana model kotası iki role ayrıldı** (`llm.toml`): baş analist ve anlatıcı `gemini-3.6-flash` ile başlar; makro analist
    ve editör `3.5-flash-lite` ile (yedek Groq, sonra 3.6-flash). Derin turda ana modele giden istek 4–5'ten 2–3'e iner.
    Kota penceresinin gerçek sınırı bilinmiyor; bunun yeterli olup olmadığı canlıda `usage` içindeki model adlarından görülür
  - **Dokunulmayanlar:** metin uzunluğu (model kısa yazıyor, sınırlar zaten indirildi), tekrar oranı (karşılaştırılan sürümler
    eski düzenin metinleri; yeni türler biriktikçe yeniden bakılmalı), ses (o günün sınırı dolmuştu). Yerel gerçek turlar
    üretim kotasını tüketir: canlı bülteni yedek modele düşüren buydu
- **`c35555a` canlıda (25 Aralık 18:57); bülten yeniden üretildi:** gün adı doğru çıktı ("8 Ocak Cuma"). Metni yine yedek
  model yazdı: 212 kelime, ilk taslakta bölümler 13–23 kelime, tekrar 0,213 (yirmi dakika önceki bültenle aynı girdi), 241 sn
- **Ana modelin kotası ölçüldü: `gemini-3.6-flash` ücretsiz katmanda günde 20 istek** (429 gövdesi: "requests per day limit
  exceeded on Free Tier, limit: 20", sıfırlanma Pasifik gece yarısı ≈ 11:00 TR). 16 Eylül'deki "günlük sabit kota değil" notu
  yanlıştı. Eski düzen günde ~12 tam tur × 4 istek ≈ 48 istek istiyordu: kota her gün öğlene kalmadan bitiyor, günün geri
  kalanını yedek model yazıyordu. Yeni düzenle (ana model yalnız baş analist ve anlatıcıda) günlük ihtiyaç en çok
  2 derin × 3 + 4 sığ × 2 = 14 istek. Yerel gerçek tur ve elle zorlanan üretim aynı 20'den harcar
- **Günlük kota dolunca beklenmez (commit edilmedi, dağıtılmadı; testler 92):** `llm_gateway.quota_wait_seconds` 429
  gövdesindeki "retry in 16h2m…" süresini okur; 5 dakikadan uzunsa (ya da gövde günlük sınır diyorsa) model süreç içinde
  `_QUOTA_UNTIL`'a yazılır, sonraki çağrılar o modele hiç istek atmadan yedeğe geçer. Önceden her rol dört kez deneyip
  8+16+24 sn bekliyordu (derin turda model süresi 200–300 sn'nin çoğu buydu). `/job` → `llm_quota_cooldown_minutes`.
  Dakikalık sınırda eski davranış sürer (bekle, yeniden dene)
- **Editör bir alanı %15'ten fazla kısaltamaz** (`EDITOR_MIN_KEEP`): kısalan alan da sayı değişen alan gibi geri alınır.
  Editörün denetiminden kelime bütçesi çıkarıldı; canlıda iki kez "bütçenin altında" diye bütün çıktısı atılmıştı

## Dağıtım

- `docker-compose.yml`: api-gateway, market-service, model-service, commentary-service, web. Yalnız `web`
  dışarı açık (`127.0.0.1:8080`), TLS host nginx'te (`deploy/nginx/onsaltinanaliz.com.conf`).
  **Dikkat (14 Eylül):** `api-gateway` artık `commentary-service`'in `service_healthy` olmasına
  bağlı; yorum servisi anahtar eksikliğiyle kalkmazsa gateway de kalkmaz. Canlıya bu compose'la
  çıkmadan önce `.env.secrets` sunucuda olmalı ve `frontend/nginx.conf` proxy deseni
  (`^/(market-service|model-service)`) commentary-service'i de kapsamalı — bugün kapsamıyor
- **Sıkıştırma konteyner nginx'inde** (`frontend/nginx.conf`), host'ta değil. Host'ta
  `gzip on;` vardı ama `gzip_types` yorumdaydı; nginx varsayılanı yalnız `text/html`
  olduğu için JS ve CSS **ham gidiyordu** (ölçüldü: JS 759,8 KB, CSS 72,4 KB,
  ikisi de `Content-Encoding`'siz). Düzeltmenin burada olmasının sebebi: sunucudaki
  `/etc/nginx/sites-available/onsaltinanaliz.com` **repoya bağlı değil**
  (`deploy/nginx/` yalnız referans kopya), yani host'ta yapılan düzeltme sunucu
  yeniden kurulunca kaybolurdu. Konteyner yapılandırması ise sürümleniyor.
  Host zaten sıkıştırılmış yanıtı olduğu gibi geçirir; nginx `Content-Encoding`
  taşıyan bir yanıtı yeniden sıkıştırmaz. Ölçülen kazanç **839,5 KB → 241,0 KB (%71)**
- **Önbellek politikası üç kademeli** (aynı dosyada): varsayılan `no-cache` (HTML,
  sitemap, robots ve API — her zaman doğrula), `/assets/` için
  `max-age=31536000, immutable` (dosya adı içerik hash'i taşır, içerik değişirse ad da
  değişir), hash'siz görseller için bir hafta. **Tuzak:** nginx'te bir location'da
  `add_header` tanımlanırsa üst bloktan gelenleri **ezer**; bu yüzden her kademe kendi
  başlığını eksiksiz yazar. `^~ /assets/` regex kuralından önce değerlendirildiği için
  oradaki `.svg` dosyaları bir haftalık kurala düşmez
- **Güvenlik başlıkları konteyner nginx'inde** (`frontend/nginx-security.conf`, 2026-09-04):
  CSP, `X-Frame-Options: DENY`, `Permissions-Policy`. Dosya `add_header` tanımlayan
  **her** blokta `include` edilir — nginx'te bir location kendi `add_header`'ını
  yazınca üst bloktakiler ezilir; doğrulama gerçek dist ile altı yol türünde
  (HTML, makale, /assets, görsel, /health, API) başlığın tam bir kez çıktığını ölçtü.
  CSP: `script-src 'self'` + `index.html`'deki satır içi tema betiğinin sha256
  hash'i; `style-src 'unsafe-inline'` (React nitelik stilleri); `connect-src`
  Harem soketi; `frame-ancestors 'none'`. **Betik değişirse hash değişmeli**:
  `src/app/csp.test.ts` hash'i betikten yeniden hesaplayıp CSP'de arar, soket
  adresini `services/config.ts`'ten okuyup `connect-src`'de arar. HSTS, nosniff ve
  referrer-policy host nginx'te kalır; burada tekrarlanırsa başlık iki kez gider
- **api-gateway zaman aşımı yol bazlı** (`router_service.timeout_for`): varsayılan
  **90 sn** (`UPSTREAM_TIMEOUT_SECONDS`), `/v1/training*` için **300 sn**
  (`UPSTREAM_SLOW_*`), bağlantı kurma 5 sn. Eskiden her istek 300 sn'ydi; takılan
  üst servis gateway işçisini beş dakika tutuyordu. 90, market-service'in
  birincil + yedek fiyat kaynağını (30 + 30 sn) kapsar
- Serving yolu değişiklikleri **iki kademe doğrulanır**: sunucuda compose ağına bağlı
  geçici konteynerde `nginx -t`, ardından çalışan `web`'in gerçek dist içeriği
  kopyalanıp ayrı bir konteynere bağlanarak istek atılır. Canlıya hiç dokunulmaz
- Model imajı proje kökünden build edilir (CSV'yi kopyalayabilmek için)
- **Log rotasyonu ve kaynak sınırları compose'da** (2026-09-04). Loglar `json-file`
  sınırsızdı (api-gateway birkaç günde 2,6 MB); artık her konteyner 3 × 10 MB tutar.
  Bellek sınırları ölçülen tepenin en az 4 katı: gateway/market 256M, model 512M
  (eğitim tepesi 121 MB), web 64M; CPU tavanları 1 / 1 / 1,5 / 0,5, süreç 256.
  Dar sınır güvenlik değil kesinti üretir (OOM → yeniden başlatma). **Tuzak:**
  `pids_limit` ile `deploy.resources.limits` aynı anda yazılamaz, compose ikisini
  aynı alana çözümler; süreç sınırı `limits.pids` olarak verilir. Doğrulama
  sunucuda `docker compose -f <geçici> --project-directory /opt/... config` ile
- Sunucu ve deploy adımları: [[altin-model-deployment]] (hafıza)

## Test

```
frontend: 35 dosya, 258 test (25 Aralık) (vitest: domain + lib + app/routes + services + content + features)
backend : model-service 106 · market-service 58 · api-gateway 5 · commentary-service 92 (pytest)
tsc --noEmit temiz; build: giriş 301 KB ham / 96 KB gzip, panel parçası 179 / 56, CSS 138 / 24 (14 Eylül)
```

Vitest bu Node sürümünde `.bin/vitest` sarmalayıcısıyla çalışmıyor:
`node node_modules/vitest/vitest.mjs run` kullan.

## Canlı fiyat soketi kesildi; ons, kur ve ziynet servisten geliyor (2026-12-24)

Ölçüldü: `wss://hrmsocketonly.haremaltin.com` el sıkışmada **403** ("Request forbidden by
administrative rules") dönüyor — bu makineden, sunucudan ve canlı sitedeki tarayıcıdan. Kaynağın
kendi sayfası artık sokete sunucuda üretilen imzalı bir `t=<zaman>.<imza>` sorgusuyla bağlanıyor;
bizim istemci jetonsuz. Jetonu kazıyıp taklit etmek **bilinçli olarak yapılmadı** (kaynak erişimi
kapatmış). Başlıktaki ons fiyatı, USD/TRY ve ziynet kartları boş kalmıştı.

- **Uç `GET /v1/market/live`** (`market_data_service.live_quotes`): tek yoklamada `ons`, `usd_try`,
  `ziynet`; ~900 bayt. `GET /v1/market/xau/live` yalnız onsu verir
- **Ons = gerçek spot, alış/satış.** Sıra: Swissquote açık kotasyon akışı (en dar makaslı profil) →
  gold-api.com (tek fiyat) → ancak ikisi de **hiç yanıt vermezse** spot izleyen seri (PAXG) → vadeli.
  İlk sürüm doğrudan spot izleyen seriyi kullanıyordu ve yanlış seviyedeydi; aynı dakikada ölçüldü:
  spot 3.657,06 · ikinci spot kaynağı 3.656,29 · spot izleyen seri **3.633,46 (−%0,65)** · vadeli 3.663,28
- **Kapalı piyasada vekile geçilmez.** Spot kaynağı yanıt veriyor ama kotasyonu 5 dakikadan eskiyse
  (hafta sonu, tatil) yine o döner, `stale: true` ile; 7/24 işlem gören vekil seri yanlış seviyeyi
  "canlı" gösterirdi. Arayüz bunu "Gecikmeli veri" olarak yazar
- **USD/TRY** aynı akıştan; yoksa ziynet tablosundaki kur. **Ziynet** Truncgil tablosundan
  (`GRA`→`ALTIN`, `YIA`→`AYAR22`, `CEYREKALTIN`, `YARIMALTIN`, `TAMALTIN`, `ATAALTIN`), alış/satış TL;
  pozitif olmayan ya da satışı alışından düşük satır atlanır. **Çapraz sınama:** gram satışı
  ons × kur ÷ 31,1035'ten %10'dan fazla saparsa tablo hiç verilmez (`rejected`); ölçümde fark %0,003
  (6.070,10 ↔ 6.070,27). 15 dakikadan eski tablo `stale`, arayüz onu almaz
- **Canlıda (2026-12-24, `54ca2ff`):** önce market-service, sonra web kuruldu. 375 px'te ölçüldü:
  başlık $3.652,89 → 21 sn sonra $3.652,77, "Canlı", USD/TRY ₺51,629, altı ziynet satırı dolu, taşma 0
- **Ziynet kaynağı ara sıra yarım JSON dönüyor** (canlıda ilk istekte "Expecting ',' delimiter", sonraki
  dört istek sağlam; gövde dakika başında yeniden yazılıyor). Servis son sağlam tabloyu tutar ve
  ayrıştırma hatasında onu döner; yaşı kendi damgasından hesaplanır. **Bu düzeltme henüz canlıda değil**;
  arayüz boş tabloda eldeki fiyatları koruduğu için etkisi yalnız ilk yüklemeye denk gelen tek yoklama
- Önbellek: spot ve kur 5 sn, ziynet 30 sn (kaynak dakikada bir güncelliyor). Tarayıcı üçüncü tarafa
  doğrudan bağlanmaz; CSP değişmedi. Testler `tests/test_xau_live.py` (11)
- **Arayüz** (`useMarketData`): soket 90 sn'dir ons vermediyse 10 sn'de bir (açılışta 2,5 sn sonra,
  sekme görünürken, üst üste binmeden) `/live` sorulur ve mevcut `harem` / `usdTry` / `ziynet`
  durumlarına yazılır; tüketiciler değişmedi. Soket geri gelirse tikleri önceliklidir. Ziynette gün
  aralığı ve önceki kapanış yok (0 = doğrulanamadı, kart o satırları göstermez); yön oku son
  yoklamaya göre. `serviceFeeding` bayrağı soketin yeniden bağlanma hatalarının "Canlı" durumunu
  söndürmesini engeller. `parseLiveQuotes` ons bozuksa `null` döner (`market.test.ts`, 4 test)
- Soket yeniden bağlanma tavanı 5 → 60 sn (`reconnectionDelayMax`): reddedilen bağlantı sekme başına
  dakikada ~12 başarısız istek üretiyordu
- Yerelde doğrulandı (1211 px): başlık $3.653,94 → 22 sn sonra $3.653,43, "Canlı", USD/TRY ₺51,6289,
  altı ziynet satırı dolu, prim gram +%0,53 · çeyrek +%3,28, taşma 0
- **Açık:** Swissquote akışı belgesiz ve taahhütsüz (yedek zinciri bu yüzden var); Truncgil bir
  toplayıcı, kaynağı ve hafta sonu davranışı ölçülmedi; ikinci spot kaynağının hafta sonu
  `updatedAt`'i ilerletip ilerletmediği bilinmiyor. Başlıktaki günlük hareket günlük seriden
  hesaplanır; o seri yedekteyken (vadeli) canlı spotla aynı seviyede değildir. Arayüz kaynağı yazmıyor

## Teknik analiz backend taşıması geri alındı (2026-09-07)

6 Eylül'de destek/direnç, pivot, gösterge, trend ve momentum hesapları market-service'e
taşınmıştı (`90c4f4c`, `GET /v1/market/xau/technical`, referans = gün içi vadeli kapanış).
7 Eylül'de ölçüm, günlük serinin spot seviyesinde, 5 dk vadeli serinin ise ~%1 üstünde
olduğunu gösterdi; referans seviyelerin üstünde kalıyor, kullanıcı "seviyeler spotun
gerisinde" diye bildirdi. Kullanıcı kararıyla taşıma ve ona bağlı üç arayüz commit'i
(`6586905` üçüncü taraf adları + mobil alt sekme çubuğu, `2c7301b` merdiven taşması,
`c270c83` genel bakış yerleşimi) **tamamen geri alındı**; pano yine bu dosyada anlatılan
eski akışla çalışır: pivot/S-R/trend/gösterge/işlem bölgeleri tarayıcıda, referans canlı
Harem spotu, momentum `GET /v1/market/xau/momentum`. Taşımadan yalnız iki TA-dışı düzeltme
tutuldu: `xau_history` yedeğe düşerken `ValueError`'ı da yakalar (200 + HTML gövde) ve
`csp.test.ts` Node tipleri olmadan derlenir (`?raw` + Web Crypto). Taşımanın ölçümleri ve
sebepleri git geçmişinde (`90c4f4c` içindeki `docs/technical/VALIDATION.md`).

## Bilinen sorunlar ve temizlik borcu

0. **14 Eylül taramasında görülenler (yorum servisi çalışma ağacında, commit edilmemiş):**
   - ~~Arayüz entegrasyonu ve nginx proxy deseni~~ aynı gün kapatıldı (yukarıdaki "Arayüz entegrasyonu")
   - `api-gateway` compose'da `commentary-service: service_healthy` bekliyor; yorum servisi
     `llm.toml` zincirindeki bir anahtar eksikse `RuntimeError` ile kalkmaz → **gateway de kalkmaz**
   - ~~İstem başlığı uyuşmazlığı ve eski ajan kalıntıları~~ 15 Eylül'de kapatıldı (istemler yeniden yazıldı)
   - `output_audit._eslesir`: 31 ve altı, 2020–2030 arası ve 50/52/100/200/250 değerleri
     denetimsiz kabul ediliyor; "yüzde 30" gibi uydurma küçük yüzdeler geçer (açık)
   - `PROMPTS_DIR`, `LLM_CONFIG_PATH`'in dizininden türetiliyor; o değişken başka yere
     gösterilirse istemler sessizce bulunamaz. `.env.local` hiç yüklenmiyor (`local` → `localhost`
     takma adı), ölü dosya. `news_service.son_haberler` ölü kod; `freshness_service`, `base_cone`,
     `forecast_ledger` için özel test yok. `.venv` (168 MB) ve `data/` çalışma ağacında, ikisi de
     `.gitignore`'da
   - `frontend/src/components/TickSparkline.tsx` hiçbir yerde kullanılmıyor (ölü dosya)
   - Ön render ile render ayrışması sürüyor: ön render `h1` "Canlı Ons Altın Tahmin ve Senaryo
     Analiz Paneli", React `h1` "Ons altın"; panel sayfalarında `PanelIntro` ön render'da üstte,
     render'da altta
   - Terminal katmanı 12 px altı puntoları geri getirdi (`.market-ticker dt` 11 px, `small` 10 px);
     4 Eylül'deki "12 px altı 0" ölçümü artık geçerli değil
1. **Harem `kapanis` alanı güvenilmez.** Ziynet kartlarındaki günlük yüzde bundan hesaplanıyor
   ve bayat kapanışla yanlış çıkabiliyor; mevcut asimetrik guard bazı ürünleri kaçırıyor.
   Ayrıntı: [[altin-fred-parse-ve-harem-kapanis]]
2. Rafa kaldırılan iş: "altını ne itti/çekti" sürücü panosu — [[surucu-panosu-rafta]]

### 2026-08-21 frontend loop'unda kapatılanlar

- **Bozuk `/v1/predict` yanıtı tüm sayfayı beyaza düşürüyordu** (deneyle doğrulandı: gövde
  0 karakter). Artık `parseForecast` reddediyor ve bölüm bazlı `ErrorBoundary` var.
- `services/config.ts` modül yüklenirken `window.location` okuyordu; tarayıcı dışı her
  ortamda import anında patlıyordu. Adresler artık çağrı anında çözülür.
- Backend'in `weights`/`confident` alanları kullanılmıyordu; ağırlığı 0,13 olan 14 günlük
  ufuk gerçek tahmin gibi gösteriliyordu. Artık **"Görüş yok"** yazıyor.
- Parametre katkısı ve işlem bölgeleri sabit 30 güne bağlıydı; kullanıcı 7 güne geçse bile
  kart 30 günü anlatmaya devam ediyordu.
- Varsayılan ufuk 14 idi — modelin görüş bildirmediği vade. 30 güne alındı.
- Veriler yalnız sayfa açılışında çekiliyordu; gün boyu açık sekme bayat girdi gösteriyordu.
- `strict: false` idi; `noImplicitAny` + `strictNullChecks` + `strictFunctionTypes` +
  `noUnusedLocals` açıldı ve 81 gizli tip hatası giderildi (`vite.config.ts` kapsam dışı).
- `LegalModal` `aria-modal` diyordu ama odak yönetimi yoktu: odak tuzağı ve kapanışta
  çağıran öğeye geri dönüş eklendi.
- Ölçüldü, kusur değil: canlı tick başına ~90 DOM mutasyonu var ama 12 saniyede **0 uzun
  görev** — fiyat çizgisi, fiyat kartı ve ziynet kartları gerçekten güncelleniyor.

### 2026-08-21 model-service loop'unda kapatılanlar

- Tarayıcı model girdilerini kendi hesaplıyordu ve 19 alanın **10'u** eğitim setinden farklı
  çıkıyordu (makro `*_5d` gözlem sayısıyla, `*_20d` yanlış çapa tarihiyle geriye bakıyordu).
  Girdiler artık `/v1/features/latest`'ten gelir; tarayıcı FRED indirmez.
  Bunun yan etkisi olarak `parseCsv`'nin boş FRED alanını 0 sayma hatası da ortadan kalktı
  (kodun tamamı silindi: `lib/series.ts`, `domain/market/goldFeatures.ts`, `macroFeatures.ts`).
- Yeniden eğitilen model kalıcı değildi: artefakt imajın içine yazılıyor, `MODEL_DIR` volume'u
  hiç kullanılmıyor, `active.json` hiç üretilmiyordu. Her container restart'ında eğitim kayboluyordu.
- Artefakt şeması doğrulanmıyordu; `RETRAIN_MINIMUM_ROWS` ölü konfigdi; `_load_dataset` eksik
  sütunu bildirmiyordu; `train_model` yok sayılan parametreler taşıyordu; `training_rows`
  anahtarı sabit `"7"` idi; ağırlıkta `cov(ddof=1)/var(ddof=0)` karışıktı; ufuk devre dışı
  bırakma kararı ham beceriye bakarken rapor ağırlıklı beceriyi yazıyordu.
- Ölü dosyalar silindi: `app/schemas.py`, `data/initial_model.json` (86 KB),
  `data/gold_model_localhost.sqlite3`. `on_event` yerine `lifespan` kullanılıyor.

## Biçim ve stil ölçeği (2026-12-24, commit edilmedi)

Tasarım incelemesinin ilk iki adımı; kimliğe (yazı tipi, logo, renk) dokunulmadı.

- **Sayı ve tarih tek biçimleyiciden** (`lib/format.ts`). Arayüzde `toFixed` kullanılmaz: nokta ayracı
  basıyor, aynı ekranda `%70.1` ile `%0,7` yan yana düşüyordu. Düz sayı `num` / `signedNum`, yüzde
  `pct` / `pct2` / `signedPct2` (im önde: `+%1,33`). Metin içi tarih `textDate` (`24 Ara`, yılla
  `24 Ara 2026`), zaman damgası `textDateTime`, pivot dönemi `periodLabel`; rakamlı `24.12` yalnız
  grafik eksenlerinde (`shortDate`), ISO tarih arayüze basılmaz. Gösterge satırlarının `value` alanı
  artık virgüllü dize; sayıya çevirirken virgül değiştirilmeli (`indicators.test.ts`)
- **Biçim tek kaynaktan, bekçisi `src/app/formatGuard.test.ts` (2026-12-25, commit edilmedi).** Denetimde dokuz yerde
  modül dışı biçimleme bulundu (`DataTimestamp`, `useMarketData`, yorum sayfası, bülten, karne, trend, ziynet, momentum notu,
  elle eklenen `%` / `₺` / eksi). Hepsi `lib/format.ts`'e bağlandı; test bileşenlerde `toLocale…`, `Intl.*`, `toFixed`
  (SVG yol koordinatları hariç), elle `%${` / `₺${` ve elle `'+' : '−'` kalıbını reddeder. Kurallar: eksi **tipografik**
  (U+2212; biçimleyici kısa tireyi çevirir, biçimlenmiş dizeyi sayıya çevirirken geri değiştir), saatler **saniyesiz ve
  Türkiye saatiyle** (`clock`, `textDayTime`, `textDateTime`, `longDateTime`; cihaz saati kullanılmaz, UTC+3 sabit),
  uzun tarihte gün başında sıfır yok (`longDate` artık `Intl` değil, ISO dizesinden). Yeni yardımcılar: `signedMoney(2)`,
  `tryPrice`, `pct0`, `signedPct`, `pctValue`, `numUpTo`, `signedNumUpTo`, `textDayOf`, `longDateOf`. Aynı kurallar iki
  ayrı çalışma ortamında elle tekrarlanır ve bekçinin kapsamı dışındadır: `scripts/generate-seo-pages.mjs` (karne hücreleri,
  eksi eşitlendi) ve `commentary_page.py`. Ölçüldü (8 sayfa, 1280 px): kısa tireli sayı 0, saniyeli saat 0, noktalı
  ondalık 0, taşma 0; grafik içi SVG metinleri ve haber başlıkları taramanın dışında
- **Stil ölçeği `_tokens.scss`'te, bekçisi `src/app/styleScale.test.ts`.** Sayım: 32 yarıçap, 39 punto,
  10 ağırlık, 22 harf aralığı ve 24 gölge tarifi vardı. Şimdi: yarıçap `--radius-xs/sm/md/lg/pill`
  (2/4/6/8/999), punto `--fs-2xs…5xl` (11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 30), ağırlık
  `--fw-regular/medium/semibold/bold` (400/500/600/700), harf aralığı `--tracking-caps/wide/tight/display`,
  düşen gölge `--shadow-raised/overlay/sheet`. Test çıplak değeri reddeder; izinli istisnalar testin
  içinde yazılı (SVG içi 9.5 px, iki tekil gösterim başlığı, `clamp()` başlıklar, halka ve ışıltı gölgeleri)
- **Ölçüm (dönüşüm öncesi/sonrası hesaplanan stiller, 11 sayfa masaüstü + 5 sayfa 375 px):** taşma 0,
  kırpılan metin 0, sayfa yüksekliği en çok %1,1 arttı. Görünür farklar: 10 px etiketler 11 px,
  17→18 ve 19→20 px başlıklar, 550→500 ve 650→600 ağırlık, AI düğmesi gölgesi bir kademe hafif.
  Eski modüllerdeki 14–22 px yarıçaplar zaten ezme katmanının altında etkisizdi. 15 px basamağı
  bilinçli tutuldu: 16'ya yuvarlamak makale sayfasını %4 uzatıyordu
- **Tuzak:** vitest stil dosyalarını boş dizeye çevirir, `?raw` ile de. `import.meta.glob` ile yazılan
  ilk bekçi her zaman geçiyordu; test dosyaları diskten okur ve bildirim sayısını da doğrular
- **Ezme katmanının altı temizlendi (aynı gün).** Stil dosyalarında 1.674 kuralın **317'si** kaynakta hiç
  geçmeyen sınıflara aitti (`snapshot-card`, `live-price`, `score-row`, `pulse-*`, `push-*`…: sekmeli düzen
  öncesinin kalıntıları) ve 348 bildirim aynı seçiciyle sonradan koşulsuz eziliyordu. İkisi de silindi;
  `_impact`, `_indicators`, `_scorecard` tamamen boşaldığı için kaldırıldı (o bölümlerin stili
  `_terminal-analysis` / `_terminal-tables` içinde). Stil kaynağı 182 → 139 KB, derlenmiş CSS
  157 → **121,7 KB ham / 21,2 KB gzip**. Doğrulama: 18 sayfa/durum × 1280 px, 12 × 375 px, 12 × 828 px'te
  her ögenin (ve `::before/::after`'ın) hesaplanan stili öncesiyle karşılaştırıldı; fark yalnız süren
  animasyonlar ve imleç altındaki bağlantı. Üzerine gelme ve odak durumları ölçülmedi (aynı seçici, aynı
  özgüllük: mantıkça güvenli)
- **Kalan:** `_terminal*.scss` hâlâ ayrı dosyalar ve `index.scss`'in sonunda; eski modülleri **farklı
  seçiciyle** ezdiği yerler duruyor (ölçülmedi). Dosyaları fiilen taşımak sıra değiştirir, yapılmadı
- **AI düğmesi** 640 px altında sayfa kaydırılınca ikona iner (`useScrolledPast`, eşik 8 px);
  `.terminal-app` alt dolgusu düğmeyi karşılar (mobil 148 px, masaüstü 92 px). **Grafik:** dar grafikte
  eksen sayıları serilerden sonra çizilir ve zemin renginde haleli; trend ucu etiketi mumların karşı tarafında
- Yerel doğrulama: `.claude/launch.json` → `frontend-dev-canli-api` (vite, `/backend` proxy'si canlı API'ye)

## Bileşen rolleri: tek dosyadan yeknesaklık (2026-12-25, commit edilmedi)

Tasarım dili ve yerleşim değişmeden kart, düğme, köşe, başlık ve etiketler `_tokens.scss`'teki **rol tokenlarına**
bağlandı. Stil dosyaları basamak (`--radius-lg`, `--fs-lg`) değil rol seçer; `styleScale.test.ts` yarıçapta basamağı,
satır aralığında çıplak sayıyı (1,2 üstü) reddeder.

- **Ölçüm (13 sayfa/sekme, 1280 px, hesaplanan stiller):** başlık çeşidi 22 → 13 (her biri bir rol), büyük harfli etiket
  9 → 1 (renk hariç), segment düğmesi 2 tarif → 1, kart köşesi 4/6/8 karışık → kart 8 / iç kutu 4, girdi 2 tarif → 1
- **Roller:** yüzey `--radius-card/popover/inset`, `--card-bg/border/pad(-roomy)`, `--inset-bg/border/pad`; kontrol
  `--radius-control/track/tag/bar`, `--control-height/pad-x/size/weight`, `--control-active-*`, `--action-*`, `--field-*`;
  yazı `--heading-weight/tracking`, `--title-section/card/sub/prose/prose-sub`, `--label-*`, `--leading-heading/snug/ui/note/prose`
- **Başlıkların ortak karakteri `_base.scss`'te tek kural** (`h1–h4` ağırlık ve satır aralığı, `h1–h2` sıklık); önceden
  taban yoktu, tarayıcının 700'ü ile elle yazılan 600 karışıyordu. Başlık kuralı yalnız `font-size:var(--title-*)` yazar
- **Seçili segment her yerde aynı:** kâğıt düğme + altın yazı + ince altın çerçeve. Mürekkep dolgu denendi; geniş
  segmentlerde (pivot seçicileri, mobil) ekranı ağırlaştırdı. Dolgu yalnız asıl eylem düğmesinde (`--action-*`)
- **Görünür farklar:** grafik başlığı 15 → 16, momentum özeti 14 → 16, "Modeli ne etkiliyor?" 18 → 16, alt başlıklar
  13 → 14, SSS başlığı 15 → 16; makale gövdesi satır aralığı 1,75/1,85 → 1,8; Piyasalar ve göstergeler kartı masaüstünde
  20 px dolgu (diğer kartlarla aynı); senaryo kutuları 13 → 14 px; ipucu balonu ve grafik sondası 4 → 6 px köşe
- Doğrulandı: 1280 px 11 sayfa ve 375 px 9 sayfada taşma 0, kırpılan metin 0; seçili segment kontrastı aydınlık 5,77,
  koyu 7,79. **Ölçülmedi:** dönüşüm öncesi/sonrası sayfa yükseklikleri, 640–1024 px arası, üzerine gelme durumları,
  ön render'ın JavaScript'siz hâli
- **Boşluklar da ölçekte (aynı gün).** Dolgu, kenar boşluğu ve aralıklarda 33 farklı px değeri vardı (751 kullanım);
  hepsi `--space-*` basamaklarına bağlandı: 4 px ızgara, 16'ya kadar yarım basamaklar (2, 4, 6, 8, 10, 12, 14, 16, 20,
  24, 28, 32, 40, 48, 56, 64; ad = px ÷ 4, `-5` yarım basamak). 578 değer birebir karşılığını aldı, 169'u en yakın
  basamağa kaydı (tek sayılar 4'ün katına: 5→4, 7→8, 9→8, 11→12, 13→12; 18→16, 22→24). Bekçi test çıplak px'i reddeder;
  yalnız `1px` ve fonksiyon içi (`calc/clamp/max`) kalabilir. Kart ve iç kutu dolgusu rolleri de bu basamakları gösterir
- **Öncesi/sonrası ölçüldü** (12 sayfa × 375 / 768 / 1280 px, aynı oturumda): taşma 0, kırpılan metin değişmedi, satır
  kırılması değişen metin yok; sayfa yüksekliği farkı en çok %0,7, `/rehber` dizininde +%1,2 (kart dolgusu 18 → 20).
  Durum etiketleri 2 px yükseldi (dikey dolgu 3 → 4). Derlenmiş CSS 124,8 → 133,2 KB ham, 21,6 → 22,0 KB gzip
- **Karakter "keskin" (aynı gün, kullanıcı seçimi).** Dört seçenek (mevcut, keskin, yumuşak, kapsül) aynı uygulamada
  yalnız rol tokenları değiştirilerek yan yana gösterildi; keskin seçildi. Değerler: kart ve iç kutu köşesi 0, kontrol /
  segment / açılan katman 2 px, etiket ve çubuk 0; kart çizgisi `--line-strong`; başlık kalın (700) ve −0,03em; etiket
  500 ağırlık, 0,14em aralık; bölüm başlığı 22 px (640 px altında 20: uzun başlık iki satıra bölünüyordu). Tablo sütun
  başlıkları `--label-tracking-dense` kullanır: aralıklı etiket `/karne` tablosunda sütunları daraltıp başlıkları ve
  "14 gün" hücresini kırıyordu. Yukarıdaki "kart 8 / iç kutu 4, başlık 600" değerleri bu maddeyle geçersiz.
  Ölçüldü (12 sayfa × 375 / 768 / 1280 px, boşluk turundan önceki kayda göre): taşma 0, yeni kırpılma 0, satır kırılması
  değişen metin yok, yükseklik farkı en çok %1,2. İki temada Genel bakış'a gözle bakıldı; diğer sayfalar koyu temada
  ve üzerine gelme durumları ölçülmedi. Hap biçimi yalnız AI düğmesi ailesinde ve alt sekme ikonunda kaldı
- **Renk "lacivert ve pirinç", köşeler yumuşak (aynı gün, kullanıcı seçimi; yukarıdaki "keskin" değerlerini geçersiz kılar).**
  Beş karakter (mevcut, mürekkep ve sarı, terminal, bakır ve kemik, lacivert ve pirinç) geçici bir önizleme sayfasında
  yalnız tokenlar ezilerek gerçek uygulamada gösterildi. Seçilen: soğuk kâğıt (`--bg` #e9edf2), lacivert mürekkep ve eylem
  düğmesi (`--accent-surface` #12233b), pirinç vurgu (`--gold` #765610); koyu temada lacivert zemin (#0a101a). Yalnız nötr
  ve altın tokenları değişti; yeşil, kırmızı, mavi ve spinner renkleri aynı. Başlık 600 ağırlık, −0,02em; etiket aralığı
  0,1em. Kullanıcı köşesiz kartı "çok keskin" buldu: kart 8, iç kutu / açılan katman / segment rayı 6, düğme ve girdi 4,
  etiket ve çubuk 2 px. Yeni rol tokenları `--font-heading` ve `--font-label` (varsayılan `inherit`; web font yüklenmez
  kararı sürüyor). Ölçüldü: 10 sayfa 1280 px ve 4 sayfa 375 px, iki temada tüm görünür metin: 4,5 altı kontrast 0, taşma 0.
  **Ölçülmedi:** pencereler (yorum, yasal uyarı, mobil menü) yeni paletle, grafik içi SVG metinleri, üzerine gelme
  durumları; marka ikonu ve og görseli eski zeytin/altın paletinde
- **Kalan:** gezinme düğmeleri 500 ağırlıkta (bilinçli), AI düğme ailesi hap biçiminde (bilinçli); genişlik, yükseklik
  ve `min-height` değerleri (44 px dokunma hedefi dışında) hâlâ çıplak px

## Ortak bileşen seti (2026-12-25, commit edilmedi)

Denetim: 41 ham düğme ekranda 22 ayrı görünüşteydi, 12 açılır başlık 6, 7 tablo 4, metin içi bağlantı 6; bir bağlantı
tarayıcı mavisindeydi, beş iç bağlantı tam sayfa yeniden yüklüyordu. Artık bu ögeler yalnız `components/ui`'den çıkar.

- **Bileşenler:** `Button` (tür zorunlu: `primary`, `secondary`, `quiet`, `text`, `link`, `icon`, `bare`), `Field` /
  `TextInput`, `Select` (`inline` / `field`), `Disclosure` (`section` / `note`), `DataTable`, `TextLink`; önceden var olan
  `SegmentedControl` ve `InfoTooltip`. Görünüş tek dosyada: `styles/_ui.scss`, `index.scss`'in **en sonunda**; değerler
  `_tokens.scss` rol tokenlarından (yeni: `--focus-ring/-offset`, `--disabled-opacity`, `--link-color`, `--table-*`,
  `--field-pad`, `--field-label-size`, `--disclosure-size`)
- **Kural:** bölüm stilleri bu ögelerin yerleşimini (kenar boşluğu, hizalama, asgari yükseklik) yazabilir, görünüşünü
  yazmaz. `_ui.scss` tek sınıflı seçici kullandığı için bağlama özgü yerleşim kuralı `.ui-disclosure.market-product > summary`
  gibi iki sınıfla yazılır; dar yerde ölçü token üzerinden sıkılır (`.article-table { --table-pad-x }`)
- **`bare` türü** (19 kullanım) bileşik denetimlerin parçasıdır: sekmeler, menü tetikleyicileri, gösterge satırı açıcı,
  grafik katman anahtarları, tema düğmesi, AI düğmesi ailesi. Görünüşleri kendi sınıflarından gelir; yani bunlar
  yeknesaklaştırılmadı, yalnız `type`, odak ve bekçi kapsamına girdi
- **Bekçi `src/app/elementGuard.test.ts`:** `components/ui` dışında ham `<button>`, `<input>`, `<textarea>`, `<select>`,
  `<details>`, `<summary>`, `<table>` ve site içi düz `<a href="/…">` (çapa ve dosya hariç) reddedilir
- **Ön render eşitlendi:** `generate-seo-pages.mjs` tabloya `ui-table`, metin içi bağlantıya `ui-link` sınıfını basar.
  Ön render'daki `<details>` ve düğmeler üreticide elle yazılıdır, bekçinin dışındadır
- **Görünür değişiklikler:** tablo sütun başlıkları her tabloda büyük harfli etiket; açılır başlıkların hepsinde sağda
  açılınca çarpıya dönen artı (yardımcı notlarda solda); kapat düğmeleri tek biçim (yorum penceresindeki yuvarlak çerçeve
  kalktı); "Ayrıntılar ↗" altın renk; metin içi bağlantılar altın + altı çizili, ağırlığı çevresinden; getiri hesabının
  vade seçicisi ok tuşlarıyla çalışır; odak halkası 2 px uzaklıkta (sekmeler ve grafik içe dönük kalır)
- **Ölçüldü (11 sayfa, 1280 px, aydınlık tema):** düğme 22 → 5 tarif (tür başına bir), girdi 2 → 1, açılır başlık 6 → 2
  (+ bağlama özgü renk), tablo 4 → 1, metin içi bağlantı 6 → 1; taşma 0. 375 px'te Piyasalar, Model, Senaryolar ve
  `/karne` gözle ve taşma ölçümüyle kontrol edildi (karne tablosu 327/327)
- **İkinci tur (aynı gün):** ortak ögelerin metin kontrastı sekiz sayfada iki temada ölçüldü, 4,5'in altında öge yok.
  Koyu temada yasal uyarı penceresi, yorum penceresi, hata ekranı (işaretleme sayfaya elle eklenerek), gün gezinme çubuğu
  ve 375 px'te mobil menü gözle kontrol edildi. Mobil menüde iki eski kural ortak bileşeni eziyordu ve kaldırıldı:
  `.mobile-sheet button { font:inherit }` (kapat düğmesinin puntosunu sıfırlıyordu) ve `.mobile-head input / button`
  (arama kutusuna ve kapat düğmesine ayrı zemin ve çerçeve veriyordu). **Ders:** etiket adıyla yazılmış bağlam kuralı
  (`.x button`) tek sınıflı `.ui-btn`'i özgüllükle yener; yeni kural yazarken sınıfa bağla. **Ölçülmedi:** üzerine gelme
  durumları; hata ekranının gerçek bir hatayla tetiklenmiş hâli
- `/rehber` kartlarında bağlantının kendi rengi tarayıcı varsayılanı; çocukların hepsi renkli olduğu için görünmez (dokunulmadı)

## Sekme numaraları kalktı, sekme değişince içerik başa gelir (2026-12-25, commit edilmedi)

- Sekme çubuğundaki `01`–`05` numaraları kaldırıldı (`VIEWS` artık `[anahtar, tam ad, kısa ad]`, `.tab-number` yok);
  yukarıdaki bölümlerde geçen "numara + tam ad" ve "01 Genel bakış…" ifadeleri eski
- **Sekme kullanıcı eliyle değişince** (`DashboardPage.select` → `alignPanel`) yeni içeriğin başı sekme çubuğunun hemen
  altına kaydırılır: masaüstünde menü 60 + çubuk + 12 px, mobilde (çubuk altta) 72 px; yer `panelOffset` ile ölçülür.
  Açık sekmeye yeniden basmak da başa döndürür. Tıklamada odak içeriğe (`tabpanel`) geçer, ok tuşlarında sekmede kalır.
  İlk açılışta ve `/panel/:slug` ya da çapa ile gelindiğinde çalışmaz (onların kendi kaydırması var). Hareket bitince
  (650 ms) tek düzeltme geçişi: ilk kez açılan sekmenin içeriği bağlanırken yerleşim 21 px kayıyordu; okuyucu bu arada
  kendisi kaydırdıysa dokunulmaz. `prefers-reduced-motion`'da anlık
- Sonuç: sayfa en üstteyken sekme değiştirmek de kaydırır ve başlıktaki fiyat kartı ekranın üstüne çıkar (kullanıcı isteği:
  her sekme değişiminde ilk bileşene odaklan)

## Mobil alt sekme çubuğu kaydırınca çekilir (2026-12-25, commit edilmedi)

- `app/useHideOnScroll.ts`: 640 px altında aşağı kaydırınca (12 px eşik) kök ögeye `tabs-hidden` sınıfı konur, yukarı
  kaydırınca (6 px) kalkar; sayfanın ilk 80 pikselinde ve sonunda çubuk her zaman görünür. Çubuk `translateY(100%)` ile
  çekilir, AI düğmesi ve balonu `translate:0 65px` ile onun yerine iner (ayrı bileşenler, aynı sınıfı okurlar); masaüstünde
  sınıf etkisiz. `prefers-reduced-motion`'da geçiş yok
- `showTabs(ms)`: sekme değişimindeki programlı kaydırma aşağı yönlü olabildiği için `alignPanel` çubuğu 1200 ms sabitler;
  klavye odağı çubuğa gelince de çubuk görünür
- Ölçüldü (375×812): aşağı kaydırınca çubuk 747 → 812, düğme 735 → 800; 80 px yukarı kaydırınca ikisi geri; sekme
  değişiminden sonra çubuk görünür ve içerik 72 pikselde; taşma 0. Sayfa sonu kuralı ölçümden sonra eklendi, ölçülmedi
- **Tuzak:** kanca `requestAnimationFrame` kullanır; arka plandaki tarayıcı sekmesinde kare çizilmediği için ölçüm
  "hiç gizlenmiyor" gösterir. Kaydırma ve canlandırma ölçümleri öndeki sekmede yapılmalı

## Merkezi bekleme bileşeni (2026-12-25, commit edilmedi)

Bu bölüm yukarıdaki "Yükleme göstergesi projeye özgü" ve "Spinner nerede dönüyor" maddelerini geçersiz kılar.
Denetim: gösterge veri bekleyen ~20 yerin altısında dönüyordu; geri kalanı düz yazı ya da tire gösteriyor, beş ayrı boş
durum stili vardı ve "bekleniyor" ile "ulaşılamıyor" aynı yazıyla anlatılıyordu.

- **Gösterge fiyat çizgisi** (`components/Spinner.tsx` + `styles/_spinner.scss`; üç seçenek, sikke / fiyat çizgisi /
  mumlar, önizlemede gösterilip seçildi): logodaki analiz oku çizgi olarak çizilir (`--text-strong`), ucunda pirinç nokta
  atar (`--gold-fill`), altında soluk iz durur. Döngü 1,8 sn; 22 px altında çizgi kalınlaşır ve hale gizlenir.
  `--spinner-*` tokenları kaldırıldı; `MIN_SPINNER_MS` 1100
- **`components/ui/DataState`** veri bekleyen ya da boş kalan her yerin tek gösterimi: `loading` iken gösterge + `label`,
  değilken çocuk metin (neden boş). Üç biçim: `block` (boş bölüm/kart, 44 px, kesik çerçeve), `row` (liste/kart içi satır,
  22 px), `value` (tek sayının yeri, 16 px; boşken tire). Stil `_ui.scss`, ölçüler `--state-*` tokenları
- **Bekçi** (`elementGuard.test.ts`): `components/ui` dışında `<Spinner>` ve eski sınıflar (`data-empty`, `analysis-empty`,
  `market-table-empty`, `loading-row`, `ai-state`, `value-placeholder`, `trend-skeleton`) reddedilir
- **"Bekleniyor" nereden bilinir:** piyasa verisi `status.busy`, model `modelStatus === 'loading'`; canlı kotasyonların
  yükleme durumu olmadığı için `app/useGrace` (açılıştan sonraki 15 sn) kullanılır, sonra boş değer "yok" sayılır.
  Asgari görünme süresi (`useMinVisible`) yalnız getiri hesabı, işlem bölgeleri ve trendde; diğer yerlerde gösterge
  veri hızlı gelirse kısa görünür
- Bağlanan yerler: başlık (canlı fiyat, günlük hareket, USD/TRY, üç yuva, makro tarih), tahmin kartları, merdiven,
  momentum özeti ve bölümü, trend, teknik göstergeler, katkı özeti, karne, ziynet, haberler, getiri hesabı (kur ve sonuç),
  işlem bölgeleri, yorum penceresi ve sayfası, sayfa parçası yüklenirken. Boş durum metinleri "bekleniyor" yerine sebebi
  söyler ("Model servisine ulaşılamıyor…")
- Ölçüldü (yerel): Senaryolar açılışında iki blok 0,8 sn, üç değer göstergesi 2,4 sn döndü; 375 px Piyasalar'da ziynet
  bloğu ve iki değer göstergesi, taşma 0. **Ölçülmedi:** "ulaşılamıyor" hâlleri (servis kapalıyken), aydınlık temada
  bekleme anı, `/karne` yenilemesi ve Yenile düğmesi (gösterge eklenmedi), ana grafiğin "Model bekleniyor" etiketi (yazı kaldı)
- **Servis kapalıyken ölçüldü (ikinci tur; API'si kapalı adrese bakan ikinci vite, `VITE_API_BASE=http://127.0.0.1:9 npx vite
  --port 5199`):** iki yer sonsuza kadar "bekleniyor"da kalıyordu ve düzeltildi. (1) `useForecastModel` girdi tarihi
  gelmeyince `loading`'de takılıyordu; artık girdi çekimi bitmiş ve tarih yoksa `fallback` (yeni parametre `sourcePending`
  = `status.busy`). (2) Trend `candles` boşken hep bekliyordu; artık yalnız `status.busy` iken. `useGrace` süreyi bileşen
  bağlanınca değil sayfa açılınca başlatır (`performance.now()`). Sonuç: 18 sn sonra beş sekmede dönen gösterge 0, her boş
  yer sebebini yazıyor, taşma 0; aydınlık temada bekleme ve boş hâller gözle kontrol edildi
- **Tuzak:** `re.sub(r"\.ai-state \{…")` gibi sınıfla başlayan silme deseni `.ai-page .ai-state {` satırının yalnız
  sonunu siler ve kalan `.ai-page ` bir sonraki kuralın seçicisine yapışır; satır başına (`^`) bağla

## `/karne` kimlik denemesi geri alındı (2026-12-24)

Sayfa aynı gün serif başlık yüzü (Besley), "ayar damgası" kartuşları ve vade defteriyle yeniden kurulup `1f625b1`
ile canlıya çıktı; kullanıcı dili "modern ve özgün değil" bulup geri aldırdı. Yazı tipi dosyaları, `Hallmark`
bileşeni, `scripts/karne-view.mjs` ve `--font-display` token'ı kaldırıldı; sayfa ve ön render önceki işaretlemede.
"Web font yüklenmez" kararı yine istisnasız geçerli.

- **Kalan iki düzeltme:** "Son güncelleme" metin tarih basar (`24 Aralık 2026`, iki tarafta) ve 375 px'te tablo
  kutusuna sığar (`_karne.scss`: terminal katmanının `padding:10px 8px` kuralı eski mobil daraltmayı eziyordu;
  ölçüldü 327/327 px)
- **Tuzak (denemede görüldü):** Docker derlemesi `pnpm install --frozen-lockfile` kullanır; `package.json`'a paket
  eklemek `pnpm-lock.yaml` güncellenmeden imajı kırar
- **Sıradaki yön yalnız makette:** tasarım tuvali "Karne sayfası: yeni yön (koni)". Ortalama yanılma konisi ana
  görsel, "dolu konuşur, boş susar" kuralı, tek yazı ailesi (Archivo, genişlik ekseni), mürekkep + tek sarı.
  Kullanıcı onaylamadan koda uygulanmaz

## Komutlar

```bash
backend/model-service/.venv/bin/python backend/model-service/scripts/build_xau_dataset.py
backend/model-service/.venv/bin/python -c "from app.services.trainer import train_model; print(train_model())"
backend/model-service/.venv/bin/python -m pytest backend/model-service/tests
backend/model-service/.venv/bin/python backend/model-service/scripts/export_frontend_fallback.py
backend/commentary-service/.venv/bin/python backend/commentary-service/scripts/check_llm.py --ping
backend/commentary-service/.venv/bin/python -m pytest backend/commentary-service/tests
cd frontend && node node_modules/vitest/vitest.mjs run
docker compose up -d --build
```
