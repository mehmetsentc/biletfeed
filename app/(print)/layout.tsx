import type { Metadata } from 'next';

// GÖREV 08 — Özel/kişisel sayfa: arama motorlarında indekslenmez.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ticket-page text-white antialiased">{children}</div>
  );
}
