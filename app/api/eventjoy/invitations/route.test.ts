import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.fn();
const publish = vi.fn();
vi.mock('@/lib/auth/session', () => ({ verifySessionCookie: () => session() }));
vi.mock('@/lib/auth/csrf', () => ({ isSameOriginRequest: () => true }));
vi.mock('@/lib/security/rate-limit', () => ({ rateLimitOrNullAsync: async () => null }));
vi.mock('@/lib/eventjoy/invitations', () => ({
  publishEventJoyInvitation: (...a: unknown[]) => publish(...a),
  getEventJoyInviteUrl: (t: string) => `https://biletfeed.com/eventjoy/i/${t}`
}));

const body = {
  eventId: 'e1', title: 'T', type: 'party', date: '2027-01-01', time: '20:00',
  coverColor: '#000', hostName: 'Ali', existingToken: 'a'.repeat(32)
};
const req = () =>
  new NextRequest('https://biletfeed.com/api/eventjoy/invitations', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' }
  });

describe('POST /api/eventjoy/invitations — yetkilendirme', () => {
  beforeEach(() => {
    vi.resetModules();
    session.mockReset();
    publish.mockReset();
  });

  it('EventJoy kapalıyken 404 (production varsayılanı)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_EVENTJOY', '');
    const { POST } = await import('./route');
    expect((await POST(req())).status).toBe(404);
    expect(publish).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('oturum yoksa 401, yazma yapılmaz', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_EVENTJOY', 'true');
    session.mockResolvedValue(null);
    const { POST } = await import('./route');
    expect((await POST(req())).status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('sahiplik için oturumdaki uid servis katmanına iletilir (gövdeden alınmaz)', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_EVENTJOY', 'true');
    session.mockResolvedValue({ uid: 'uidA', role: 'USER' });
    publish.mockResolvedValue({ token: 'b'.repeat(32) });
    const { POST } = await import('./route');
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ existingToken: 'a'.repeat(32) }), 'uidA');
    vi.unstubAllEnvs();
  });

  it('servis hatası 500 ve genel mesaj', async () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_EVENTJOY', 'true');
    session.mockResolvedValue({ uid: 'uidA', role: 'USER' });
    publish.mockRejectedValue(new Error('Davetiye kaydedilemedi'));
    const { POST } = await import('./route');
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Davetiye kaydedilemedi' });
    vi.unstubAllEnvs();
  });
});
