import type { Metadata } from 'next';
import Link from 'next/link';
import {
  PRIVACY_POLICY,
  PRIVACY_POLICY_IS_DRAFT,
  PRIVACY_POLICY_VERSION,
} from '@/lib/privacy-policy';

export const metadata: Metadata = { title: 'Kebijakan Privasi' };

/** Halaman publik (tanpa login): bisa dibaca sebelum memberi persetujuan biometrik. */
export default function PrivacyPolicyPage() {
  return (
    <main className="bg-muted/40 min-h-screen px-4 py-10">
      <article className="bg-background mx-auto max-w-3xl space-y-6 rounded-xl border p-6 shadow-sm sm:p-10">
        <header className="space-y-2">
          <p className="text-muted-foreground text-sm">
            HRIS Absensi · versi {PRIVACY_POLICY_VERSION}
          </p>
          <h1 className="text-2xl font-semibold">Kebijakan Privasi</h1>
          {PRIVACY_POLICY_IS_DRAFT ? (
            <p
              role="note"
              className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300"
            >
              <strong>DRAF</strong> — dokumen ini belum ditinjau pihak hukum/petugas pelindungan
              data perusahaan dan dapat berubah.
            </p>
          ) : null}
        </header>
        {PRIVACY_POLICY.map((section) => (
          <section key={section.title} className="space-y-2">
            <h2 className="text-lg font-semibold">{section.title}</h2>
            {section.paragraphs?.map((p) => (
              <p key={p} className="text-sm leading-relaxed">
                {p}
              </p>
            ))}
            {section.items ? (
              <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        <footer className="text-muted-foreground border-t pt-4 text-sm">
          <Link href="/dashboard" className="underline underline-offset-4">
            Kembali ke aplikasi
          </Link>
        </footer>
      </article>
    </main>
  );
}
