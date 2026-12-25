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
    .map(name => [name, fs.readFileSync(new URL(name, dir), 'utf8') as string]);
});

/** Token dışı kalmasına bilinçli izin verilenler. */
const ALLOWED: Record<string, RegExp> = {
  // Basamak (xs/sm/md/lg) değil rol: hangi öge olduğunu söyleyen token seçilir.
  'border-radius': /^(0|50%|inherit|var\(--radius-(card|popover|inset|control|track|tag|bar|pill)\))$/,
  // 9.5px: SVG içi etiket (piksel alanıyla sınırlı); 36/54px ve clamp: tekil gösterim başlıkları.
  'font-size': /^(inherit|9\.5px|36px|54px|clamp\(.+\)|var\(--(fs-[a-z0-9]+|title-[a-z-]+|label-size|control-size|field-size|field-label-size|disclosure-size|table-size)\))$/,
  'font-weight': /^(inherit|var\(--(fw-(regular|medium|semibold|bold)|heading-weight|label-weight|control-weight|field-weight)\))$/,
  'letter-spacing': /^(0|normal|\.0[123]em|var\(--(tracking-(caps|wide|tight|display)|heading-tracking|label-tracking(-dense)?)\))$/,
  // 1,2 ve altı: tek satırlık büyük rakam ve gösterim başlıkları.
  'line-height': /^(inherit|1(\.[012]\d?)?|var\(--leading-(heading|snug|ui|note|prose)\))$/,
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

  it('dolgu, kenar boşluğu ve aralıklar boşluk ölçeğinden seçilir', () => {
    // Çıplak px yalnız 1px (ince ayrım, ekran okuyucu gizlemesi) ve fonksiyon içinde (calc/clamp/max) kalabilir.
    const rule = /(?<![-\w])((?:padding|margin)(?:-[a-z-]+)?|gap|row-gap|column-gap)\s*:\s*([^;}]+)/g;
    const bad = sources.flatMap(([path, css]) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(rule)]
      .flatMap(match => match[2].trim().split(/\s+(?![^(]*\))/).map(value => [match[1], value]))
      .filter(([, value]) => /^-?\d+(\.\d+)?px$/.test(value) && !/^-?1px$/.test(value))
      .map(([property, value]) => `${path}: ${property}:${value}`));
    expect(bad).toEqual([]);
  });

  it('düşen gölge elle yazılmaz, --shadow-* tokenı kullanılır', () => {
    // Yalnız box-shadow bildirimleri: aynı renk arka plan perdesinde (`.ai-backdrop`) meşru.
    const raw = sources.filter(([, css]) => /box-shadow\s*:[^;}]*rgb\(var\(--shadow-rgb\)/.test(css)).map(([path]) => path);
    expect(raw).toEqual([]);
  });
});
