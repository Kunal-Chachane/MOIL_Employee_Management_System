import { MOIL_LOGO_URL } from './constants';

let cachedLogoDataUrl: string | null = null;
let inflightPromise: Promise<string | null> | null = null;

/**
 * Returns the cached circular MOIL logo as a transparent PNG data URL
 * suitable for embedding into jsPDF headers, certificates, and QR cards.
 */
export function getCachedMoilLogoDataUrl(): string | null {
  return cachedLogoDataUrl;
}

export function preloadMoilLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl) return Promise.resolve(cachedLogoDataUrl);
  if (inflightPromise) return inflightPromise;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  inflightPromise = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        // Clip cleanly to a circle with a crisp white rim so it stands out on navy headers
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();

        const pad = 6;
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - pad, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        ctx.restore();

        cachedLogoDataUrl = canvas.toDataURL('image/png');
        resolve(cachedLogoDataUrl);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = MOIL_LOGO_URL;
  });

  return inflightPromise;
}
