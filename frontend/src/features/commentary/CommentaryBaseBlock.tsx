import type { CSSProperties } from 'react';
import { COMMENTARY_TEXT as T } from '../../content/commentary';
import type { CommentaryBase } from '../../services/api/commentary';
import { turkishDateTime } from './page';

/**
 * Kısa gün içi güncellemenin altında son tam metin (sabah bülteni ya da gün sonu özeti).
 * Güncelleme yalnız değişeni söyler; büyük resim ve takvim burada durur. Sunucu parçası
 * (`commentary_page._base`) aynı işaretlemeyi basar: sayfada başlık `h2`, bölümler `h3`.
 * Bu blok seslendirilmez: anlatıcı yalnız güncel metni okur.
 */
function CommentaryBaseBlock({ base, level, style }: { base: CommentaryBase; level: 'h2' | 'h3'; style?: CSSProperties }) {
  const Heading = level;
  const Sub = level === 'h2' ? 'h3' : 'h4';
  return <section className="ai-base" style={style}>
    <Heading className="ai-base-title">{base.editionLabel || T.baseFallback} · <time dateTime={base.generatedAt}>{turkishDateTime(base.generatedAt)}</time></Heading>
    <p className="ai-base-headline">{base.headline}</p>
    <p>{base.summary}</p>
    {base.sections.map(section => <section key={section.id}><Sub>{section.title}</Sub><p>{section.text}</p></section>)}
  </section>;
}

export default CommentaryBaseBlock;
