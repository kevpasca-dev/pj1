import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Tata letak email sederhana yang aman untuk klien email (tabel + inline style). */
function layout(
  title: string,
  paragraphs: string[],
  action?: { label: string; url: string },
): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`).join('');
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="background:#1d4ed8;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">${escapeHtml(action.label)}</a></p>
       <p style="margin:0 0 16px;font-size:13px;color:#555">Jika tombol tidak berfungsi, salin tautan ini ke browser:<br>${escapeHtml(action.url)}</p>`
    : '';
  return `<!doctype html><html lang="id"><body style="font-family:Arial,sans-serif;color:#111;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:24px">
<h2 style="margin:0 0 16px">${escapeHtml(title)}</h2>${body}${button}
<p style="margin:24px 0 0;font-size:12px;color:#777">Email ini dikirim otomatis oleh HRIS Absensi. Jangan membalas email ini.</p>
</td></tr></table></body></html>`;
}

/**
 * Pengirim email. MAIL_TRANSPORT=memory menyimpan email di `outbox` (untuk test);
 * selain itu dikirim lewat SMTP (Mailpit saat development).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly from: string;
  /** Email terkirim saat MAIL_TRANSPORT=memory (terbaru di akhir). */
  readonly outbox: MailMessage[] = [];

  constructor(config: ConfigService<Env, true>) {
    this.from = config.get('MAIL_FROM', { infer: true });
    if (config.get('MAIL_TRANSPORT', { infer: true }) === 'memory') {
      this.transporter = null;
      return;
    }
    const user = config.get('SMTP_USER', { infer: true });
    this.transporter = nodemailer.createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: config.get('SMTP_PORT', { infer: true }) === 465,
      auth: user ? { user, pass: config.get('SMTP_PASSWORD', { infer: true }) ?? '' } : undefined,
    });
  }

  async send(message: MailMessage): Promise<void> {
    if (!this.transporter) {
      this.outbox.push(message);
      return;
    }
    await this.transporter.sendMail({ from: this.from, ...message });
    this.logger.log(`Email "${message.subject}" terkirim`);
  }

  async sendPasswordReset(to: string, name: string, url: string, expiresInMinutes: number) {
    const paragraphs = [
      `Halo ${name},`,
      'Kami menerima permintaan untuk mengatur ulang password akun HRIS Anda.',
      `Tautan berikut berlaku ${expiresInMinutes} menit dan hanya bisa dipakai sekali.`,
      'Jika Anda tidak meminta ini, abaikan email ini — password Anda tidak berubah.',
    ];
    await this.send({
      to,
      subject: 'Atur ulang password HRIS',
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: layout('Atur ulang password', paragraphs, { label: 'Atur ulang password', url }),
    });
  }

  /** Salinan notifikasi aplikasi (T-08.04). */
  async sendNotification(to: string, name: string, title: string, body: string, url?: string) {
    const paragraphs = [
      `Halo ${name},`,
      body,
      'Anda dapat mematikan email notifikasi di halaman Profil.',
    ];
    await this.send({
      to,
      subject: `[HRIS] ${title}`,
      text: `${paragraphs.join('\n\n')}${url ? `\n\n${url}` : ''}`,
      html: layout(title, paragraphs, url ? { label: 'Buka di HRIS', url } : undefined),
    });
  }

  async sendAccountInvite(to: string, name: string, url: string, expiresInMinutes: number) {
    const paragraphs = [
      `Halo ${name},`,
      'Akun HRIS Absensi telah dibuat untuk Anda. Silakan buat password untuk mulai menggunakan aplikasi.',
      `Tautan berikut berlaku ${Math.round(expiresInMinutes / 60)} jam dan hanya bisa dipakai sekali.`,
    ];
    await this.send({
      to,
      subject: 'Undangan akun HRIS Absensi',
      text: `${paragraphs.join('\n\n')}\n\n${url}`,
      html: layout('Selamat datang di HRIS Absensi', paragraphs, { label: 'Buat password', url }),
    });
  }
}
