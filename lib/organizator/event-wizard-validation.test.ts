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

import {
  describeSaveFailure,
  validateContentStep,
  validateVenueStep
} from './event-wizard-validation';

describe('validateVenueStep', () => {
  it('fiziksel etkinlikte mekan zorunlu, online değil', () => {
    expect(validateVenueStep({ location: 'venue', venueName: ' ', onlineUrl: '' })?.field).toBe('venueName');
    expect(validateVenueStep({ location: 'online', venueName: '', onlineUrl: '' })).toBeNull();
  });
  it('online bağlantı verilmişse geçerli http(s) olmalı', () => {
    expect(validateVenueStep({ location: 'online', venueName: '', onlineUrl: 'javascript:alert(1)' })?.field).toBe('onlineUrl');
    expect(validateVenueStep({ location: 'hybrid', venueName: 'Salon', onlineUrl: 'https://meet.example.com/x' })).toBeNull();
  });
});

describe('validateContentStep', () => {
  it('HTML etiketleri sayılmaz, en az 10 karakter', () => {
    expect(validateContentStep({ description: '<p></p>' })).toBe('Etkinlik açıklamasını yazın.');
    expect(validateContentStep({ description: '<p>Kısa</p>' })).toBe('Açıklama en az 10 karakter olmalı.');
    expect(validateContentStep({ description: '<p>Yeterince uzun açıklama</p>' })).toBeNull();
  });
});

describe('describeSaveFailure', () => {
  it('çevrimdışı ve ağ hatasında başarı izlenimi vermez', () => {
    expect(describeSaveFailure(new TypeError('Failed to fetch'), false)).toMatch(/kaydedilmedi/);
    expect(describeSaveFailure(new TypeError('Failed to fetch'), true)).toMatch(/kaydedilmedi/);
    expect(describeSaveFailure(new Error('Kategori bulunamadı'), true)).toBe('Kategori bulunamadı');
  });
});
