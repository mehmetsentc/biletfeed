/**
 * VKN (10 hane) / TCKN (11 hane) uzunluk kontrolü.
 *
 * Bu modül bilerek bağımlılıksızdır: istemci bileşenleri (ödeme formu,
 * destek talebi) tarafından içe aktarılır. Prisma veya sunucu servislerini
 * buraya import etmeyin; aksi halde PrismaClient tarayıcı paketine girer ve
 * sayfa "PrismaClient is unable to run in this browser environment" ile çöker.
 */
export function validateTaxNumber(taxNumber: string): boolean {
  const digits = taxNumber.replace(/\D/g, '');
  return digits.length === 10 || digits.length === 11;
}
