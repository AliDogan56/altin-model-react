import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Ölçek bekçisi. Stil dosyalarında yarıçap, punto, ağırlık, harf aralığı ve düşen gölge
 * `_tokens.scss`'teki basamaklardan seçilir. Bu test yokken aynı işi gören 32 farklı yarıçap,
 * 39 punto ve 24 gölge tarifi birikmişti (24 Aralık 2026 sayımı).
 */
/* Dosyalar diskten okunur: vitest stil dosyalarını boş dizeye çevirir (`?raw` ile de), o yüzden
   `import.meta.glob` burada her zaman geçen, boş bir test üretiyordu. Modül adı birleştirilerek
   verilir ki derleyici Node tiplerini aramasın (tsconfig'te yok, bkz. csp.test.ts). */
let sources: [string, string][] = [];
beforeAll(async () => {
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const dir = new URL('../styles/', import.meta.url);
  sources = (fs.readdirSync(dir) as string[])
    .filter(name => name.endsWith('.scss') && name !== '_tokens.scss')
    // @font-face bir kural değil yüz tanımıdır: `font-weight:400 900` değişken yazı tipinin aralığıdır.
    .map(name => [name, (fs.readFileSync(new URL(name, dir), 'utf8') as string).replace(/@font-face\s*\{[^}]*\}/g, '')]);
});

/** Token dışı kalmasına bilinçli izin verilenler. */
const ALLOWED: Record<string, RegExp> = {
  'border-radius': /^(0|50%|inherit|var\(--radius-(xs|sm|md|lg|pill)\))$/,
  // 9.5px: SVG içi etiket (piksel alanıyla sınırlı); 36/54px ve clamp: tekil gösterim başlıkları.
  'font-size': /^(inherit|9\.5px|36px|54px|clamp\(.+\)|var\(--fs-[a-z0-9]+\))$/,
  'font-weight': /^(inherit|var\(--fw-(regular|medium|semibold|bold)\))$/,
  'letter-spacing': /^(0|normal|\.0[123]em|var\(--tracking-(caps|wide|tight|display)\))$/,
};

const violations = (property: string): string[] => {
  const rule = new RegExp(`(?<![-\\w])${property}\\s*:\\s*([^;}]+)`, 'g');
  return sources.flatMap(([path, css]) => [...css.matchAll(rule)]
    .flatMap(match => match[1].trim().split(/\s+(?![^(]*\))/))
    .filter(value => !ALLOWED[property].test(value))
    .map(value => `${path.split('/').pop()}: ${property}:${value}`));
};

describe('stil ölçeği', () => {
  it('stil dosyaları okundu ve bildirimler bulundu', () => {
    expect(sources.length).toBeGreaterThan(30);
    expect(sources.reduce((n, [, css]) => n + (css.match(/font-size\s*:/g)?.length ?? 0), 0)).toBeGreaterThan(300);
  });

  it.each(Object.keys(ALLOWED))('%s yalnız ölçek basamaklarını kullanır', property => {
    expect(violations(property)).toEqual([]);
  });

  it('düşen gölge elle yazılmaz, --shadow-* tokenı kullanılır', () => {
    // Yalnız box-shadow bildirimleri: aynı renk arka plan perdesinde (`.ai-backdrop`) meşru.
    const raw = sources.filter(([, css]) => /box-shadow\s*:[^;}]*rgb\(var\(--shadow-rgb\)/.test(css)).map(([path]) => path);
    expect(raw).toEqual([]);
  });
});
