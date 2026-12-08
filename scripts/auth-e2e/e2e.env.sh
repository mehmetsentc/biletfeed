#!/usr/bin/env bash
# İzole auth E2E ortamı — yalnızca yerel. Kaynak: `source scripts/auth-e2e/e2e.env.sh <port> <yerel-db-url>`
# Gerçek sır içermez; tüm Firebase değerleri demo projeye aittir (bulut kaynağına erişemez).
set -u
PORT="${1:?port}"
DB_URL="${2:?yerel PostgreSQL URL}"
# Production/sağlayıcı değişkenlerini temizle (fail-closed: preflight yine kontrol eder)
for v in $(env | cut -d= -f1 | grep -E '^(IYZICO_|TOSLA_|PARASUT_|EINVOICE_|UPSTASH_|KV_REST_|RESEND_|GEMINI_|OPENAI_|TAVILY_|FIREBASE_ADMIN_|FIREBASE_SERVICE_ACCOUNT|VERCEL)'); do unset "$v"; done
export NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-biletfeed-auth
export NEXT_PUBLIC_FIREBASE_API_KEY=demo-api-key
export NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-biletfeed-auth.firebaseapp.com
export NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-biletfeed-auth.appspot.com
export NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=000000000000
export NEXT_PUBLIC_FIREBASE_APP_ID=1:000000000000:web:0000000000000000
export FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export DATABASE_URL="$DB_URL"
export DIRECT_URL="$DB_URL"
export NEXTAUTH_SECRET=local-auth-e2e-only-secret-0123456789abcdef
export NEXT_PUBLIC_SITE_URL="http://localhost:${PORT}"
export SUPER_ADMIN_EMAILS=e2e-bootstrap-admin@example.test
export PAYMENT_PROVIDER=mock
export AI_ENABLED=false
export SKIP_MIGRATE=true
export NEXT_TELEMETRY_DISABLED=1
