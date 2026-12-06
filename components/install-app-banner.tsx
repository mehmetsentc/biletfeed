'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useNativePlatformReady } from '@/lib/tracking/platform';
import { mobileAppConfig } from '@/lib/config/mobile-app';
import { brandAssetUrl } from '@/lib/config/brand-theme';

const DISMISS_KEY = 'bf-app-banner-dismissed-at';
const DISMISS_DAYS = 14;

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIphoneOrIpad = /iPad|iPhone|iPod/.test(ua);
  // iPadOS 13+ Safari, masaüstü gibi görünür — dokunmatik ekran ile ayırt ediyoruz.
  const isIpadOS13 = ua.includes('Mac') && 'ontouchend' in document;
  return isIphoneOrIpad || isIpadOS13;
}

/**
 * Yalnızca tarayıcıda (Safari/Chrome) — native Capacitor uygulamasında asla.
 * Uygulama içinde güncelleme uyarısı `AppUpdateChecker` ile yapılır.
 */
export function InstallAppBanner() {
  const { ready, isNative } = useNativePlatformReady();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Native tespit bitmeden veya native shell'deyken gösterme
    if (!ready || isNative) {
      setVisible(false);
      return;
    }
    if (!isIosDevice()) return;
    if (!mobileAppConfig.storeUrls.ios) return;

    try {
      const dismissedAt = localStorage.getItem(DISMISS_KEY);
      if (dismissedAt) {
        const daysSince =
          (Date.now() - Number(dismissedAt)) / (1000 * 60 * 60 * 24);
        if (daysSince < DISMISS_DAYS) return;
      }
    } catch {
      // localStorage kapalıysa (gizli sekme vb.) sessizce göster.
    }

    const timer = setTimeout(() => setVisible(true), 600);
    return () => clearTimeout(timer);
  }, [ready, isNative]);

  if (!ready || isNative || !visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // yut
    }
  };

  // Tam ekran modal yerine içeriği kapatmayan alt banner (Google
  // "intrusive interstitial" riski yok; iOS Smart App Banner ile çakışmaz)
  return (
    <div
      role="region"
      aria-label="BiletFeed Uygulaması"
      className="fixed inset-x-0 bottom-0 z-[60] border-t border-border bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-foreground shadow-[0_-4px_16px_rgba(0,0,0,0.12)] backdrop-blur animate-in slide-in-from-bottom-4 fade-in-0 duration-200"
    >
      <div className="mx-auto flex max-w-lg items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={brandAssetUrl('/brand/favicon-192.png')}
          alt=""
          width={40}
          height={40}
          className="size-10 shrink-0 rounded-[10px] shadow-sm"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">BiletFeed Uygulaması</p>
          <p className="truncate text-xs text-muted-foreground">
            Biletlerini ve etkinlik gündemini uygulamada takip et
          </p>
        </div>
        <a
          href={mobileAppConfig.storeUrls.ios}
          target="_blank"
          rel="noopener noreferrer"
          onClick={dismiss}
          className="shrink-0 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          İndir
        </a>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Kapat"
          className="shrink-0 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
