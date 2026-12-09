import { fetchPublicImageBuffer } from '@/lib/security/safe-url';
import { randomUUID } from 'crypto';
import { getStorage } from 'firebase-admin/storage';
import { getAdminApp, getAdminProjectId, isFirebaseAdminConfigured } from '@/lib/firebase/admin';
import { assertFirebaseAdminWriteAllowed } from '@/lib/runtime/deployment-env';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function getBucketName(): string | undefined {
  return (
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
  );
}

export function isFirebaseStorageUploadConfigured(): boolean {
  return isFirebaseAdminConfigured() && Boolean(getBucketName());
}

/**
 * Scraper / sunucu tarafı kapak görseli yükler.
 * Path: events/{platform}/{eventId}/cover.{ext}
 * FIREBASE_SERVICE_ACCOUNT_JSON veya firebase-admin.json gerekir.
 */
export async function uploadEventCoverFromBuffer(
  platform: string,
  eventId: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }

  const bucketName = getBucketName()!;
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `events/${platform.toLowerCase()}/${eventId}/cover.${ext}`;

  return uploadPublicBuffer(bucketName, path, buffer, contentType);
}

export async function uploadUserAvatarFromBuffer(
  userId: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }

  const bucketName = getBucketName()!;
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `users/${userId}/avatar.${ext}`;

  return uploadPublicBuffer(bucketName, path, buffer, contentType);
}

export async function uploadOrganizerEventCover(
  organizerId: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const id = `org-${organizerId}-${randomUUID().slice(0, 8)}`;
  const path = `events/organizer/${id}/cover.${ext}`;
  return uploadPublicBuffer(getBucketName()!, path, buffer, contentType);
}

/** Admin panel — etkinlik / feed kapak görseli */
export async function uploadAdminImage(
  scope: 'events' | 'feed' | 'banners',
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `admin/${scope}/${randomUUID()}.${ext}`;
  return uploadPublicBuffer(getBucketName()!, path, buffer, contentType);
}

export async function uploadVenueMapImage(
  organizerId: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : contentType.includes('pdf')
        ? 'pdf'
        : 'jpg';
  const path = `venue-maps/${organizerId}/${randomUUID()}.${ext}`;
  return uploadPublicBuffer(getBucketName()!, path, buffer, contentType);
}

export async function uploadArtistImage(
  artistId: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `artists/${artistId}/profile.${ext}`;
  return uploadPublicBuffer(getBucketName()!, path, buffer, contentType);
}

/** Admin feed galeri — görsel veya video */
export async function uploadAdminFeedMedia(
  buffer: Buffer,
  contentType: string
): Promise<string> {
  if (!isFirebaseStorageUploadConfigured()) {
    throw new Error('Firebase Storage yapılandırılmamış');
  }
  const isVideo = contentType.startsWith('video/');
  const ext = isVideo
    ? contentType.includes('webm')
      ? 'webm'
      : 'mp4'
    : contentType.includes('png')
      ? 'png'
      : contentType.includes('webp')
        ? 'webp'
        : 'jpg';
  const path = `feed/media/${randomUUID()}.${ext}`;
  return uploadPublicBuffer(getBucketName()!, path, buffer, contentType);
}

async function uploadPublicBuffer(
  bucketName: string,
  path: string,
  buffer: Buffer,
  contentType: string
): Promise<string> {
  // L05: Preview production bucket'ına dosya yazamaz (fail-closed).
  assertFirebaseAdminWriteAllowed('storage.upload', {
    projectId: getAdminProjectId(),
    bucket: bucketName
  });
  const bucket = getStorage(getAdminApp()).bucket(bucketName);
  const file = bucket.file(path);
  const downloadToken = randomUUID();

  await file.save(buffer, {
    metadata: {
      contentType,
      cacheControl: 'public, max-age=31536000',
      metadata: {
        firebaseStorageDownloadTokens: downloadToken
      }
    }
  });

  const encodedPath = encodeURIComponent(path);
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${downloadToken}`;
}

function sniffImageContentType(buf: Buffer): string {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 6 && buf.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return 'image/jpeg';
}

export async function downloadAndUploadEventCover(
  platform: string,
  eventId: string,
  sourceUrl: string
): Promise<string | null> {
  if (!sourceUrl.startsWith('http') || !isFirebaseStorageUploadConfigured()) {
    return null;
  }

  try {
    // GÖREV 07.3: uzak görsel yalnızca SSRF korumalı yoldan (IP sabitleme, boyut/süre sınırı)
    const buffer = await fetchPublicImageBuffer(sourceUrl, {
      timeoutMs: 15000,
      userAgent: 'Mozilla/5.0 (compatible; BiletFeedBot/1.0; +https://biletfeed.com)'
    });
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) return null;
    const contentType = sniffImageContentType(buffer);

    return uploadEventCoverFromBuffer(platform, eventId, buffer, contentType);
  } catch {
    return null;
  }
}
