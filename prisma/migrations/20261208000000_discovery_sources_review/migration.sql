-- GÖREV 06.2 — Keşif motoru: çok kaynaklı etkinlik eşlemesi + admin inceleme kuyruğu.
-- Yalnızca ekleme (additive): mevcut tablo/kolon değişmez, veri silinmez.
-- Finansal tablolara (orders, payments, tickets, refunds, invoices …) dokunmaz.

CREATE TABLE IF NOT EXISTS "event_external_sources" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "source_id" TEXT NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "external_url" TEXT NOT NULL,
    "session_key" TEXT NOT NULL DEFAULT '',
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_external_sources_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "event_external_sources_source_id_external_event_id_session_key_key"
    ON "event_external_sources"("source_id", "external_event_id", "session_key");
CREATE INDEX IF NOT EXISTS "event_external_sources_event_id_idx" ON "event_external_sources"("event_id");
CREATE INDEX IF NOT EXISTS "event_external_sources_last_seen_at_idx" ON "event_external_sources"("last_seen_at");

DO $$ BEGIN
  ALTER TABLE "event_external_sources"
    ADD CONSTRAINT "event_external_sources_event_id_fkey"
    FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "discovery_review_items" (
    "id" UUID NOT NULL,
    "run_id" UUID,
    "source_id" TEXT NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "external_url" TEXT,
    "title" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "payload" JSONB NOT NULL DEFAULT '{}',
    "candidate_event_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'open',
    "seen_count" INTEGER NOT NULL DEFAULT 1,
    "resolved_by" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resolution" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "discovery_review_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "discovery_review_items_source_id_external_event_id_reason_key"
    ON "discovery_review_items"("source_id", "external_event_id", "reason");
CREATE INDEX IF NOT EXISTS "discovery_review_items_status_reason_idx" ON "discovery_review_items"("status", "reason");
CREATE INDEX IF NOT EXISTS "discovery_review_items_created_at_idx" ON "discovery_review_items"("created_at");

DO $$ BEGIN
  ALTER TABLE "discovery_review_items"
    ADD CONSTRAINT "discovery_review_items_candidate_event_id_fkey"
    FOREIGN KEY ("candidate_event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
