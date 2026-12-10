'use client';

import { useCallback, useRef, useState } from 'react';
import type { EntryCategory, EntryTicketKind } from '@/lib/tickets/entry-display';
import { getScannerAuthHeaders } from '@/lib/auth/scanner-bearer';
import type { ScanErrorKind } from '@/lib/tickets/scan-outcome';

export type ScanStatus =
  | 'VALID'
  | 'USED'
  | 'REFUNDED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'INVALID';

export type ScanResult = {
  status: ScanStatus | string;
  message: string;
  ticket?: {
    code: string;
    eventTitle: string;
    ticketType: string;
    categoryLabel?: string;
    entryCategory?: EntryCategory;
    ticketKind?: EntryTicketKind;
    holderName: string;
    entryCount?: number;
    isInvitation?: boolean;
    guestEmail?: string | null;
    guestPhone?: string | null;
    inviteStatus?: string;
  };
};

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioContext();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playScanSound(status: string) {
  const ctx = getSharedAudioContext();
  if (!ctx) return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    if (status === 'VALID') {
      osc.frequency.value = 880;
      gain.gain.value = 0.15;
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } else if (status === 'USED') {
      osc.frequency.value = 440;
      gain.gain.value = 0.12;
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    } else {
      osc.frequency.value = 220;
      gain.gain.value = 0.12;
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    }
  } catch {
    /* ses desteklenmiyorsa sessiz devam */
  }
}

async function refreshPanelSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/panel-me', {
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        ...getScannerAuthHeaders()
      }
    });
    return res.ok;
  } catch {
    return false;
  }
}

type ValidatePayload = {
  qrRaw?: string;
  ticketCode?: string;
  validationToken?: string;
  ticketId?: string;
};

async function postValidate(
  payload: ValidatePayload,
  eventId?: string,
  scannerId?: string
): Promise<{ res: Response; data: ScanResult & { error?: string } }> {
  const res = await fetch('/api/tickets/validate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getScannerAuthHeaders()
    },
    credentials: 'include',
    body: JSON.stringify({
      ...payload,
      markUsed: true,
      eventId,
      scannerId
    })
  });
  const data = (await res.json()) as ScanResult & { error?: string };
  return { res, data };
}

export function useTicketScanValidation(options: {
  eventId?: string;
  scannerId?: string;
  onValidated?: () => void;
}) {
  const { eventId, scannerId, onValidated } = options;
  const scanLockRef = useRef(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<ScanErrorKind | null>(null);

  const playFeedback = useCallback((status: string) => {
    playScanSound(status);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      if (status === 'VALID') navigator.vibrate(80);
      else if (status === 'USED') navigator.vibrate([40, 30, 40]);
      else navigator.vibrate([60, 40, 60]);
    }
  }, []);

  const validate = useCallback(
    async (payload: ValidatePayload) => {
      if (scanLockRef.current) return;
      scanLockRef.current = true;
      setLoading(true);
      setResult(null);
      setError(null);
      setErrorKind(null);

      try {
        let { res, data } = await postValidate(payload, eventId, scannerId);

        if (res.status === 401) {
          const refreshed = await refreshPanelSession();
          if (refreshed) {
            ({ res, data } = await postValidate(payload, eventId, scannerId));
          }
        }

        if (res.status === 401) {
          setErrorKind('session');
          setError(
            'Oturum süresi doldu. Kapı kodu veya organizatör girişi ile tekrar deneyin.'
          );
          return;
        }

        if (res.status === 403) {
          setErrorKind('rejected');
          setError(
            data.error === 'Geçersiz istek'
              ? 'İstek güvenlik kontrolünden geçemedi. Sayfayı yenileyip tekrar deneyin.'
              : data.message || data.error || 'İstek reddedildi'
          );
          return;
        }

        if (res.status === 429) {
          setErrorKind('rate_limited');
          setError(
            data.message ||
              data.error ||
              'Çok hızlı tarama. Birkaç saniye bekleyip tekrar deneyin.'
          );
          return;
        }

        if (!res.ok) {
          setErrorKind('server');
          setError(data.message || data.error || 'Doğrulama başarısız');
          return;
        }

        setResult(data);
        playFeedback(data.status);
        onValidated?.();
      } catch {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const { enqueueScan } = await import('@/lib/tickets/offline-scan-queue');
          await enqueueScan({
            ...payload,
            eventId,
            scannerId: scannerId ?? 'unknown'
          });
          setErrorKind('offline');
          setError(
            'Tarama kuyruğa alındı; bağlantı gelince sunucuda doğrulanacak. Bu ekran giriş onayı değildir.'
          );
        } else {
          setErrorKind('network');
          setError('Sunucuya ulaşılamadı. Bağlantıyı kontrol edip bileti tekrar okutun.');
        }
      } finally {
        setLoading(false);
        window.setTimeout(() => {
          scanLockRef.current = false;
        }, 800);
      }
    },
    [eventId, onValidated, playFeedback, scannerId]
  );

  const clearResult = useCallback(() => {
    setResult(null);
    setError(null);
    setErrorKind(null);
  }, []);

  return {
    validate,
    result,
    loading,
    error,
    errorKind,
    setError,
    clearResult
  };
}
