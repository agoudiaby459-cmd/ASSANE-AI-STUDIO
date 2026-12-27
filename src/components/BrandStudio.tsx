import { useState, type ChangeEvent } from 'react';
import { Check, Download, ImagePlus, Palette, RefreshCw, Sparkles } from 'lucide-react';
import type { IconStyle, PreferredAiEngine, Project, ProjectBranding } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import {
  buildClientDefaultLogoSvg,
  buildSinglePngIcoBlob,
  renderLogoToPngDataUrl,
  resizeUploadedImageToDataUrl,
} from '../lib/iconExporter.ts';

interface BrandStudioProps {
  project: Project;
  branding: ProjectBranding | null;
  preferredEngine: PreferredAiEngine;
  onOpenImageStudio?: () => void;
  onSaveBrandingAndFiles: (
    nextBranding: Omit<ProjectBranding, 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>,
    generatedFiles: Array<{ path: string; language: string; content: string }>
  ) => Promise<void>;
}

const BRAND_ASSET_OPTIONS: Array<{ id: string; label: string; kind: 'vector' | 'raster' | 'config' }> = [
  { id: 'logo.svg', label: 'logo.svg', kind: 'vector' },
  { id: 'favicon.svg', label: 'favicon.svg', kind: 'vector' },
  { id: 'logo.png', label: 'logo.png', kind: 'raster' },
  { id: 'favicon.ico', label: 'favicon.ico', kind: 'raster' },
  { id: 'apple-touch-icon.png', label: 'apple-touch-icon.png', kind: 'raster' },
  { id: 'icon-192.png', label: 'icon-192.png', kind: 'raster' },
  { id: 'icon-512.png', label: 'icon-512.png', kind: 'raster' },
  { id: 'manifest.webmanifest', label: 'manifest.webmanifest', kind: 'config' },
];

const ICON_STYLES: Array<{ id: IconStyle; label: string }> = [
  { id: 'geometric', label: 'Géométrique' },
  { id: 'monogram', label: 'Monogramme' },
  { id: 'emblem', label: 'Emblème' },
  { id: 'minimal', label: 'Minimaliste' },
];

