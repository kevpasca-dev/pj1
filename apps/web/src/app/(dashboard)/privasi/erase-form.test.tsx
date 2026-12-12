import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const eraseBiometricsAction = vi.fn();
vi.mock('./actions', () => ({
  eraseBiometricsAction: (...args: unknown[]) => eraseBiometricsAction(...args),
}));

const { EraseBiometricsForm } = await import('./erase-form');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(() => eraseBiometricsAction.mockReset());

async function submit(confirmed: boolean) {
  vi.spyOn(window, 'confirm').mockReturnValue(confirmed);
  fireEvent.change(screen.getByLabelText('Password akun'), { target: { value: 'rahasia' } });
  fireEvent.click(screen.getByRole('checkbox'));
  await act(async () => {
    fireEvent.submit(
      screen.getByRole('button', { name: 'Hapus data biometrik saya' }).closest('form')!,
    );
  });
}

describe('EraseBiometricsForm', () => {
  it('tidak mengirim bila konfirmasi dibatalkan', async () => {
    render(<EraseBiometricsForm />);
    await submit(false);
    expect(eraseBiometricsAction).not.toHaveBeenCalled();
  });

  it('mengirim password & centang, lalu menampilkan ringkasan', async () => {
    eraseBiometricsAction.mockResolvedValue({
      ok: true,
      result: { templatesDeleted: 3, enrollmentsDeleted: 1, consentsRevoked: 1, photosDeleted: 12 },
    });
    render(<EraseBiometricsForm />);
    await submit(true);
    expect(eraseBiometricsAction).toHaveBeenCalledTimes(1);
    const form = eraseBiometricsAction.mock.calls[0]![1] as FormData;
    expect(form.get('currentPassword')).toBe('rahasia');
    expect(form.get('confirm')).toBe('on');
    expect((await screen.findByRole('status')).textContent).toContain('3 template wajah');
  });

  it('menampilkan pesan error dari server', async () => {
    eraseBiometricsAction.mockResolvedValue({ error: 'Password saat ini salah' });
    render(<EraseBiometricsForm />);
    await submit(true);
    expect((await screen.findByRole('alert')).textContent).toBe('Password saat ini salah');
  });
});
