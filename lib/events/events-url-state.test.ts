import { describe, expect, it } from 'vitest';
import {
  canonicalQuery,
  parseEventsUrlState,
  serializeEventsUrlState,
  type EventsUrlState
} from './events-url-state';

const empty = (): EventsUrlState => ({
  q: '',
  filters: { price: [], date: [], categories: [], formats: [], customDate: '' },
  sort: 'date-asc',
  pill: 'all',
  allCities: false
});

describe('events-url-state', () => {
  it('varsayılan durum URL üretmez, bilinmeyen parametreleri korur', () => {
    const out = serializeEventsUrlState(empty(), new URLSearchParams('sehir=istanbul&utm_source=x'));
    expect(out.toString()).toBe('sehir=istanbul&utm_source=x');
  });

  it('gidiş-dönüş: tüm filtreler korunur', () => {
    const state: EventsUrlState = {
      q: 'caz gecesi',
      filters: {
        price: ['free'],
        date: ['weekend', 'pick'],
        categories: ['konser', 'tiyatro'],
        formats: ['concert'],
        customDate: '2026-12-29'
      },
      sort: 'price-asc',
      pill: 'konser',
      allCities: true
    };
    const qs = serializeEventsUrlState(state, new URLSearchParams());
    expect(qs.get('fiyat')).toBe('ucretsiz');
    expect(qs.get('zaman')).toBe('haftasonu');
    expect(qs.get('gun')).toBe('2026-12-29');
    expect(qs.get('sirala')).toBe('fiyat-artan');
    const back = parseEventsUrlState(qs);
    expect(back.q).toBe('caz gecesi');
    expect(back.filters.price).toEqual(['free']);
    expect(back.filters.date.sort()).toEqual(['pick', 'weekend']);
    expect(back.filters.categories).toEqual(['konser', 'tiyatro']);
    expect(back.filters.formats).toEqual(['concert']);
    expect(back.filters.customDate).toBe('2026-12-29');
    expect(back.sort).toBe('price-asc');
    expect(back.pill).toBe('konser');
    expect(back.allCities).toBe(true);
  });

  it('geçersiz değerler yok sayılır (enjeksiyon / bozuk link)', () => {
    const s = parseEventsUrlState(
      new URLSearchParams(
        'fiyat=bedava,ucretli&zaman=dun&gun=2026-1-1&kategori=<script>,spor&format=x&sirala=?&tur=hack'
      )
    );
    expect(s.filters.price).toEqual(['paid']);
    expect(s.filters.date).toEqual([]);
    expect(s.filters.customDate).toBe('');
    expect(s.filters.categories).toEqual(['spor']);
    expect(s.filters.formats).toEqual([]);
    expect(s.sort).toBe('date-asc');
    expect(s.pill).toBe('all');
  });

  it('eski tekil ?kategori= bağlantıları çalışmaya devam eder', () => {
    expect(parseEventsUrlState(new URLSearchParams('kategori=konser')).filters.categories).toEqual([
      'konser'
    ]);
  });

  it('canonicalQuery parametre sırasından bağımsızdır', () => {
    expect(canonicalQuery(new URLSearchParams('b=1&a=2'))).toBe(
      canonicalQuery(new URLSearchParams('a=2&b=1'))
    );
  });
});