export function BrandStudio({
  project,
  branding,
  preferredEngine,
  onOpenImageStudio,
  onSaveBrandingAndFiles,
}: BrandStudioProps) {
  const [appName, setAppName] = useState(branding?.appName || project.name);
  const [tagline, setTagline] = useState(branding?.tagline || project.description || 'Application Web moderne');
  const [primaryColor, setPrimaryColor] = useState(branding?.primaryColor || '#6366F1');
  const [secondaryColor, setSecondaryColor] = useState(branding?.secondaryColor || '#3B82F6');
  const [backgroundColor, setBackgroundColor] = useState(branding?.backgroundColor || '#0B0F19');
  const [iconStyle, setIconStyle] = useState<IconStyle>(branding?.iconStyle || 'geometric');
  const [themeVariant, setThemeVariant] = useState<'dark' | 'light'>('dark');
  const [selectedFiles, setSelectedFiles] = useState<string[]>([
    'logo.svg',
    'favicon.svg',
    'favicon.ico',
    'apple-touch-icon.png',
    'icon-192.png',
    'icon-512.png',
    'manifest.webmanifest',
  ]);
  const [logoSvg, setLogoSvg] = useState(
    branding?.logoSvg ||
      buildClientDefaultLogoSvg(project.name, '#6366F1', '#3B82F6', '#0B0F19', 'geometric')
  );
  const [customLogoDataUrl, setCustomLogoDataUrl] = useState(branding?.customLogoDataUrl || '');
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const effectiveBg = themeVariant === 'light' ? '#FFFFFF' : backgroundColor;
  const toggleAssetFile = (id: string) => {
    setSelectedFiles((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleStyleRegenerate = (nextStyle: IconStyle) => {
    setIconStyle(nextStyle);
    setCustomLogoDataUrl('');
    setLogoSvg(
      buildClientDefaultLogoSvg(appName, primaryColor, secondaryColor, backgroundColor, nextStyle)
    );
  };

  const handleColorsOrNameRefresh = () => {
    if (!customLogoDataUrl) {
      setLogoSvg(
        buildClientDefaultLogoSvg(appName, primaryColor, secondaryColor, backgroundColor, iconStyle)
      );
    }
  };

  const handleUploadImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const resized = await resizeUploadedImageToDataUrl(file, 256);
      if (resized.length > 195000) {
        setErrorMessage('Image trop lourde après compression. Veuillez choisir un fichier plus léger.');
        return;
      }
      setCustomLogoDataUrl(resized);
      setStatusMessage('Image personnalisée importée et prête pour le Web et PWA.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur import image.');
    }
  };

  const handleAiGenerateBrand = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setAiBusy(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/generate-brand', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          appName,
          description: project.description || tagline,
          styleHint: iconStyle,
          packageId: project.packageId,
          slug: project.slug,
          preferredEngine,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Échec génération identité visuelle.');
      }
      setTagline(data.tagline || tagline);
      setPrimaryColor(data.primaryColor || primaryColor);
      setSecondaryColor(data.secondaryColor || secondaryColor);
      setBackgroundColor(data.backgroundColor || backgroundColor);
      if (data.iconStyle) setIconStyle(data.iconStyle);
      if (data.logoSvg) {
        setLogoSvg(data.logoSvg);
        setCustomLogoDataUrl('');
      }
      await onSaveBrandingAndFiles(
        {
          appName,
          tagline: data.tagline || tagline,
          primaryColor: data.primaryColor || primaryColor,
          secondaryColor: data.secondaryColor || secondaryColor,
          backgroundColor: data.backgroundColor || backgroundColor,
          iconStyle: data.iconStyle || iconStyle,
          logoSvg: data.logoSvg || logoSvg,
          customLogoDataUrl: '',
        },
        Array.isArray(data.files) ? data.files : []
      );
      setStatusMessage('Identité vectorielle et ressources générées via ASSANE AI.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur ASSANE AI.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleApplyAndSync = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    if (selectedFiles.length === 0) {
      setErrorMessage('Sélectionnez au moins un fichier à générer.');
      return;
    }
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/brand/build-selective', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          appName,
          tagline,
          primaryColor,
          secondaryColor,
          backgroundColor,
          iconStyle,
          variant: themeVariant,
          selectedFiles,
          logoSvgOverride: themeVariant === 'dark' ? logoSvg : undefined,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Erreur génération des fichiers icônes.');
      }

      const activeSvg = data.logoSvg || logoSvg;
      const extraAssets: Array<{ path: string; language: string; content: string }> = [];
      if (selectedFiles.includes('icon-192.png')) {
        const png192 = await renderLogoToPngDataUrl(activeSvg, customLogoDataUrl, 192, effectiveBg);
        extraAssets.push({ path: 'public/icon-192.png.base64.txt', language: 'txt', content: png192 });
      }
      if (selectedFiles.includes('icon-512.png')) {
        const png512 = await renderLogoToPngDataUrl(activeSvg, customLogoDataUrl, 512, effectiveBg);
        extraAssets.push({ path: 'public/icon-512.png.base64.txt', language: 'txt', content: png512 });
      }
      if (selectedFiles.includes('apple-touch-icon.png')) {
        const apple180 = await renderLogoToPngDataUrl(activeSvg, customLogoDataUrl, 180, effectiveBg);
        extraAssets.push({ path: 'public/apple-touch-icon.png.base64.txt', language: 'txt', content: apple180 });
      }
      if (selectedFiles.includes('logo.png')) {
        const logoPng = await renderLogoToPngDataUrl(activeSvg, customLogoDataUrl, 512, effectiveBg);
        extraAssets.push({ path: 'public/logo.png.base64.txt', language: 'txt', content: logoPng });
      }

      await onSaveBrandingAndFiles(
        {
          appName,
          tagline,
          primaryColor,
          secondaryColor,
          backgroundColor,
          iconStyle,
          logoSvg: activeSvg,
          customLogoDataUrl,
        },
        [...(data.files || []), ...extraAssets]
      );
      setStatusMessage(
        `${selectedFiles.length} ressource(s) sélectionnée(s) (${themeVariant === 'light' ? 'variante claire' : 'variante sombre'}) enregistrée(s) dans le projet.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur enregistrement.');
    } finally {
      setBusy(false);
    }
  };

  const downloadAsset = async (kind: 'svg' | 'ico' | 'apple' | 'android512') => {
    setErrorMessage(null);
    try {
      if (kind === 'svg') {
        const blob = new Blob([logoSvg], { type: 'image/svg+xml' });
        triggerBlobDownload(blob, `${project.slug}-favicon.svg`);
        return;
      }
      if (kind === 'ico') {
        const png32 = await renderLogoToPngDataUrl(logoSvg, customLogoDataUrl, 32, backgroundColor);
        const icoBlob = buildSinglePngIcoBlob(png32);
        triggerBlobDownload(icoBlob, 'favicon.ico');
        return;
      }
      if (kind === 'apple') {
        const png180 = await renderLogoToPngDataUrl(logoSvg, customLogoDataUrl, 180, backgroundColor);
        triggerDataUrlDownload(png180, 'apple-touch-icon.png');
        return;
      }
      const png512 = await renderLogoToPngDataUrl(logoSvg, customLogoDataUrl, 512, backgroundColor);
      triggerDataUrlDownload(png512, 'ic_launcher_512.png');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur téléchargement.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900">
            Studio d&apos;Identité Visuelle & Icônes Web / PWA
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Générez automatiquement le logo, favicon.ico, favicon.svg, apple-touch-icon.png et manifest.webmanifest pour votre site web.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onOpenImageStudio && (
            <button
              type="button"
              onClick={onOpenImageStudio}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 rounded-full transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Images IA (ASSANE Vision)</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleAiGenerateBrand}
            disabled={aiBusy || busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-full transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-indigo-600" />
            <span>{aiBusy ? 'Création IA...' : 'Régénérer SVG (ASSANE)'}</span>
          </button>

          <button
            type="button"
            onClick={handleApplyAndSync}
            disabled={busy || aiBusy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors whitespace-nowrap"
          >
            <Check className="w-4 h-4" />
            <span>{busy ? 'Synchronisation...' : 'Appliquer au projet'}</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800">
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Controls Column */}
        <div className="lg:col-span-7 bg-white border border-slate-200 shadow-xs rounded-2xl p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Nom de l&apos;application</span>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                onBlur={handleColorsOrNameRefresh}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Slogan / Tagline</span>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Couleur primaire</span>
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                <input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => {
                    setPrimaryColor(e.target.value);
                  }}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-700">{primaryColor}</span>
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Couleur secondaire</span>
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                <input
                  type="color"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-700">{secondaryColor}</span>
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">Arrière-plan</span>
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                <input
                  type="color"
                  value={backgroundColor}
                  onChange={(e) => setBackgroundColor(e.target.value)}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-700">{backgroundColor}</span>
              </div>
            </label>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-700">Style d&apos;icône vectorielle (SVG gratuit instantané)</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ICON_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => handleStyleRegenerate(style.id)}
                  className={`px-3 py-2 text-xs font-medium rounded-xl border transition-colors ${
                    iconStyle === style.id && !customLogoDataUrl
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {style.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div className="space-y-2">
              <span className="text-xs font-medium text-slate-700">Variante active</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setThemeVariant('dark')}
                  className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                    themeVariant === 'dark'
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  Sombre
                </button>
                <button
                  type="button"
                  onClick={() => setThemeVariant('light')}
                  className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border ${
                    themeVariant === 'light'
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  Claire
                </button>
              </div>
            </div>
            <div className="space-y-1.5 text-[11px] text-slate-500 flex items-end">
              <span>
                Moteur vectoriel SVG (distinct des visuels raster générés dans ASSANE Vision).
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-700">
              Fichiers à générer pour ce projet ({selectedFiles.length} sélectionné{selectedFiles.length > 1 ? 's' : ''})
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {BRAND_ASSET_OPTIONS.map((opt) => {
                const checked = selectedFiles.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono cursor-pointer ${
                      checked
                        ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAssetFile(opt.id)}
                    />
                    <span className="truncate">{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl cursor-pointer transition-colors">
              <ImagePlus className="w-4 h-4 text-indigo-600" />
              <span>Importer une image personnalisée</span>
              <input type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
            </label>

            <button
              type="button"
              onClick={handleColorsOrNameRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Mettre à jour le SVG</span>
            </button>
          </div>

          {/* Direct asset downloads */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <Palette className="w-3.5 h-3.5 text-indigo-600" />
              <span>Téléchargement direct des icônes générées</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadAsset('svg')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-700"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                favicon.svg
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('ico')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-700"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                favicon.ico
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('apple')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-700"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                apple-touch-icon.png
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('android512')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-700"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" />
                ic_launcher_512.png
              </button>
            </div>
          </div>
        </div>

        {/* Live Web & PWA Icon Previews */}
        <div className="lg:col-span-5 space-y-5">
          {/* Web Browser Tab Preview */}
          <div className="bg-white border border-slate-200 shadow-xs rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-semibold text-slate-700">Rendu Navigateur Web & PWA</h3>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3">
              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-t-lg px-3 py-1.5 max-w-[240px]">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-4 h-4 rounded-sm"
                />
                <span className="text-xs text-slate-800 truncate">{appName}</span>
              </div>
              <div className="flex items-center gap-4 pt-1">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-14 h-14 rounded-xl border border-slate-200"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{appName}</p>
                  <p className="text-xs text-slate-500 truncate">{tagline}</p>
                  <p className="text-[11px] font-mono text-slate-400 mt-1">
                    https://{project.slug}.pages.dev
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Social Share & PWA Icon Preview */}
          <div className="bg-white border border-slate-200 shadow-xs rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-semibold text-slate-700">
              Rendu Icône PWA & Carte de Partage
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center justify-center space-y-2">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-16 h-16 rounded-2xl border border-slate-200"
                />
                <span className="text-xs font-medium text-slate-800 truncate max-w-full">
                  {appName}
                </span>
                <span className="text-[11px] text-slate-400 font-mono">icon-512.png</span>
              </div>

              <div
                style={{ backgroundColor }}
                className="border border-slate-200 rounded-xl p-4 flex flex-col items-center justify-center space-y-2 min-h-[140px]"
              >
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-12 h-12 rounded-xl"
                />
                <span className="text-xs font-semibold text-white truncate max-w-full">
                  {appName}
                </span>
                <span className="text-[10px] text-slate-300 font-mono">og-card</span>
              </div>
            </div>
            <p className="text-xs font-mono text-slate-500 truncate">
              Identifiant site : {project.slug || project.packageId}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function BrandIconPreview({
  logoSvg,
  customLogoDataUrl,
  backgroundColor,
  sizeClass,
}: {
  logoSvg: string;
  customLogoDataUrl: string;
  backgroundColor: string;
  sizeClass: string;
}) {
  if (customLogoDataUrl) {
    return (
      <img
        src={customLogoDataUrl}
        alt="Logo personnalisé"
        style={{ backgroundColor }}
        className={`${sizeClass} object-cover shrink-0`}
      />
    );
  }
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(logoSvg)}`;
  return (
    <img
      src={encoded}
      alt="Logo du projet"
      style={{ backgroundColor }}
      className={`${sizeClass} object-contain shrink-0`}
    />
  );
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function triggerDataUrlDownload(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
