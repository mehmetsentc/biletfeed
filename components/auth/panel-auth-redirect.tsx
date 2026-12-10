'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/providers/auth-provider';
import { sanitizeRedirectPath } from '@/lib/auth/safe-redirect';
import { toPanelPublicPath } from '@/lib/auth/panel-paths';
import { isOnOrganizerPanelHost } from '@/lib/config/domain';

const PANEL_AUTH_PATHS = ['/organizator-panel/giris', '/giris'];

export function isPanelAuthPath(pathname: string): boolean {
  return PANEL_AUTH_PATHS.includes(pathname);
}

/**
 * Giriş sonrası panel hedefi — yalnızca gerçek panel alt alanında (panel.*) kısa
 * yol (/baslangic) kullanılır. Ana sitede / Preview'da `/organizator-panel/giris`
 * üzerindeyken hedef `/organizator-panel/...` kalmalı; aksi halde ana sitede
 * olmayan `/baslangic`'e gidilip ana sayfaya düşülüyordu.
 */
export function resolvePanelRedirectTarget(search: string, hostname: string): string {
  const params = new URLSearchParams(search);
  const onPanelHost = isOnOrganizerPanelHost(hostname);
  const fallback = onPanelHost ? '/baslangic' : '/organizator-panel/baslangic';
  const raw = sanitizeRedirectPath(params.get('redirect'), fallback);
  if (!raw.startsWith('/')) return raw;
  if (onPanelHost) return toPanelPublicPath(raw);
  // Ana site / Preview: kısa panel yolu geldiyse panel route'una tamamla
  if (raw === '/baslangic' || raw === '/') return '/organizator-panel/baslangic';
  return raw;
}

export function getPanelRedirectTarget(search: string): string {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  return resolvePanelRedirectTarget(search, hostname);
}

async function hasValidPanelSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/panel-me', { credentials: 'same-origin' });
    return res.ok;
  } catch {
    return false;
  }
}

/** Panel giriş sayfasında oturum hazır olunca yönlendir */
export function PanelAuthRedirect() {
  const { firebaseUser, loading, sessionReady } = useAuth();
  const searchParams = useSearchParams();
  const redirectedRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isPanelAuthPath(window.location.pathname)) return;
    if (loading || !firebaseUser || !sessionReady) return;
    if (redirectedRef.current) return;

    redirectedRef.current = true;
    const target = getPanelRedirectTarget(searchParams.toString());

    void hasValidPanelSession().then((valid) => {
      if (valid) {
        window.location.replace(target);
      } else {
        redirectedRef.current = false;
      }
    });
  }, [firebaseUser, loading, sessionReady, searchParams]);

  return null;
}
