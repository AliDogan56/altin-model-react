import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Öge bekçisi. Düğme, girdi, açılır liste, açılır başlık ve tablo yalnız `components/ui` içindeki ortak
 * bileşenlerden çıkar; bölüm dosyaları ham HTML ögesi yazmaz. Bu test yokken (25 Aralık 2026 denetimi)
 * 41 ham düğme 22 ayrı görünüşte, 12 açılır başlık 6, 7 tablo 4 ayrı görünüşteydi.
 *
 * Bileşenler: Button, Field / TextInput, Select, Disclosure, DataTable, TextLink, SegmentedControl, InfoTooltip,
 * DataState (veri bekleyen ya da boş kalan her yer).
 */
let sources: [string, string][] = [];
beforeAll(async () => {
  /* Dosyalar diskten okunur; modül adı birleştirilir ki derleyici Node tiplerini aramasın (bkz. styleScale.test.ts). */
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
  const root = new URL('../', import.meta.url);
  const walk = (dir: URL): [string, string][] => (fs.readdirSync(dir, { withFileTypes: true }) as { name: string; isDirectory(): boolean }[])
    .flatMap(entry => entry.isDirectory() ? walk(new URL(`${entry.name}/`, dir))
      : /\.tsx$/.test(entry.name)
        ? [[new URL(entry.name, dir).pathname.split('/src/')[1], fs.readFileSync(new URL(entry.name, dir), 'utf8') as string] as [string, string]]
        : []);
  sources = walk(root).filter(([path]) => !path.startsWith('components/ui/') && path !== 'components/Spinner.tsx');
});

/** Yorumlar kuralı anlatırken ögenin adını anabilir; onlar sayılmaz. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const RULES: { name: string; pattern: RegExp }[] = [
  { name: 'ham <button> (Button)', pattern: /<button[\s>]/ },
  { name: 'ham <input> ya da <textarea> (Field, TextInput)', pattern: /<(input|textarea)[\s>/]/ },
  { name: 'ham <select> (Select)', pattern: /<select[\s>]/ },
  { name: 'ham <details> ya da <summary> (Disclosure, InfoTooltip)', pattern: /<(details|summary)[\s>]/ },
  { name: 'ham <table> (DataTable)', pattern: /<table[\s>]/ },
  // Veri bekleyen ya da boş kalan yer tek bileşenden: bölüm göstergeyi ya da kendi bekleme kutusunu yazmaz.
  { name: 'doğrudan <Spinner> (DataState)', pattern: /<Spinner[\s/>]/ },
  { name: 'elle bekleme ya da boş durum kutusu (DataState)',
    pattern: /className="[^"]*\b(data-empty|analysis-empty|market-table-empty|loading-row|ai-state|value-placeholder|trend-skeleton)\b/ },
  // Site içi sayfaya düz bağlantı tam sayfa yeniden yükler. Çapa (`/#…`) ve dosya (`/sitemap.xml`) hariç.
  { name: 'site içi düz <a href> (Link ya da TextLink)', pattern: /<a\s[^>]*href="\/(?!#)[^".]*"/ },
];

describe('ögeler ortak bileşenlerden', () => {
  it('kaynak dosyalar okundu', () => {
    expect(sources.length).toBeGreaterThan(30);
    expect(sources.some(([path]) => path === 'features/loan/LoanSection.tsx')).toBe(true);
  });

  it.each(RULES)('$name yalnız components/ui içinde', ({ pattern }) => {
    const hits = sources.flatMap(([path, text]) => code(text).split('\n')
      .filter(line => pattern.test(line)).map(line => `${path}: ${line.trim().slice(0, 90)}`));
    expect(hits).toEqual([]);
  });
});
