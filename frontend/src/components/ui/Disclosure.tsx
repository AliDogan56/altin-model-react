import type { DetailsHTMLAttributes, ReactNode } from 'react';

/**
 * Açılır başlık (`<details>`). Sitedeki hepsi aynı satırı kullanır: solda başlık, sağda açılınca çarpıya dönen artı.
 * `tone="note"` küçük ve soluk yardımcı açıklamalar içindir (satır içi "Göstergeyi yorumla").
 * Bilgi balonu ayrı bir bileşendir (`InfoTooltip`).
 */
export default function Disclosure({ summary, tone = 'section', className, children, ...rest }: Omit<DetailsHTMLAttributes<HTMLDetailsElement>, 'children'> & {
  summary: ReactNode; tone?: 'section' | 'note'; children: ReactNode;
}) {
  return <details className={[`ui-disclosure ui-disclosure--${tone}`, className ?? ''].filter(Boolean).join(' ')} {...rest}>
    <summary><span className="ui-disclosure-title">{summary}</span><span className="ui-disclosure-mark" aria-hidden="true">+</span></summary>
    {children}
  </details>;
}
