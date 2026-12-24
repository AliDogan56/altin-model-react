import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteRoutes } from './site-routes.mjs';
import { parseInline } from './inline-links.mjs';
import { RULER_THRESHOLD, headerMarks, punchSvg, rulerPercent } from './karne-view.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteUrl = 'https://onsaltinanaliz.com';
const linkedInUrl = 'https://www.linkedin.com/in/ali-do%C4%9Fan-86b57721a/';

// Makale verisi tek bir JSON dosyasından okunur. Eskiden App.tsx string indeksiyle
// parse edilip Function() ile eval ediliyordu; kaynaktaki en küçük düzenleme build'i kırıyordu.
const articles = JSON.parse(await readFile(join(root, 'src/data/seo-articles.json'), 'utf8'));
const features = JSON.parse(await readFile(join(root, 'src/data/panel-features.json'), 'utf8'));
const sitePages = JSON.parse(await readFile(join(root, 'src/data/site-pages.json'), 'utf8'));
const karnePage = JSON.parse(await readFile(join(root, 'src/data/scorecard-page.json'), 'utf8'));
const karneSnapshot = JSON.parse(await readFile(join(root, 'src/data/scorecard-snapshot.json'), 'utf8'));
const rawBaseHtml = await readFile(join(root, 'dist/index.html'), 'utf8');
const today = new Date().toISOString().slice(0, 10);
const RELATED_COUNT = 5;
// Ön render edilen sayfalarda da tam uyarı bulunmalı: Google'ın indekslediği ve
// JavaScript çalışmadan görülen sürüm bunlar.
const LEGAL = `<section class="legal-note"><h2>Yasal uyarı ve sorumluluk reddi</h2>
        <p>Bu sitede yer alan bilgi, yorum, tahmin ve tavsiyeler <strong>yatırım danışmanlığı kapsamında değildir</strong>. Yatırım danışmanlığı hizmeti, yetkili kuruluşlar tarafından kişilerin risk ve getiri tercihleri dikkate alınarak kişiye özel sunulur. Buradaki içerik geneldir; mali durumunuza ve risk-getiri tercihlerinize uygun olmayabilir.</p>
        <p>Fiyat tahminleri geçmiş verilerden türetilmiş istatistiksel kestirimlerdir; kesinlik, isabet ya da kâr garantisi taşımaz. Veriler üçüncü taraf kaynaklardan alınır ve doğruluğu garanti edilmez; gösterge niteliğindedir.</p>
        <p>Bu platform hiçbir finansal ürün için alım-satım teklifi ya da çağrısı değildir. İçeriğe dayanarak alınan kararlardan ve doğabilecek doğrudan veya dolaylı zararlardan site sahibi sorumlu tutulamaz. Yatırım kararlarınızın sorumluluğu size aittir.</p>
        <nav aria-label="Site bilgileri"><a href="/karne">Tahmin isabet karnesi</a> · <a href="/hakkimizda">Hakkımızda</a> · <a href="/yazar">Yazar ve metodoloji</a> · <a href="/iletisim">İletişim</a> · <a href="/gizlilik">Gizlilik</a></nav></section>`;
/* Rota parçaları tembel yüklenir (app/App.tsx). Ön render edilen sayfa kendi
   parçasını baştan istesin diye manifestten parça ve bağımlılıkları çözülür;
   giriş paketinin zaten yüklediği ortak parçalar atlanır. Ölçüm: preload'suz
   makale sayfası parçayı ana paket **çözüldükten sonra** istiyordu, bir
   gidiş-dönüş daha. */
const manifest = JSON.parse(await readFile(join(root, 'dist/.vite/manifest.json'), 'utf8'));
const chunkClosure = key => {
  const seen = new Set();
  const walk = k => { const e = manifest[k]; if (!e || seen.has(k)) return; seen.add(k); (e.imports ?? []).forEach(walk); };
  walk(key);
  return seen;
};
const entryChunks = chunkClosure(Object.keys(manifest).find(k => manifest[k].isEntry));
const withPreload = (html, source) => {
  if (!manifest[source]) throw new Error(`Manifestte rota parçası yok: ${source}`);
  const links = [...chunkClosure(source)].filter(k => !entryChunks.has(k))
    .map(k => `<link rel="modulepreload" crossorigin href="/${manifest[k].file}" />`);
  return html.replace('</head>', `    ${links.join('\n    ')}\n  </head>`);
};
const ROUTE = { panel: 'src/pages/DashboardRoute.tsx', article: 'src/pages/ArticlePage.tsx',
  guideHub: 'src/pages/GuideHubPage.tsx', panelHub: 'src/pages/PanelHubPage.tsx', site: 'src/pages/SitePageView.tsx',
  commentary: 'src/pages/CommentaryPage.tsx', scorecard: 'src/pages/ScorecardPage.tsx' };
/* Günün AI yorumu; her ön render edilmiş altbilgiden bağlanır ki 40+ sayfa ona iç bağlantı versin. */
const YORUM_LINK = '<a href="/yorum">Bugünkü ons altın yorumu</a>';
const YORUM_TITLE = 'Ons Altın Yorumu Bugün';   // content/site.ts PAGE_META.commentary ve commentary_page.PAGE_TITLE ile aynı

const categories = [...new Set(articles.map(article => article.category))];
const byCategory = category => articles.filter(article => article.category === category);

