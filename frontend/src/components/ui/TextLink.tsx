import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Metin içi bağlantı: altın renk, altı çizili, ağırlığı çevresinden. Site içi yol (`/` ile başlayan) uygulama içi
 * gezinme yapar; sayfa içi çapa (`#…`) olduğu yerde kalır, dış adres yeni sekmede açılır. Düz `<a href="/…">` tam sayfa yeniden yüklüyordu.
 * Gezinme listeleri (menü, altbilgi, kartlar) metin içi bağlantı değildir; onlar `Link` kullanır.
 */
export default function TextLink({ to, className, children, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  to: string; children: ReactNode;
}) {
  const classes = ['ui-link', className ?? ''].filter(Boolean).join(' ');
  if (to.startsWith('/') && !to.startsWith('//')) return <Link to={to} className={classes} {...rest}>{children}</Link>;
  if (to.startsWith('#')) return <a href={to} className={classes} {...rest}>{children}</a>;
  return <a href={to} className={classes} target="_blank" rel="noopener noreferrer" {...rest}>{children}</a>;
}
