import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Biçim bekçisi. Arayüzde görünen her sayı, fiyat, yüzde, tarih ve saat `lib/format.ts`'ten geçer.
 * Bu test yokken dokuz ayrı yerde biçimleme yapılıyordu (25 Aralık 2026 denetimi): eksi işareti iki farklı
 * karakter, saat bir yerde saniyeli bir yerde değil, damgalar bir yerde cihaz saatiyle bir yerde Türkiye
 * saatiyle çıkıyordu.
 */
/* Dosyalar diskten okunur; modül adı birleştirilir ki derleyici Node tiplerini aramasın (bkz. styleScale.test.ts). */
let sources: [string, string][] = [];
beforeAll(async () => {
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const root = new URL('../', import.meta.url);
  const walk = (dir: URL): [string, string][] => (fs.readdirSync(dir, { withFileTypes: true }) as { name: string; isDirectory(): boolean }[])
    .flatMap(entry => entry.isDirectory() ? walk(new URL(`${entry.name}/`, dir))
      : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [[new URL(entry.name, dir).pathname.split('/src/')[1], fs.readFileSync(new URL(entry.name, dir), 'utf8') as string] as [string, string]]
        : []);
  sources = walk(root).filter(([path]) => path !== 'lib/format.ts');
});

/** Yorum satırları kuralı anlatırken yasak kalıbı anabilir; onlar sayılmaz. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const RULES: { name: string; pattern: RegExp; allow?: (path: string, line: string) => boolean }[] = [
  { name: 'yerel ayar çağrısı (toLocale…)', pattern: /\.toLocale(?:Date|Time)?String\(/ },
  { name: 'doğrudan Intl biçimleyici', pattern: /\bIntl\.(?:NumberFormat|DateTimeFormat)\b/ },
  // SVG yol koordinatları ekrana yazı olarak basılmaz; nokta ayracı orada zorunlu.
  { name: 'toFixed', pattern: /\.toFixed\(/, allow: (path, line) => path === 'features/trend/TrendChart.tsx' && /[xy]\(/.test(line) },
  { name: 'elle eklenen yüzde imi', pattern: /%\$\{|%\{/ },
  { name: 'elle eklenen lira ya da dolar imi', pattern: /[₺]\$\{|\$\$\{/ },
  // Tipografik eksi tek yerden gelir; arayüz metinlerindeki "−100 ile 0" gibi düz yazı ve aç/kapa imi hariç.
  { name: 'elle eklenen eksi işareti', pattern: /\? ?'\+' ?: ?'[−-]'/ },
];

describe('biçim tek kaynaktan', () => {
  it('kaynak dosyalar okundu', () => {
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.some(([path]) => path === 'features/dashboard/PanelHeader.tsx')).toBe(true);
  });

  it.each(RULES)('$name yalnız lib/format.ts içinde', ({ pattern, allow }) => {
    const hits = sources.flatMap(([path, text]) => code(text).split('\n')
      .filter(line => pattern.test(line) && !(allow?.(path, line)))
      .map(line => `${path}: ${line.trim().slice(0, 90)}`));
    expect(hits).toEqual([]);
  });
});
