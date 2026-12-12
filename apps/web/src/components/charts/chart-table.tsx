import type { ReactNode } from 'react';

/** Tampilan tabel untuk grafik (aksesibilitas & warna kontras rendah). */
export function ChartTable({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <details className="mt-2 text-sm">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs">
        Lihat tabel
      </summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={h} className={`border-b px-2 py-1 font-medium ${i ? 'text-right' : ''}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, r) => (
              <tr key={r}>
                {cells.map((c, i) => (
                  <td
                    key={i}
                    className={`border-b px-2 py-1 tabular-nums ${i ? 'text-right' : ''}`}
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
