import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Loader2,
  Rocket,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { extractSiteIdentity, normalizeSiteSlug } from '../utils/siteIdentity.ts';

export interface CloudflarePublishProgressState {
  running: boolean;
  step: string;
  detail: string;
  url?: string;
  message?: string;
  error?: string;
}

export interface CloudflarePublishPayload {
  name: string;
  slug: string;
  title: string;
  description: string;
  faviconHref: string;
}

interface CloudflarePublishModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  projectSlug: string;
  indexHtmlContent: string;
  existingLiveUrl?: string;
  filesCount: number;
  progress: CloudflarePublishProgressState | null;
  onPublish: (payload: CloudflarePublishPayload) => Promise<{
    ok: boolean;
    url?: string;
    slug?: string;
    error?: string;
  }>;
}

function computeProgressPercent(progress: CloudflarePublishProgressState | null): number {
  if (!progress) return 0;
  if (progress.error) return 100;
  const s = (progress.step || '').toLowerCase();
  if (!progress.running && progress.url) return 100;
  if (s.includes('termin')) return 100;
  if (s.includes('upload') || s.includes('envoi') || s.includes('deploy')) return 86;
  if (s.includes('token') || s.includes('auth')) return 72;
  if (s.includes('project') || s.includes('projet')) return 60;
  if (s.includes('verif') || s.includes('vérif')) return 50;
  if (s.includes('build') || s.includes('compil')) return 35;
  if (s.includes('install')) return 22;
  if (s.includes('prep') || s.includes('prépar')) return 12;
  return progress.running ? 45 : 0;
}

async function fileToOptimizedImageDataUrl(file: File): Promise<string> {
  // Keep SVG / ICO directly as data URLs
  if (/svg\+xml|x-icon|vnd\.microsoft\.icon/i.test(file.type) || /\.(svg|ico)$/i.test(file.name)) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Impossible de lire le fichier image.'));
      reader.onerror = () => reject(new Error('Erreur de lecture du fichier.'));
      reader.readAsDataURL(file);
    });
  }

  // For raster images, read and downscale oversized files (>512px) cleanly to crisp PNG Data URL
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Impossible de lire l’image.'));
    reader.onerror = () => reject(new Error('Erreur de lecture de l’image.'));
    reader.readAsDataURL(file);
  });

  // Always resize raster icons/logos to crisp 64x64 px PNG so public/favicon.png stays tiny & avoids Vite eof-in-tag errors
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        // Center-crop / cover fit cleanly inside 64x64 square
        const iw = img.width || size;
        const ih = img.height || size;
        const scale = Math.max(size / iw, size / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        const dx = (size - dw) / 2;
        const dy = (size - dh) / 2;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, dx, dy, dw, dh);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(rawUrl);
      }
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

