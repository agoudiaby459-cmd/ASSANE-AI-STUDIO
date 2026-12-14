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
  onSaveBrandingAndFiles: (
    nextBranding: Omit<ProjectBranding, 'ownerId' | 'projectId' | 'createdAt' | 'updatedAt'>,
    generatedFiles: Array<{ path: string; language: string; content: string }>
  ) => Promise<void>;
}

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
  onSaveBrandingAndFiles,
}: BrandStudioProps) {
  const [appName, setAppName] = useState(branding?.appName || project.name);
  const [tagline, setTagline] = useState(branding?.tagline || project.description || 'Application Web & Android');
  const [primaryColor, setPrimaryColor] = useState(branding?.primaryColor || '#6366F1');
  const [secondaryColor, setSecondaryColor] = useState(branding?.secondaryColor || '#3B82F6');
  const [backgroundColor, setBackgroundColor] = useState(branding?.backgroundColor || '#0B0F19');
  const [iconStyle, setIconStyle] = useState<IconStyle>(branding?.iconStyle || 'geometric');
  const [logoSvg, setLogoSvg] = useState(
    branding?.logoSvg ||
      buildClientDefaultLogoSvg(project.name, '#6366F1', '#3B82F6', '#0B0F19', 'geometric')
  );
  const [customLogoDataUrl, setCustomLogoDataUrl] = useState(branding?.customLogoDataUrl || '');
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
      setStatusMessage('Image personnalisée importée et prête pour le Web et Android.');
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
      setStatusMessage(`Identité et ressources Web/Android générées via ${data.engineUsed}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur IA.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleApplyAndSync = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/brand/build-assets', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          appName,
          tagline,
          primaryColor,
          secondaryColor,
          backgroundColor,
          iconStyle,
          logoSvg,
          packageId: project.packageId,
          slug: project.slug,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Erreur génération des fichiers icônes.');
      }

      const [png192, png512, apple180] = await Promise.all([
        renderLogoToPngDataUrl(data.logoSvg, customLogoDataUrl, 192, backgroundColor),
        renderLogoToPngDataUrl(data.logoSvg, customLogoDataUrl, 512, backgroundColor),
        renderLogoToPngDataUrl(data.logoSvg, customLogoDataUrl, 180, backgroundColor),
      ]);

      const extraAssets = [
        { path: 'public/icon-192.png.base64.txt', language: 'txt', content: png192 },
        { path: 'public/icon-512.png.base64.txt', language: 'txt', content: png512 },
        { path: 'public/apple-touch-icon.png.base64.txt', language: 'txt', content: apple180 },
      ];

      await onSaveBrandingAndFiles(
        {
          appName,
          tagline,
          primaryColor,
          secondaryColor,
          backgroundColor,
          iconStyle,
          logoSvg: data.logoSvg,
          customLogoDataUrl,
        },
        [...(data.files || []), ...extraAssets]
      );
      setStatusMessage(
        'Logo, favicon, manifeste PWA et ressources Android adaptatives enregistrés dans le projet.'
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="font-display text-xl font-bold text-white">
            Studio d&apos;Identité Visuelle & Icônes Web / Android
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Générez automatiquement le logo, favicon.ico, favicon.svg, apple-touch-icon.png, manifest.webmanifest et les ressources mipmap Android.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleAiGenerateBrand}
            disabled={aiBusy || busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#182032] hover:bg-slate-800 border border-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <span>{aiBusy ? 'Création IA...' : 'Régénérer avec IA'}</span>
          </button>

          <button
            type="button"
            onClick={handleApplyAndSync}
            disabled={busy || aiBusy}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            <Check className="w-4 h-4" />
            <span>{busy ? 'Synchronisation...' : 'Appliquer au projet'}</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-950/50 border border-emerald-800/70 text-sm text-emerald-200">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="p-3.5 rounded-lg bg-rose-950/50 border border-rose-800/70 text-sm text-rose-200">
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Controls Column */}
        <div className="lg:col-span-7 bg-[#121827] border border-slate-800/80 rounded-xl p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Nom de l&apos;application</span>
              <input
                type="text"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                onBlur={handleColorsOrNameRefresh}
                className="w-full px-3 py-2 text-sm bg-[#0B0F19] border border-slate-800 rounded-lg text-white focus:outline-none focus:border-indigo-500"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Slogan / Tagline</span>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0B0F19] border border-slate-800 rounded-lg text-white focus:outline-none focus:border-indigo-500"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Couleur primaire</span>
              <div className="flex items-center gap-2 bg-[#0B0F19] border border-slate-800 rounded-lg px-2.5 py-1.5">
                <input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => {
                    setPrimaryColor(e.target.value);
                  }}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-300">{primaryColor}</span>
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Couleur secondaire</span>
              <div className="flex items-center gap-2 bg-[#0B0F19] border border-slate-800 rounded-lg px-2.5 py-1.5">
                <input
                  type="color"
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-300">{secondaryColor}</span>
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Arrière-plan</span>
              <div className="flex items-center gap-2 bg-[#0B0F19] border border-slate-800 rounded-lg px-2.5 py-1.5">
                <input
                  type="color"
                  value={backgroundColor}
                  onChange={(e) => setBackgroundColor(e.target.value)}
                  onBlur={handleColorsOrNameRefresh}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-300">{backgroundColor}</span>
              </div>
            </label>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-300">Style d&apos;icône vectorielle</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ICON_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => handleStyleRegenerate(style.id)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                    iconStyle === style.id && !customLogoDataUrl
                      ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200'
                      : 'bg-[#0B0F19] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {style.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0B0F19] hover:bg-slate-900 border border-slate-700 text-slate-200 rounded-lg cursor-pointer transition-colors">
              <ImagePlus className="w-4 h-4 text-indigo-400" />
              <span>Importer une image personnalisée</span>
              <input type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
            </label>

            <button
              type="button"
              onClick={handleColorsOrNameRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white bg-[#0B0F19] border border-slate-800 rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Mettre à jour le SVG</span>
            </button>
          </div>

          {/* Direct asset downloads */}
          <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Palette className="w-3.5 h-3.5 text-indigo-400" />
              <span>Téléchargement direct des icônes générées</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadAsset('svg')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-[#0B0F19] hover:bg-slate-900 border border-slate-800 rounded-lg text-slate-200"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                favicon.svg
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('ico')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-[#0B0F19] hover:bg-slate-900 border border-slate-800 rounded-lg text-slate-200"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                favicon.ico
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('apple')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-[#0B0F19] hover:bg-slate-900 border border-slate-800 rounded-lg text-slate-200"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                apple-touch-icon.png
              </button>
              <button
                type="button"
                onClick={() => downloadAsset('android512')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono bg-[#0B0F19] hover:bg-slate-900 border border-slate-800 rounded-lg text-slate-200"
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                ic_launcher_512.png
              </button>
            </div>
          </div>
        </div>

        {/* Live Web & Android Icon Previews */}
        <div className="lg:col-span-5 space-y-5">
          {/* Web Browser Tab Preview */}
          <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-5 space-y-3">
            <h3 className="text-xs font-semibold text-slate-300">Rendu Navigateur Web & PWA</h3>
            <div className="bg-[#0B0F19] border border-slate-800 rounded-lg p-3 space-y-3">
              <div className="flex items-center gap-2 bg-[#161E31] border border-slate-700/70 rounded-t-md px-3 py-1.5 max-w-[240px]">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-4 h-4 rounded-sm"
                />
                <span className="text-xs text-slate-200 truncate">{appName}</span>
              </div>
              <div className="flex items-center gap-4 pt-1">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-14 h-14 rounded-xl border border-slate-700/70"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{appName}</p>
                  <p className="text-xs text-slate-400 truncate">{tagline}</p>
                  <p className="text-[11px] font-mono text-slate-500 mt-1">
                    https://{project.slug}.assane.ai
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Android Adaptive Icon + Splash Preview */}
          <div className="bg-[#121827] border border-slate-800/80 rounded-xl p-5 space-y-4">
            <h3 className="text-xs font-semibold text-slate-300">
              Rendu Android Adaptive Icon & Splash Screen
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-[#0B0F19] border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center space-y-2">
                <BrandIconPreview
                  logoSvg={logoSvg}
                  customLogoDataUrl={customLogoDataUrl}
                  backgroundColor={backgroundColor}
                  sizeClass="w-16 h-16 rounded-full border border-slate-700"
                />
                <span className="text-xs font-medium text-slate-200 truncate max-w-full">
                  {appName}
                </span>
                <span className="text-[11px] text-slate-500 font-mono">ic_launcher_round</span>
              </div>

              <div
                style={{ backgroundColor }}
                className="border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center space-y-2 min-h-[140px]"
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
                <span className="text-[10px] text-slate-400 font-mono">splash.xml</span>
              </div>
            </div>
            <p className="text-xs font-mono text-slate-400 truncate">
              Package Android : {project.packageId}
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
