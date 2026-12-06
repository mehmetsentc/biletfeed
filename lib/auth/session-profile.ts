import type { User } from '@/types';
import { getScannerAuthHeaders } from '@/lib/auth/scanner-bearer';
import { isGateAuthContext } from '@/lib/auth/panel-auth-context';

async function fetchFromEndpoint(endpoint: string): Promise<User | null> {
  try {
    const res = await fetch(endpoint, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        ...getScannerAuthHeaders()
      }
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: User | null };
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function fetchSessionUser(): Promise<User | null> {
  return fetchFromEndpoint('/api/auth/me');
}

export async function fetchPanelSessionUser(): Promise<User | null> {
  // Kapı terminalinde kapı kodu (scanner) oturumu da tanınsın; panelde tanınmaz
  return fetchFromEndpoint(
    isGateAuthContext() ? '/api/auth/panel-me?scope=gate' : '/api/auth/panel-me'
  );
}

