import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Check, Globe, Loader2, Sparkles, Upload, X } from 'lucide-react';
import {
  emojiToSvgFaviconDataUrl,
  extractSiteIdentity,
  normalizeSiteSlug,
} from '../utils/siteIdentity.ts';

interface SiteIdentityModalProps {
  open: boolean;
  onClose: () => void;
  projectName: string;
  projectSlug: string;
  indexHtmlContent: string;
  onSave: (payload: {
    name: string;
    slug: string;
    title: string;
    faviconHref: string;
  }) => Promise<void>;
}

const EMOJI_PRESETS = ['🚀', '⚡', '🌐', '🎨', '🛒', '📊', '🎬', '💼', '🎧', '🛠️', '✨', '🧠'];
const BG_COLORS = ['#4f46e5', '#0f172a', '#059669', '#ea580c', '#dc2626', '#7c3aed', '#0284c7', '#db2777'];

export function SiteIdentityModal({
  open,
  onClose,
  projectName,
  projectSlug,
  indexHtmlContent,
  onSave,
}: SiteIdentityModalProps) {
  const [name, setName] = useState(projectName);
  const [slug, setSlug] = useState(projectSlug);
  const [slugEdited, setSlugEdited] = useState(false);
  const [title, setTitle] = useState(projectName);
  const [titleEdited, setTitleEdited] = useState(false);
  const [faviconHref, setFaviconHref] = useState('');
  const [emoji, setEmoji] = useState('⚡');
  const [bgColor, setBgColor] = useState('#4f46e5');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const extracted = extractSiteIdentity(indexHtmlContent, projectName);
    setName(projectName);
    setSlug(projectSlug || normalizeSiteSlug(projectName));
    setSlugEdited(false);
    setTitle(extracted.title || projectName);
    setTitleEdited(false);
    setFaviconHref(extracted.faviconHref);
    setError(null);
  }, [open, projectName, projectSlug, indexHtmlContent]);

  if (!open) return null;

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(normalizeSiteSlug(val, projectSlug || 'assane-site'));
    }
    if (!titleEdited) {
      setTitle(val);
    }
  };

  const handleApplyEmoji = (nextEmoji: string, nextBg = bgColor) => {
    setEmoji(nextEmoji);
    setBgColor(nextBg);
    setFaviconHref(emojiToSvgFaviconDataUrl(nextEmoji, nextBg));
    setError(null);
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|svg\+xml|x-icon|vnd\.microsoft\.icon|webp|jpeg)$/i.test(file.type) && !/\.(png|svg|ico|webp|jpg|jpeg)$/i.test(file.name)) {
      setError('Format non pris en charge. Importez un fichier PNG, SVG, ICO ou WebP.');
      return;
    }
    if (file.size > 256 * 1024) {
      setError('Icône trop volumineuse (max 256 Ko).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFaviconHref(reader.result);
        setError(null);
      }
    };
    reader.onerror = () => {
      setError("Impossible de lire le fichier d'icône.");
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || projectName;
    const cleanSlug = normalizeSiteSlug(slug || cleanName, 'assane-site');
    const cleanTitle = title.trim() || cleanName;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        name: cleanName,
        slug: cleanSlug,
        title: cleanTitle,
        faviconHref: faviconHref.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">Identité du site</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4 text-xs">
          {/* Live browser tab preview */}
          <div className="bg-slate-100 rounded-xl p-2.5 border border-slate-200">
            <p className="text-[10px] font-medium text-slate-500 mb-1.5 uppercase tracking-wide">
              Aperçu de l&apos;onglet navigateur
            </p>
            <div className="inline-flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-3 py-1.5 shadow-xs max-w-full">
              {faviconHref ? (
                <img
                  src={faviconHref}
                  alt="Favicon"
                  className="w-4 h-4 rounded-sm object-cover shrink-0"
                />
              ) : (
                <Globe className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span className="text-xs font-medium text-slate-800 truncate max-w-[240px]">
                {title || name || 'Mon Site Web'}
              </span>
            </div>
            <p className="text-[10px] font-mono text-slate-500 mt-1.5 truncate">
              https://{normalizeSiteSlug(slug || name || 'assane-site')}.pages.dev
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Nom du projet
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="Ex : Studio Lumière"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-400"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Identifiant Cloudflare (slug URL)
              </label>
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(normalizeSiteSlug(e.target.value, ''));
                }}
                placeholder="studio-lumiere"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-400"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Titre de l&apos;onglet (balise &lt;title&gt;)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => {
                  setTitleEdited(true);
                  setTitle(e.target.value);
                }}
                placeholder="Ex : Studio Lumière — Design & Photographie"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-400"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700">
                  Icône du site (Favicon)
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".png,.svg,.ico,.webp,.jpg,.jpeg,image/png,image/svg+xml,image/x-icon,image/webp"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md transition-colors"
                >
                  <Upload className="w-3 h-3" />
                  <span>Importer PNG/SVG/ICO</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {EMOJI_PRESETS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => handleApplyEmoji(em, bgColor)}
                    className={`w-7 h-7 rounded-md border flex items-center justify-center text-sm transition-colors ${
                      emoji === em && faviconHref.startsWith('data:image/svg+xml')
                        ? 'border-indigo-500 bg-indigo-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1">
                  {BG_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => handleApplyEmoji(emoji, hex)}
                      aria-label={`Couleur ${hex}`}
                      className={`w-5 h-5 rounded-full border-2 transition-transform ${
                        bgColor === hex ? 'border-slate-900 scale-110' : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => handleApplyEmoji(emoji, bgColor)}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-700 hover:text-indigo-900 font-medium"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Générer SVG</span>
                </button>
              </div>
            </div>
          </div>

          {error && (
            <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg transition-colors"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>Enregistrer &amp; appliquer</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
