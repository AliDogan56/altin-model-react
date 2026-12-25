import { useEffect } from 'react';

/* Mobil alt sekme çubuğu aşağı kaydırırken çekilir, yukarı kaydırınca geri gelir. Durum kök ögede bir
   sınıftır (`tabs-hidden`): çubuk ve onun üstünde duran AI düğmesi ayrı bileşenlerde, ikisi de aynı
   sınıfı okur. Çubuğun masaüstünde yapışkan olması stilin işi; sınıf orada etkisizdir. */
const CLASS = 'tabs-hidden';
const DOWN_PX = 12;   // titreme ve küçük düzeltmeler çubuğu oynatmasın
const UP_PX = 6;
const TOP_PX = 80;

let holdUntil = 0;
const root = () => document.documentElement;

/** Çubuğu göster ve `ms` boyunca kaydırmaya tepki verme: sekme değişimindeki programlı kaydırma
 *  (içeriği başa getirir) aşağı yönlü olabilir ve az önce basılan çubuğu saklardı. */
export const showTabs = (ms = 0) => {
  holdUntil = performance.now() + ms;
  root().classList.remove(CLASS);
};

export const useHideOnScroll = () => {
  useEffect(() => {
    let anchor = window.scrollY, frame = 0;
    const read = () => {
      frame = 0;
      const y = window.scrollY;
      if (performance.now() < holdUntil) { anchor = y; return; }
      // sayfanın başında ve sonunda çubuk her zaman görünür: sonda gizli kalırsa altında boş bir şerit kalıyor
      const atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 8;
      if (y < TOP_PX || atEnd) { root().classList.remove(CLASS); anchor = y; return; }
      const delta = y - anchor;
      if (delta > DOWN_PX) { root().classList.add(CLASS); anchor = y; }
      else if (delta < -UP_PX) { root().classList.remove(CLASS); anchor = y; }
      // yön değişmeden biriken küçük hareketlerde çapa, hareketin başladığı yerde kalır
      else if (root().classList.contains(CLASS) ? delta > 0 : delta < 0) anchor = y;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); root().classList.remove(CLASS); };
  }, []);
};
