/**
 * /karne sayfasının görsel dili için saf yardımcılar. Tek kaynak: hem `ScorecardPage`
 * (React) hem `generate-seo-pages.mjs` (ön render) buradan okur, böylece Google'ın
 * gördüğü damga ile hidrasyondan sonraki damga aynı geometriyi taşır.
 *
 * Ayar damgası: kuyumcu damgası gibi kesik köşeli kartuş. Yalnız ölçülmüş bir sayının
 * yanında durur; eşiği geçemeyen vadede "vurulmamış" (kesikli, boş) çizilir.
 */

/** Kartuş geometrisi; `kind`: 'oct' (sekizgen, ölçen), 'rect' (kesik köşeli), 'oval'. */
export const punch = (kind, label, height) => {
  const h = height;
  const w = kind === 'oct' ? h : Math.max(46, Math.round(label.length * h * 0.3) + 26);
  const c = +(h * (kind === 'oct' ? 0.29 : 0.24)).toFixed(2);
  const fontSize = +(h * (kind === 'oct' ? 0.34 : 0.36)).toFixed(1);
  return {
    kind, label, w, h, fontSize,
    points: kind === 'oval' ? null : `${c},1 ${w - c},1 ${w - 1},${c} ${w - 1},${h - c} ${w - c},${h - 1} ${c},${h - 1} 1,${h - c} 1,${c}`,
    textY: +(h / 2 + fontSize * 0.36).toFixed(1),
    letterSpacing: +(fontSize * 0.06).toFixed(2),
  };
};

/** Ön render için aynı kartuşun SVG dizesi; sınıflar `_karne.scss` içinde. */
export const punchSvg = (kind, label, height, struck = true) => {
  const p = punch(kind, label, height);
  const shape = p.points
    ? `<polygon points="${p.points}"/>`
    : `<rect x="1" y="1" width="${p.w - 2}" height="${p.h - 2}" rx="${(p.h - 2) / 2}"/>`;
  return `<svg class="hallmark${struck ? '' : ' is-blank'}" width="${p.w}" height="${p.h}" viewBox="0 0 ${p.w} ${p.h}" role="img" aria-label="${label}">${shape}<text x="${p.w / 2}" y="${p.textY}" text-anchor="middle" font-size="${p.fontSize}" letter-spacing="${p.letterSpacing}">${label}</text></svg>`;
};

/** Damga tarihi: '2026-12-24' → '24·12·26'. */
export const stampDate = iso => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}·${m}·${y.slice(2)}`; };

/** Cetveldeki işaretin yeri, yüzde; ağırlık 0–1 dışına taşarsa kırpılır. */
export const rulerPercent = weight => +(Math.min(1, Math.max(0, weight)) * 100).toFixed(1);

/** Karnenin eşiği cetvelde de aynı yerde durur (`services/api/model.ts` → CONFIDENT_WEIGHT). */
export const RULER_THRESHOLD = 0.2;

/** Başlıktaki üç kartuş: ölçen, en küçük örneklem, ölçüm tarihi. */
export const headerMarks = (rows, isoDate) => [
  ['oct', 'OA'],
  ['rect', `${Math.min(...rows.map(row => row.oofRows))} GÜN`],
  ['oval', stampDate(isoDate)],
];
