'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mail, Phone, MapPin } from 'lucide-react';
import { platformContact } from '@/lib/config/contact';
import { buildContactMailto } from '@/lib/config/contact-mailto';

/**
 * Sunucuya veri gönderilmez: mesaj kullanıcının e-posta uygulamasında destek
 * adresine hazır taslak olarak açılır. Önceden form `method` belirtmediği için
 * GET ile ad/e-posta/mesajı adres çubuğuna (ve erişim loglarına) yazıyordu.
 */
function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  window.location.href = buildContactMailto(platformContact.email, {
    name: String(data.get('name') ?? ''),
    email: String(data.get('email') ?? ''),
    subject: String(data.get('subject') ?? ''),
    message: String(data.get('message') ?? '')
  });
}

export default function ContactPage() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          İletişim
        </h1>
        <p className="mt-2 text-muted-foreground">
          Sorularınız, önerileriniz ve iş birliği talepleriniz için bize ulaşın.
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <form
          className="space-y-4 rounded-2xl border border-border bg-card p-6"
          action={`mailto:${platformContact.email}`}
          method="post"
          encType="text/plain"
          onSubmit={handleSubmit}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="contact-name">Ad Soyad</Label>
              <Input id="contact-name" name="name" autoComplete="name" placeholder="Adınız" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contact-email">E-posta</Label>
              <Input
                id="contact-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="ornek@email.com"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-subject">Konu</Label>
            <Input id="contact-subject" name="subject" placeholder="Konu" required maxLength={150} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-message">Mesaj</Label>
            <textarea
              id="contact-message"
              name="message"
              className="flex min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder="Mesajınız..."
              required
              maxLength={2000}
            />
          </div>
          <Button type="submit" className="w-full">
            E-posta ile gönder
          </Button>
          <p className="text-xs text-muted-foreground">
            Bu düğme mesajı göndermez: e-posta uygulamanızı açar ve mesajınızı{' '}
            {platformContact.email} adresine hazır taslak olarak yerleştirir. Mesaj, taslağı
            e-posta uygulamanızdan gönderdiğinizde bize ulaşır.
          </p>
          <p className="text-xs text-muted-foreground">
            Hesabınız varsa sipariş ve iade konularında{' '}
            <Link href="/profil/destek" className="font-medium text-accent-ink underline">
              destek talebi oluşturabilirsiniz
            </Link>
            ; talebiniz kayıt altına alınır ve yanıtı hesabınızdan izlenir.
          </p>
        </form>

        <div className="space-y-6">
          {[
            { icon: Mail, label: 'E-posta', value: platformContact.email },
            { icon: Phone, label: 'Telefon', value: platformContact.phone },
            {
              icon: MapPin,
              label: 'Adres',
              value: platformContact.address
            }
          ].map((item) => (
            <div key={item.label} className="flex items-center gap-4">
              <div className="flex size-12 items-center justify-center rounded-xl bg-primary/10">
                <item.icon className="size-5 text-accent-ink" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{item.label}</p>
                <p className="font-medium">{item.value}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
