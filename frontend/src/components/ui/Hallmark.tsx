// @ts-expect-error — .mjs modülü; tipleri scripts/karne-view.d.ts içinde
import { punch } from '../../../scripts/karne-view.mjs';

type Geometry = { w: number; h: number; fontSize: number; points: string | null; textY: number; letterSpacing: number };

/**
 * Ayar damgası: kesik köşeli kartuş. Yalnız ölçülmüş bir değerin yanında kullanılır;
 * `struck={false}` eşiği geçemeyen değerin "vurulmamış" (kesikli, boş) hâlidir.
 * Geometri `scripts/karne-view.mjs` içinde: ön render aynı fonksiyondan basar.
 */
function Hallmark({ kind, label, height = 34, struck = true }: { kind: 'oct' | 'rect' | 'oval'; label: string; height?: number; struck?: boolean }) {
  const p = punch(kind, label, height) as Geometry;
  return <svg className={struck ? 'hallmark' : 'hallmark is-blank'} width={p.w} height={p.h} viewBox={`0 0 ${p.w} ${p.h}`} role="img" aria-label={label}>
    {p.points ? <polygon points={p.points}/> : <rect x={1} y={1} width={p.w - 2} height={p.h - 2} rx={(p.h - 2) / 2}/>}
    <text x={p.w / 2} y={p.textY} textAnchor="middle" fontSize={p.fontSize} letterSpacing={p.letterSpacing}>{label}</text>
  </svg>;
}

export default Hallmark;