/* `url` yazar sayfasına bakar: Article şemasının author'ı tıklanabilir bir
   kimliğe bağlanmadığında E-E-A-T sinyali zayıf kalıyor. */
const creator = {
  '@type': 'Person', '@id': `${siteUrl}/#creator`, name: 'Ali Doğan',
  url: `${siteUrl}/yazar`, mainEntityOfPage: `${siteUrl}/yazar`,
  sameAs: [linkedInUrl], jobTitle: 'Geliştirici ve içerik yazarı',
  knowsAbout: ['altın piyasası', 'XAU/USD', 'makroekonomik göstergeler', 'zaman serisi tahmini'],
};

const escapeHtml = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
/* Dizine açık panel sayfaları her ön render edilmiş altbilgiden bağlanır; React
   tarafındaki karşılığı SiteFooter'daki "Canlı analizler" sütunu, liste aynı kuraldan
   gelir (`sections` taşıyan paneller). Ölçüldü (24 Aralık 2026): `/panel` dizinine
   hiçbir sayfadan bağlantı yoktu ve Google onu hiç taramamıştı; noindex paneller ise
   dizine açık olanlardan daha çok bağlantı alıyordu. */
const indexedFeatures = features.filter(feature => feature.sections?.length);
const shortPanelTitle = feature => feature.title.split(':')[0].trim();
const PANEL_NAV = `<nav aria-label="Canlı analizler"><h2>Canlı analizler</h2><ul>${indexedFeatures.map(feature => `<li><a href="/panel/${escapeHtml(feature.slug)}">${escapeHtml(shortPanelTitle(feature))}</a></li>`).join('')}<li><a href="/panel">Tüm panel bölümleri</a></li></ul></nav>`;

const jsonLd = value => `<script type="application/ld+json">${JSON.stringify(value).replaceAll('</script', '<\\/script')}</script>`;

const setMeta = (html, key, value, property = false) => {
  const attr = property ? 'property' : 'name';
  const pattern = new RegExp(`<meta\\s+${attr}="${key}"[^>]*>`, 'i');
  const tag = `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`;
  return pattern.test(html) ? html.replace(pattern, tag) : html.replace('</head>', `    ${tag}\n  </head>`);
};
const replaceAttribute = (html, selector, attribute, value) => {
  const pattern = new RegExp(`(<${selector}[^>]*${attribute}=")[^"]*("[^>]*>)`, 'i');
  return html.replace(pattern, `$1${escapeHtml(value)}$2`);
};

// Anasayfadan devralınan ve makale sayfasında yanlış olan şemaları temizle.
const dropSchema = (html, type) => html.replace(
  new RegExp(`\\s*<script type="application/ld\\+json">\\s*\\{[^<]*?"@type":\\s*"${type}"[\\s\\S]*?</script>`, 'ig'), '');

/** Dönen pencere: her makale kendisinden sonraki N makaleye link verir.
 *  Eski slice(0,5) her zaman ilk beşi seçtiği için 15 sayfa hiç iç link almıyordu. */
const relatedOf = index => Array.from({ length: RELATED_COUNT },
  (_, offset) => articles[(index + offset + 1) % articles.length]);

/* Arama sonucundan gelen okuyucuyu konunun canlı karşılığına götürür.
   Ön render edilen sürümde de bulunmalı: Google'ın gördüğü ve JavaScript
   çalışmadan görünen HTML bu. */
const panelBySlug = new Map(features.map(feature => [feature.slug, feature]));
const panelJump = article => {
  const feature = panelBySlug.get(article.panel);
  return feature ? `<p class="article-jump"><a href="/panel/${escapeHtml(feature.slug)}">${escapeHtml(feature.title)} →</a> <small>canlı veride, hesaplanmış hâliyle</small></p>` : '';
};

/* Panel dışı canlı sayfaya ikinci çağrı kartı (ör. yorum rehberi → /yorum); ArticlePage ile aynı işaretleme. */
const liveCta = article => article.liveCta ? `<aside class="article-cta">
          <p>${escapeHtml(article.liveCta.eyebrow)}</p>
          <h2>${escapeHtml(article.liveCta.title)}</h2>
          <p>${escapeHtml(article.liveCta.summary)}</p>
          <p><a class="article-cta-link" href="${escapeHtml(article.liveCta.href)}">${escapeHtml(article.liveCta.cta)} →</a></p>
        </aside>` : '';

const panelCta = article => {
  const feature = panelBySlug.get(article.panel);
  if (!feature) return '';
  return `<aside class="article-cta">
          <p>Bunu canlı veride gör</p>
          <h2>${escapeHtml(feature.title)}</h2>
          <p>${escapeHtml(feature.summary)}</p>
          <p><a class="article-cta-link" href="/panel/${escapeHtml(feature.slug)}">Panelde aç →</a></p>
        </aside>`;
};

/* Tablo ve liste blokları bot tarafından da görülmeli ve işaretleme
   `ArticlePage` ile **birebir** olmalı. Önceden saran div ve sınıflar
   basılmıyordu: ön render edilen tablo hem stilsiz kalıyor hem de
   `.article-table-wrap`'in `overflow-x:auto` koruması olmadığı için geniş
   tablolarda mobilde sayfayı yatay kaydırıyordu. */
const inlineHtml = text => parseInline(text).map(part => typeof part === 'string'
  ? escapeHtml(part) : `<a href="${escapeHtml(part.href)}">${escapeHtml(part.text)}</a>`).join('');

