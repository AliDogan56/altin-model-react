import { useEffect, useState } from 'react';
import { clock, textDate, textDateTime, textDayTime } from '../../lib/format';

export default function DataTimestamp({ time, live = false, updating = false, staleAfterMs = 5 * 60 * 1000, label }: {
  time: Date | string | null; live?: boolean; updating?: boolean; staleAfterMs?: number; label?: string;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const date = time ? new Date(time) : null;
  const valid = date && Number.isFinite(date.getTime());
  const stale = valid && now - date.getTime() > staleAfterMs;
  const state = updating ? 'Güncelleniyor' : !valid ? 'Veri bekleniyor' : stale ? 'Gecikmeli veri' : live ? 'Canlı' : 'Son veri';
  return <span className={`data-timestamp ${stale ? 'is-stale' : live && valid ? 'is-live' : ''}`}>
    <i aria-hidden="true"/>{label || state}
    {valid && <time dateTime={date.toISOString()} title={textDateTime(date)}>
      {typeof time === 'string' && !time.includes('T')
        ? textDate(time)
        : stale ? textDayTime(date) : clock(date)}
    </time>}
    {label && stale && <span>· Gecikmeli veri</span>}
  </span>;
}
