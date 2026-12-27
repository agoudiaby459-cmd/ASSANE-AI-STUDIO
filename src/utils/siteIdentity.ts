/**
 * Pure client/shared helpers for reading and updating a generated web site's
 * project slug, HTML <title>, SEO <meta name="description">, favicon, and og:image safely.
 */

export function normalizeSiteSlug(raw: string, fallback = 'assane-site'): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 58);
  return cleaned || fallback;
}

function escapeHtmlText(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeHtmlEntities(value: string): string {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

export function isSafeImageUrl(raw: string): boolean {
  const v = String(raw || '').trim();
  if (!v) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml|gif|x-icon|vnd\.microsoft\.icon)[;,]/i.test(v)) {
    return true;
  }
  if (/^https?:\/\//i.test(v)) return true;
  if (v.startsWith('/') || v.startsWith('./')) return true;
  return false;
}

export function extractSiteIdentity(
  indexHtml: string,
  fallbackTitle: string
): { title: string; description: string; faviconHref: string; ogImageHref: string } {
  const html = String(indexHtml || '');
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const decodedTitle = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';

  const descMatch =
    html.match(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*>/i) ||
    html.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*\bname\s*=\s*["']description["'][^>]*>/i);

  const iconMatch =
    html.match(/<link\b[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i) ||
    html.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*>/i);

  const ogImgMatch =
    html.match(/<meta\b[^>]*\bproperty\s*=\s*["']og:image["'][^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*>/i) ||
    html.match(/<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bproperty\s*=\s*["']og:image["'][^>]*>/i);

  return {
    title: decodedTitle || fallbackTitle || 'Application Web',
    description: descMatch ? decodeHtmlEntities(descMatch[1]) : '',
    faviconHref: iconMatch ? iconMatch[1].trim() : '',
    ogImageHref: ogImgMatch ? ogImgMatch[1].trim() : '',
  };
}

export function emojiToSvgFaviconDataUrl(emoji: string, bgHex = '#4f46e5'): string {
  const safeEmoji = escapeHtmlText((emoji || '⚡').trim().slice(0, 4));
  const safeBg = /^#[0-9a-fA-F]{3,8}$/.test(bgHex) ? bgHex : '#4f46e5';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${safeBg}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" font-size="34">${safeEmoji}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function inferFaviconMimeType(href: string): string {
  const lower = String(href || '').toLowerCase();
  if (lower.startsWith('data:image/svg+xml')) return 'image/svg+xml';
  if (lower.startsWith('data:image/png')) return 'image/png';
  if (lower.startsWith('data:image/x-icon') || lower.startsWith('data:image/vnd.microsoft.icon')) {
    return 'image/x-icon';
  }
  if (lower.startsWith('data:image/webp')) return 'image/webp';
  if (lower.startsWith('data:image/jpeg') || lower.startsWith('data:image/jpg')) return 'image/jpeg';
  if (lower.startsWith('data:image/gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/png';
}

function upsertMetaTag(
  html: string,
  attrName: 'name' | 'property',
  attrValue: string,
  content: string
): string {
  const tag = `<meta ${attrName}="${attrValue}" content="${escapeHtmlAttr(content)}" />`;
  const re = new RegExp(
    `<meta\\b[^>]*\\b${attrName}\\s*=\\s*["']${attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*\\/?>`,
    'gi'
  );
  if (re.test(html)) {
    return html.replace(re, tag);
  }
  return html.replace(/<\/head>/i, `    ${tag}\n  </head>`);
}

export function applySiteIdentityToHtml(
  existingHtml: string,
  options: {
    title?: string;
    description?: string;
    faviconHref?: string;
    ogImageHref?: string;
  }
): string {
  let html = String(existingHtml || '');
  const hasHtmlShell = /<html\b/i.test(html) && /<head\b/i.test(html);

  if (!hasHtmlShell) {
    const safeTitle = escapeHtmlText(options.title || 'Application Web');
    const descTag =
      typeof options.description === 'string' && options.description.trim()
        ? `\n    <meta name="description" content="${escapeHtmlAttr(options.description.trim())}" />`
        : '';
    const ogTitleTag = `\n    <meta property="og:title" content="${escapeHtmlAttr(options.title || 'Application Web')}" />`;
    const ogDescTag =
      typeof options.description === 'string' && options.description.trim()
        ? `\n    <meta property="og:description" content="${escapeHtmlAttr(options.description.trim())}" />`
        : '';
    const safeFavicon =
      options.faviconHref && isSafeImageUrl(options.faviconHref) ? options.faviconHref.trim() : '';
    const iconTag = safeFavicon
      ? `\n    <link rel="icon" type="${escapeHtmlAttr(inferFaviconMimeType(safeFavicon))}" href="${escapeHtmlAttr(safeFavicon)}" />`
      : '';
    const safeOgImg =
      options.ogImageHref && isSafeImageUrl(options.ogImageHref)
        ? options.ogImageHref.trim()
        : safeFavicon;
    const ogImgTag = safeOgImg
      ? `\n    <meta property="og:image" content="${escapeHtmlAttr(safeOgImg)}" />`
      : '';
    return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>${descTag}${ogTitleTag}${ogDescTag}${iconTag}${ogImgTag}
  </head>
  <body>
    <div id="root"></div>
    ${html}
  </body>
</html>
`;
  }

  if (typeof options.title === 'string' && options.title.trim()) {
    const cleanTitle = options.title.trim();
    const safeTitle = escapeHtmlText(cleanTitle);
    if (/<title[^>]*>[\s\S]*?<\/title>/i.test(html)) {
      html = html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
    } else {
      html = html.replace(/<\/head>/i, `    <title>${safeTitle}</title>\n  </head>`);
    }
    html = upsertMetaTag(html, 'property', 'og:title', cleanTitle);
  }

  if (typeof options.description === 'string') {
    const cleanDesc = options.description.trim();
    if (cleanDesc) {
      html = upsertMetaTag(html, 'name', 'description', cleanDesc);
      html = upsertMetaTag(html, 'property', 'og:description', cleanDesc);
    }
  }

  if (typeof options.faviconHref === 'string' && isSafeImageUrl(options.faviconHref)) {
    const href = options.faviconHref.trim();
    const mime = inferFaviconMimeType(href);
    const linkTag = `<link rel="icon" type="${escapeHtmlAttr(mime)}" href="${escapeHtmlAttr(href)}" />`;
    const existingIconRe = /<link\b[^>]*\brel\s*=\s*["'](?:shortcut\s+)?icon["'][^>]*>/gi;
    if (existingIconRe.test(html)) {
      html = html.replace(existingIconRe, linkTag);
    } else {
      html = html.replace(/<\/head>/i, `    ${linkTag}\n  </head>`);
    }
  }

  const effectiveOgImage =
    options.ogImageHref && isSafeImageUrl(options.ogImageHref)
      ? options.ogImageHref.trim()
      : options.faviconHref && isSafeImageUrl(options.faviconHref)
        ? options.faviconHref.trim()
        : '';
  if (effectiveOgImage) {
    html = upsertMetaTag(html, 'property', 'og:image', effectiveOgImage);
  }

  return html;
}
