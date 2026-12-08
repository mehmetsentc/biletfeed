'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  DISCOVERY_PRESETS,
  isDiscoveryPresetId,
  matchesAllPresets,
  matchesDiscoveryPreset,
  type DiscoveryPresetId
} from '@/lib/discovery/presets';
import { useSearchParams } from 'next/navigation';
import {
  EventsFeedHeader,
  matchesFeedCategoryPill,
  type FeedCategoryPill
} from '@/components/events/events-feed-header';
import { NahaberEventCard } from '@/components/events/nahaber-event-card';
import { EventsFilterPanel } from '@/components/events/events-filter-panels';
import {
  defaultEventsFilters,
  type DateFilter,
  type EventsFilters
} from '@/components/events/events-filter-sidebar';
import { countActiveFilters } from '@/components/events/events-filter-utils';
import { useCity } from '@/components/providers/city-provider';
import { useTranslations } from '@/components/providers';
import { SUPPORTED_CITIES, getCityName } from '@/lib/location/cities';
import type { MockEvent } from '@/lib/data/mock-events';
import { filterPublicEventTags } from '@/lib/events/public-tags';
import {
  sortEvents,
  type EventSortOption
} from '@/lib/events/sort-events';
import { isPubliclyListable } from '@/lib/events/upcoming';
import { trackClientSearch } from '@/lib/analytics/track-client-search';

type CategoryItem = {
  slug: string;
  name: string;
  icon: string;
  count: number;
  image: string;
};

interface EventsPageClientProps {
  events: MockEvent[];
  categories: CategoryItem[];
  /** Şehir landing (/istanbul-etkinlikleri) veya SEO bloğu için sabit şehir */
  fixedCitySlug?: string;
}

const sortKeys: EventSortOption[] = [
  'relevance',
  'date-asc',
  'date-desc',
  'price-asc',
  'price-desc'
];

function SortSelect({
  value,
  onChange,
  className
}: {
  value: EventSortOption;
  onChange: (value: EventSortOption) => void;
  className?: string;
}) {
  const t = useTranslations();
  const sortLabels: Record<EventSortOption, string> = {
    relevance: t.filters.relevance,
    'date-asc': t.filters.dateNear,
    'date-desc': t.filters.dateFar,
    'price-asc': t.filters.priceLow,
    'price-desc': t.filters.priceHigh
  };

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as EventSortOption)}
      className={className}
      aria-label={t.common.sort}
    >
      {sortKeys.map((key) => (
        <option key={key} value={key}>
          {sortLabels[key]}
        </option>
      ))}
    </select>
  );
}

// GÖREV 06.2: tarih filtreleri Europe/Istanbul takvim gününe göre (tarayıcı saat diliminden bağımsız)
const DATE_FILTER_TO_PRESET: Partial<Record<DateFilter, DiscoveryPresetId>> = {
  today: 'bugun',
  tomorrow: 'yarin',
  week: 'bu-hafta',
  weekend: 'hafta-sonu'
};

function matchesDateFilter(event: MockEvent, filters: EventsFilters): boolean {
  if (filters.date.length === 0) return true;
  const now = new Date();
  return filters.date.some((filter: DateFilter) => {
    if (filter === 'pick') {
      return filters.customDate
        ? new Date(event.startDate).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }) === filters.customDate
        : true;
    }
    const preset = DATE_FILTER_TO_PRESET[filter];
    return preset ? matchesDiscoveryPreset(event, preset, { now }) : true;
  });
}

function normalizeSearchText(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i');
}

function matchCitySlugFromQuery(query: string): string | null {
  const normalized = normalizeSearchText(query);
  if (!normalized) return null;

  const matched = SUPPORTED_CITIES.find((city) => {
    const cityName = normalizeSearchText(city.name);
    return cityName === normalized || city.slug === normalized;
  });

  return matched?.slug ?? null;
}

function matchesTextQuery(event: MockEvent, query: string): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  const haystack = normalizeSearchText(
    [
      event.title,
      event.shortDescription,
      event.description,
      event.city,
      event.category,
      event.venue,
      event.organizer,
      event.citySlug,
      ...filterPublicEventTags(event.tags)
    ].join(' ')
  );

  return haystack.includes(normalizedQuery);
}

