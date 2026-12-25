import type { InputHTMLAttributes, ReactNode, Ref } from 'react';

type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

/** Çıplak girdi: görünür etiketi olmayan yerler için (arama kutusu). `aria-label` verilmelidir. */
export function TextInput({ className, ...rest }: InputProps) {
  return <input className={['ui-input', className ?? ''].filter(Boolean).join(' ')} {...rest}/>;
}

/** Etiketli girdi. Sitedeki bütün form alanları buradan geçer; etiket girdiyi sarar, `id` eşlemesi gerekmez. */
export default function Field({ label, className, ...input }: InputProps & { label: ReactNode }) {
  return <label className={['ui-field', className ?? ''].filter(Boolean).join(' ')}>
    <span className="ui-field-label">{label}</span>
    <TextInput {...input}/>
  </label>;
}
