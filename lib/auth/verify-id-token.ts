export type VerifiedFirebaseIdentity = {
  uid: string;
  email: string;
  /** Firebase `emailVerified` — Google/Apple girişlerinde true, e-posta/şifrede doğrulama linki sonrası true */
  emailVerified: boolean;
  /** ID token'ın verildiği an (ms) — JWT `iat` (yenilemede değişir) */
  issuedAtMs: number;
  /** İlk kimlik doğrulama anı (ms) — JWT `auth_time` (yenilemede DEĞİŞMEZ) */
  authTimeMs: number;
  /** Firebase `validSince` (ms) — bu andan önce verilen token'lar iptal edilmiş */
  validSinceMs: number;
};

/** İmzası Google tarafından (accounts:lookup) doğrulanmış token'ın zaman alanları */
export function decodeIdTokenTimes(idToken: string): { issuedAtMs: number; authTimeMs: number } {
  try {
    const part = idToken.split('.')[1];
    if (!part) return { issuedAtMs: 0, authTimeMs: 0 };
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
      iat?: number;
      auth_time?: number;
    };
    return {
      issuedAtMs: typeof payload.iat === 'number' ? payload.iat * 1000 : 0,
      authTimeMs: typeof payload.auth_time === 'number' ? payload.auth_time * 1000 : 0
    };
  } catch {
    return { issuedAtMs: 0, authTimeMs: 0 };
  }
}

export class RevokedIdTokenError extends Error {
  constructor() {
    super('ID token iptal edilmiş oturuma ait');
    this.name = 'RevokedIdTokenError';
  }
}

/** Firebase REST API ile ID token doğrular — Admin SDK gerekmez */
export async function verifyIdTokenViaRestApi(
  idToken: string
): Promise<VerifiedFirebaseIdentity> {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (!apiKey) throw new Error('NEXT_PUBLIC_FIREBASE_API_KEY ayarlanmamış');

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    }
  );

  if (!res.ok) throw new Error('Token geçersiz');

  const data = (await res.json()) as {
    users?: Array<{
      localId: string;
      email?: string;
      emailVerified?: boolean;
      validSince?: string;
      disabled?: boolean;
    }>;
  };
  const user = data.users?.[0];
  if (!user?.localId) throw new Error('Kullanıcı bulunamadı');
  if (user.disabled === true) throw new RevokedIdTokenError();

  const { issuedAtMs, authTimeMs } = decodeIdTokenTimes(idToken);
  const validSinceSec = Number(user.validSince ?? 0);
  const validSinceMs = Number.isFinite(validSinceSec) ? validSinceSec * 1000 : 0;
  // Firebase checkRevoked semantiği: auth_time (saniye) < validSince (saniye) → iptal.
  // Yenilenmiş ID token'ın yeni iat değeri eski kimlik doğrulamayı geçerli kılmaz.
  if (!issuedAtMs || !authTimeMs || Math.floor(authTimeMs / 1000) < validSinceSec) {
    throw new RevokedIdTokenError();
  }

  return {
    uid: user.localId,
    email: user.email ?? '',
    emailVerified: user.emailVerified === true,
    issuedAtMs,
    authTimeMs,
    validSinceMs
  };
}
