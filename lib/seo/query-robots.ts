import type { Metadata } from 'next';

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/**
 * Filtre / arama / sayfa parametresi taşıyan liste URL'leri dizine girmez
 * (boş veya ince filtre kombinasyonları). Bağlantılar izlenir; kanonik temel
 * sayfa kalır. Parametresiz sayfa olduğu gibi indekslenir.
 */
export function hasFilterQuery(params: SearchParamsRecord | undefined): boolean {
  if (!params) return false;
  return Object.values(params).some((v) => (Array.isArray(v) ? v.some((x) => x.trim() !== '') : (v ?? '').trim() !== ''));
}

export function withFilterRobots(base: Metadata, params: SearchParamsRecord | undefined): Metadata {
  return hasFilterQuery(params) ? { ...base, robots: { index: false, follow: true } } : base;
}
