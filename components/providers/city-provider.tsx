'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
  CityPickerDialog,
  type CityOption
} from '@/components/location/city-picker-dialog';
import {
  CITY_COOKIE_NAME,
  persistCityChoice,
  readStoredCitySlug
} from '@/lib/location/city-preference';
import { readCookieConsent } from '@/lib/cookies/consent';
import { detectCityFromGeolocation } from '@/lib/location/detect-city';
import { DEFAULT_CITY_SLUG, getCityNameOrDefault, isSupportedCitySlug } from '@/lib/location/cities';
import { shouldStayOnPageAfterCityChoice } from '@/lib/location/city-navigation';
import { isCheckoutFocusPath } from '@/lib/layout/navigation';

type SetCityOptions = {
  /** Ana sayfada kalıp içeriği yenile */
  refreshOnly?: boolean;
};

type CityContextValue = {
  citySlug: string;
  cityName: string;
  cities: CityOption[];
  hasChosenCity: boolean;
  detectingLocation: boolean;
  openCityPicker: () => void;
  setCity: (slug: string, options?: SetCityOptions) => void;
};

const CityContext = createContext<CityContextValue | null>(null);

function readCookieCity(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${CITY_COOKIE_NAME}=`));
  if (!match) return null;
  const value = decodeURIComponent(match.split('=')[1] ?? '');
  return isSupportedCitySlug(value) ? value : null;
}

interface CityProviderProps {
  children: ReactNode;
  cities: CityOption[];
  initialCitySlug?: string | null;
}

export function CityProvider({
  children,
  cities,
  initialCitySlug
}: CityProviderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [mounted, setMounted] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** Pencere ilk ziyaret için otomatik mi açıldı (kullanıcı açmadı) */
  const autoPromptedRef = useRef(false);
  /** Checkout Focus Mode: ödeme akışında şehir/konum istemi yok */
  const checkoutFocus = isCheckoutFocusPath(pathname);
  const checkoutFocusRef = useRef(checkoutFocus);
  checkoutFocusRef.current = checkoutFocus;
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [hasChosenCity, setHasChosenCity] = useState(Boolean(initialCitySlug));
  const [citySlug, setCitySlug] = useState(
    initialCitySlug ?? DEFAULT_CITY_SLUG
  );

  const applyCity = useCallback(
    (slug: string, options?: SetCityOptions) => {
      const resolvedSlug = isSupportedCitySlug(slug) ? slug : DEFAULT_CITY_SLUG;
      persistCityChoice(resolvedSlug);
      setCitySlug(resolvedSlug);
      setHasChosenCity(true);
      setPickerOpen(false);

      const stayOnPage = shouldStayOnPageAfterCityChoice({
        pathname,
        refreshOnly: options?.refreshOnly,
        autoPrompted: autoPromptedRef.current
      });
      autoPromptedRef.current = false;
      if (stayOnPage) {
        return;
      }

      const params = new URLSearchParams(searchParams.toString());
      params.set('sehir', resolvedSlug);
      const targetPath = pathname.startsWith('/etkinlikler')
        ? pathname
        : '/etkinlikler';
      router.push(`${targetPath}?${params.toString()}`);
    },
    [router, pathname, searchParams]
  );

  /** Çerez onayı tamamlanana kadar şehir seçim dialogunu ertele */
  const openPickerAfterConsent = useCallback(() => {
    autoPromptedRef.current = true;
    if (readCookieConsent() !== null) {
      // Zaten onay verilmiş — hemen aç (ödeme akışında değilse)
      if (!checkoutFocusRef.current) setPickerOpen(true);
      return;
    }
    // Onay bekleniyor — event gelince aç
    const handleConsent = () => {
      window.removeEventListener('bf-cookie-consent-change', handleConsent);
      if (!checkoutFocusRef.current) setPickerOpen(true);
    };
    window.addEventListener('bf-cookie-consent-change', handleConsent);
  }, []);

  useEffect(() => {
    setMounted(true);
    const stored = readStoredCitySlug();
    const fromCookie = readCookieCity();
    const resolved = stored ?? fromCookie ?? initialCitySlug;

    if (resolved) {
      if (!isSupportedCitySlug(resolved)) {
        setCitySlug(DEFAULT_CITY_SLUG);
        setHasChosenCity(false);
        openPickerAfterConsent();
        return;
      }
      setCitySlug(resolved);
      setHasChosenCity(true);
      if (!stored) persistCityChoice(resolved);
      return;
    }

    // Ödeme akışında konum izni istenmez, şehir penceresi açılmaz; şehir
    // seçimi ödeme dışı bir sayfaya geçildiğinde yapılır.
    if (checkoutFocus) return;

    let cancelled = false;
    setDetectingLocation(true);

    detectCityFromGeolocation()
      .then((detected) => {
        if (cancelled) return;
        if (detected) {
          const safeSlug = isSupportedCitySlug(detected.slug)
            ? detected.slug
            : DEFAULT_CITY_SLUG;
          persistCityChoice(safeSlug);
          setCitySlug(safeSlug);
          setHasChosenCity(true);
          return;
        }
        openPickerAfterConsent();
      })
      .catch(() => {
        if (!cancelled) openPickerAfterConsent();
      })
      .finally(() => {
        if (!cancelled) setDetectingLocation(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialCitySlug, router, openPickerAfterConsent, checkoutFocus]);

  const setCity = useCallback(
    (slug: string, options?: SetCityOptions) => {
      applyCity(slug, options);
    },
    [applyCity]
  );

  const openCityPicker = useCallback(() => {
    autoPromptedRef.current = false;
    setPickerOpen(true);
  }, []);

  const value = useMemo<CityContextValue>(
    () => ({
      citySlug,
      cityName: getCityNameOrDefault(citySlug),
      cities,
      hasChosenCity,
      detectingLocation,
      openCityPicker,
      setCity
    }),
    [
      citySlug,
      cities,
      hasChosenCity,
      detectingLocation,
      openCityPicker,
      setCity
    ]
  );

  return (
    <CityContext.Provider value={value}>
      {children}
      {mounted && (
        <CityPickerDialog
          open={pickerOpen}
          cities={cities}
          selectedSlug={citySlug}
          onSelect={setCity}
          required={!hasChosenCity}
          onOpenChange={setPickerOpen}
        />
      )}
    </CityContext.Provider>
  );
}

export function useCity() {
  const ctx = useContext(CityContext);
  if (!ctx) {
    throw new Error('useCity must be used within CityProvider');
  }
  return ctx;
}

/** Site chrome dışında kullanım için — provider yoksa null döner */
export function useCityOptional() {
  return useContext(CityContext);
}
