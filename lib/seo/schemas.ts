import { siteConfig } from '@/lib/config/site';
import { isEventEnded } from '@/lib/events/event-ended';
export { isEventEnded };
import type { MockEvent } from '@/lib/data/mock-events';
import type { MockOrganizer } from '@/lib/data/mock-organizers';
import { getExternalPlatformLabel, isExternalListing } from '@/lib/events/ticket-url';
import { getDefaultOgImage } from '@/lib/seo/constants';

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export interface ItemListEntry {
  name: string;
  url: string;
  description?: string;
  image?: string;
  position?: number;
}

export interface FaqEntry {
  question: string;
  answer: string;
}

export function buildOrganizationSchema() {
  const sameAs = [
    siteConfig.links.twitter,
    siteConfig.links.instagram,
    siteConfig.links.facebook
  ].filter((url): url is string => Boolean(url));

  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: siteConfig.name,
    url: siteConfig.url,
    logo: getDefaultOgImage(),
    description: siteConfig.description,
    ...(sameAs.length > 0 ? { sameAs } : {})
  };
}

export function buildWebsiteSchema() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteConfig.name,
    url: siteConfig.url,
    description: siteConfig.description,
    inLanguage: 'tr-TR',
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${siteConfig.url}/ara?q={search_term_string}`
      },
      'query-input': 'required name=search_term_string'
    }
  };
}

export function buildEventSchema(
  event: MockEvent,
  options?: { eventRules?: string[] }
) {
  const isOnline = event.isOnline || event.citySlug === 'online';
  const eventUrl = `${siteConfig.url}/etkinlik/${event.slug}`;
  const external = isExternalListing(event);
  const platformLabel = getExternalPlatformLabel(event.externalPlatform);
  const organizerSchema = external
    ? {
        '@type': 'Organization' as const,
        name: platformLabel ?? event.organizer,
        ...(event.externalUrl ? { url: event.externalUrl } : {})
      }
    : {
        '@type': 'Organization' as const,
        name: event.organizer,
        url: `${siteConfig.url}/organizator/${event.organizerSlug}`
      };

  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: event.title,
    description: event.shortDescription || event.description,
    startDate: event.startDate,
    endDate: event.endDate,
    image: event.coverImage,
    url: eventUrl,
    eventAttendanceMode: isOnline
      ? 'https://schema.org/OnlineEventAttendanceMode'
      : 'https://schema.org/OfflineEventAttendanceMode',
    eventStatus: 'https://schema.org/EventScheduled',
    location: isOnline
      ? {
          '@type': 'VirtualLocation',
          url: eventUrl
        }
      : {
          '@type': 'Place',
          name: event.venue,
          address: {
            '@type': 'PostalAddress',
            streetAddress: event.address,
            addressLocality: event.city,
            addressCountry: 'TR'
          }
        },
    organizer: organizerSchema,
    ...(event.performers?.length
      ? {
          performer: event.performers.map((p) => ({
            '@type': p.type === 'group' ? ('MusicGroup' as const) : ('Person' as const),
            name: p.name
          }))
        }
      : {}),
    // Sona ermiş etkinlikte satış teklifi yayınlama (Google'da yanlış "satışta" sonucu)
    ...(isEventEnded(event)
      ? {}
      : {
          offers: {
            '@type': 'Offer',
            url: eventUrl,
            price: event.isFree ? 0 : event.price,
            priceCurrency: event.currency || 'TRY',
            availability: 'https://schema.org/InStock',
            validFrom: (event as { createdAt?: string }).createdAt ?? event.startDate
          }
        }),
    ...(options?.eventRules?.length
      ? {
          additionalProperty: options.eventRules.map((rule) => ({
            '@type': 'PropertyValue',
            name: 'eventRule',
            value: rule
          }))
        }
      : {})
  };
}

export function buildWebPageSchema(params: {
  name: string;
  description: string;
  url: string;
  dateModified?: string;
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: params.name,
    description: params.description,
    url: params.url,
    inLanguage: 'tr-TR',
    isPartOf: {
      '@type': 'WebSite',
      name: siteConfig.name,
      url: siteConfig.url
    },
    ...(params.dateModified ? { dateModified: params.dateModified } : {})
  };
}

export function buildBreadcrumbSchema(items: BreadcrumbItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url
    }))
  };
}

export function buildItemListSchema({
  name,
  description,
  items
}: {
  name: string;
  description?: string;
  items: ItemListEntry[];
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    ...(description ? { description } : {}),
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: item.position ?? index + 1,
      item: {
        '@type': 'Event',
        name: item.name,
        ...(item.description ? { description: item.description } : {}),
        ...(item.image ? { image: item.image } : {}),
        url: item.url
      }
    }))
  };
}

export function buildFaqPageSchema(faqs: FaqEntry[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer
      }
    }))
  };
}

export function buildOrganizerSchema(organizer: MockOrganizer) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: organizer.name,
    description: organizer.description,
    url: `${siteConfig.url}/organizator/${organizer.slug}`,
    image: organizer.coverImage,
    ...(organizer.logo ? { logo: organizer.logo } : {})
  };
}

/** Feed makale sayfası — NewsArticle JSON-LD (title, description, image, dates, author). */
export function buildFeedNewsArticleSchema(post: {
  slug: string;
  title: string;
  summary: string;
  coverImage?: string | null;
  publishedAt?: string | null;
  updatedAt?: string | null;
  authorName?: string | null;
  seo?: { title?: string; description?: string } | null;
  articleSection?: string | null;
}) {
  const url = `${siteConfig.url}/feed/${post.slug}`;
  const headline = post.seo?.title?.trim() || post.title;
  const description = post.seo?.description?.trim() || post.summary;
  const image =
    post.coverImage && post.coverImage.trim() && !post.coverImage.includes('brand/logo')
      ? [post.coverImage]
      : [getDefaultOgImage()];
  const datePublished = post.publishedAt ?? undefined;
  const dateModified = post.updatedAt ?? post.publishedAt ?? undefined;
  const authorName = post.authorName?.trim() || siteConfig.name;

  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline,
    description,
    image,
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
    // Gerçek kişi olmayan editör masası Person olarak gösterilmez (sahte yazar profili yok)
    author: {
      '@type': 'Organization',
      name: authorName,
      url: siteConfig.url
    },
    publisher: {
      '@type': 'Organization',
      name: siteConfig.name,
      logo: {
        '@type': 'ImageObject',
        url: `${siteConfig.url}/brand/logo-dark.png`
      }
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': url
    },
    inLanguage: 'tr-TR',
    ...(post.articleSection ? { articleSection: post.articleSection } : {}),
    url
  };
}

/**
 * Haberdeki resmî platform gömmesi için VideoObject. Videonun platformdaki
 * yükleme tarihi bilinmediğinden uploadDate UYDURULMAZ (alan eklenmez).
 */
/**
 * Gömülü video için VideoObject. Google `uploadDate`'i zorunlu tutar; gerçek
 * (platformdan doğrulanmış) yükleme tarihi yoksa işaretleme üretilmez —
 * yayın tarihi veya uydurma tarih kullanılmaz. Şu an veri modelinde video
 * yükleme tarihi alanı yok; bu yüzden feed detayında VideoObject çıkmaz.
 */
export function buildFeedVideoObjectSchema(params: {
  name: string;
  description: string;
  embedUrl: string;
  contentUrl: string;
  thumbnailUrl: string | null;
  pageUrl: string;
  uploadDate: string | null;
}) {
  if (!params.uploadDate || !params.thumbnailUrl) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: params.name,
    description: params.description,
    embedUrl: params.embedUrl,
    url: params.contentUrl,
    thumbnailUrl: [params.thumbnailUrl],
    uploadDate: params.uploadDate,
    isPartOf: { '@type': 'WebPage', '@id': params.pageUrl }
  };
}
