import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Badge, PageHeader, SelectField, TextareaField } from './fields';
import { FormField, FormMessage } from './form-field';

afterEach(cleanup);

describe('komponen form', () => {
  it('SelectField: label terhubung, placeholder, dan error lewat aria-describedby', () => {
    render(
      <SelectField
        name="delegateId"
        label="Penerima"
        placeholder="Pilih…"
        options={[{ value: 'a', label: 'Ani' }]}
        errors={['Wajib dipilih']}
      />,
    );
    const select = screen.getByLabelText('Penerima');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe('delegateId-error');
    expect(screen.getByText('Wajib dipilih').id).toBe('delegateId-error');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Pilih…', 'Ani']);
  });

  it('TextareaField menampilkan hint bila tidak ada error', () => {
    render(<TextareaField name="reason" label="Alasan" hint="Opsional" />);
    const box = screen.getByLabelText('Alasan');
    expect(box.getAttribute('aria-describedby')).toBe('reason-hint');
    expect(box.getAttribute('aria-invalid')).toBeNull();
  });

  it('FormField & FormMessage: peran aksesibilitas', () => {
    render(
      <>
        <FormField name="email" label="Email" errors={['Format email salah']} />
        <FormMessage type="error">Gagal</FormMessage>
        <FormMessage type="success">Tersimpan</FormMessage>
      </>,
    );
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Gagal');
    expect(screen.getByRole('status').textContent).toBe('Tersimpan');
  });

  it('Badge & PageHeader', () => {
    render(
      <PageHeader
        title="Audit log"
        description="Jejak aksi"
        actions={<Badge tone="danger">Gagal</Badge>}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Audit log' })).toBeTruthy();
    expect(screen.getByText('Gagal').className).toContain('text-destructive');
  });
});