const sectionHtml = section => `<section><h2>${escapeHtml(section.heading)}</h2>${
  section.paragraphs.map(p => `<p>${inlineHtml(p)}</p>`).join('')}${
  section.list ? `<${section.list.ordered ? 'ol' : 'ul'} class="article-list">${section.list.items.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</${section.list.ordered ? 'ol' : 'ul'}>` : ''}${
  section.table ? `<div class="article-table-wrap"><table class="article-table"><caption>${escapeHtml(section.table.caption)}</caption><thead><tr>${
    section.table.columns.map(c => `<th scope="col">${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${
    section.table.rows.map(r => `<tr>${r.map((c, i) => i === 0
      ? `<th scope="row">${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}</section>`;

const articleBody = (article, related) => `<main class="seo-prerender" data-seo-page="${escapeHtml(article.id)}">
      <nav aria-label="İçerik yolu"><a href="/">Ana Sayfa</a> / <a href="/rehber">Altın Rehberi</a> / ${escapeHtml(article.title)}</nav>
      <article>
        <header><p>${escapeHtml(article.keyword)}</p><h1>${escapeHtml(article.title)}</h1><p>${escapeHtml(article.summary)}</p></header>
        <p>${escapeHtml(article.intro)}</p>
        ${panelJump(article)}
        ${article.sections.map(sectionHtml).join('\n        ')}
        <section><h2>Özet: ${escapeHtml(article.keyword)}</h2><ul>${article.points.map(point => `<li>${escapeHtml(point)}</li>`).join('')}</ul></section>
        <section><h2>Sık sorulan sorular</h2>${article.faq.map(item => `<h3>${escapeHtml(item.q)}</h3><p>${escapeHtml(item.a)}</p>`).join('')}</section>
        ${panelCta(article)}
        ${liveCta(article)}
        <p><small>Son güncelleme: ${escapeHtml(article.updated)}</small></p>
      </article>
      <nav aria-label="İlgili rehberler"><h2>İlgili Ons Altın Rehberleri</h2><ul>${related.map(item => `<li><a href="/rehber/${escapeHtml(item.id)}">${escapeHtml(item.title)}</a></li>`).join('')}</ul></nav>
      <footer>${PANEL_NAV}${LEGAL}<p>Projenin yaratıcısı: <a href="${linkedInUrl}" rel="me">Ali Doğan — LinkedIn</a></p><nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · ${YORUM_LINK} · <a href="/#rehberler">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;

for (const [index, article] of articles.entries()) {
  const url = `${siteUrl}/rehber/${article.id}`;
  const title = `${article.seoTitle || article.title} | Ons Altın Analiz`;
  const related = relatedOf(index);
  const graph = [
    {
      '@type': 'Article', headline: article.title, description: article.summary,
      mainEntityOfPage: url, url, image: `${siteUrl}/social-preview-v1.png`,
      author: { '@id': `${siteUrl}/#creator` },
      publisher: { '@type': 'Organization', name: 'Ons Altın Analiz', url: siteUrl },
      datePublished: article.published || article.updated,
      dateModified: article.updated,        // build tarihi değil, içeriğin kendi tarihi
      inLanguage: 'tr-TR', articleSection: 'Ons Altın Rehberi', keywords: article.keyword
    },
    {
      '@type': 'FAQPage',
      mainEntity: article.faq.map(item => ({
        '@type': 'Question', name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a }
      }))
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Altın Rehberi', item: `${siteUrl}/rehber` },
        { '@type': 'ListItem', position: 3, name: article.title, item: url }
      ]
    },
    creator
  ];

  let html = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'WebApplication');
  html = html
    .replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`)
    .replace('<div id="root"></div>', `<div id="root">${articleBody(article, related)}</div>`)
    .replace('</head>', `    <meta property="article:section" content="Ons Altın Rehberi" />\n    <meta property="article:modified_time" content="${article.updated}" />\n    ${jsonLd({ '@context': 'https://schema.org', '@graph': graph })}\n  </head>`);
  /* Makale gövdesi ana pakette değil; sayfaya gömülür ki hidrasyon onu
     **eşzamanlı** okusun. Olmasaydı React hidrasyonda ön render edilen metni
     atıp veri gelene kadar yükleniyor gösterirdi — organik inişte içeriğin
     bir an kaybolması demek. Ek istek yok: aynı yanıtın içinde geliyor ve
     gzip'le ~3 KB tutuyor. */
  html = html.replace('</body>',
    `  <script type="application/json" id="makale-verisi">${
      JSON.stringify(article).replace(/</g, '\\u003c')}</script>\n  </body>`);
  html = replaceAttribute(html, 'link\\s+rel="canonical"', 'href', url);
  html = setMeta(html, 'description', article.summary);
  html = setMeta(html, 'keywords', `${article.keyword}, ons altın, altın analizi, altın fiyatları`);
  html = setMeta(html, 'og:type', 'article', true);
  html = setMeta(html, 'og:title', title, true);
  html = setMeta(html, 'og:description', article.summary, true);
  html = setMeta(html, 'og:url', url, true);
  html = setMeta(html, 'twitter:title', title);
  html = setMeta(html, 'twitter:description', article.summary);

  const output = join(root, 'dist/rehber', article.id, 'index.html');
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, withPreload(html, ROUTE.article));
}

/* ---- /panel/<slug> özellik sayfaları ----
   Her panel bölümünün kendi adresi var. Aynı içeriği 10 adreste sunmamak için her
   sayfa kendi başlığını, açıklamasını ve tanıtım metnini taşır; canonical kendine bakar. */
for (const [index, feature] of features.entries()) {
  const url = `${siteUrl}/panel/${feature.slug}`;
  const title = `${feature.seoTitle} | Ons Altın Analiz`;
  const others = indexedFeatures.filter(item => item.slug !== feature.slug);
  const fallback = `<main class="seo-prerender" data-seo-page="panel-${escapeHtml(feature.slug)}">
      <nav aria-label="İçerik yolu"><a href="/">Canlı Panel</a> / ${escapeHtml(feature.title)}</nav>
      <article>
        <header><h1>${escapeHtml(feature.title)}</h1><p>${escapeHtml(feature.summary)}</p></header>
        <p>${escapeHtml(feature.intro)}</p>
        ${(feature.sections ?? []).map(sectionHtml).join('\n        ')}
        <p><a href="/">Canlı panelde bu bölümü aç</a></p>
      </article>
      <nav aria-label="Diğer panel bölümleri"><h2>Panelin diğer bölümleri</h2><ul>${others.map(item => `<li><a href="/panel/${escapeHtml(item.slug)}">${escapeHtml(item.title)}</a></li>`).join('')}</ul></nav>
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · ${YORUM_LINK} · <a href="/rehber">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;
  const schema = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', name: feature.title, description: feature.summary, url, inLanguage: 'tr-TR',
      isPartOf: { '@type': 'WebSite', url: siteUrl, name: 'Ons Altın Analiz' } },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Canlı Panel', item: `${siteUrl}/` },
      { '@type': 'ListItem', position: 2, name: feature.title, item: url }] },
    creator] };
  let html = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'WebApplication')
    .replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(title)}</title>`)
    .replace('<div id="root"></div>', `<div id="root">${fallback}</div>`)
    .replace('</head>', `    ${jsonLd(schema)}\n  </head>`);
  html = replaceAttribute(html, 'link\\s+rel="canonical"', 'href', url);
  /* Anlatısı olmayan panel sayfası dizine girmemeli: React o adreste panonun
     kendisini render ediyor, yani 11 URL'de aynı sayfa. `follow` kalır ki
     buradaki iç bağlantılar yine taransın. Ölçüm: 28 Ağustos Coverage
     raporunda 11 panel URL'inin 11'i de "dizine eklenmedi" durumundaydı. */
  if (!feature.sections?.length) html = setMeta(html, 'robots', 'noindex,follow');
  html = setMeta(html, 'description', feature.summary);
  html = setMeta(html, 'og:title', title, true);
  html = setMeta(html, 'og:description', feature.summary, true);
  html = setMeta(html, 'og:url', url, true);
  html = setMeta(html, 'twitter:title', title);
  html = setMeta(html, 'twitter:description', feature.summary);
  await mkdir(join(root, 'dist/panel', feature.slug), { recursive: true });
  await writeFile(join(root, 'dist/panel', feature.slug, 'index.html'), withPreload(html, ROUTE.panel));
}

/* ---- /panel dizin sayfası ----
   /panel daha önce 301 ile /panel/ adresine gidip 403 veriyordu (dizin listesi kapalı).
   Artık gerçek bir hedef sayfa; hem kullanıcı hem tarayıcı için tutarlı. */
const panelHubBody = `<main class="seo-prerender" data-seo-page="panel-hub">
      <nav aria-label="İçerik yolu"><a href="/">Canlı Panel</a> / Panel Bölümleri</nav>
      <header><h1>Panel Bölümleri</h1><p>Canlı ons altın panelinin ${features.length} bölümü; her biri kendi sayfasından da açılabilir.</p></header>
      <ul>${features.map(feature => `<li><a href="/panel/${escapeHtml(feature.slug)}"><strong>${escapeHtml(feature.title)}</strong></a> — ${escapeHtml(feature.summary)}</li>`).join('\n      ')}</ul>
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · <a href="/rehber">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;
let panelHubHtml = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'WebApplication')
  .replace(/<title>[^<]*<\/title>/i, '<title>Panel Bölümleri | Ons Altın Analiz</title>')
  .replace('<div id="root"></div>', `<div id="root">${panelHubBody}</div>`)
  .replace('</head>', `    ${jsonLd({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', name: 'Panel Bölümleri', url: `${siteUrl}/panel`,
      description: `Canlı ons altın panelinin ${features.length} bölümü.`, inLanguage: 'tr-TR',
      isPartOf: { '@type': 'WebSite', url: siteUrl, name: 'Ons Altın Analiz' } },
    { '@type': 'ItemList', numberOfItems: features.length,
      itemListElement: features.map((feature, index) => ({ '@type': 'ListItem', position: index + 1, name: feature.title, url: `${siteUrl}/panel/${feature.slug}` })) },
    creator] })}\n  </head>`);
