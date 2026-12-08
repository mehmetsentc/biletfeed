-- GÖREV 06.3: açık veri ve resmî API kaynakları için platform değerleri.
-- Yalnızca ekleme (ADD VALUE IF NOT EXISTS); mevcut satırlar değişmez.
-- PostgreSQL 12+ : ADD VALUE işlem içinde çalışır; yeni değer bu migration
-- içinde kullanılmaz.
ALTER TYPE "ExternalPlatform" ADD VALUE IF NOT EXISTS 'IZMIR_ACIK_VERI';
ALTER TYPE "ExternalPlatform" ADD VALUE IF NOT EXISTS 'TICKETMASTER';
