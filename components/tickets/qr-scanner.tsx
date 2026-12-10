'use client';

import { useCallback, useEffect, useState } from 'react';
import { EntryMetaBadges } from '@/components/tickets/entry-meta-badges';
import {
  AlertCircle,
  Ban,
  CalendarClock,
  CalendarX2,
  Camera,
  CheckCircle2,
  Keyboard,
  RotateCcw,
  ShieldAlert,
  WifiOff,
  XCircle
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QrCameraReader } from '@/components/tickets/qr-camera-reader';
import {
  useTicketScanValidation,
  type ScanResult
} from '@/hooks/use-ticket-scan-validation';
import { resolveManualScanInput } from '@/lib/tickets/sign';
import { cn } from '@/lib/utils';
import {
  describeScanError,
  describeScanOutcome,
  type ScanOutcomeKind,
  type ScanTone
} from '@/lib/tickets/scan-outcome';

const OUTCOME_ICON: Record<ScanOutcomeKind, typeof CheckCircle2> = {
  valid: CheckCircle2,
  used: AlertCircle,
  expired: CalendarClock,
  cancelled: Ban,
  refunded: RotateCcw,
  wrong_event: CalendarX2,
  unauthorized: ShieldAlert,
  invalid: XCircle
};

const TONE_CARD: Record<ScanTone, string> = {
  success: 'border-primary/35 bg-primary/10',
  warning: 'border-[var(--bf-warning)]/40 bg-[var(--bf-warning-soft)]',
  danger: 'border-destructive/40 bg-destructive/10'
};

const TONE_ICON: Record<ScanTone, string> = {
  success: 'text-[var(--bf-accent-ink)]',
  warning: 'text-[var(--bf-warning-text)]',
  danger: 'text-destructive'
};

/** Kapı (tam ekran, koyu) modunda ikon halkası. */
const TONE_ENTRY_WRAP: Record<ScanTone, string> = {
  success: 'bg-primary text-primary-foreground shadow-[0_8px_32px_rgba(217,246,26,0.4)]',
  warning: 'bg-[var(--bf-warning)]/15 text-[var(--bf-warning)] ring-2 ring-[var(--bf-warning)]/40',
  danger: 'bg-destructive/15 text-destructive ring-2 ring-destructive/40'
};

function TicketScanDetails({
  ticket,
  compact = false
}: {
  ticket: NonNullable<ScanResult['ticket']>;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'space-y-1.5 rounded-2xl border border-white/10 bg-[#1a1a1a] px-4 py-4 text-sm shadow-[0_12px_40px_rgba(0,0,0,0.45)]',
        compact && 'mt-5 w-full text-left'
      )}
    >
      {ticket.ticketKind && ticket.categoryLabel && ticket.entryCategory && (
        <EntryMetaBadges
          ticketKind={ticket.ticketKind}
          categoryLabel={ticket.categoryLabel}
          entryCategory={ticket.entryCategory}
          className="mb-2"
        />
      )}
      {!ticket.ticketKind && ticket.isInvitation && (
        <p className="mb-2 inline-flex rounded-full bg-primary/20 px-2.5 py-0.5 text-xs font-semibold text-[var(--bf-neon-on)] ring-1 ring-primary/40 dark:text-primary">
          Davetiye
        </p>
      )}
      <p className={cn('font-bold text-white', compact && 'text-lg')}>
        {ticket.holderName}
      </p>
      <p className="text-white/72">{ticket.ticketType}</p>
      {!compact && (
        <p className="font-medium text-white/85">{ticket.eventTitle}</p>
      )}
      {ticket.guestEmail && (
        <p className="text-white/60">{ticket.guestEmail}</p>
      )}
      {ticket.guestPhone && (
        <p className="text-white/60">{ticket.guestPhone}</p>
      )}
      <p className="font-mono text-xs text-white/50">{ticket.code}</p>
      {ticket.entryCount != null && ticket.entryCount > 0 && (
        <p className="text-xs text-[var(--bf-accent-ink)]/90">Giriş sayısı: {ticket.entryCount}</p>
      )}
    </div>
  );
}

interface QrScannerProps {
  variant?: 'default' | 'entry';
  autoStart?: boolean;
  eventId?: string;
  scannerId?: string;
  /** Kamera açılamazsa manuel moda geç */
  defaultManual?: boolean;
}