panelHubHtml = replaceAttribute(panelHubHtml, 'link\\s+rel="canonical"', 'href', `${siteUrl}/panel`);
const panelHubHtmlDescription = `Canlı ons altın panelinin ${features.length} bölümü: tahmin, grafik, trend, pivot seviyeleri, momentum, teknik göstergeler, ziynet fiyatları ve modelin isabet karnesi.`;
panelHubHtml = setMeta(panelHubHtml, 'description', panelHubHtmlDescription);
panelHubHtml = setMeta(panelHubHtml, 'og:description', panelHubHtmlDescription, true);
panelHubHtml = setMeta(panelHubHtml, 'twitter:description', panelHubHtmlDescription);
panelHubHtml = setMeta(panelHubHtml, 'og:title', 'Panel Bölümleri | Ons Altın Analiz', true);
panelHubHtml = setMeta(panelHubHtml, 'og:url', `${siteUrl}/panel`, true);
await mkdir(join(root, 'dist/panel'), { recursive: true });
await writeFile(join(root, 'dist/panel/index.html'), withPreload(panelHubHtml, ROUTE.panelHub));

/* ---- /rehber dizin sayfası ----
   Navbar'daki 31 kalemlik açılır liste yerine gerçek bir hedef sayfa; breadcrumb de buraya işaret eder. */
