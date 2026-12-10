import type { FeedPostType, FeedPostStatus } from '@prisma/client';

export type FeedPostCard = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  coverImage: string;
  contentType: FeedPostType;
  authorName: string;
  readingTimeMinutes: number;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  publishedAt: string | null;
  isFeatured: boolean;
  categorySlug: string | null;
  categoryName: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
  cityName: string | null;
  tags: string[];
  /** İzinli oynatıcıda (YouTube nocookie / Vimeo / Spotify) veya kendi depomuzda video var. */
  hasVideo: boolean;
};

export type FeedPostDetail = FeedPostCard & {
  headline: string | null;
  content: string;
  excerpt: string | null;
  sourceUrl: string | null;
  sourceName: string | null;
  sourceAttribution: string | null;
  bookmarkCount: number;
  shareCount: number;
  artistName: string | null;
  organizerSlug: string | null;
  organizerName: string | null;
  venueName: string | null;
  /** Mekan sayfası bağlantısı (silinmemiş mekan) */
  venueSlug: string | null;
  /** Kesin eşleşmiş sanatçılar (aiMetadata.matchedArtistIds), sanatçı sayfası bağlantısı için */
  artists: Array<{ id: string; slug: string; name: string }>;
  eventId: string | null;
  eventHasTickets: boolean;
  updatedAt: string;
  media: Array<{
    id: string;
    type: string;
    url: string;
    thumbnail: string | null;
    alt: string | null;
    caption: string | null;
  }>;
  relatedPosts: FeedPostCard[];
  /** Editoryal şeffaflık: AI destekli mi, editör onaylı mı, son güncelleme */
  editorial: { aiAssisted: boolean; editorApproved: boolean; lastUpdateAt: string | null };
  seo: { title?: string; description?: string; keywords?: string[] | string; [key: string]: unknown };
};

export type EditorialQueueItem = {
  id: string;
  sourceUrl: string;
  sourceTitle: string;
  sourceSnippet: string | null;
  sourceName: string | null;
  status: string;
  stage: string;
  postId: string | null;
  errorMessage: string | null;
  createdAt: string;
  post?: { slug: string; title: string; status: FeedPostStatus } | null;
};
