import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Sitemap ve React Router aynı listeden beslenir; ikisi ayrı yazıldığında
 *  eklenen bir sayfa sitemap'e girip rotaya girmiyordu (ya da tersi).
 *  src/app/routes.ts aynı JSON'lardan aynı yolları üretir, routes.test.ts eşitliği doğrular. */
export const siteRoutes = async (today = new Date().toISOString().slice(0, 10)) => {
  const read = async name => JSON.parse(await readFile(join(root, 'src/data', name), 'utf8'));
  const articles = await read('seo-articles.json');
  const features = await read('panel-features.json');
  const pages = await read('site-pages.json');
  const karne = await read('scorecard-page.json');
  const karneSnapshot = await read('scorecard-snapshot.json');
  /* `lastmod` içeriğin kendi tarihidir, derleme tarihi değil: her dağıtımda bugüne
     çekilen tarih Google'a "değişti" der ama sayfa aynıdır; tutarsız lastmod toptan
     yok sayılır. Dizin sayfaları listeledikleri içeriğin en yeni tarihini taşır.
     Anasayfa canlı veri gösterdiği için derleme gününde kalır. */
  const indexed = features.filter(f => f.sections?.length);
  const newest = (items, fallback) => items.map(i => i.updated).filter(Boolean).sort().at(-1) ?? fallback;
  return [
    { path: '/', lastmod: today, changefreq: 'daily', priority: '1.0' },
    /* Günün AI yorumu 1–4 saatte bir yeniden yazılır; lastmod derlemede bilinemez.
       Sitemap'te bu girdinin tarihi nginx SSI ile yorum servisinden alınır
       (`lastmodSsi`, generate-seo-pages.mjs); `lastmod` yalnız yedek. */
    { path: '/yorum', lastmod: today, lastmodSsi: '/_yorum/lastmod', changefreq: 'hourly', priority: '0.9' },
    /* Karne: metnin ya da ölçüm anlık görüntüsünün en yeni tarihi (ikisi de depoda, derleme günü değil). */
    { path: `/${karne.slug}`, lastmod: [karne.updated, karneSnapshot.measuredAt].sort().at(-1), changefreq: 'weekly', priority: '0.8' },
    { path: '/rehber', lastmod: newest(articles, today), changefreq: 'weekly', priority: '0.9' },
    { path: '/panel', lastmod: newest(indexed, today), changefreq: 'weekly', priority: '0.9' },
    /* Yalnız kendi anlatısı olan panel sayfası sitemap'e girer. Bölümsüz bir
       panel URL'i React'te panonun kendisini render ettiği için 11 adreste aynı
       sayfa demektir; Google hepsini eledi (28 Ağustos Coverage: 11/11 dizin dışı).
       Ön render bu ayrımı `noindex` ile de tekrarlar. */
    ...indexed
      .map(f => ({ path: `/panel/${f.slug}`, lastmod: f.updated ?? today, changefreq: 'daily', priority: '0.8' })),
    ...articles.map(a => ({ path: `/rehber/${a.id}`, lastmod: a.updated, changefreq: 'monthly', priority: '0.8' })),
    ...pages.map(p => ({ path: `/${p.slug}`, lastmod: p.updated, changefreq: 'yearly', priority: p.priority })),
  ];
};