const hubBody = `<main class="seo-prerender" data-seo-page="hub">
      <nav aria-label="İçerik yolu"><a href="/">Ana Sayfa</a> / Altın Rehberi</nav>
      <header><h1>Ons Altın Rehberi</h1><p>Canlı fiyatı okumaktan model tahminlerini değerlendirmeye, gram ve ziynet altın hesabından alım satım pratiğine kadar ${articles.length} rehber; ${categories.length} başlık altında toplandı.</p></header>
      ${categories.map(category => `<section><h2>${escapeHtml(category)}</h2><ul>${byCategory(category).map(article => `<li><a href="/rehber/${escapeHtml(article.id)}"><strong>${escapeHtml(article.title)}</strong></a> — ${escapeHtml(article.summary)}</li>`).join('')}</ul></section>`).join('\n      ')}
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;

const hubSchema = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'CollectionPage', name: 'Ons Altın Rehberi', url: `${siteUrl}/rehber`,
    description: `Ons altın, gram altın ve ziynet altın üzerine ${articles.length} rehber.`,
    inLanguage: 'tr-TR', isPartOf: { '@type': 'WebSite', url: siteUrl, name: 'Ons Altın Analiz' } },
  { '@type': 'ItemList', numberOfItems: articles.length,
    itemListElement: articles.map((article, index) => ({ '@type': 'ListItem', position: index + 1, name: article.title, url: `${siteUrl}/rehber/${article.id}` })) },
  { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: `${siteUrl}/` },
    { '@type': 'ListItem', position: 2, name: 'Altın Rehberi', item: `${siteUrl}/rehber` }] },
  creator] };

let hubHtml = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'WebApplication')
  .replace(/<title>[^<]*<\/title>/i, '<title>Ons Altın Rehberi | Ons Altın Analiz</title>')
  .replace('<div id="root"></div>', `<div id="root">${hubBody}</div>`)
  .replace('</head>', `    ${jsonLd(hubSchema)}\n  </head>`);
hubHtml = replaceAttribute(hubHtml, 'link\\s+rel="canonical"', 'href', `${siteUrl}/rehber`);
const hubHtmlDescription = `Ons, gram ve ziynet altın üzerine ${articles.length} rehber, ${categories.length} başlık altında: fiyatı etkileyen faktörler, tahmin ve teknik analiz, işçilik hesabı, alım satım pratiği.`;
hubHtml = setMeta(hubHtml, 'description', hubHtmlDescription);
hubHtml = setMeta(hubHtml, 'og:description', hubHtmlDescription, true);
hubHtml = setMeta(hubHtml, 'twitter:description', hubHtmlDescription);
hubHtml = setMeta(hubHtml, 'og:title', 'Ons Altın Rehberi | Ons Altın Analiz', true);
hubHtml = setMeta(hubHtml, 'og:url', `${siteUrl}/rehber`, true);
await mkdir(join(root, 'dist/rehber'), { recursive: true });
await writeFile(join(root, 'dist/rehber/index.html'), withPreload(hubHtml, ROUTE.guideHub));


/* ---- Anasayfa ön render ----
   Eskiden <div id="root"></div> boş gidiyordu: tarayıcıya h1 dahil hiçbir gövde
   ulaşmıyor, 31 rehbere giden iç linkler yalnız JS çalışınca oluşuyordu. */
const homeFallback = `<main class="seo-prerender" data-seo-page="home">
      <header><h1>Canlı Ons Altın Tahmin ve Senaryo Analiz Paneli</h1><p>Canlı ONS/XAUUSD fiyatı, reel faiz ve dolar endeksi gibi makro girdilerle beslenen 7, 14 ve 30 günlük altın tahminleriyle birlikte sunulur.</p><p>Tahmin, eğitim ve hata ölçümü doğrudan XAU/USD günlük serisine dayanır. Bu platform eğitim ve araştırma amaçlıdır, yatırım tavsiyesi değildir.</p></header>
      <section><h2>Panel bölümleri</h2><p>Kendi anlatısı olan bölümler aşağıda; tümü <a href="/panel">Panel Bölümleri</a> sayfasında.</p>
        <ul>${indexedFeatures.map(feature => `<li><a href="/panel/${escapeHtml(feature.slug)}"><strong>${escapeHtml(feature.title)}</strong></a> — ${escapeHtml(feature.summary)}</li>`).join('\n        ')}</ul>
      </section>
      <section id="rehberler"><h2>Ons Altın Analizi ve Tahmin Rehberleri</h2><p>Canlı fiyatı doğru okumak, modeli değerlendirmek ve altını etkileyen ekonomik göstergeleri anlamak için hazırlanan ${articles.length} rehber. Tümü <a href="/rehber">Altın Rehberi</a> sayfasında.</p>
        ${categories.map(category => `<section><h3>${escapeHtml(category)}</h3><ul>${byCategory(category).map(article => `<li><a href="/rehber/${escapeHtml(article.id)}"><strong>${escapeHtml(article.title)}</strong></a> — ${escapeHtml(article.summary)}</li>`).join('')}</ul></section>`).join('\n        ')}
      </section>
      <footer>${PANEL_NAV}${LEGAL}<p>Projenin yaratıcısı: <a href="${linkedInUrl}" rel="me">Ali Doğan — LinkedIn</a></p><nav aria-label="Footer bağlantıları">${YORUM_LINK} · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;