export function CloudflarePublishModal({
  open,
  onClose,
  projectName,
  projectSlug,
  indexHtmlContent,
  existingLiveUrl,
  filesCount,
  progress,
  onPublish,
}: CloudflarePublishModalProps) {
  const [siteName, setSiteName] = useState(projectName);
  const [description, setDescription] = useState('');
  const [faviconHref, setFaviconHref] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const identity = extractSiteIdentity(indexHtmlContent, projectName);
    setSiteName(identity.title || projectName || 'Mon Site Web');
    setDescription(identity.description || '');
    setFaviconHref(identity.faviconHref || identity.ogImageHref || '');
    setUploadedFileName('');
    setLocalError(null);
    setPublishedUrl(null);
    setCopied(false);
  }, [open, projectName, projectSlug, indexHtmlContent]);

  if (!open) return null;

  const computedSlug = normalizeSiteSlug(siteName || projectSlug || projectName, 'assane-site');
  const previewDomain = `https://${computedSlug}.pages.dev`;
  const isBusy = submitting || Boolean(progress?.running);
  const percent = computeProgressPercent(progress);
  const displayError = localError || progress?.error || null;
  const activeUrl = publishedUrl || (!isBusy && progress?.url ? progress.url : null);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && !/\.(png|jpg|jpeg|webp|svg|ico|gif)$/i.test(file.name)) {
      setLocalError('Format non pris en charge. Importez une image PNG, JPG, WebP, SVG ou ICO.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setLocalError('Image trop volumineuse (max 4 Mo).');
      return;
    }
    try {
      const dataUrl = await fileToOptimizedImageDataUrl(file);
      setFaviconHref(dataUrl);
      setUploadedFileName(file.name);
      setLocalError(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Impossible d'importer l'image.");
    }
  };

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked silently
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    const cleanName = siteName.trim() || projectName || 'Mon Site Web';
    const cleanSlug = normalizeSiteSlug(cleanName, 'assane-site');
    setSubmitting(true);
    setLocalError(null);
    setPublishedUrl(null);
    try {
      const res = await onPublish({
        name: cleanName,
        slug: cleanSlug,
        title: cleanName,
        description: description.trim(),
        faviconHref: faviconHref.trim(),
      });
      if (res.ok && res.url) {
        setPublishedUrl(res.url);
      } else if (!res.ok) {
        setLocalError(res.error || 'Échec de la publication sur Cloudflare Pages.');
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Erreur inattendue lors de la publication.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-orange-50/80 to-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-orange-100 border border-orange-200 flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4 text-orange-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                Publier le site sur Cloudflare Pages
              </h2>
              <p className="text-[11px] text-slate-500">
                {filesCount} fichier(s) du projet prêts pour le build et l&apos;envoi direct
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Fermer"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 text-xs">
          {/* Live Tab & Social Preview */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 shadow-2xs max-w-[70%]">
                {faviconHref ? (
                  <img
                    src={faviconHref}
                    alt="Aperçu icône"
                    className="w-4 h-4 rounded-sm object-cover shrink-0"
                  />
                ) : (
                  <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span className="text-[11px] font-medium text-slate-800 truncate">
                  {siteName || projectName || 'Mon Site Web'}
                </span>
              </div>
              <span className="text-[10px] font-mono text-orange-700 bg-orange-50 border border-orange-200 rounded-md px-2 py-0.5 truncate max-w-[48%]">
                {computedSlug}.pages.dev
              </span>
            </div>
            {(description.trim() || faviconHref) && (
              <div className="flex items-start gap-2.5 pt-2 border-t border-slate-200/70">
                {faviconHref ? (
                  <img
                    src={faviconHref}
                    alt="Aperçu partage"
                    className="w-11 h-11 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-lg bg-slate-200/70 flex items-center justify-center shrink-0">
                    <ImageIcon className="w-4 h-4 text-slate-400" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-900 truncate">
                    {siteName || projectName}
                  </p>
                  <p className="text-[11px] text-slate-500 line-clamp-2">
                    {description.trim() || 'Aucune description SEO ajoutée.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 1. Nom du site */}
          <div>
            <label htmlFor="cf-site-name" className="block font-medium text-slate-700 mb-1">
              Nom du site
            </label>
            <input
              id="cf-site-name"
              type="text"
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              disabled={isBusy}
              placeholder="Ex : Mon Super Site"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-orange-400 disabled:bg-slate-50"
            />
            <p className="mt-1 text-[10px] text-slate-500 font-mono truncate">
              Adresse publique : {previewDomain} · balise &lt;title&gt; mise à jour automatiquement
            </p>
          </div>

          {/* 2. Description SEO */}
          <div>
            <label htmlFor="cf-site-desc" className="block font-medium text-slate-700 mb-1">
              Description du site (SEO)
            </label>
            <textarea
              id="cf-site-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={isBusy}
              rows={2}
              maxLength={300}
              placeholder="Ex : Application web rapide créée avec ASSANE AI Studio..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-orange-400 resize-none disabled:bg-slate-50"
            />
            <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
              <span>Injectée dans &lt;meta name=&quot;description&quot;&gt;</span>
              <span>{description.length}/300</span>
            </div>
          </div>

          {/* 3. Import d'icône ou d'image */}
          <div className="space-y-1.5">
            <label className="block font-medium text-slate-700">
              Icône ou image (Favicon &amp; aperçu)
            </label>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                {faviconHref ? (
                  <img
                    src={faviconHref}
                    alt="Miniature favicon"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-5 h-5 text-slate-300" />
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-orange-600" />
                    <span>Importer une icône / image</span>
                  </button>
                  {faviconHref && !isBusy && (
                    <button
                      type="button"
                      onClick={() => {
                        setFaviconHref('');
                        setUploadedFileName('');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] text-rose-600 hover:bg-rose-50 rounded-lg"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Retirer</span>
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 truncate">
                  {uploadedFileName
                    ? `Fichier importé : ${uploadedFileName} → redimensionné en 64×64 px (public/favicon.png)`
                    : 'Redimensionnement automatique en 64×64 px → public/favicon.png (sans Base64 géant)'}
                </p>
              </div>
            </div>
          </div>

          {/* Progress Bar */}
          {isBusy && (
            <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-orange-900">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600" />
                  <span>{progress?.step || 'Préparation du déploiement...'}</span>
                </span>
                <span className="font-mono text-orange-700">{percent}%</span>
              </div>
              <div className="w-full h-2 bg-orange-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-orange-500 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(8, percent)}%` }}
                />
              </div>
              {progress?.detail && (
                <p className="text-[10px] text-orange-800/80 truncate">{progress.detail}</p>
              )}
            </div>
          )}

          {/* Error Banner */}
          {displayError && !isBusy && (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 text-[11px] text-rose-800">
              <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <p className="break-words">{displayError}</p>
            </div>
          )}

          {/* Published Success Banner */}
          {activeUrl && !isBusy && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Site publié avec succès sur Cloudflare Pages !</span>
              </div>
              <a
                href={activeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block font-mono text-[11px] text-emerald-800 underline break-all hover:text-emerald-950"
              >
                {activeUrl}
              </a>
              <div className="flex items-center gap-2 pt-1">
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Ouvrir le site en direct</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(activeUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-white hover:bg-emerald-100/60 border border-emerald-200 text-emerald-800 rounded-lg transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copié' : 'Copier le lien'}</span>
                </button>
              </div>
            </div>
          )}

          {!activeUrl && existingLiveUrl && !isBusy && (
            <p className="text-[10px] text-slate-500">
              URL actuelle :{' '}
              <a
                href={existingLiveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-indigo-700 underline"
              >
                {existingLiveUrl}
              </a>
            </p>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg disabled:opacity-40"
            >
              {activeUrl ? 'Fermer' : 'Annuler'}
            </button>
            <button
              type="submit"
              disabled={isBusy || filesCount === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded-lg shadow-xs transition-colors"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Rocket className="w-3.5 h-3.5" />
              )}
              <span>{isBusy ? 'Publication en cours...' : activeUrl ? 'Re-publier' : 'Publier'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
