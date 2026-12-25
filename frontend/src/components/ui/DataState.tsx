import type { ReactNode } from 'react';
import Spinner from '../Spinner';

/**
 * Verisi henüz gelmemiş ya da hiç gelmeyecek bir yerin tek gösterimi.
 *
 * `loading` iken marka göstergesi döner ve `label` okunur; değilken çocuklar
 * (neden boş olduğunu söyleyen metin) basılır. İkisi aynı kutuda durduğu için
 * veri gelene kadar yerleşim oynamaz ve okuyucu "bekle" ile "yok"u ayırır.
 *
 *  - `block`: boş bölüm ya da kart; ortada büyük gösterge
 *  - `row`:   tablo, liste ya da kart içi satır
 *  - `value`: tek bir sayının yeri; yalnız küçük gösterge, boşken tire
 *
 * Bölümler kendi bekleme yazısını ya da `Spinner`'ı doğrudan yazmaz
 * (`src/app/elementGuard.test.ts`).
 */
type Variant = 'block' | 'row' | 'value';

function DataState({ loading = false, variant = 'row', label = 'Veri bekleniyor', className, children }: {
  loading?: boolean;
  variant?: Variant;
  /** Beklerken gösterilen ve ekran okuyucunun duyurduğu metin. */
  label?: string;
  className?: string;
  /** Beklenmiyorken gösterilen açıklama. `value` biçiminde verilmezse tire basılır. */
  children?: ReactNode;
}) {
  const cls = `ui-state ui-state--${variant}${loading ? ' is-loading' : ''}${className ? ` ${className}` : ''}`;
  if (variant === 'value') {
    return <span className={cls} aria-busy={loading || undefined}>
      {loading ? <><Spinner size="sm"/><span className="ui-state-sr">{label}</span></> : children ?? '—'}
    </span>;
  }
  return <div className={cls} aria-busy={loading || undefined}>
    {loading
      ? <Spinner size={variant === 'block' ? 'lg' : 'md'} label={label}/>
      : <p className="ui-state-text">{children}</p>}
  </div>;
}

export default DataState;