const homeItemList = {
  '@context': 'https://schema.org', '@type': 'ItemList',
  name: 'Ons Altın Analizi ve Tahmin Rehberleri', numberOfItems: articles.length,
  itemListElement: articles.map((article, index) => ({
    '@type': 'ListItem', position: index + 1, name: article.title, url: `${siteUrl}/rehber/${article.id}`
  }))
};
const homeHtml = dropSchema(rawBaseHtml, 'ItemList')
  .replace('<div id="root"></div>', `<div id="root">${homeFallback}</div>`)
  .replace('</head>', `    ${jsonLd(homeItemList)}\n    ${jsonLd({ '@context': 'https://schema.org', ...creator })}\n  </head>`);

/* Kurumsal sayfalar da ön render edilir: YMYL kategorisinde Google'ın
   güven sinyali aradığı sayfalar bunlar ve JavaScript'siz görünmeleri gerekir. */
const sitePageBody = page => `<main class="seo-prerender" data-seo-page="${escapeHtml(page.slug)}">
      <nav aria-label="İçerik yolu"><a href="/">Ana Sayfa</a> / ${escapeHtml(page.title)}</nav>
      <article>
        <header><h1>${escapeHtml(page.title)}</h1><p>${escapeHtml(page.summary)}</p></header>
        ${page.sections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2>${section.paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('')}</section>`).join('\n        ')}
        <p><small>Son güncelleme: ${escapeHtml(page.updated)}</small></p>
      </article>
      <nav aria-label="Diğer sayfalar"><h2>Diğer sayfalar</h2><ul>${sitePages.filter(other => other.slug !== page.slug).map(other => `<li><a href="/${escapeHtml(other.slug)}">${escapeHtml(other.title)}</a></li>`).join('')}</ul></nav>
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · <a href="/rehber">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;

