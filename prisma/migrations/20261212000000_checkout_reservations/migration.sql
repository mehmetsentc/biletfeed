-- Ödeme bekleyen sipariş rezervasyonları (stok: ticket_types.held + ticket_holds;
-- kupon: coupon_redemptions).
-- Yalnızca EKLEME: yeni enum/tablo/kolon; mevcut kolon/veri değiştirilmez.
--
-- ticket_types.held: ödeme bekleyen siparişlerin ayırdığı adet. Sabit varsayılanlı
-- kolon eklemek PostgreSQL 11+'da yalnızca katalog değişikliğidir (tablo yeniden
-- yazılmaz). Uygulama değişmezi: sold + held <= capacity (koşullu UPDATE ile).
--
-- İdempotent: her ifade IF NOT EXISTS / duplicate_object korumalıdır; ikinci kez
-- uygulanırsa hiçbir şey değiştirmeden başarıyla biter.
--
-- Rollback politikası (2026-12-08 kararı): finansal/rezervasyon kayıtları
-- uygulama rollback'inin parçası olarak silinmez. Eski kod `held` kolonunu ve yeni
-- tabloları okumaz; rezervasyon sayacı eski kodda yok sayılır (bekleyen siparişler
-- stok ayırmaz — rollback öncesi davranış).

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "TicketHoldStatus" AS ENUM ('held', 'confirmed', 'released');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable
ALTER TABLE "ticket_types" ADD COLUMN IF NOT EXISTS "held" INTEGER NOT NULL DEFAULT 0;

-- Negatif rezervasyon sayacı imkânsız (Prisma şemasında modellenmez)
DO $$ BEGIN
  ALTER TABLE "ticket_types" ADD CONSTRAINT "ticket_types_held_nonnegative" CHECK ("held" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "ticket_holds" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "ticket_type_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "TicketHoldStatus" NOT NULL DEFAULT 'held',
    "release_reason" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "released_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ticket_holds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ticket_holds_quantity_positive" CHECK ("quantity" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ticket_holds_order_item_id_key" ON "ticket_holds"("order_item_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ticket_holds_order_id_idx" ON "ticket_holds"("order_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ticket_holds_ticket_type_id_status_idx" ON "ticket_holds"("ticket_type_id", "status");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ticket_holds" ADD CONSTRAINT "ticket_holds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ticket_holds" ADD CONSTRAINT "ticket_holds_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ticket_holds" ADD CONSTRAINT "ticket_holds_ticket_type_id_fkey" FOREIGN KEY ("ticket_type_id") REFERENCES "ticket_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ── Kupon kullanım rezervasyonu (R10) ────────────────────────────
-- Sipariş başına tek satır (order_id UNIQUE) = idempotency işareti. coupons.used_count
-- rezervasyonda koşullu (used_count < max_uses) artar, bırakmada tam bir kez azalır.
-- Mevcut coupons kolonlarına dokunulmaz.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "CouponRedemptionStatus" AS ENUM ('reserved', 'confirmed', 'released');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "coupon_redemptions" (
    "id" UUID NOT NULL,
    "coupon_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" "CouponRedemptionStatus" NOT NULL DEFAULT 'reserved',
    "over_limit" BOOLEAN NOT NULL DEFAULT false,
    "release_reason" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "released_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "coupon_redemptions_order_id_key" ON "coupon_redemptions"("order_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "coupon_redemptions_coupon_id_status_idx" ON "coupon_redemptions"("coupon_id", "status");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
