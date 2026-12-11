import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isSameOriginRequest } from '@/lib/auth/csrf';
import { verifySessionCookie } from '@/lib/auth/session';
import { createCheckout } from '@/lib/services/orders';
import { RegisteredAccountLoginRequiredError } from '@/lib/services/guest-user';
import { rateLimitOrNullAsync } from '@/lib/security/rate-limit';
import { isMaskedError, logServerError, publicApiErrorMessage } from '@/lib/http/public-error';
import { checkoutAttendeeSchema } from '@/lib/validation/checkout-attendee';
import { checkoutBillingSchema } from '@/lib/validation/checkout-billing';

const bodySchema = checkoutAttendeeSchema.extend({
  eventSlug: z.string().min(1),
  quantity: z.number().int().min(1).max(10).default(1),
  ticketTypeId: z.string().uuid().optional(),
  ticketTypeIds: z.array(z.string().uuid()).min(1).max(10).optional(),
  seatUnitIds: z.array(z.string().min(1).max(24)).min(1).max(10).optional(),
  couponCode: z.string().max(50).optional(),
  billing: checkoutBillingSchema.optional()
});

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimitOrNullAsync(request, 'checkout', 15, 60_000);
    if (limited) return limited;

    if (!isSameOriginRequest(request)) {
      return NextResponse.json({ error: 'Geçersiz istek' }, { status: 403 });
    }

    const session = await verifySessionCookie();

    const json = await request.json().catch(() => undefined);
    if (json === undefined) {
      return NextResponse.json({ error: 'Geçersiz istek gövdesi' }, { status: 400 });
    }
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return NextResponse.json(
        { error: first?.message ?? 'Geçersiz katılımcı bilgileri' },
        { status: 400 }
      );
    }

    const result = await createCheckout({
      firebaseUid: session?.uid,
      eventSlug: parsed.data.eventSlug,
      quantity: parsed.data.quantity,
      ticketTypeId: parsed.data.ticketTypeId,
      ticketTypeIds: parsed.data.ticketTypeIds,
      seatUnitIds: parsed.data.seatUnitIds,
      attendeeName: parsed.data.attendeeName,
      attendeeEmail: parsed.data.attendeeEmail,
      attendeePhone: parsed.data.attendeePhone,
      couponCode: parsed.data.couponCode,
      billing: parsed.data.billing
    });

    // redirectUrl ödeme sağlayıcısından gelir (Tosla, Iyzico vb.) —
    // harici domain olabilir, same-origin kontrolü yapılmaz.
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof RegisteredAccountLoginRequiredError) {
      return NextResponse.json(
        { error: err.message, code: 'LOGIN_REQUIRED' },
        { status: 409 }
      );
    }
    // Ham hata müşteriye dönmez: alan hataları Türkçe mesajını korur,
    // beklenmeyen hatalar genel mesaja çevrilir ve yalnız sunucuda kaydedilir.
    logServerError('checkout', err);
    return NextResponse.json(
      { error: publicApiErrorMessage(err) },
      { status: isMaskedError(err) ? 500 : 400 }
    );
  }
}
