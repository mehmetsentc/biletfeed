-- Sunucu taraflı oturum iptali (yalnızca eklemeli; mevcut veri değişmez).
-- users.sessions_valid_after: NULL = kesme yok (mevcut tüm oturumlar geçerli kalır).
-- Prisma 6.19 (PostgreSQL) bu dosyayı tek örtük transaction'da çalıştırır (yerel PG16 ile
-- doğrulandı): herhangi bir ifade hata verirse hiçbir değişiklik kalmaz.
-- users tablosunda ACCESS EXCLUSIVE kilit beklerken trafiği kuyruğa sokmamak için:
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE "users" ADD COLUMN "sessions_valid_after" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "auth_session_revocations" (
    "sid" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "revoked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'logout',

    CONSTRAINT "auth_session_revocations_pkey" PRIMARY KEY ("sid")
);

-- CreateIndex
CREATE INDEX "auth_session_revocations_user_id_idx" ON "auth_session_revocations"("user_id");

-- CreateIndex
CREATE INDEX "auth_session_revocations_expires_at_idx" ON "auth_session_revocations"("expires_at");

-- AddForeignKey
ALTER TABLE "auth_session_revocations" ADD CONSTRAINT "auth_session_revocations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
