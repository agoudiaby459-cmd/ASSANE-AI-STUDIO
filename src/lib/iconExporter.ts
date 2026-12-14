import type { IconStyle } from '../types.ts';

export function buildClientDefaultLogoSvg(
  appName: string,
  primaryColor: string,
  secondaryColor: string,
  backgroundColor: string,
  iconStyle: IconStyle = 'geometric'
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const initial = esc((appName.trim()[0] || 'A').toUpperCase());
  const second = esc((appName.trim()[1] || '').toUpperCase());
  const monogram = second ? `${initial}${second}` : initial;

  if (iconStyle === 'monogram') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${esc(primaryColor)}"/>
      <stop offset="100%" stop-color="${esc(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="${esc(backgroundColor)}"/>
  <rect x="10" y="10" width="108" height="108" rx="22" fill="url(#bgGrad)" opacity="0.16" stroke="url(#bgGrad)" stroke-width="2.5"/>
  <text x="64" y="76" text-anchor="middle" font-family="Plus Jakarta Sans, system-ui, sans-serif" font-weight="800" font-size="44" fill="#F8FAFC" letter-spacing="-1">${monogram}</text>
</svg>`;
  }

  if (iconStyle === 'emblem') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="emGrad" x1="16" y1="16" x2="112" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${esc(primaryColor)}"/>
      <stop offset="100%" stop-color="${esc(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="${esc(backgroundColor)}"/>
  <polygon points="64,20 104,42 104,86 64,108 24,86 24,42" fill="url(#emGrad)" opacity="0.22" stroke="url(#emGrad)" stroke-width="3"/>
  <polygon points="64,34 90,49 90,79 64,94 38,79 38,49" fill="url(#emGrad)"/>
  <circle cx="64" cy="64" r="10" fill="${esc(backgroundColor)}"/>
</svg>`;
  }

  if (iconStyle === 'minimal') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect width="128" height="128" rx="28" fill="${esc(backgroundColor)}"/>
  <circle cx="52" cy="64" r="24" fill="${esc(primaryColor)}"/>
  <circle cx="76" cy="64" r="24" fill="${esc(secondaryColor)}" opacity="0.85"/>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="geoGrad" x1="18" y1="18" x2="110" y2="110" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${esc(primaryColor)}"/>
      <stop offset="100%" stop-color="${esc(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="${esc(backgroundColor)}"/>
  <path d="M64 22L102 98H80L64 64L48 98H26L64 22Z" fill="url(#geoGrad)"/>
  <path d="M51 82H77" stroke="#F8FAFC" stroke-width="6" stroke-linecap="round"/>
</svg>`;
}

export async function renderLogoToPngDataUrl(
  logoSvg: string,
  customLogoDataUrl: string,
  size: number,
  backgroundColor: string
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexte Canvas 2D indisponible.');
  }

  ctx.fillStyle = backgroundColor || '#0B0F19';
  ctx.fillRect(0, 0, size, size);

  const imgSrc = customLogoDataUrl
    ? customLogoDataUrl
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(logoSvg)}`;

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, size, size);
      resolve();
    };
    img.onerror = () => reject(new Error('Impossible de convertir le logo en PNG.'));
    img.src = imgSrc;
  });

  return canvas.toDataURL('image/png');
}

export async function resizeUploadedImageToDataUrl(file: File, maxDimension = 256): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Lecture du fichier image impossible.'));
    reader.readAsDataURL(file);
  });

  const canvas = document.createElement('canvas');
  canvas.width = maxDimension;
  canvas.height = maxDimension;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawUrl;

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, maxDimension, maxDimension);
      ctx.drawImage(img, 0, 0, maxDimension, maxDimension);
      resolve();
    };
    img.onerror = () => reject(new Error('Format d\'image non supporté.'));
    img.src = rawUrl;
  });

  return canvas.toDataURL('image/png', 0.9);
}

export function buildSinglePngIcoBlob(pngDataUrl: string): Blob {
  const base64 = pngDataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const pngBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    pngBytes[i] = binary.charCodeAt(i);
  }

  const header = new ArrayBuffer(22);
  const view = new DataView(header);
  // ICONDIR
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, 1, true);
  // ICONDIRENTRY (32x32 PNG embedded)
  view.setUint8(6, 32);
  view.setUint8(7, 32);
  view.setUint8(8, 0);
  view.setUint8(9, 0);
  view.setUint16(10, 1, true);
  view.setUint16(12, 32, true);
  view.setUint32(14, pngBytes.length, true);
  view.setUint32(18, 22, true);

  return new Blob([header, pngBytes], { type: 'image/x-icon' });
}
