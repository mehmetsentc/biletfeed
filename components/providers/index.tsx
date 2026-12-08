"use client";

import type { ReactNode } from "react";
import { AuthProvider } from "./auth-provider";
import { CookieConsentProvider } from "./cookie-consent-provider";
import { ThemeProvider } from "./theme-provider";
import { AuthSessionSync } from "@/components/auth/auth-session-sync";
import { NotificationPrefsSync } from "@/components/notifications/notification-prefs-sync";
import { CartProvider } from "@/components/providers/cart-provider";
import type { AppLocale } from "@/lib/i18n/locale";

/**
 * Dil sözlüğü sağlayıcısı burada değil, sunucudaki `LocalizedProvider` ile sarılır
 * (app/layout.tsx) — tüm dillerin sözlüğü istemci paketine girmesin diye.
 */
export function Providers({
  children,
}: {
  children: ReactNode;
  /** @deprecated Dil artık LocalizedProvider ile verilir; geriye uyumluluk için kabul edilir. */
  locale?: AppLocale;
}) {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AuthSessionSync />
        <CookieConsentProvider>
          <CartProvider>
            <NotificationPrefsSync />
            {children}
          </CartProvider>
        </CookieConsentProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export { CityProvider, useCity, useCityOptional } from "./city-provider";
export { useTranslations, useLocale } from "./locale-provider";