for (const page of sitePages) {
  const url = `${siteUrl}/${page.slug}`;
  const title = `${page.seoTitle} | Ons Altın Analiz`;
  let html = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'FAQPage');
  html = setMeta(html, 'description', page.summary);
  html = setMeta(html, 'og:title', title, true);
  html = setMeta(html, 'og:description', page.summary, true);
  html = setMeta(html, 'og:url', url, true);
  html = setMeta(html, 'twitter:title', title);
  html = setMeta(html, 'twitter:description', page.summary);
  html = html.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = replaceAttribute(html, 'link rel="canonical"', 'href', url);
  html = html.replace('</head>', `    ${jsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': url, url, name: title, description: page.summary,
        dateModified: page.updated, inLanguage: 'tr-TR', author: { '@id': `${siteUrl}/#creator` } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: page.title, item: url },
      ] },
      creator,
    ],
  })}\n  </head>`);
  html = html.replace('<div id="root"></div>', `<div id="root">${sitePageBody(page)}</div>`);
  await mkdir(join(root, 'dist', page.slug), { recursive: true });
  await writeFile(join(root, 'dist', page.slug, 'index.html'), withPreload(html, ROUTE.site));
}


/* /karne — modelin isabet karnesi (2026-12-24). Dış bağlantı alabilecek tek özgün
   veri bu ve kendi adresi yoktu. Tablo derlemede depodaki anlık görüntüden basılır
   (`scorecard-snapshot.json`; derleme ağa çıkmaz), tarayıcıda canlı servisle tazelenir.
   Hücre kuralları `features/scorecard/page.ts` → `karneCells` ile aynı olmalı. */
const trPct = (value, digits) => new Intl.NumberFormat('tr-TR', { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
const KARNE_CONFIDENT = 0.2;   // services/api/model.ts → CONFIDENT_WEIGHT
const karneCells = row => [
  `${row.horizon} gün`, row.oofRows.toLocaleString('tr-TR'), trPct(row.mae, 2),
  row.direction == null ? '—' : trPct(row.direction, 1),
  `${row.skill > 0 ? '+' : ''}${trPct(row.skill, 1)}`,
  row.weight >= KARNE_CONFIDENT ? 'Görüş var' : 'Görüş yok',
];
const trLongDate = iso => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
/* İşaretleme `pages/ScorecardPage.tsx` ile aynı sınıfları taşır; damga ve cetvel `karne-view.mjs`'ten. */
const trNum2 = value => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const karneHorizon = row => {
  const [horizon, days, mae, direction, skill] = karneCells(row);
  const view = row.weight >= KARNE_CONFIDENT;
  const line = (label, value) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
  return `<div class="karne-horizon${view ? '' : ' is-muted'}">
            <div class="karne-horizon-head"><strong>${escapeHtml(horizon)}</strong>${punchSvg('rect', view ? 'GÖRÜŞ VAR' : 'GÖRÜŞ YOK', 32, view)}</div>
            <p class="karne-figure">${escapeHtml(skill)}</p>
            <p class="karne-figure-label">${escapeHtml(karnePage.columns[4])}</p>
            <dl class="karne-lines">${line(karnePage.columns[3], direction)}${line(karnePage.columns[2], mae)}${line(karnePage.columns[1], days)}${line('Ağırlık', trNum2(row.weight))}</dl>
            <div class="karne-ruler" role="img" aria-label="Ağırlık ${trNum2(row.weight)}, eşik ${trNum2(RULER_THRESHOLD)}"><span class="karne-ruler-threshold"></span><span class="karne-ruler-mark" style="left:${rulerPercent(row.weight)}%"></span></div>
            <div class="karne-ruler-scale" aria-hidden="true"><span>0</span><span>eşik ${trNum2(RULER_THRESHOLD)}</span><span>1</span></div>
          </div>`;
};
const karneBody = `<main class="seo-prerender" data-seo-page="karne">
      <nav aria-label="İçerik yolu"><a href="/">Ana Sayfa</a> / ${escapeHtml(karnePage.title)}</nav>
      <article class="karne-page">
        <header>
          <p class="karne-kicker"><b>İSABET KARNESİ</b><span aria-hidden="true">·</span><span>Ölçüm tarihi ${escapeHtml(trLongDate(karneSnapshot.measuredAt))}</span></p>
          <h1>${escapeHtml(karnePage.title)}</h1><p class="karne-summary">${escapeHtml(karnePage.summary)}</p>
          <div class="karne-marks">${headerMarks(karneSnapshot.rows, karneSnapshot.measuredAt).map(([kind, label]) => punchSvg(kind, label, 34)).join('')}<small>Ölçen · örneklem · tarih</small></div>
        </header>
        <div class="karne-body">
        <div class="karne-ledger">${[...karneSnapshot.rows].sort((a, b) => b.horizon - a.horizon).map(karneHorizon).join('\n          ')}</div>
        <p class="karne-intro">${escapeHtml(karnePage.intro)}</p>
        <div class="article-table-wrap"><table class="article-table karne-table"><caption>${escapeHtml(karnePage.tableCaption)}</caption>
          <thead><tr>${karnePage.columns.map(column => `<th scope="col">${escapeHtml(column)}</th>`).join('')}</tr></thead>
          <tbody>${karneSnapshot.rows.map(row => { const [horizon, ...cells] = karneCells(row); return `<tr${row.weight >= KARNE_CONFIDENT ? '' : ' class="karne-muted"'}><th scope="row">${escapeHtml(horizon)}</th>${cells.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`; }).join('')}</tbody>
        </table></div>
        <p class="karne-meta"><small>Ölçüm tarihi: ${escapeHtml(trLongDate(karneSnapshot.measuredAt))} · Model <code>${escapeHtml(karneSnapshot.model)}</code></small></p>
        <div class="karne-sections">${karnePage.sections.map(section => `<section><h2>${escapeHtml(section.heading)}</h2><div>${section.paragraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('')}</div></section>`).join('\n        ')}</div>
        <p class="article-updated"><small>Son güncelleme: ${escapeHtml(trLongDate(karnePage.updated))}</small></p>
        </div>
      </article>
      <nav aria-label="İlgili sayfalar"><h2>İlgili sayfalar</h2><ul>${karnePage.links.map(link => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`).join('')}</ul></nav>
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · ${YORUM_LINK} · <a href="/rehber">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;
{
  const url = `${siteUrl}/${karnePage.slug}`;
  const title = `${karnePage.seoTitle} | Ons Altın Analiz`;
  const modified = [karnePage.updated, karneSnapshot.measuredAt].sort().at(-1);
  let html = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'FAQPage');
  html = setMeta(html, 'description', karnePage.summary);
  html = setMeta(html, 'og:title', title, true);
  html = setMeta(html, 'og:description', karnePage.summary, true);
  html = setMeta(html, 'og:url', url, true);
  html = setMeta(html, 'twitter:title', title);
  html = setMeta(html, 'twitter:description', karnePage.summary);
  html = html.replace(/<title>.*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = replaceAttribute(html, 'link rel="canonical"', 'href', url);
  html = html.replace('</head>', `    ${jsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': url, url, name: title, description: karnePage.summary,
        dateModified: modified, inLanguage: 'tr-TR', author: { '@id': `${siteUrl}/#creator` } },
      { '@type': 'Dataset', '@id': `${url}#veri`, name: 'Ons altın tahmin modelinin isabet ölçümleri',
        description: `XAU/USD için 7, 14 ve 30 günlük getiri tahminlerinin, modelin eğitimde görmediği günlerde ölçülen isabeti: ortalama mutlak hata, yön isabeti ve sıfır getiri kuralına göre beceri. Model sürümü ${karneSnapshot.model}.`,
        url, inLanguage: 'tr-TR', isAccessibleForFree: true, dateModified: karneSnapshot.measuredAt,
        creator: { '@id': `${siteUrl}/#creator` }, measurementTechnique: 'Purge uygulanmış genişleyen walk-forward doğrulama',
        variableMeasured: ['Ortalama mutlak hata (getiri)', 'Yön isabeti', 'Sıfır getiri kuralına göre beceri', 'Sınanan gün sayısı'],
        keywords: ['ons altın tahmini', 'XAU/USD', 'model isabeti', 'walk-forward'] },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: karnePage.title, item: url },
      ] },
      creator,
    ],
  })}\n  </head>`);
  html = html.replace('<div id="root"></div>', `<div id="root">${karneBody}</div>`);
  await mkdir(join(root, 'dist', karnePage.slug), { recursive: true });
  /* Başlık yüzü h1'de: stil dosyası gelene kadar beklenmesin diye iki dosya da önden istenir
     (Türkçe harfler latin-ext dosyasında). Dosya bulunamazsa derleme hata verir. */
  const fonts = (await readdir(join(root, 'dist/assets'))).filter(name => /^besley-.*\.woff2$/.test(name));
  if (fonts.length !== 2) throw new Error(`Başlık yüzü dosyaları bulunamadı: ${fonts.join(', ')}`);
  html = html.replace('</head>', `  ${fonts.map(name => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${name}" />`).join('\n    ')}\n  </head>`);
  await writeFile(join(root, 'dist', karnePage.slug, 'index.html'), withPreload(html, ROUTE.scorecard));
}

/* ---- /yorum: günün AI yorumu ----
   İçerik derlemede bilinmez (1–4 saatte bir yeniden yazılır). Burada yalnız kabuk
   basılır; iki SSI direktifi nginx'te her istekte yorum servisinin parçalarıyla
   doldurulur (frontend/nginx.conf `location = /yorum`, backend `commentary_page.py`).
   Başlık ve canonical statik: servis düşerse sayfa başlıksız kalmasın. Açıklama,
   paylaşım etiketleri ve Article şeması head parçasından; makale ve React'in
   hidrasyonda eşzamanlı okuduğu JSON (`#yorum-verisi`) gövde parçasından gelir.
   Statik açıklama/og etiketleri kaldırılır ki parçayla çift basılmasın. */
const yorumBody = `<main class="seo-prerender" data-seo-page="yorum">
      <nav aria-label="İçerik yolu"><a href="/">Ana Sayfa</a> / ${YORUM_TITLE}</nav>
      <!--# include virtual="/_yorum/body" -->
      <nav aria-label="İlgili sayfalar"><h2>İlgili sayfalar</h2><ul><li><a href="/rehber/ons-altin-yorum">Ons altın yorumu nasıl okunur</a></li><li><a href="/panel/altin-momentum-gucu">Gün içi momentum ve kırılım gücü</a></li><li><a href="/panel/altin-pivot-seviyeleri">Pivot seviyeleri</a></li><li><a href="/">Canlı ons paneli</a></li></ul></nav>
      <footer>${PANEL_NAV}${LEGAL}<nav aria-label="Footer bağlantıları"><a href="/">Canlı ons paneli</a> · <a href="/rehber">Altın rehberleri</a> · <a href="/sitemap.xml">Sitemap</a></nav></footer>
    </main>`;
const dropMeta = (html, key, property = false) =>
  html.replace(new RegExp(`\\s*<meta\\s+${property ? 'property' : 'name'}="${key}"[^>]*>`, 'i'), '');
let yorumHtml = dropSchema(dropSchema(rawBaseHtml, 'ItemList'), 'WebApplication')
  .replace(/<title>[^<]*<\/title>/i, `<title>${escapeHtml(YORUM_TITLE)} | Ons Altın Analiz</title>`)
  .replace('<div id="root"></div>', `<div id="root">${yorumBody}</div>`)
  .replace('</head>', `    <!--# include virtual="/_yorum/head" -->\n  </head>`);
for (const key of ['description', 'keywords', 'twitter:title', 'twitter:description']) yorumHtml = dropMeta(yorumHtml, key);
for (const key of ['og:type', 'og:title', 'og:description', 'og:url']) yorumHtml = dropMeta(yorumHtml, key, true);
yorumHtml = replaceAttribute(yorumHtml, 'link\\s+rel="canonical"', 'href', `${siteUrl}/yorum`);
await mkdir(join(root, 'dist/yorum'), { recursive: true });
await writeFile(join(root, 'dist/yorum/index.html'), withPreload(yorumHtml, ROUTE.commentary));

/* `lastmodSsi` taşıyan girdinin tarihi nginx SSI ile servisten gelir (sitemap.xml
   için `ssi_types application/xml`); statik `lastmod` yalnız yedek. */
const lastmodOf = route => route.lastmodSsi ? `<!--# include virtual="${route.lastmodSsi}" -->` : route.lastmod;
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${(await siteRoutes(today)).map(route => `  <url><loc>${siteUrl}${route.path}</loc><lastmod>${lastmodOf(route)}</lastmod><changefreq>${route.changefreq}</changefreq><priority>${route.priority}</priority></url>`).join('\n')}
</urlset>
`;

await writeFile(join(root, 'dist/index.html'), withPreload(homeHtml, ROUTE.panel));
await writeFile(join(root, 'dist/sitemap.xml'), sitemap);
console.log(`${articles.length} rehber + dizin + ${features.length} panel + ${sitePages.length} kurumsal sayfa + /karne + /yorum kabuğu, ön render edilmiş anasayfa ve sitemap oluşturuldu.`);
