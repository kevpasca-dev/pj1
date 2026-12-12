import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

describe('Button', () => {
  it('merender teks dan varian default', () => {
    render(<Button>Absen Masuk</Button>);
    const button = screen.getByRole('button', { name: 'Absen Masuk' });
    expect(button.className).toContain('bg-primary');
  });

  it('menerapkan varian destructive', () => {
    render(<Button variant="destructive">Hapus</Button>);
    expect(screen.getByRole('button', { name: 'Hapus' }).className).toContain('bg-destructive');
  });

  it('asChild merender elemen anak', () => {
    render(
      <Button asChild>
        <a href="/absen">Ke halaman absen</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Ke halaman absen' })).toHaveProperty('tagName', 'A');
  });
});
