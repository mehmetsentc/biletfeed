import type { Metadata } from 'next';

// GÖREV 08 — Özel/kişisel sayfa: arama motorlarında indekslenmez.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  // Eski e-posta bağlantıları token taşır: dış sitelere referrer ile sızmasın.
  referrer: 'no-referrer'
};

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-ticket-page text-white antialiased">{children}</div>
  );
}
