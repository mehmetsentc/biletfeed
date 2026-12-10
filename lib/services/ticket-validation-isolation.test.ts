import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { describeScanOutcome } from '@/lib/tickets/scan-outcome';

const src = readFileSync('lib/services/ticket-validation.ts', 'utf8');

describe('QR doğrulama — organizatörler arası bilgi sızıntısı', () => {
  it('yetki kontrolü etkinlik eşleşme kontrollerinden önce yapılır', () => {
    const authz = src.indexOf('await canScannerAccessTicket(');
    const gate = src.indexOf("message: 'Bu kapı kodu yalnızca tanımlı etkinlik için geçerlidir'");
    const wrongEvent = src.indexOf("message: 'Bu bilet seçili etkinliğe ait değil'");
    expect(authz).toBeGreaterThan(0);
    expect(authz).toBeLessThan(gate);
    expect(authz).toBeLessThan(wrongEvent);
  });

  it('yetkisiz bilette organizatör adı sorgulanmaz ve özet dönmez', () => {
    expect(src).not.toMatch(/eventOrgName|scannerOrgName|hesabıyla giriş yaptınız/);
    const branch = src.slice(src.indexOf('if (!canScan)'), src.indexOf('if (!canScan)') + 200);
    expect(branch).toContain('FOREIGN_TICKET_MESSAGE');
    expect(branch).not.toContain('ticket:');
  });

  it('genel mesaj tarayıcıda "Yanlış etkinlik" olarak gösterilir', () => {
    expect(describeScanOutcome('INVALID', 'Bu bilet seçili etkinlik için geçerli değil.').kind).toBe('wrong_event');
  });
});
