import { describe, expect, it } from 'vitest';
import { validateBasicsStep } from './event-wizard-validation';

const ok = {
  title: 'Konser',
  category: 'muzik',
  isFestival: false,
  recurring: false,
  firstSession: { startDate: '2027-02-20', startTime: '20:00', endDate: '' }
};

describe('validateBasicsStep', () => {
  it('geçerli girişte hata yok', () => {
    expect(validateBasicsStep(ok)).toBeNull();
  });
  it('tarih veya saat boşsa ilgili alanı işaretler', () => {
    expect(validateBasicsStep({ ...ok, firstSession: { ...ok.firstSession, startDate: '' } })?.field).toBe('startDate');
    expect(validateBasicsStep({ ...ok, firstSession: { ...ok.firstSession, startTime: '' } })?.field).toBe('startTime');
  });
  it('başlık ve kategori zorunlu', () => {
    expect(validateBasicsStep({ ...ok, title: '  ' })?.field).toBe('title');
    expect(validateBasicsStep({ ...ok, category: '' })?.field).toBe('category');
  });
  it('festivalde bitiş tarihi zorunlu ve başlangıçtan önce olamaz', () => {
    expect(validateBasicsStep({ ...ok, isFestival: true })?.field).toBe('endDate');
    expect(
      validateBasicsStep({ ...ok, isFestival: true, firstSession: { ...ok.firstSession, endDate: '2027-02-19' } })?.field
    ).toBe('endDate');
  });
  it('tekrarlayan modda seans kontrolü buraya ait değil', () => {
    expect(validateBasicsStep({ ...ok, recurring: true, firstSession: null })).toBeNull();
  });
});
