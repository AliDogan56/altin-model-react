import type { ButtonHTMLAttributes, Ref } from 'react';

/**
 * Sitedeki bütün düğmeler buradan geçer (`src/app/elementGuard.test.ts` ham `<button>`'ı reddeder).
 * Görünüş `styles/_ui.scss` → `.ui-btn--*`, değerler `_tokens.scss` rol tokenlarından.
 *
 * - `primary`   asıl eylem, dolgu (sayfada en çok bir tane)
 * - `secondary` çerçeveli ikincil eylem
 * - `quiet`     çerçevesiz ikincil eylem (Yenile, Kapat)
 * - `text`      altın renkli, tek başına duran yönlendirme ("Modeli incele ↗")
 * - `link`      cümlenin içinde akan düğme; puntoyu çevresinden alır
 * - `icon`      tek imli kare düğme (×, ↗, ‹ ›); `aria-label` zorunlu
 * - `bare`      kendi bileşik denetiminin parçası (sekme, menü tetikleyici, satır açıcı, AI düğmesi ailesi):
 *               görünüşünü o denetimin sınıfı verir, buradan yalnız `type`, odak ve devre dışı davranışı gelir
 */
export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'text' | 'link' | 'icon' | 'bare';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  variant: ButtonVariant; block?: boolean; ref?: Ref<HTMLButtonElement>;
};

export default function Button({ variant, block, className, ...rest }: Props) {
  const classes = [variant === 'bare' ? 'ui-btn-bare' : `ui-btn ui-btn--${variant}`, block ? 'ui-btn--block' : '', className ?? '']
    .filter(Boolean).join(' ');
  return <button type="button" className={classes} {...rest}/>;
}
