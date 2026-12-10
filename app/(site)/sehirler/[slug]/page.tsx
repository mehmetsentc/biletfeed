import { notFound } from "next/navigation";
import { PageHero } from "@/components/layout/page-hero";
import { EventCard } from "@/components/events/event-card";
import { EmptyState } from "@/components/ui/empty-state";
import { getEventsByCity, getCities } from "@/lib/services/events";
import { createPageMetadata } from "@/lib/seo/metadata";
import { JsonLd } from "@/lib/seo/json-ld";
import { buildBreadcrumbSchema } from "@/lib/seo/schemas";
import { siteConfig } from "@/lib/config/site";
import {
  withFilterRobots,
  type SearchParamsRecord,
} from "@/lib/seo/query-robots";

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: Props & { searchParams: Promise<SearchParamsRecord> }) {
  const { slug } = await params;
  const cities = await getCities();
  const city = cities.find((c) => c.slug === slug);
  return withFilterRobots(
    createPageMetadata({
      title: city?.name || "Şehir",
      path: `/sehirler/${slug}`,
    }),
    await searchParams,
  );
}

export default async function CityDetailPage({ params }: Props) {
  const { slug } = await params;
  const cities = await getCities();
  const city = cities.find((c) => c.slug === slug);
  if (!city) notFound();

  const events = await getEventsByCity(slug);

  return (
    <>
      <JsonLd
        data={buildBreadcrumbSchema([
          { name: "Ana Sayfa", url: siteConfig.url },
          { name: "Şehirler", url: `${siteConfig.url}/sehirler` },
          {
            name: city.name,
            url: `${siteConfig.url}/sehirler/${city.slug}`,
          },
        ])}
      />
      <PageHero
        title={city.name}
        subtitle={`${events.length} yaklaşan etkinlik`}
        breadcrumbs={[
          { label: "Şehirler", href: "/sehirler" },
          { label: city.name },
        ]}
      />
      <div className="container mx-auto px-4 py-12">
        {events.length === 0 ? (
          <EmptyState
            title={`${city.name} için yaklaşan etkinlik yok`}
            description="Yeni etkinlikler eklendiğinde burada görünecek. Bu arada diğer şehirlere göz atabilirsin."
            action={{ label: "Tüm etkinlikler", href: "/etkinlikler" }}
            secondaryAction={{ label: "Şehirler", href: "/sehirler" }}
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
