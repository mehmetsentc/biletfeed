import { NextRequest, NextResponse } from 'next/server';
import { formGuardRedirectPath } from '@/lib/forms/safe-form';

/**
 * JS kapalıyken / hydration öncesi gönderilen formların güvenli hedefi.
 * Gövde bilerek okunmaz ve loglanmaz; kullanıcı aynı sayfaya
 * `?js=gerekli` ile geri döner (303 → GET, alanlar taşınmaz).
 */
export async function POST(request: NextRequest) {
  const path = formGuardRedirectPath(request.headers.get('referer'), request.url);
  const target = new URL(path, request.url);
  target.searchParams.set('js', 'gerekli');
  const response = NextResponse.redirect(target, 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
