import { describe, expect, it } from 'vitest';
import { buildOrganizerWhere } from './admin-organizers';

describe('buildOrganizerWhere', () => {
  it('hassas yetki yoksa sahip e-postasında aramaz', () => {
    const w = JSON.stringify(buildOrganizerWhere({ q: 'a@b.com', page: 1, searchEmail: false }));
    expect(w).not.toContain('email');
  });
  it('hassas yetkide sahip e-postasında da arar', () => {
    const w = JSON.stringify(buildOrganizerWhere({ q: 'a@b.com', page: 1, searchEmail: true }));
    expect(w).toContain('email');
  });
  it('doğrulama filtresini boolean olarak uygular', () => {
    expect(JSON.stringify(buildOrganizerWhere({ verified: 'hayir', page: 1, searchEmail: false }))).toContain('"verified":false');
  });
});
