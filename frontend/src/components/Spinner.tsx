/**
 * Projeye özgü yükleme göstergesi: logodaki analiz oku bir **fiyat çizgisi** olarak
 * çizilir, ucunda grafikteki "canlı" noktası gibi pirinç bir nokta atar. Altında
 * çizginin soluk izi durur; gösterge çizim başlamadan önce de boş görünmez.
 *
 * Tek başına kullanılmaz: veri bekleyen yerler `components/ui/DataState` üzerinden
 * çağırır (`src/app/elementGuard.test.ts` bunu denetler).
 *
 * Hareket `prefers-reduced-motion` altında durur; çizgi çizilmiş hâlde sabit kalır.
 */

type Size = 'xs' | 'sm' | 'md' | 'lg';

const PX: Record<Size, number> = { xs: 12, sm: 16, md: 22, lg: 44 };
const LINE = 'M3 24 L10 16 L15.5 20 L28 8';

function Spinner({ size = 'md', label, inline = false }: {
  size?: Size;
  /** Yanına yazılacak metin. Verilirse ekran okuyucu bunu duyurur. */
  label?: string;
  /** Metinle aynı satırda akmasını istiyorsan. */
  inline?: boolean;
}) {
  const px = PX[size];
  const icon = (
    <svg className={`spinner-icon spinner-${size}`} viewBox="0 0 32 32"
      width={px} height={px} aria-hidden="true" focusable="false">
      <path className="spinner-track" d={LINE}/>
      <path className="spinner-line" pathLength={100} d={LINE}/>
      <circle className="spinner-halo" cx="28" cy="8" r="3"/>
      <circle className="spinner-dot" cx="28" cy="8" r="3"/>
    </svg>
  );

  if (!label) {
    return <span className={`spinner${inline ? ' inline' : ''}`} role="status"
      aria-label="Yükleniyor">{icon}</span>;
  }
  return (
    <span className={`spinner${inline ? ' inline' : ''}`} role="status">
      {icon}<span className="spinner-label">{label}</span>
    </span>
  );
}

export default Spinner;
