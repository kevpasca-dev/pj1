'use client';

import { useId, useMemo, useState } from 'react';
import { ChartTable } from './chart-table';

export interface LineSeries {
  key: string;
  label: string;
  /** CSS color, mis. `var(--viz-series-1)`. */
  color: string;
}

interface Props {
  title: string;
  data: readonly { date: string }[];
  series: LineSeries[];
  height?: number;
}

const W = 640;

/** Nilai numerik seri dari baris data. */
const val = (row: { date: string } | undefined, key: string) =>
  Number((row as Record<string, unknown> | undefined)?.[key]) || 0;
const PAD = { top: 12, right: 88, bottom: 24, left: 32 };

const shortDate = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const fmt = (date: string) => shortDate.format(new Date(`${date}T00:00:00Z`));

function niceMax(value: number) {
  if (value <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow * 4 >= value)! * pow;
  return step * 4;
}

/** Grafik garis multi-seri (satu sumbu) + crosshair & tooltip, label langsung di ujung garis. */
export function LineChart({ title, data, series, height = 220 }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const max = useMemo(
    () => niceMax(Math.max(1, ...data.flatMap((d) => series.map((s) => val(d, s.key))))),
    [data, series],
  );
  const x = (i: number) =>
    PAD.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));

  // Label ujung: hindari tabrakan dengan jarak minimum 12px.
  const ends = series.map((s) => ({ s, y: y(val(data.at(-1), s.key)) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) {
    if (ends[i]!.y - ends[i - 1]!.y < 12) ends[i]!.y = ends[i - 1]!.y + 12;
  }

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * innerW;
    const i = Math.round((px / innerW) * (data.length - 1));
    setHover(Math.min(data.length - 1, Math.max(0, i)));
  };
  const active = hover === null ? null : data[hover];

  return (
    <figure className="viz-root relative">
      <figcaption id={titleId} className="sr-only">
        {title}
      </figcaption>
      <ul className="text-muted-foreground mb-1 flex flex-wrap gap-3 text-xs" aria-hidden="true">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-labelledby={titleId}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={PAD.left + innerW}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--viz-grid)"
            />
            <text
              x={PAD.left - 6}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              fontSize="10"
              fill="var(--viz-axis)"
            >
              {t.toLocaleString('id-ID')}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <text
              key={d.date}
              x={x(i)}
              y={height - 6}
              textAnchor="middle"
              fontSize="10"
              fill="var(--viz-axis)"
            >
              {fmt(d.date)}
            </text>
          ) : null,
        )}
        {series.map((s) => (
          <polyline
            key={s.key}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={data.map((d, i) => `${x(i)},${y(val(d, s.key))}`).join(' ')}
          />
        ))}
        {ends.map(({ s, y: ly }) => (
          <text
            key={s.key}
            x={PAD.left + innerW + 8}
            y={ly}
            dy="0.32em"
            fontSize="11"
            fill="currentColor"
          >
            {s.label} {val(data.at(-1), s.key)}
          </text>
        ))}
        {hover !== null ? (
          <g pointerEvents="none">
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={PAD.top}
              y2={PAD.top + innerH}
              stroke="var(--viz-axis)"
              strokeDasharray="3 3"
            />
            {series.map((s) => (
              <circle
                key={s.key}
                cx={x(hover)}
                cy={y(val(data[hover], s.key))}
                r={4}
                fill={s.color}
                stroke="var(--background, #fff)"
                strokeWidth={2}
              />
            ))}
          </g>
        ) : null}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={innerW}
          height={innerH}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {active ? (
        <div
          className="bg-popover text-popover-foreground pointer-events-none absolute top-6 z-10 rounded-md border px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: `${(x(hover!) / W) * 100}%`,
            transform:
              hover! > data.length / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)',
          }}
        >
          <p className="font-medium">{fmt(active.date)}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center gap-1.5 tabular-nums">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
              {s.label}: {val(active, s.key)}
            </p>
          ))}
        </div>
      ) : null}
      <ChartTable
        caption={title}
        headers={['Tanggal', ...series.map((s) => s.label)]}
        rows={data.map((d) => [fmt(d.date), ...series.map((s) => val(d, s.key))])}
      />
    </figure>
  );
}
