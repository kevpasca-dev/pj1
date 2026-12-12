import { HOLIDAY_TYPE_LABEL } from '@hris/shared';
import Link from 'next/link';
import { Badge } from '@/components/fields';
import type { ScheduleCalendar } from '@/lib/hris/types';

export const WEEKDAY_SHORT = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

/** Kalender penugasan: baris = karyawan, kolom = tanggal (T-04.08). */
export function CalendarView({
  calendar,
  pageHref,
}: {
  calendar: ScheduleCalendar;
  pageHref: (page: number) => string;
}) {
  const shifts = new Map(calendar.shifts.map((s) => [s.id, s]));
  const { pagination } = calendar;

  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2 text-xs" aria-label="Keterangan">
        {calendar.shifts.map((s) => (
          <li key={s.id} className="flex items-center gap-1.5 rounded-md border px-2 py-1">
            <span
              className="size-3 rounded-sm"
              style={{ background: s.color ?? '#64748b' }}
              aria-hidden="true"
            />
            <strong>{s.code}</strong> {s.name} ({s.startTime}–{s.endTime}
            {s.crossesMidnight ? ', +1 hari' : ''})
          </li>
        ))}
        <li className="flex items-center gap-1.5 rounded-md border px-2 py-1">
          <span className="bg-destructive/20 size-3 rounded-sm" aria-hidden="true" /> Hari libur
        </li>
        <li className="flex items-center gap-1.5 rounded-md border px-2 py-1">
          <span className="font-semibold text-sky-600">WFH</span> Boleh remote
        </li>
        <li className="text-muted-foreground flex items-center gap-1.5 px-2 py-1">
          — = libur pola / belum ada jadwal
        </li>
      </ul>

      {calendar.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Tidak ada karyawan yang cocok.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse text-xs">
            <caption className="sr-only">Kalender shift karyawan</caption>
            <thead>
              <tr className="bg-muted/50">
                <th
                  scope="col"
                  className="bg-background sticky left-0 z-10 min-w-48 border-r px-3 py-2 text-left"
                >
                  Karyawan
                </th>
                {calendar.dates.map((d) => (
                  <th
                    key={d.date}
                    scope="col"
                    title={
                      d.holiday
                        ? `${d.holiday.name} (${HOLIDAY_TYPE_LABEL[d.holiday.type]})`
                        : undefined
                    }
                    className={`min-w-11 px-1 py-1 text-center font-medium ${
                      d.holiday
                        ? 'bg-destructive/15 text-destructive'
                        : d.weekday >= 5
                          ? 'text-muted-foreground'
                          : ''
                    }`}
                  >
                    <span className="block">{WEEKDAY_SHORT[d.weekday]}</span>
                    <span className="block text-sm">{Number(d.date.slice(8))}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {calendar.rows.map((row) => (
                <tr key={row.employee.id} className="border-t">
                  <th
                    scope="row"
                    className="bg-background sticky left-0 z-10 border-r px-3 py-1.5 text-left font-normal"
                  >
                    <Link
                      href={`/karyawan/${row.employee.id}`}
                      className="font-medium hover:underline"
                    >
                      {row.employee.fullName}
                    </Link>
                    <span className="text-muted-foreground block">
                      {row.employee.employeeNo}
                      {row.employee.department ? ` · ${row.employee.department.name}` : ''}
                    </span>
                  </th>
                  {row.days.map((day) => {
                    const shift = day.shiftId ? shifts.get(day.shiftId) : undefined;
                    const label = shift
                      ? `${shift.name} ${shift.startTime}–${shift.endTime}`
                      : day.assignmentId
                        ? 'Libur (pola)'
                        : 'Belum ada jadwal';
                    return (
                      <td
                        key={day.date}
                        title={[
                          label,
                          day.scheduleName ? `Pola: ${day.scheduleName}` : null,
                          day.holiday ? `Libur: ${day.holiday.name}` : null,
                          day.remote ? 'Boleh WFH/remote' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        className={`h-10 px-0.5 text-center ${day.holiday ? 'bg-destructive/10' : ''}`}
                      >
                        {shift ? (
                          <span
                            className="block rounded px-1 py-0.5 font-semibold"
                            style={{
                              background: `${shift.color ?? '#64748b'}26`,
                              boxShadow: `inset 3px 0 0 ${shift.color ?? '#64748b'}`,
                            }}
                          >
                            {shift.code}
                          </span>
                        ) : (
                          <span className="text-muted-foreground" aria-label={label}>
                            —
                          </span>
                        )}
                        {day.remote ? (
                          <span className="block text-[10px] font-semibold text-sky-600">WFH</span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pagination.totalPages > 1 ? (
        <nav className="flex items-center justify-between text-sm" aria-label="Halaman">
          <span className="text-muted-foreground">
            {pagination.total} karyawan · halaman {pagination.page} dari {pagination.totalPages}
          </span>
          <div className="flex gap-2">
            {pagination.page > 1 ? (
              <Link
                href={pageHref(pagination.page - 1)}
                className="hover:bg-accent rounded-md border px-3 py-1"
              >
                Sebelumnya
              </Link>
            ) : null}
            {pagination.page < pagination.totalPages ? (
              <Link
                href={pageHref(pagination.page + 1)}
                className="hover:bg-accent rounded-md border px-3 py-1"
              >
                Berikutnya
              </Link>
            ) : null}
          </div>
        </nav>
      ) : (
        <p className="text-muted-foreground text-xs">
          <Badge>{pagination.total}</Badge> karyawan
        </p>
      )}
    </div>
  );
}