function resolveSearchScope(
  searchQuery: string,
  showAllCities: boolean,
  urlCity: string,
  preferredCity: string
) {
  const trimmed = searchQuery.trim();
  const cityFromSearch = matchCitySlugFromQuery(trimmed);

  if (showAllCities) {
    return {
      citySlug: '',
      textQuery: cityFromSearch ? '' : trimmed,
      cityLabel: 'Türkiye'
    };
  }

  if (cityFromSearch) {
    return {
      citySlug: cityFromSearch,
      textQuery: '',
      cityLabel: getCityName(cityFromSearch)
    };
  }

  if (trimmed) {
    return {
      citySlug: '',
      textQuery: trimmed,
      cityLabel: 'Türkiye'
    };
  }

  const citySlug = urlCity || preferredCity;
  return {
    citySlug,
    textQuery: '',
    cityLabel: getCityName(citySlug)
  };
}

function filterEvents(
  events: MockEvent[],
  filters: EventsFilters,
  query: string,
  citySlug: string,
  initialDate: string,
  urlDonem: string,
  feedPill: FeedCategoryPill,
  onlineOnly: boolean,
  presets: readonly DiscoveryPresetId[] = [],
  userCitySlug: string | null = null
): MockEvent[] {
  return events.filter((event) => {
    if (!isPubliclyListable(event)) return false;

    if (onlineOnly && !event.isOnline && event.categorySlug !== 'online') {
      return false;
    }

    if (query && !matchesTextQuery(event, query)) return false;

    if (citySlug && event.citySlug !== citySlug) return false;

    const now = new Date();
    if (
      initialDate &&
      new Date(event.startDate).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' }) !== initialDate
    ) {
      return false;
    }
    const donemPreset = DATE_FILTER_TO_PRESET[urlDonem as DateFilter];
    if (donemPreset && !matchesDiscoveryPreset(event, donemPreset, { now })) return false;
    if (presets.length && !matchesAllPresets(event, presets, { now, userCitySlug })) return false;

    if (!matchesFeedCategoryPill(event, feedPill)) return false;

    if (filters.price.length > 0) {
      const isFree = event.isFree;
      const priceMatch =
        (filters.price.includes('free') && isFree) ||
        (filters.price.includes('paid') && !isFree);
      if (!priceMatch) return false;
    }

    if (
      filters.categories.length > 0 &&
      !filters.categories.includes(event.categorySlug)
    ) {
      return false;
    }

    if (
      filters.formats.length > 0 &&
      !filters.formats.includes(event.eventType as EventsFilters['formats'][number])
    ) {
      return false;
    }

    if (!matchesDateFilter(event, filters)) return false;

    return true;
  });
}

function EmptyState({
  cityName,
  onShowAll,
  turkeyLabel,
  t
}: {
  cityName: string;
  onShowAll?: () => void;
  turkeyLabel: string;
  t: ReturnType<typeof useTranslations>;
}) {
  return (
    <div className="rounded-xl border border-border bg-card py-16 text-center shadow-sm">
      <p className="font-medium text-foreground">{t.events.notFound}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t.events.adjustFilters}</p>
      {onShowAll && (
        <button
          type="button"
          onClick={onShowAll}
          className="mt-4 text-sm font-medium text-foreground underline-offset-2 hover:text-[var(--bf-accent-ink)] hover:underline"
        >
          {cityName === turkeyLabel
            ? t.events.clearSearch
            : t.events.searchAllCities(cityName)}
        </button>
      )}
    </div>
  );
}

