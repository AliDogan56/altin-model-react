import { useEffect, useState } from 'react';

/**
 * Sayfa açıldıktan sonraki ilk `ms` boyunca `true` döner.
 *
 * Canlı kotasyonların ayrı bir "yükleniyor" durumu yok: ilk yoklama gelene kadar
 * değer boştur. Bu süre içinde boş değer "bekleniyor", sonrasında "yok" sayılır;
 * aksi hâlde kaynak hiç yanıt vermediğinde gösterge sonsuza kadar dönerdi.
 */
export const GRACE_MS = 15000;

/** Süre bileşen bağlanınca değil **sayfa açılınca** başlar: sonradan açılan bir sekme saati sıfırlamaz
 *  (ölçüldü: 18 sn sonra açılan Senaryolar sekmesinde kur göstergesi yeniden dönüyordu). */
const left = (ms: number) => Math.max(0, ms - performance.now());

export const useGrace = (ms: number = GRACE_MS): boolean => {
  const [within, setWithin] = useState(() => left(ms) > 0);
  useEffect(() => {
    const remaining = left(ms);
    if (remaining <= 0) { setWithin(false); return; }
    const id = window.setTimeout(() => setWithin(false), remaining);
    return () => window.clearTimeout(id);
  }, [ms]);
  return within;
};
