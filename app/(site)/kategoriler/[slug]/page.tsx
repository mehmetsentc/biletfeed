import { notFound } from "next/navigation";
import { CategoryIcon } from "@/components/categories/category-icon";
import { PageHero } from "@/components/layout/page-hero";
import { EventCard } from "@/components/events/event-card";
import { EmptyState } from "@/components/ui/empty-state";
import { getEventsByCategory, getCategories } from "@/lib/services/events";
import { createPageMetadata } from "@/lib/seo/metadata";
import { JsonLd } from "@/lib/seo/json-ld";
import { buildBreadcrumbSchema } from "@/lib/seo/schemas";
import { siteConfig } from "@/lib/config/site";
import {
  withFilterRobots,
  type SearchParamsRecord,
} from "@/lib/seo/query-robots";
import { getPreferredCitySlug } from "@/lib/location/city-preference.server";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: Props & { searchParams: Promise<SearchParamsRecord> }) {
  const { slug } = await params;
  const categories = await getCategories();
  const cat = categories.find((c) => c.slug === slug);
  const name = cat?.name || "Kategori";
  return withFilterRobots(
    createPageMetadata({
      title: name,
      description: `Türkiye genelindeki ${name.toLowerCase()} etkinliklerini keşfedin ve bilet alın. BiletFeed ile en güncel ${name.toLowerCase()} etkinliklerini takip edin.`,
      path: `/kategoriler/${slug}`,
      keywords: [
        name.toLowerCase(),
        `${name.toLowerCase()} bilet`,
        `${name.toLowerCase()} etkinlik`,
        "bilet al",
      ],
    }),
    await searchParams,
  );
}

export default async function CategoryDetailPage({ params }: Props) {
  const { slug } = await params;
  const categories = await getCategories();
  const category = categories.find((c) => c.slug === slug);
  if (!category) notFound();

  const citySlug = await getPreferredCitySlug();
  const events = await getEventsByCategory(slug, citySlug);

  return (
    <>
      <JsonLd
        data={buildBreadcrumbSchema([
          { name: "Ana Sayfa", url: siteConfig.url },
          { name: "Kategoriler", url: `${siteConfig.url}/kategoriler` },
          {
            name: category.name,
            url: `${siteConfig.url}/kategoriler/${category.slug}`,
          },
        ])}
      />
      <PageHero
        leading={
          <CategoryIcon slug={category.slug} size="xl" showRing={false} />
        }
        title={category.name}
        subtitle={`${events.length} etkinlik`}
        breadcrumbs={[
          { label: "Kategoriler", href: "/kategoriler" },
          { label: category.name },
        ]}
      />
      <div className="container mx-auto px-4 py-12">
        {events.length === 0 ? (
          <EmptyState
            title={`${category.name} kategorisinde yaklaşan etkinlik yok`}
            description="Yeni etkinlikler eklendiğinde burada görünecek."
            action={{ label: "Tüm etkinlikler", href: "/etkinlikler" }}
            secondaryAction={{ label: "Kategoriler", href: "/kategoriler" }}
          />
        ) : (
          <>
            <h2 className="sr-only">Etkinlikler</h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {events.map((event, index) => (
                <EventCard
                  key={event.id}
                  event={event}
                  priority={index === 0}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
