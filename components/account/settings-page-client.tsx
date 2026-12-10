'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Bell,
  ChevronRight,
  KeyRound,
  LogOut,
  Mail,
  MonitorSmartphone,
  MessageSquare,
  Newspaper,
  Palette,
  Shield,
  Smartphone,
  Trash2
} from 'lucide-react';
import { ThemeSelector } from '@/components/theme/theme-selector';
import { useTranslations } from '@/components/providers';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/components/providers/auth-provider';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  loadNotificationPreferences,
  saveNotificationPreferences,
  type NotificationPreferences
} from '@/lib/account/notification-preferences';
import {
  registerPushTokenOnServer,
  requestNotificationPermission,
  syncPreferencesToServer
} from '@/lib/notifications/client';

function SettingsCard({
  title,
  icon: Icon,
  children
}: {
  title: string;
  icon: typeof Bell;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Icon className="size-5 text-[var(--bf-accent-ink)]" strokeWidth={1.75} />
      </div>
      <div className="px-5">{children}</div>
    </section>
  );
}

function NotificationRow({
  icon: Icon,
  title,
  description,
  checked,
  onCheckedChange
}: {
  icon: typeof Mail;
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border py-4 last:border-b-0">
      <div className="flex min-w-0 items-start gap-3">
        <Icon
          className="mt-0.5 size-5 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={title}
      />
    </div>
  );
}

export function SettingsPageClient() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPreferences>(
    DEFAULT_NOTIFICATION_PREFERENCES
  );

  useEffect(() => {
    if (!user) return;
    setPrefs(loadNotificationPreferences(user.uid));

    void (async () => {
      try {
        const res = await fetch('/api/account/notification-preferences', {
          credentials: 'same-origin'
        });
        if (!res.ok) return;
        const data = (await res.json()) as { prefs: NotificationPreferences };
        setPrefs(data.prefs);
        saveNotificationPreferences(user.uid, data.prefs);
      } catch {
        // local fallback
      }
    })();
  }, [user]);

  useEffect(() => {
    // Eski bağlantı: şifre değiştirme artık Güvenlik sayfasında.
    if (searchParams.get('sifre') === '1') {
      router.replace('/profil/guvenlik?sifre=1');
    }
  }, [searchParams, router]);

  async function updatePref<K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K]
  ) {
    if (!user) return;
    const next = { ...prefs, [key]: value };

    if (key === 'push' && value) {
      const result = await requestNotificationPermission();
      if (!result.granted) {
        next.push = false;
      } else if (result.token) {
        await registerPushTokenOnServer(result.token, result.platform);
      }
    }

    setPrefs(next);
    saveNotificationPreferences(user.uid, next);
    await syncPreferencesToServer(next, {
      subscribeNewsletter: next.newsletter
    });
  }




  if (loading) {
    return (
      <div className="animate-pulse space-y-6">
        <div className="h-10 w-full rounded bg-muted" />
        <div className="h-8 w-40 rounded bg-muted" />
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="h-72 rounded-2xl bg-muted" />
          <div className="h-72 rounded-2xl bg-muted" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl">

      <div className="mb-8">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Bildirim Tercihleri</h1>
        <p className="mt-1 text-sm text-muted-foreground">Hangi kanallardan haber almak istediğinizi ve görünümü seçin.</p>
      </div>

      <div className="mb-6">
        <SettingsCard title={t.account.appearance} icon={Palette}>
          <p className="px-4 pt-4 text-sm text-muted-foreground">
            {t.account.themeDescription}
          </p>
          <div className="px-4 pb-4">
            <ThemeSelector />
          </div>
        </SettingsCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SettingsCard title={t.account.notificationPreferences} icon={Bell}>
          <NotificationRow
            icon={Mail}
            title={t.account.emailNotifications}
            description={t.account.emailNotificationsHint}
            checked={prefs.email}
            onCheckedChange={(checked) => {
              void updatePref('email', checked);
            }}
          />
          <NotificationRow
            icon={Smartphone}
            title={t.account.pushNotifications}
            description={t.account.pushNotificationsHint}
            checked={prefs.push}
            onCheckedChange={(checked) => {
              void updatePref('push', checked);
            }}
          />
          <NotificationRow
            icon={MessageSquare}
            title={t.account.smsNotifications}
            description={t.account.smsNotificationsHint}
            checked={prefs.sms}
            onCheckedChange={(checked) => {
              void updatePref('sms', checked);
            }}
          />
          <NotificationRow
            icon={Newspaper}
            title={t.account.newsletterSubscription}
            description={t.account.newsletterSubscriptionHint}
            checked={prefs.newsletter}
            onCheckedChange={(checked) => {
              void updatePref('newsletter', checked);
            }}
          />
        </SettingsCard>

        <SettingsCard title="Güvenlik" icon={Shield}>
          <p className="py-3 text-sm text-muted-foreground">
            Şifre, e-posta ve oturum işlemleri Güvenlik sayfasında.
          </p>
          <Link href="/profil/guvenlik" className="inline-flex pb-2 text-sm font-semibold text-[var(--bf-text-link)] hover:underline">
            Güvenlik ve oturumlar →
          </Link>
        </SettingsCard>
      </div>

    </div>
  );
}
