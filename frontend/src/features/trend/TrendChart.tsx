import { useId, useRef } from 'react';
import { candleWidth } from '../../domain/chart/candles';
import type { Outlook } from '../../domain/chart/outlook';
import { useElementSize } from '../chart/useElementSize';
import { money, num, pctValue, shortDate } from '../../lib/format';

const COMPACT_WIDTH = 650;
/* Geniş grafikte sağ pay geri alım etiketlerine ayrılır; çizim alanında mum ve ortalamalarla çakışıyordu. */
const WIDE = { l: 58, r: 98, t: 22, b: 42 };
const COMPACT = { l: 10, r: 12, t: 20, b: 40 };
const TICKS = 5;

/**
 * Altı aylık görünümün grafiği: günlük mumlar, regresyon kanalı, 50 ve 200
 * günlük ortalamalar, ana hareketin geri alım seviyeleri ve tepe/dip işaretleri.
 * Etkileşim yok; tek işi kartın anlattığını göstermek.
 *
 * Ölçüm SVG'de değil saran div'de yapılır — ResizeObserver `<svg>` için
 * tetiklenmiyor; bu, mevcut grafikte ölçülmüş bir tuzak.
 */
function TrendChart({ outlook }: { outlook: Outlook }) {
  const { rows, trend, ma50, ma200, fib, swings } = outlook;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const clipId = useId();
  const { width: W, height: H } = useElementSize(boxRef);
  const ready = W > 60 && H > 60 && rows.length > 1;
  const compact = W < COMPACT_WIDTH;
  const m = compact ? COMPACT : WIDE;
  const plotW = Math.max(1, W - m.l - m.r);
  const plotH = Math.max(1, H - m.t - m.b);
  const last = rows.length - 1;

  /* Ölçek mumların fitillerini, iki ortalamayı ve kanalın uçlarını kapsar;
     geri alım seviyeleri zaten tepe ile dip arasındadır. */
  const degerler = rows.flatMap(r => [r.h, r.l]);
  [...ma50, ...ma200].forEach(v => { if (v !== null) degerler.push(v); });
  if (trend) [0, last].forEach(i => degerler.push(trend.band(i, 2), trend.band(i, -2)));
  const ham = { min: Math.min(...degerler), max: Math.max(...degerler) };
  const pay = (ham.max - ham.min) * 0.06 || Math.max(1, ham.max * 0.01);
  const min = ham.min - pay, max = ham.max + pay;

  const x = (i: number) => m.l + (i / Math.max(1, last)) * plotW;
  const y = (v: number) => m.t + (max - v) / (max - min || 1) * plotH;
  const xy = (i: number, v: number) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;

  const ortalama = (seri: (number | null)[]) =>
    seri.map((v, i) => v === null ? null : xy(i, v)).filter(Boolean).join(' ');
  const adim = Math.max(1, Math.ceil(rows.length / (compact ? 4 : 7)));
  const w = candleWidth(plotW / Math.max(1, rows.length));

  return <div className="chart-wrap trend-wrap" ref={boxRef}>
    <svg className={`chart ${compact ? 'compact' : ''}`} viewBox={`0 0 ${W} ${H}`}
      role="img" aria-label="Son altı ayın günlük ons altın grafiği: ortalamalar, kanal, tepe ve dipler">
      {ready && <>
        <defs><clipPath id={clipId}>
          <rect x={m.l} y={m.t} width={plotW} height={plotH}/></clipPath></defs>

        {Array.from({ length: TICKS }, (_, k) => {
          const v = min + (max - min) * k / (TICKS - 1);
          return <g key={k}>
            <line className="gridline" x1={m.l} y1={y(v)} x2={W - m.r} y2={y(v)}/>
            {!compact && <text className="axis" x={m.l - 8} y={y(v) + 3} textAnchor="end">{num(v)}</text>}
          </g>;
        })}

        <g clipPath={`url(#${clipId})`}>
          {/* Kanal: log fiyat regresyonunun ±1σ ve ±2σ bandı; fiyat ekseninde çarpımsal açılır. */}
          {trend && trend.sigma > 0 && [2, 1].map(k => (
            <polygon key={k} className={`trend-band k${k}`} points={[
              ...rows.map((_, i) => xy(i, trend.band(i, k))),
              ...rows.map((_, i) => last - i).map(i => xy(i, trend.band(i, -k))),
            ].join(' ')}/>
          ))}
          {trend && <line className={`trend-line ${trend.direction}`}
            x1={x(0)} y1={y(trend.first)} x2={x(last)} y2={y(trend.last)}/>}

          {/* Geri alım seviyeleri ana hareketin bittiği uçtan sağa doğru çizilir. */}
          {fib.map(f => <line key={f.ratio} className="fib-line"
            x1={x(Math.max(outlook.high.index, outlook.low.index))} y1={y(f.price)} x2={W - m.r} y2={y(f.price)}/>)}

          <g className="candles">{rows.map((r, i) => {
            const onceki = i > 0 ? rows[i - 1].c : r.c;
            const up = r.c >= onceki;
            const top = y(Math.max(onceki, r.c));
            const bottom = y(Math.min(onceki, r.c));
            return <g key={r.date} className={`candle ${up ? 'up' : 'down'}`}>
              <line className="candle-wick" x1={x(i)} y1={y(r.h)} x2={x(i)} y2={y(r.l)}/>
              <rect className="candle-body" x={x(i) - w / 2} y={top}
                width={w} height={Math.max(1, bottom - top)}/>
            </g>;
          })}</g>

          <polyline className="ma-line m200" points={ortalama(ma200)}/>
          <polyline className="ma-line m50" points={ortalama(ma50)}/>
        </g>

        {rows.map((r, i) => i % adim === 0 && last - i >= adim / 2 || i === last ? (
          <text key={r.date} className="axis time" x={x(i)} y={H - m.b + 18}
            textAnchor={i === last ? 'end' : 'middle'}>{shortDate(r.date)}</text>) : null)}

        {compact && Array.from({ length: TICKS }, (_, k) => {
          const v = min + (max - min) * k / (TICKS - 1);
          return <text key={k} className="axis inside" x={m.l + 4} y={y(v) - 4}>{num(v)}</text>;
        })}

        {fib.map(f => compact
          ? <text key={f.ratio} className="fib-label" x={W - m.r - 4} y={y(f.price) - 4} textAnchor="end">{pctValue(f.ratio * 100, 1)}</text>
          : <text key={f.ratio} className="fib-label" x={W - m.r + 6} y={y(f.price) + 4}>{pctValue(f.ratio * 100, 1)} · {money(f.price)}</text>)}

        {/* Tepe (T) ve dipler (D); teyitsiz son uç içi boş çizilir. Dönemin en uç tepe ve dibinde fiyat da yazar. */}
        {swings.map(s => {
          const yukari = s.kind === 'high';
          const cy = y(s.price) + (yukari ? -7 : 7);
          const uc = s.index === (yukari ? outlook.high.index : outlook.low.index);
          return <g key={`${s.kind}-${s.index}`} className={`swing-mark ${s.kind} ${s.pending ? 'pending' : ''}`}>
            <circle cx={x(s.index)} cy={cy} r={3.5}/>
            <text x={x(s.index)} y={cy + (yukari ? -7 : 15)} textAnchor="middle">
              {yukari ? 'T' : 'D'}{uc ? ` ${money(s.price)}` : ''}</text>
          </g>;
        })}
      </>}
    </svg>
  </div>;
}

export default TrendChart;
