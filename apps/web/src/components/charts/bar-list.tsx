/** Batang horizontal satu seri dengan label nilai langsung (tanpa legenda). */
export function BarList({
  title,
  items,
  format = (v) => v.toLocaleString('id-ID'),
  max,
}: {
  title: string;
  items: { label: string; value: number; hint?: string }[];
  format?: (value: number) => string;
  /** Skala maksimum (mis. 100 untuk persen). */
  max?: number;
}) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="text-muted-foreground text-sm">Belum ada data.</p>;
  return (
    <figure className="viz-root">
      <figcaption className="sr-only">{title}</figcaption>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.label} title={item.hint ? `${item.label}: ${item.hint}` : undefined}>
            <div className="flex justify-between gap-2 text-xs">
              <span className="truncate">{item.label}</span>
              <span className="tabular-nums">
                {format(item.value)}
                {item.hint ? <span className="text-muted-foreground"> · {item.hint}</span> : null}
              </span>
            </div>
            <div className="mt-1 h-2 w-full">
              <div
                className="h-2 rounded-r"
                style={{
                  width: `${Math.max(item.value ? 1 : 0, (item.value / top) * 100)}%`,
                  background: 'var(--viz-series-1)',
                }}
              />
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}