export default function EventsPageClient({
  events: mockEvents,
  categories,
  fixedCitySlug
}: EventsPageClientProps) {
  const t = useTranslations();
  const { citySlug: preferredCitySlug } = useCity();
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const urlCity = searchParams.get('sehir') || '';
  const initialDate = searchParams.get('tarih') || '';
  const urlDonem = searchParams.get('donem') || '';
  const urlKategori = searchParams.get('kategori') || '';
  const initialOnline = searchParams.get('online') === '1';
  const initialPresets = (searchParams.get('kesif') || '')
    .split(',')
    .map((p) => p.trim())
    .filter(isDiscoveryPresetId);
  const [presets, setPresets] = useState<DiscoveryPresetId[]>(initialPresets);
  const togglePreset = (id: DiscoveryPresetId) =>
    setPresets((cur) => (cur.includes(id) ? cur.filter((p) => p !== id) : [...cur, id]));

  const [filters, setFilters] = useState<EventsFilters>(() => ({
    ...defaultEventsFilters,
    categories: urlKategori ? [urlKategori] : []
  }));
  const [sort, setSort] = useState<EventSortOption>('date-asc');
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [feedPill, setFeedPill] = useState<FeedCategoryPill>('all');
  const [showAllCities, setShowAllCities] = useState(false);

  const { citySlug: effectiveCity, textQuery, cityLabel } = useMemo(
    () => {
      if (fixedCitySlug && !showAllCities) {
        return {
          citySlug: fixedCitySlug,
          textQuery: '',
          cityLabel: getCityName(fixedCitySlug)
        };
      }
      return resolveSearchScope(
        searchQuery,
        showAllCities,
        urlCity || fixedCitySlug || '',
        preferredCitySlug
      );
    },
    [searchQuery, showAllCities, urlCity, preferredCitySlug, fixedCitySlug]
  );
  const activeFilterCount = countActiveFilters(filters);

  const filteredEvents = useMemo(() => {
    const filtered = filterEvents(
      mockEvents,
      filters,
      textQuery,
      effectiveCity,
      initialDate,
      urlDonem,
      feedPill,
      initialOnline,
      presets,
      preferredCitySlug || null
    );
    return sortEvents(filtered, sort);
  }, [
    presets,
    preferredCitySlug,
    filters,
    sort,
    textQuery,
    effectiveCity,
    initialDate,
    urlDonem,
    feedPill,
    initialOnline,
    mockEvents
  ]);

  useEffect(() => {
    const q = textQuery.trim();
    if (!q) return;
    const timer = window.setTimeout(() => {
      trackClientSearch(q, filteredEvents.length);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [textQuery, filteredEvents.length]);

  const sortSelect = (
    <SortSelect
      value={sort}
      onChange={setSort}
      className="hidden h-10 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground md:block"
    />
  );

  return (
    <div className="min-h-screen bg-background">
      <div className="h-1 bg-gradient-to-r from-primary via-[var(--bf-orange-400)] to-primary/70" aria-hidden />
      <EventsFeedHeader
        headingLevel={fixedCitySlug ? 'h2' : 'h1'}
        cityLabel={cityLabel}
        searchValue={searchQuery}
        onSearchChange={(value) => {
          setShowAllCities(false);
          setSearchQuery(value);
        }}
        activePill={feedPill}
        onPillChange={(pill) => {
          setShowAllCities(false);
          setFeedPill(pill);
        }}
        resultCount={filteredEvents.length}
        onOpenFilters={() => setFilterOpen(true)}
        activeFilterCount={activeFilterCount}
        sortSelect={sortSelect}
      />

      <EventsFilterPanel
        open={filterOpen}
        onOpenChange={setFilterOpen}
        filters={filters}
        onChange={setFilters}
        resultCount={filteredEvents.length}
        categories={categories}
      />

      <nav
        aria-label="Hızlı keşif"
        className="container mx-auto flex gap-2 overflow-x-auto px-4 pt-4 [scrollbar-width:none]"
      >
        {DISCOVERY_PRESETS.map((p) => {
          const active = presets.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              onClick={() => togglePreset(p.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                active
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              {p.label}
            </button>
          );
        })}
        {presets.length > 0 && (
          <button
            type="button"
            onClick={() => setPresets([])}
            className="shrink-0 px-2 text-sm text-muted-foreground underline-offset-2 hover:underline"
          >
            Temizle
          </button>
        )}
      </nav>
      {presets.includes('sehrimde') && !preferredCitySlug && (
        <p className="container mx-auto px-4 pt-2 text-sm text-muted-foreground">
          &ldquo;Şehrimdeki&rdquo; için önce bir şehir seçin.
        </p>
      )}

      <section className="container mx-auto px-4 py-6 md:py-8">
        {filteredEvents.length === 0 ? (
          <EmptyState
            cityName={cityLabel}
            turkeyLabel={t.events.turkey}
            t={t}
            onShowAll={
              !showAllCities && effectiveCity
                ? () => {
                    setShowAllCities(true);
                    setSearchQuery('');
                    setFeedPill('all');
                    setFilters(defaultEventsFilters);
                    setPresets([]);
                  }
                : textQuery || presets.length
                  ? () => {
                      setSearchQuery('');
                      setFeedPill('all');
                      setFilters(defaultEventsFilters);
                      setPresets([]);
                    }
                  : undefined
            }
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredEvents.map((event) => (
              <NahaberEventCard key={event.id} event={event} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