export function QrScanner({
  variant = 'default',
  autoStart = false,
  eventId,
  scannerId,
  defaultManual = false
}: QrScannerProps) {
  const isEntry = variant === 'entry';
  const [useManual, setUseManual] = useState(defaultManual);
  const [cameraActive, setCameraActive] = useState(false);
  const [manualCode, setManualCode] = useState('');

  const { validate, result, loading, error, errorKind, clearResult } = useTicketScanValidation({
    eventId,
    scannerId
  });

  useEffect(() => {
    if (autoStart && !defaultManual) {
      setCameraActive(true);
    }
  }, [autoStart, defaultManual]);

  useEffect(() => {
    if (!isEntry || !result) return;
    const timer = window.setTimeout(() => {
      clearResult();
      setManualCode('');
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [isEntry, result, clearResult]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncQueue = () => {
      void import('@/lib/tickets/offline-scan-queue').then(({ flushScanQueue }) =>
        flushScanQueue(async (payload) => {
          const res = await fetch('/api/tickets/validate', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(await import('@/lib/auth/scanner-bearer')).getScannerAuthHeaders()
            },
            credentials: 'include',
            body: JSON.stringify(payload)
          });
          return res.json() as Promise<{ status: string }>;
        })
      );
    };

    window.addEventListener('online', syncQueue);
    if (navigator.onLine) syncQueue();
    return () => window.removeEventListener('online', syncQueue);
  }, []);

  const submitManual = useCallback(() => {
    const value = manualCode.trim();
    if (!value) return;
    const resolved = resolveManualScanInput(value);
    if (resolved.inviteToken || resolved.validationToken || resolved.ticketId) {
      void validate({
        ticketCode: resolved.ticketCode,
        ...(resolved.ticketId ? { ticketId: resolved.ticketId } : {}),
        ...(resolved.validationToken ? { validationToken: resolved.validationToken } : {}),
        ...(resolved.inviteToken
          ? { qrRaw: `https://biletfeed.com/davetiye/${resolved.inviteToken}` }
          : {})
      });
      return;
    }
    void validate(
      value.startsWith('http') || value.startsWith('{') || value.includes('/bilet/') || value.includes('/davetiye/')
        ? { qrRaw: value.startsWith('/') ? `https://biletfeed.com${value}` : value }
        : { ticketCode: resolved.ticketCode ?? value }
    );
  }, [manualCode, validate]);

  const handleCameraFailed = useCallback(() => {
    setCameraActive(false);
    setUseManual(true);
  }, []);

  const handleNext = () => {
    clearResult();
    setManualCode('');
    if (!useManual) setCameraActive(true);
  };

  const outcome = result ? describeScanOutcome(String(result.status), result.message) : null;
  const StatusIcon = outcome ? OUTCOME_ICON[outcome.kind] : XCircle;
  const errorInfo = error ? describeScanError(errorKind ?? 'server') : null;
  const ErrorIcon = errorKind === 'offline' || errorKind === 'network' ? WifiOff : XCircle;

  return (
    <div className={cn('mx-auto w-full max-w-lg space-y-4', isEntry && 'max-w-none')}>
      {isEntry && result && outcome && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0a0a0a]/92 px-6 text-center backdrop-blur-sm transition-colors duration-300"
          role="alert"
          aria-live="assertive"
        >
          <div
            className={cn(
              'mb-5 flex size-24 items-center justify-center rounded-full',
              TONE_ENTRY_WRAP[outcome.tone]
            )}
          >
            <StatusIcon className="size-14" strokeWidth={1.75} aria-hidden />
          </div>
          <p className="text-3xl font-bold tracking-tight text-white">{outcome.title}</p>
          <p className="mt-2 max-w-sm text-lg text-white/75">
            {result.message}
          </p>
          {result.ticket && (
            <div className="mt-1 w-full max-w-sm">
              <TicketScanDetails ticket={result.ticket} compact />
            </div>
          )}
          <Button
            type="button"
            className="mt-10 h-14 min-w-[220px] rounded-xl bg-primary text-lg font-bold text-primary-foreground shadow-[0_8px_24px_rgba(217,246,26,0.35)] hover:bg-[var(--bf-orange-hover)]"
            onClick={handleNext}
          >
            Sonraki bilet
          </Button>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          type="button"
          variant={!useManual ? 'default' : 'outline'}
          className={cn(
            'h-12 flex-1 gap-2 text-base font-semibold',
            isEntry && !useManual && 'bg-primary text-primary-foreground',
            isEntry && useManual && 'border-white/20 bg-transparent text-white hover:bg-white/10'
          )}
          onClick={() => {
            setUseManual(false);
            clearResult();
            setCameraActive(true);
          }}
        >
          <Camera className="size-5" strokeWidth={2} />
          Kamera
        </Button>
        <Button
          type="button"
          variant={useManual ? 'default' : 'outline'}
          className={cn(
            'h-12 flex-1 gap-2 text-base font-semibold',
            isEntry && useManual && 'bg-primary text-primary-foreground',
            isEntry && !useManual && 'border-white/20 bg-transparent text-white hover:bg-white/10'
          )}
          onClick={() => {
            setCameraActive(false);
            setUseManual(true);
            clearResult();
          }}
        >
          <Keyboard className="size-5" strokeWidth={2} />
          Manuel
        </Button>
      </div>

      {!useManual && (
        <>
          {cameraActive ? (
            <QrCameraReader
              active={cameraActive}
              isEntry={isEntry}
              onScan={(decoded) => void validate({ qrRaw: decoded })}
              onFailed={handleCameraFailed}
            />
          ) : (
            !result && (
              <Button
                type="button"
                className={cn(
                  'h-14 w-full text-base font-semibold',
                  isEntry && 'bg-primary text-primary-foreground shadow-lg'
                )}
                onClick={() => setCameraActive(true)}
              >
                Taramayı başlat
              </Button>
            )
          )}
        </>
      )}

      {useManual && (
        <div className="space-y-3">
          <Input
            placeholder="BF-XXXX bilet kodu, davetiye linki veya token"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            className={cn(
              'h-12 text-base',
              isEntry && 'border-white/20 bg-white/10 text-white placeholder:text-white/40'
            )}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitManual();
            }}
          />
          <Button
            type="button"
            disabled={!manualCode.trim() || loading}
            className={cn(
              'h-12 w-full font-semibold',
              isEntry && 'bg-primary text-primary-foreground'
            )}
            onClick={submitManual}
          >
            Bileti doğrula
          </Button>
        </div>
      )}

      {loading && (
        <p
          className={cn(
            'text-center text-sm',
            isEntry ? 'text-white/70' : 'text-muted-foreground'
          )}
        >
          Doğrulanıyor…
        </p>
      )}

      {error && errorInfo && (
        <div
          role="alert"
          className={cn(
            'flex items-start gap-3 rounded-2xl border-2 px-4 py-4',
            isEntry
              ? cn(
                  'text-white',
                  errorInfo.tone === 'warning'
                    ? 'border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10'
                    : 'border-destructive/40 bg-destructive/10'
                )
              : TONE_CARD[errorInfo.tone]
          )}
        >
          <ErrorIcon
            className={cn('mt-0.5 size-6 shrink-0', isEntry && errorInfo.tone === 'warning' ? 'text-[var(--bf-warning)]' : TONE_ICON[errorInfo.tone])}
            aria-hidden
          />
          <div className="min-w-0">
            <p className="font-semibold">{errorInfo.title}</p>
            <p className={cn('mt-0.5 text-sm leading-relaxed', isEntry ? 'text-white/75' : 'text-muted-foreground')}>
              {error}
            </p>
          </div>
        </div>
      )}

      {result && outcome && !isEntry && (
        <div
          role="status"
          aria-live="polite"
          className={cn('rounded-2xl border-2 p-5 transition-colors', TONE_CARD[outcome.tone])}
        >
          <div className="flex items-start gap-4">
            <StatusIcon className={cn('size-10 shrink-0', TONE_ICON[outcome.tone])} strokeWidth={2} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xl font-bold">{outcome.title}</p>
              <p className="mt-1 text-sm opacity-90">{result.message}</p>
              {result.ticket && <TicketScanDetails ticket={result.ticket} />}
            </div>
          </div>
          <Button
            type="button"
            className="mt-5 h-12 w-full rounded-xl text-base font-semibold"
            variant="outline"
            onClick={handleNext}
          >
            Sonraki bilet
          </Button>
        </div>
      )}
    </div>
  );
}
