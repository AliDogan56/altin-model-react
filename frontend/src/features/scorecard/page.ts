import pageJson from '../../data/scorecard-page.json';
import snapshotJson from '../../data/scorecard-snapshot.json';
import { pct, pct2 } from '../../lib/format';
import { CONFIDENT_WEIGHT } from '../../services/api/model';
import type { Scorecard } from '../../services/api/metrics';

/**
 * /karne sayfasının saf yardımcıları. Tablo iki kaynaktan beslenir: derlemede
 * depodaki anlık görüntü (`scorecard-snapshot.json`, ön render de onu basar) ve
 * tarayıcıda canlı servis. İkisi aynı satır biçimine indirgenir ki ön render ile
 * render aynı hücreleri göstersin; üretici (`generate-seo-pages.mjs` → `karneCells`)
 * aynı kuralı uygular.
 */
export type KarneRow = { horizon: number; mae: number; direction: number | null; skill: number; weight: number; oofRows: number };
export type KarneData = { measuredAt: string | null; model: string; rows: KarneRow[] };
export type KarnePage = {
  slug: string; title: string; seoTitle: string; summary: string; updated: string; intro: string;
  tableCaption: string; columns: string[];
  sections: { heading: string; paragraphs: string[] }[];
  links: { href: string; label: string }[];
};

export const KARNE_PAGE = pageJson as KarnePage;
/** Sayfanın sabit kısa etiketleri; ön render (`generate-seo-pages.mjs`) aynı dizeleri basar. */
export const KARNE_KICKER = 'İSABET KARNESİ';
export const KARNE_MARKS_NOTE = 'Ölçen · örneklem · tarih';
export const KARNE_WEIGHT_LABEL = 'Ağırlık';
export const KARNE_PATH = `/${KARNE_PAGE.slug}`;
export const KARNE_SNAPSHOT = snapshotJson as KarneData;

/** Canlı servis yanıtı → sayfa satırları; `measuredAt` yok çünkü ölçüm o anın kendisi. */
export const karneFromScorecard = (scorecard: Scorecard): KarneData => ({
  measuredAt: null, model: scorecard.version,
  rows: scorecard.rows.map(({ horizon, mae, direction, skill, weight, oofRows }) => ({ horizon, mae, direction, skill, weight, oofRows })),
});

export const hasView = (row: KarneRow): boolean => row.weight >= CONFIDENT_WEIGHT;

/** Tablo hücreleri, sütun sırasıyla (`scorecard-page.json` → `columns`). */
export const karneCells = (row: KarneRow): string[] => [
  `${row.horizon} gün`,
  row.oofRows.toLocaleString('tr-TR'),
  pct2(row.mae),
  row.direction == null ? '—' : pct(row.direction),
  `${row.skill > 0 ? '+' : ''}${pct(row.skill)}`,
  hasView(row) ? 'Görüş var' : 'Görüş yok',
];
