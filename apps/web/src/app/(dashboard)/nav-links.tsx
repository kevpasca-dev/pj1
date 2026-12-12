'use client';

import { cn } from '@hris/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { NavSection } from '@/lib/auth/routes';

export function NavLinks({
  sections,
  onNavigate,
}: {
  sections: NavSection[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <nav aria-label="Menu utama" className="space-y-5">
      {sections.map((section) => (
        <div key={section.title}>
          <p className="text-muted-foreground mb-1.5 px-3 text-xs font-medium tracking-wide uppercase">
            {section.title}
          </p>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'block rounded-md px-3 py-2 text-sm transition-colors',
                      active
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'text-foreground/80 hover:bg-muted hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Menu untuk layar kecil: tombol yang membuka panel navigasi. */
export function MobileNav({ sections }: { sections: NavSection[] }) {
  return (
    <details className="group relative md:hidden">
      <summary className="hover:bg-muted flex cursor-pointer list-none items-center rounded-md border px-3 py-1.5 text-sm">
        Menu
      </summary>
      <div className="bg-background absolute top-full left-0 z-20 mt-2 max-h-[75vh] w-64 overflow-y-auto rounded-lg border p-3 shadow-lg">
        <NavLinks
          sections={sections}
          onNavigate={() => document.activeElement?.closest('details')?.removeAttribute('open')}
        />
      </div>
    </details>
  );
}
