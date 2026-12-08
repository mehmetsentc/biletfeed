import { randomBytes } from 'crypto';
import { getRedisClient } from '@/lib/redis';
import { getSiteUrl } from '@/lib/config/domain';

const REDIS_PREFIX = 'eventjoy:invite:';
const TTL_SECONDS = 60 * 60 * 24 * 365;

/** Redis işlemi bu süreyi aşarsa hata sayılır (production'da fail-closed). */
const REDIS_TIMEOUT_MS = 4_000;
/** Paylaşım token'ı: createEventJoyShareToken hex üretir; eski kayıtlar da hex. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/** Redis'te saklanan kayıt — ownerUid yalnızca sunucuda, herkese açık çıktıda yok. */
type StoredEventJoyInvitation = EventJoyPublicInvitation & { ownerUid?: string };

const devStore = new Map<string, StoredEventJoyInvitation>();

export interface EventJoyPublicInvitation {
  token: string;
  eventId: string;
  title: string;
  type: string;
  date: string;
  time: string;
  location: string;
  description: string;
  coverColor: string;
  coverImage?: string;
  hostName: string;
  personalMessage?: string;
  createdAt: string;
}

export interface PublishEventJoyInvitationInput {
  eventId: string;
  title: string;
  type: string;
  date: string;
  time: string;
  location: string;
  description: string;
  coverColor: string;
  coverImage?: string;
  hostName: string;
  personalMessage?: string;
  existingToken?: string;
}

function redisKey(token: string): string {
  return `${REDIS_PREFIX}${token}`;
}

export function createEventJoyShareToken(): string {
  return randomBytes(16).toString('hex');
}

export function getEventJoyInviteUrl(token: string): string {
  return getSiteUrl(`/eventjoy/i/${token}`);
}

export function getEventJoyPrintUrl(token: string): string {
  return getSiteUrl(`/eventjoy/i/${token}/print`);
}

function parseStored(raw: unknown): StoredEventJoyInvitation | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as StoredEventJoyInvitation;
  if (!data.token || !data.title || !data.date) return null;
  return data;
}

function toPublic(stored: StoredEventJoyInvitation): EventJoyPublicInvitation {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { ownerUid: _owner, ...publicData } = stored;
  return publicData;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis zaman aşımı')), REDIS_TIMEOUT_MS);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Ham kaydı okur. Redis yok/hatalı: production'da hata fırlatır, geliştirmede devStore. */
async function readStored(token: string): Promise<StoredEventJoyInvitation | null> {
  const client = getRedisClient();
  if (!client) {
    if (isProduction()) throw new Error('Redis yapılandırılmamış');
    return devStore.get(token) ?? null;
  }
  try {
    return parseStored(await withTimeout(client.get<StoredEventJoyInvitation>(redisKey(token))));
  } catch (err) {
    if (isProduction()) throw err;
    return devStore.get(token) ?? null;
  }
}

/**
 * Kaydı yazar. `onlyIfAbsent` iken anahtar zaten varsa false döner (SET NX) —
 * eşzamanlı iki yayının aynı token'ı sahiplenmesini engeller.
 */
async function writeStored(
  invitation: StoredEventJoyInvitation,
  onlyIfAbsent: boolean
): Promise<boolean> {
  const client = getRedisClient();
  if (!client) {
    if (isProduction()) throw new Error('Redis yapılandırılmamış');
    if (onlyIfAbsent && devStore.has(invitation.token)) return false;
    devStore.set(invitation.token, invitation);
    return true;
  }
  try {
    const result = onlyIfAbsent
      ? await withTimeout(
          client.set(redisKey(invitation.token), invitation, { ex: TTL_SECONDS, nx: true })
        )
      : await withTimeout(client.set(redisKey(invitation.token), invitation, { ex: TTL_SECONDS }));
    return result !== null;
  } catch (err) {
    if (isProduction()) throw err;
    if (onlyIfAbsent && devStore.has(invitation.token)) return false;
    devStore.set(invitation.token, invitation);
    return true;
  }
}

export async function getEventJoyInvitation(
  token: string
): Promise<EventJoyPublicInvitation | null> {
  const sanitized = token.trim();
  if (!TOKEN_PATTERN.test(sanitized)) return null;

  try {
    const stored = await readStored(sanitized);
    return stored ? toPublic(stored) : null;
  } catch {
    // Production'da Redis hatası: davetiye yok say, sahte veri üretme.
    return null;
  }
}

/**
 * Davetiyeyi yayınlar. `existingToken` yalnızca kayıt yoksa (süresi dolmuş /
 * ilk yayın) ya da kayıt aynı kullanıcıya aitse kullanılır. Başka kullanıcının
 * veya sahibi bilinmeyen (eski) bir kaydın üzerine yazılmaz; bu durumda yeni
 * token üretilir — davet linkini bilen biri içeriği değiştiremez.
 */
export async function publishEventJoyInvitation(
  input: PublishEventJoyInvitationInput,
  ownerUid: string
): Promise<EventJoyPublicInvitation> {
  if (!ownerUid) throw new Error('Davetiye kaydedilemedi');

  const base = {
    eventId: input.eventId,
    title: input.title.trim(),
    type: input.type.trim(),
    date: input.date,
    time: input.time.trim(),
    location: input.location.trim(),
    description: input.description.trim(),
    coverColor: input.coverColor,
    coverImage: input.coverImage,
    hostName: input.hostName.trim() || 'Organizatör',
    personalMessage: input.personalMessage?.trim() || undefined,
    createdAt: new Date().toISOString(),
    ownerUid
  };

  try {
    const requested = input.existingToken?.trim();
    if (requested && TOKEN_PATTERN.test(requested)) {
      const existing = await readStored(requested);
      if (existing && existing.ownerUid === ownerUid) {
        await writeStored({ ...base, token: requested }, false);
        return toPublic({ ...base, token: requested });
      }
      if (!existing && (await writeStored({ ...base, token: requested }, true))) {
        return toPublic({ ...base, token: requested });
      }
      // Başkasına ait / sahibi bilinmeyen kayıt ya da eşzamanlı sahiplenme → yeni token.
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const token = createEventJoyShareToken();
      if (await writeStored({ ...base, token }, true)) {
        return toPublic({ ...base, token });
      }
    }
  } catch {
    throw new Error('Davetiye kaydedilemedi');
  }
  throw new Error('Davetiye kaydedilemedi');
}

import {
  formatTurkeyDateLong,
  formatTurkeyTime,
  toTurkeyDate
} from '@/lib/datetime/istanbul';

export function formatEventJoyDateTime(date: string, time: string): {
  dateLabel: string;
  timeLabel: string;
  isoStart: string;
} {
  const normalizedTime = (time || '00:00').slice(0, 5);
  const isoStart = `${date}T${normalizedTime}:00+03:00`;
  const parsed = toTurkeyDate(isoStart);
  return {
    dateLabel: formatTurkeyDateLong(parsed),
    timeLabel: formatTurkeyTime(parsed),
    isoStart: parsed.toISOString()
  };
}
