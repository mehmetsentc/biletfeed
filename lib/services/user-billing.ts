import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import {
  checkoutBillingSchema,
  type CheckoutBillingInput
} from '@/lib/validation/checkout-billing';

export type UserBillingInput = CheckoutBillingInput;

/**
 * Siparişe yazılan fatura bilgisi anlık görüntüsü (`orders.billing_snapshot`).
 * Checkout anında alıcının girdiği veri doğrulanıp normalize edilir; fatura
 * önce buradan kesilir. Kullanıcı fatura profili yalnız formu önceden doldurma
 * önerisidir (ve snapshot'ı olmayan legacy siparişlerin yedeğidir).
 */
export type OrderBillingSnapshot = {
  v: 1;
  isCorporate: boolean;
  companyName: string | null;
  taxOffice: string | null;
  taxNumber: string | null;
  billingAddress: string | null;
};

/** Fatura bilgisi girilmeyen (ör. ücretsiz) yeni sipariş: bireysel, boş. */
export const EMPTY_ORDER_BILLING_SNAPSHOT: OrderBillingSnapshot = Object.freeze({
  v: 1,
  isCorporate: false,
  companyName: null,
  taxOffice: null,
  taxNumber: null,
  billingAddress: null
}) as OrderBillingSnapshot;

/** Girdiyi doğrular ve sipariş/profil için normalize eder. Geçersizse hata fırlatır. */
export function normalizeBillingInput(input: UserBillingInput): OrderBillingSnapshot {
  const parsed = checkoutBillingSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(first?.message ?? 'Geçersiz fatura bilgileri');
  }
  const data = parsed.data;
  return {
    v: 1,
    isCorporate: data.isCorporate,
    companyName: data.companyName?.trim() || null,
    taxOffice: data.isCorporate ? data.taxOffice?.trim() || null : null,
    taxNumber: data.isCorporate ? data.taxNumber?.replace(/\D/g, '') || null : null,
    billingAddress: data.billingAddress?.trim() || null
  };
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** DB'deki JSON'u okur; tanınmayan biçimde null döner. */
export function parseOrderBillingSnapshot(value: unknown): OrderBillingSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.v !== 1 || typeof raw.isCorporate !== 'boolean') return null;
  return {
    v: 1,
    isCorporate: raw.isCorporate,
    companyName: optionalString(raw.companyName),
    taxOffice: optionalString(raw.taxOffice),
    taxNumber: optionalString(raw.taxNumber),
    billingAddress: optionalString(raw.billingAddress)
  };
}

/** İki snapshot aynı fatura bilgisini mi taşıyor (bekleyen sipariş yeniden kullanımı için). */
export function sameOrderBillingSnapshot(stored: unknown, wanted: OrderBillingSnapshot): boolean {
  const parsed = parseOrderBillingSnapshot(stored);
  if (!parsed) return false;
  return (
    parsed.isCorporate === wanted.isCorporate &&
    parsed.companyName === wanted.companyName &&
    parsed.taxOffice === wanted.taxOffice &&
    parsed.taxNumber === wanted.taxNumber &&
    parsed.billingAddress === wanted.billingAddress
  );
}

/**
 * Kullanıcının fatura profilini (yalnız formu önceden doldurma önerisi) günceller.
 * Checkout bunu yalnız oturumlu kullanıcı için çağırır; misafir gölge kullanıcının
 * profili yazılmaz. Yeni siparişlerin faturası sipariş snapshot'ından kesilir.
 */
export async function upsertUserBillingProfile(
  userId: string,
  input: UserBillingInput | OrderBillingSnapshot
) {
  await ensureDbConnection();

  const data =
    'v' in input && input.v === 1
      ? input
      : normalizeBillingInput(input as UserBillingInput);
  const fields = {
    isCorporate: data.isCorporate,
    companyName: data.companyName ?? null,
    taxOffice: data.taxOffice ?? null,
    taxNumber: data.taxNumber ?? null,
    billingAddress: data.billingAddress ?? null
  };

  return prisma.userBillingProfile.upsert({
    where: { userId },
    create: { userId, ...fields },
    update: fields
  });
}

export async function getUserBillingProfile(userId: string) {
  await ensureDbConnection();
  return prisma.userBillingProfile.findUnique({
    where: { userId }
  });
}
