'use client';

import { useId, useState } from 'react';
import { ChartTable } from './chart-table';

interface Props {
  title: string;
  data: { date: string; count: number }[];
  valueLabel: string;
  height?: number;
}

const W = 640;
const PAD = { top: 16, right: 8, bottom: 24, left: 32 };
const shortDate = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const fmt = (date: string) => shortDate.format(new Date(`${date}T00:00:00Z`));

/** Kolom harian satu seri + tooltip per batang. */
export function ColumnChart({ title, data, valueLabel, height = 180 }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const max = Math.max(4, ...data.map((d) => d.count));
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(24, slot - 2));
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  const peak = data.reduce((best, d, i) => (d.count > (data[best]?.count ?? -1) ? i : best), 0);

  return (
    <figure className="viz-root relative">
      <figcaption id={titleId} className="sr-only">
        {title}
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-labelledby={titleId}
      >
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(max * f)}
              y2={y(max * f)}
              stroke="var(--viz-grid)"
            />
            <text
              x={PAD.left - 6}
              y={y(max * f)}
              dy="0.32em"
              textAnchor="end"
              fontSize="10"
              fill="var(--viz-axis)"
            >
              {Math.round(max * f)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const h = Math.max(d.count ? 2 : 0, PAD.top + innerH - y(d.count));
          const top = PAD.top + innerH - h;
          const r = Math.min(4, barW / 2, h);
          return (
            <g key={d.date}>
              {h > 0 ? (
                <path
                  d={`M${cx - barW / 2},${PAD.top + innerH}V${top + r}q0,-${r} ${r},-${r}h${barW - 2 * r}q${r},0 ${r},${r}V${PAD.top + innerH}Z`}
                  fill="var(--viz-series-1)"
                  opacity={hover === null || hover === i ? 1 : 0.55}
                />
              ) : null}
              {i === peak && d.count > 0 ? (
                <text x={cx} y={top - 4} textAnchor="middle" fontSize="10" fill="currentColor">
                  {d.count}
                </text>
              ) : null}
              {i % labelEvery === 0 ? (
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--viz-axis)"
                >
                  {fmt(d.date)}
                </text>
              ) : null}
              <rect
                x={PAD.left + slot * i}
                y={PAD.top}
                width={slot}
                height={innerH}
                fill="transparent"
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hover !== null && data[hover] ? (
        <div
          className="bg-popover text-popover-foreground pointer-events-none absolute top-2 z-10 rounded-md border px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: `${((PAD.left + slot * hover + slot / 2) / W) * 100}%`,
            transform:
              hover > data.length / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)',
          }}
        >
          <p className="font-medium">{fmt(data[hover].date)}</p>
          <p className="tabular-nums">
            {valueLabel}: {data[hover].count}
          </p>
        </div>
      ) : null}
      <ChartTable
        caption={title}
        headers={['Tanggal', valueLabel]}
        rows={data.map((d) => [fmt(d.date), d.count])}
      />
    </figure>
  );
}
