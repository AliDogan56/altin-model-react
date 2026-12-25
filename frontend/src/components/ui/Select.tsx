import type { SelectHTMLAttributes } from 'react';

export type SelectOption = { value: string; label: string };
export type SelectGroup = { label: string; options: SelectOption[] };

/**
 * Yerel açılır liste (mobilde işletim sisteminin seçicisini açar), sağında kendi oku.
 * `inline`: metin gibi duran, çerçevesiz (başlık kartı yuvaları). `field`: çerçeveli form alanı.
 */
export default function Select({ variant = 'field', groups, options, className, ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> & {
  variant?: 'inline' | 'field'; groups?: SelectGroup[]; options?: SelectOption[];
}) {
  const item = (o: SelectOption) => <option key={o.value} value={o.value}>{o.label}</option>;
  return <span className={[`ui-select ui-select--${variant}`, className ?? ''].filter(Boolean).join(' ')}>
    <select {...rest}>
      {options?.map(item)}
      {groups?.map(group => <optgroup key={group.label} label={group.label}>{group.options.map(item)}</optgroup>)}
    </select>
  </span>;
}
