export type VerifiedFirebaseIdentity = {
  uid: string;
  email: string;
  /** Firebase `emailVerified` — Google/Apple girişlerinde true, e-posta/şifrede doğrulama linki sonrası true */
  emailVerified: boolean;
  /** ID token'ın verildiği an (ms) — JWT `iat` */
  issuedAtMs: number;
  /** Firebase `validSince` (ms) — bu andan önce verilen token'lar iptal edilmiş */
  validSinceMs: number;
};

function decodeJwtIssuedAtMs(idToken: string): number {
  try {
    const part = idToken.split('.')[1];
    if (!part) return 0;
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { iat?: number };
    return typeof payload.iat === 'number' ? payload.iat * 1000 : 0;
  } catch {
    return 0;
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

  const issuedAtMs = decodeJwtIssuedAtMs(idToken);
  const validSinceSec = Number(user.validSince ?? 0);
  const validSinceMs = Number.isFinite(validSinceSec) ? validSinceSec * 1000 : 0;
  // Şifre değişimi / sıfırlama / refresh token iptali öncesi verilmiş token ile oturum açılamaz
  if (!issuedAtMs || issuedAtMs < validSinceMs) throw new RevokedIdTokenError();

  return {
    uid: user.localId,
    email: user.email ?? '',
    emailVerified: user.emailVerified === true,
    issuedAtMs,
    validSinceMs
  };
}
