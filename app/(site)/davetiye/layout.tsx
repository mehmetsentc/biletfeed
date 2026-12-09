import type { Metadata } from 'next';

// GÖREV 08 — Özel/kişisel sayfa: arama motorlarında indekslenmez.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function NoIndexLayout({ children }: { children: React.ReactNode }) {
  return children;
}
