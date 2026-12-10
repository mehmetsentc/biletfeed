'use client';

import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

/**
 * Giriş QR'ı — yalnız siyah/beyaz, geniş sessiz alan, üzerinde logo veya
 * dekor yok. Veri mevcut bilet QR verisidir; burada üretilmez, değişmez.
 */
export function TicketEntryQr({ data, label }: { data: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, data, {
      width: 288,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' }
    }).catch(() => setFailed(true));
  }, [data]);

  if (failed) {
    return (
      <p role="alert" className="rounded-2xl bg-white p-6 text-center text-sm text-black">
        QR kod oluşturulamadı. Bilet kodunu görevliye gösterin veya PDF biletinizi açın.
      </p>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[20rem] rounded-2xl bg-white p-3">
      <canvas ref={canvasRef} role="img" aria-label={label} className="block h-auto w-full [image-rendering:pixelated]" />
    </div>
  );
}
