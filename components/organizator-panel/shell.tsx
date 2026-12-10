'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { useTranslations } from '@/components/providers';
import { OrganizatorHeader } from '@/components/organizator-panel/header';
import { OrganizatorSidebar } from '@/components/organizator-panel/sidebar';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';

const SIDEBAR_COLLAPSED_KEY = 'bf_studio_sidebar_collapsed';

export function OrganizatorShell({
  children,
  organizationName,
  displayName,
  userEmail,
  onPanelHost = false
}: {
  children: React.ReactNode;
  organizationName: string;
  displayName: string;
  userEmail?: string;
  onPanelHost?: boolean;
}) {
  const t = useTranslations();
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();

  // Masaüstü daraltma tercihi (yalnız görünüm; tarayıcıda saklanır)
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1');
    } catch {
      /* depolama kapalı olabilir */
    }
  }, []);
  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        /* yok say */
      }
      return next;
    });
  };

  // Sayfa değişince mobil menü kapanır
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);
  const isWizard =
    pathname === '/organizator-panel/etkinlik/yeni' ||
    pathname === '/etkinlik/yeni';
  const isScanner =
    pathname === '/organizator-panel/tarayici' ||
    pathname === '/tarayici' ||
    pathname.startsWith('/giris-terminal/tarayici');

  if (isScanner) {
    return <div className="min-h-screen bg-[#0a0a0a]">{children}</div>;
  }

  // Server layout (terminal) zaten panel_session doğrular.
  // Client AuthGuard Firebase sync gecikmesinde /giris ↔ /baslangic yenileme
  // döngüsü + iskelet flash üretir — bu yüzden burada AuthGuard yok.

  if (isWizard) {
    return (
      <div className="organizer-surface min-h-screen bg-organizer-shell p-4 md:p-6 lg:p-8">
        {children}
      </div>
    );
  }

  return (
    <div className="organizer-surface bg-organizer-shell flex min-h-screen">
      {/* Masaüstü: kalıcı kenar çubuğu */}
      <OrganizatorSidebar
        organizationName={organizationName}
        onPanelHost={onPanelHost}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        className="sticky top-0 hidden h-screen lg:flex"
      />

      {/* Mobil/tablet: odak tuzaklı çekmece (Esc ve dış tıklama ile kapanır;
          kapalıyken bağlantılar klavye sırasında yer almaz) */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          aria-describedby={undefined}
          className="w-[17.5rem] border-0 bg-transparent p-0 lg:hidden"
        >
          <SheetTitle className="sr-only">{t.common.menu}</SheetTitle>
          <OrganizatorSidebar
            organizationName={organizationName}
            onPanelHost={onPanelHost}
            className="h-full"
            headerSlot={
              <SheetClose
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-white/80 outline-none hover:bg-white/10 hover:text-white focus-visible:shadow-[var(--shadow-focus)]"
                aria-label={t.common.close}
              >
                <X className="size-5" aria-hidden />
              </SheetClose>
            }
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <OrganizatorHeader
          displayName={displayName}
          userEmail={userEmail}
          organizationName={organizationName}
          mobileOpen={mobileOpen}
          onMenuClick={() => setMobileOpen((v) => !v)}
        />
        <main className="organizer-surface flex-1 overflow-auto bg-background p-4 md:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
