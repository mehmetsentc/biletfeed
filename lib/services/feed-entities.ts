/**
 * Haber ↔ sanatçı/etkinlik ilişkileri (GÖREV 07). Şema değişikliği yok:
 *  - Etkinlik: FeedPost.eventId (kesin; BiletFeed etkinliğinden üretilen haber veya editör bağlar)
 *  - Sanatçı:  aiMetadata.matchedArtistIds (yalnızca kesin+tekil ad eşleşmesi)
 *  - Öneriler: aiMetadata.suggestedArtistIds / suggestedEventIds (editör onaylar)
 * GÖREV 06 keşif şemasına bağımlı değildir.
 */
import { Prisma } from '@prisma/client';
import { enforceScheduledApproval } from '@/lib/services/feed';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { matchArtists } from '@/lib/feed/entity-match';
import { artistKey } from '@/lib/feed/dedupe';
import { publishedWithImageWhere } from '@/lib/services/feed';

function meta(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

export async function matchFeedEntities(postId: string): Promise<{ linked: string[]; suggestedEvents: string[] }> {
  await ensureDbConnection();
  const post = await prisma.feedPost.findUnique({
    where: { id: postId },
    select: { id: true, title: true, artistName: true, eventId: true, aiMetadata: true }
  });
  if (!post) return { linked: [], suggestedEvents: [] };

  // Aday sanatçılar: başlık/sanatçı adındaki kelimelerle sınırlı sorgu (tüm tabloyu çekmeden)
  const tokens = [post.artistName ?? '', post.title]
    .join(' ')
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => t.length >= 3)
    .slice(0, 12);
  const artists = tokens.length
    ? await prisma.artist.findMany({
        where: { deletedAt: null, OR: tokens.map((t) => ({ name: { contains: t, mode: 'insensitive' as const } })) },
        select: { id: true, name: true },
        take: 200
      })
    : [];
  const result = matchArtists({ artistName: post.artistName, title: post.title }, artists);

  // Bağlı sanatçının yaklaşan etkinlikleri yalnızca ÖNERİ (otomatik eventId atanmaz)
  const suggestedEvents = result.linked.length
    ? (
        await prisma.eventArtist.findMany({
          where: {
            artistId: { in: result.linked },
            event: { status: 'published', deletedAt: null, startDate: { gte: new Date() } }
          },
          select: { eventId: true },
          take: 5
        })
      ).map((e) => e.eventId)
    : [];

  const m = meta(post.aiMetadata);
  await prisma.feedPost.update({
    where: { id: post.id },
    data: {
      aiMetadata: {
        ...m,
        matchedArtistIds: result.linked,
        suggestedArtistIds: result.suggested,
        ambiguousArtistNames: result.ambiguous,
        suggestedEventIds: post.eventId ? [] : suggestedEvents,
        entityMatch: { method: 'exact_unique_name', at: new Date().toISOString() }
      } as Prisma.InputJsonValue
    }
  });
  return { linked: result.linked, suggestedEvents };
}

/** Editör onayı: sanatçı/etkinlik bağlantısını elle ayarla. */
export async function setFeedEntityLinks(
  postId: string,
  links: { artistIds?: string[]; eventId?: string | null },
  actorUid: string
): Promise<void> {
  await ensureDbConnection();
  const post = await prisma.feedPost.findUnique({ where: { id: postId }, select: { aiMetadata: true } });
  if (!post) throw new Error('Haber bulunamadı');
  if (links.artistIds) {
    const found = await prisma.artist.count({ where: { id: { in: links.artistIds }, deletedAt: null } });
    if (found !== links.artistIds.length) throw new Error('Sanatçı bulunamadı');
  }
  if (links.eventId) {
    const ev = await prisma.event.findFirst({ where: { id: links.eventId, deletedAt: null }, select: { id: true } });
    if (!ev) throw new Error('Etkinlik bulunamadı');
  }
  const m = meta(post.aiMetadata);
  await prisma.feedPost.update({
    where: { id: postId },
    data: {
      ...(links.eventId !== undefined ? { eventId: links.eventId } : {}),
      aiMetadata: {
        ...m,
        ...(links.artistIds ? { matchedArtistIds: links.artistIds } : {}),
        entityLinkedBy: actorUid,
        entityLinkedAt: new Date().toISOString()
      } as Prisma.InputJsonValue
    }
  });
  await enforceScheduledApproval(postId, 'Etkinlik/sanatçı bağlantısı değişti');
}

export type RelatedFeedPost = {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImage: string;
  publishedAt: Date | null;
  contentType: string;
  hasVideo: boolean;
};

const relatedSelect = {
  id: true,
  slug: true,
  title: true,
  excerpt: true,
  coverImage: true,
  publishedAt: true,
  contentType: true,
  media: { where: { type: { in: ['video', 'embed', 'reel'] } }, select: { id: true }, take: 1 }
} satisfies Prisma.FeedPostSelect;

function toRelated(rows: Array<Prisma.FeedPostGetPayload<{ select: typeof relatedSelect }>>): RelatedFeedPost[] {
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    excerpt: r.excerpt,
    coverImage: r.coverImage,
    publishedAt: r.publishedAt,
    contentType: r.contentType,
    hasVideo: r.media.length > 0 || r.contentType === 'video_story'
  }));
}

/** Sanatçı sayfası: yalnızca kesin bağlanmış yayındaki haberler. */
export async function listFeedPostsForArtist(artistId: string, limit = 6): Promise<RelatedFeedPost[]> {
  try {
    await ensureDbConnection();
    const rows = await prisma.feedPost.findMany({
      where: { ...publishedWithImageWhere(), aiMetadata: { path: ['matchedArtistIds'], array_contains: [artistId] } },
      select: relatedSelect,
      orderBy: { publishedAt: 'desc' },
      take: limit
    });
    return toRelated(rows);
  } catch {
    return [];
  }
}

/** Etkinlik sayfası: etkinliğe bağlı haberler + etkinliğin sanatçılarına kesin bağlı haberler. */
export async function listFeedPostsForEvent(eventId: string, limit = 6): Promise<RelatedFeedPost[]> {
  try {
    await ensureDbConnection();
    const artists = await prisma.eventArtist.findMany({ where: { eventId }, select: { artistId: true }, take: 10 });
    const rows = await prisma.feedPost.findMany({
      where: {
        ...publishedWithImageWhere(),
        OR: [
          { eventId },
          ...artists.map((a) => ({ aiMetadata: { path: ['matchedArtistIds'], array_contains: [a.artistId] } }))
        ]
      },
      select: relatedSelect,
      orderBy: { publishedAt: 'desc' },
      take: limit
    });
    return toRelated(rows);
  } catch {
    return [];
  }
}

export { artistKey };
