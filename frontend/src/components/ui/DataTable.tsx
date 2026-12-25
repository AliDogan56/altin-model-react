import type { TableHTMLAttributes } from 'react';

/**
 * Veri tablosu. Sütun başlığı (etiket rolü), satır çizgisi ve hücre puntosu `styles/_ui.scss` → `.ui-table`'dan gelir;
 * `className` yalnız o tabloya özgü yerleşimi (mobil kart düzeni, gizlenen sütun) taşır.
 * Ön render üreticisi (`scripts/generate-seo-pages.mjs`) aynı `ui-table` sınıfını basar.
 */
export default function DataTable({ className, ...rest }: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={['ui-table', className ?? ''].filter(Boolean).join(' ')} {...rest}/>;
}
