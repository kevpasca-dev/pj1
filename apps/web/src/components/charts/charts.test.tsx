import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BarList } from './bar-list';
import { ColumnChart } from './column-chart';
import { LineChart } from './line-chart';

afterEach(cleanup);

const trend = [
  { date: '2026-12-01', present: 40, late: 5 },
  { date: '2026-12-02', present: 42, late: 3 },
  { date: '2026-12-03', present: 38, late: 7 },
];
const series = [
  { key: 'present', label: 'Hadir', color: 'var(--viz-series-1)' },
  { key: 'late', label: 'Terlambat', color: 'var(--viz-series-2)' },
];

describe('LineChart', () => {
  it('grafik berlabel, label ujung langsung, dan tabel data', () => {
    const { container } = render(<LineChart title="Tren kehadiran" data={trend} series={series} />);
    expect(screen.getByRole('img', { name: 'Tren kehadiran' })).toBeTruthy();
    expect(container.querySelectorAll('polyline')).toHaveLength(2);
    // Label ujung memakai nilai titik terakhir.
    expect(screen.getByText('Hadir 38')).toBeTruthy();
    expect(screen.getByText('Terlambat 7')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Tren kehadiran' });
    expect(within(table).getAllByRole('row')).toHaveLength(trend.length + 1);
  });

  it('crosshair & tooltip mengikuti pointer lalu hilang', () => {
    const { container } = render(<LineChart title="Tren" data={trend} series={series} />);
    const overlay = container.querySelector('rect')!;
    overlay.getBoundingClientRect = () => ({ left: 0, width: 520, top: 0, height: 100 }) as DOMRect;
    fireEvent.pointerMove(overlay, { clientX: 520 });
    expect(screen.getByText('Hadir: 38')).toBeTruthy();
    expect(container.querySelectorAll('circle')).toHaveLength(2);
    fireEvent.pointerLeave(overlay);
    expect(screen.queryByText('Hadir: 38')).toBeNull();
  });
});

describe('ColumnChart', () => {
  const data = [
    { date: '2026-12-01', count: 2 },
    { date: '2026-12-02', count: 9 },
    { date: '2026-12-03', count: 0 },
  ];

  it('hanya puncak yang diberi label nilai, batang nol tidak digambar', () => {
    const { container } = render(
      <ColumnChart title="Check-in" data={data} valueLabel="Check-in" />,
    );
    expect(container.querySelectorAll('path')).toHaveLength(2);
    expect(container.querySelectorAll('svg text')).toSatisfy((nodes: NodeListOf<Element>) =>
      [...nodes].some((n) => n.textContent === '9'),
    );
  });

  it('tooltip per batang saat disorot', () => {
    const { container } = render(
      <ColumnChart title="Check-in" data={data} valueLabel="Check-in" />,
    );
    const targets = container.querySelectorAll('svg rect');
    fireEvent.pointerEnter(targets[0]!);
    expect(screen.getByText('Check-in: 2')).toBeTruthy();
    fireEvent.pointerLeave(targets[0]!);
    expect(screen.queryByText('Check-in: 2')).toBeNull();
  });
});

describe('BarList', () => {
  it('kosong → pesan', () => {
    render(<BarList title="Per departemen" items={[]} />);
    expect(screen.getByText('Belum ada data.')).toBeTruthy();
  });

  it('lebar batang relatif terhadap maksimum & format nilai', () => {
    const { container } = render(
      <BarList
        title="Per departemen"
        max={100}
        format={(v) => `${v}%`}
        items={[
          { label: 'Operasional', value: 80, hint: '40 orang' },
          { label: 'Keuangan', value: 0 },
        ]}
      />,
    );
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('· 40 orang', { exact: false })).toBeTruthy();
    const bars = [...container.querySelectorAll<HTMLElement>('.rounded-r')];
    expect(bars.map((b) => b.style.width)).toEqual(['80%', '0%']);
  });
});
