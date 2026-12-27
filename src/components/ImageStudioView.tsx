import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Download,
  ImagePlus,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { Project, WorkspaceView } from '../types.ts';
import { getAuthHeaders } from '../lib/firebase.ts';
import { MultimediaHubView } from './CapabilitiesHubViews.tsx';

interface AssaneImageProfile {
  id: string;
  label: string;
  description: string;
  supportsEditing: boolean;
  supportedResolutions: Array<'1K' | '2K' | '4K'>;
  supportedAspectRatios: string[];
  maxVariants: number;
  tier: 'paid';
  estimatedCostUsdPerImage: number;
  billingNotice: string;
  available: boolean;
}

interface ImageStudioAsset {
  id: string;
  projectId: string;
  fileName: string;
  workspacePath: string;
  prompt: string;
  category: string;
  style: string;
  profileId: string;
  profileLabel: string;
  mode: 'generate' | 'edit' | 'vector';
  mimeType: string;
  aspectRatio: string;
  resolution: string;
  bytesLength: number;
  estimatedCostUsd: number;
  dataUrl: string;
  createdAt: string;
}

interface ImageStudioViewProps {
  project: Project | null;
  onOpenWithPrompt: (prompt: string) => void;
  onNavigateView: (view: WorkspaceView) => void;
  onSaveFileToWorkspace?: (path: string, language: string, content: string) => Promise<void>;
}

const CATEGORIES = [
  { id: 'banner', label: 'Bannière / Héro' },
  { id: 'illustration', label: 'Illustration' },
  { id: 'background', label: 'Arrière-plan' },
  { id: 'poster', label: 'Affiche / Pub' },
  { id: 'product', label: 'Photo produit' },
  { id: 'logo', label: 'Concept logo' },
  { id: 'icon', label: 'Icône visuelle' },
  { id: 'freeform', label: 'Libre' },
];

const STYLES = [
  { id: 'photorealistic', label: 'Photoréaliste' },
  { id: 'minimalist', label: 'Minimaliste' },
  { id: 'flat', label: 'Flat éditorial' },
  { id: '3d_render', label: 'Rendu 3D' },
  { id: 'editorial', label: 'Éditorial' },
  { id: 'isometric', label: 'Isométrique' },
  { id: 'watercolor', label: 'Aquarelle' },
  { id: 'luxury', label: 'Luxe' },
  { id: 'tech', label: 'Tech moderne' },
];

const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];

export function ImageStudioView({
  project,
  onOpenWithPrompt,
  onNavigateView,
}: ImageStudioViewProps) {
  const [tab, setTab] = useState<'generate' | 'gallery' | 'hub'>('generate');
  const [profiles, setProfiles] = useState<AssaneImageProfile[]>([]);
  const [billingSummary, setBillingSummary] = useState('');
  const [configured, setConfigured] = useState(false);

  const [mode, setMode] = useState<'generate' | 'edit'>('generate');
  const [prompt, setPrompt] = useState('');
  const [profileId, setProfileId] = useState('assane-vision-fast');
  const [category, setCategory] = useState('banner');
  const [style, setStyle] = useState('photorealistic');
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [resolution, setResolution] = useState<'1K' | '2K' | '4K'>('1K');
  const [variants, setVariants] = useState(1);
  const [sourceImageDataUrl, setSourceImageDataUrl] = useState('');
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [saveToWorkspace, setSaveToWorkspace] = useState(true);

  const [busy, setBusy] = useState(false);
  const [gallery, setGallery] = useState<ImageStudioAsset[]>([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [lastResults, setLastResults] = useState<ImageStudioAsset[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(
    null
  );

  const projectId = project?.id || 'default';
  const activeProfile = profiles.find((p) => p.id === profileId) || profiles[0];
  const resMult = resolution === '4K' ? 2.5 : resolution === '2K' ? 1.5 : 1;
  const effectiveVariants = mode === 'edit' ? 1 : variants;
  const estTotal = activeProfile
    ? Number((activeProfile.estimatedCostUsdPerImage * resMult * effectiveVariants).toFixed(2))
    : 0;

  const loadStatus = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/media/status', { headers });
      if (!resp.ok) return;
      const data = await resp.json();
      setConfigured(Boolean(data.configured));
      setBillingSummary(String(data.billingSummary || ''));
      const list = Array.isArray(data.profiles) ? data.profiles : [];
      setProfiles(list);
      if (list.length > 0 && !list.some((p: AssaneImageProfile) => p.id === profileId)) {
        setProfileId(list[0].id);
      }
    } catch {
      // Ignore transient status fetch issue
    }
  }, [profileId]);

  const loadGallery = useCallback(async () => {
    setLoadingGallery(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/media/gallery/${encodeURIComponent(projectId)}`, { headers });
      if (!resp.ok) return;
      const data = await resp.json();
      setGallery(Array.isArray(data.assets) ? data.assets : []);
    } catch {
      // Ignore transient gallery fetch issue
    } finally {
      setLoadingGallery(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadStatus();
    void loadGallery();
  }, [loadStatus, loadGallery]);

  const handleUploadSource = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
      setFeedback({ kind: 'error', text: 'Formats acceptés : PNG, JPEG, WebP ou GIF.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSourceImageDataUrl(reader.result);
        setMode('edit');
        setFeedback({ kind: 'ok', text: `Image source chargée : ${file.name}` });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleGenerate = async () => {
    setFeedback(null);
    if (!prompt.trim()) {
      setFeedback({ kind: 'error', text: 'Décrivez le visuel à créer ou la modification souhaitée.' });
      return;
    }
    if (mode === 'edit' && !sourceImageDataUrl) {
      setFeedback({ kind: 'error', text: 'Importez ou sélectionnez une image source à modifier.' });
      return;
    }
    if (!confirmPaid) {
      setFeedback({
        kind: 'warn',
        text: `Cochez la confirmation de coût estimé (~${estTotal.toFixed(2)} $) avant de lancer la génération réelle.`,
      });
      return;
    }
    setBusy(true);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/media/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          prompt: prompt.trim(),
          mode,
          profileId,
          category,
          style,
          aspectRatio,
          resolution,
          variants: effectiveVariants,
          sourceImageDataUrl: mode === 'edit' ? sourceImageDataUrl : undefined,
          confirmPaidGeneration: true,
          saveToWorkspace,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setFeedback({
          kind: data.billingRequired || data.quotaExceeded ? 'warn' : 'error',
          text: data.error || 'Échec de la génération d’image. Aucune image n’a été simulée.',
        });
        return;
      }
      const created: ImageStudioAsset[] = Array.isArray(data.assets) ? data.assets : [];
      setLastResults(created);
      setGallery((prev) => [...created, ...prev.filter((g) => !created.some((c) => c.id === g.id))]);
      setFeedback({
        kind: 'ok',
        text: `${created.length} image(s) réelle(s) créée(s) via ${data.profileUsed}${saveToWorkspace && project ? ' et enregistrée(s) dans public/assets/images/.' : '.'}`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erreur réseau lors de la génération.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch(
        `/api/media/${encodeURIComponent(projectId)}/${encodeURIComponent(assetId)}`,
        { method: 'DELETE', headers }
      );
      if (resp.ok) {
        setGallery((prev) => prev.filter((a) => a.id !== assetId));
        setLastResults((prev) => prev.filter((a) => a.id !== assetId));
      }
    } catch {
      // Keep UI state
    }
  };

  const downloadDataUrl = (dataUrl: string, fileName: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            ASSANE Vision · Studio Images &amp; Médias
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Générez et modifiez de véritables visuels raster pour vos sites web, ou passez au Studio Identité pour vos logos vectoriels SVG/ICO.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateView('branding')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 rounded-full"
          >
            <Palette className="w-3.5 h-3.5 text-indigo-600" />
            <span>Logos &amp; Favicons (SVG/ICO)</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'generate' as const, label: 'Générateur & Édition IA' },
          { id: 'gallery' as const, label: `Galerie (${gallery.length})` },
          { id: 'hub' as const, label: 'Raccourcis Multimédia' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 text-xs font-semibold rounded-full border transition-colors ${
              tab === t.id
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'hub' && <MultimediaHubView onOpenWithPrompt={onOpenWithPrompt} />}

      {tab === 'generate' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Controls */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMode('generate')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border ${
                  mode === 'generate'
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Créer une image</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border ${
                  mode === 'edit'
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Modifier une image</span>
              </button>
            </div>

            {mode === 'edit' && (
              <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {sourceImageDataUrl ? (
                    <img
                      src={sourceImageDataUrl}
                      alt="Source"
                      className="w-16 h-16 rounded-lg object-cover border border-slate-200"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-white border border-slate-200 flex items-center justify-center">
                      <ImagePlus className="w-5 h-5 text-slate-400" />
                    </div>
                  )}
                  <div className="text-xs text-slate-600">
                    {sourceImageDataUrl
                      ? 'Image source prête pour modification.'
                      : 'Importez une image (PNG, JPEG, WebP) ou choisissez-en une dans la Galerie.'}
                  </div>
                </div>
                <label className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                  <span>Choisir un fichier</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleUploadSource} className="hidden" />
                </label>
              </div>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-800">
                {mode === 'edit' ? 'Instructions de modification' : 'Description du visuel'}
              </span>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  mode === 'edit'
                    ? 'Ex : Remplacer l’arrière-plan par un studio lumineux minimaliste blanc et ajouter une ombre douce...'
                    : 'Ex : Bannière héro moderne pour boutique e-commerce de sneakers haut de gamme, éclairage studio doux, arrière-plan crème minimaliste...'
                }
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:border-indigo-400 focus:bg-white resize-y"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Profil ASSANE Vision</span>
                <select
                  value={profileId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setProfileId(nextId);
                    const nextProf = profiles.find((p) => p.id === nextId);
                    if (nextProf && !nextProf.supportedResolutions.includes(resolution)) {
                      setResolution('1K');
                    }
                    if (nextProf && variants > nextProf.maxVariants) {
                      setVariants(nextProf.maxVariants);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} (~{p.estimatedCostUsdPerImage.toFixed(2)} $/img)
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Type de visuel</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Style artistique</span>
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                >
                  {STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Format / Ratio</span>
                <select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                >
                  {RATIOS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>

              {activeProfile && activeProfile.supportedResolutions.length > 1 && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700">Résolution</span>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as '1K' | '2K' | '4K')}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                  >
                    {activeProfile.supportedResolutions.map((res) => (
                      <option key={res} value={res}>
                        {res}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {mode === 'generate' && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700">Nombre de variantes</span>
                  <select
                    value={variants}
                    onChange={(e) => setVariants(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-900"
                  >
                    {Array.from({ length: activeProfile?.maxVariants || 4 }, (_, i) => i + 1).map(
                      (n) => (
                        <option key={n} value={n}>
                          {n} image{n > 1 ? 's' : ''}
                        </option>
                      )
                    )}
                  </select>
                </label>
              )}
            </div>

            {/* Honest Cost & Billing Warning */}
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Information facturation &amp; quotas · Coût estimé : ~{estTotal.toFixed(2)} $
                  </p>
                  <p className="text-[11px] leading-relaxed text-amber-800">
                    {activeProfile?.billingNotice || billingSummary} Aucune image n’est simulée en cas de quota atteint ou de clé non facturable.
                  </p>
                </div>
              </div>
              <label className="flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={confirmPaid}
                  onChange={(e) => setConfirmPaid(e.target.checked)}
                />
                <span>Je confirme vouloir lancer cette génération payante sur le moteur ASSANE Vision.</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToWorkspace}
                  onChange={(e) => setSaveToWorkspace(e.target.checked)}
                />
                <span>Enregistrer dans <code className="font-mono text-[11px]">public/assets/images/</code></span>
              </label>

              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={busy || !configured}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-full disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>{busy ? 'Génération en cours...' : mode === 'edit' ? 'Modifier l’image' : 'Générer l’image'}</span>
              </button>
            </div>

            {feedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs ${
                  feedback.kind === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : feedback.kind === 'warn'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </div>

          {/* Preview Column */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Aperçu des résultats
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                {configured ? 'ASSANE Vision prêt' : 'Moteur absent'}
              </span>
            </div>

            {lastResults.length === 0 ? (
              <div className="aspect-square rounded-xl border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center p-6 text-center space-y-2">
                <ImagePlus className="w-8 h-8 text-slate-300" />
                <p className="text-xs text-slate-500">
                  Vos visuels réellement générés apparaîtront ici avec leur chemin d’intégration workspace.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {lastResults.map((asset) => (
                  <div key={asset.id} className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                    <img
                      src={asset.dataUrl}
                      alt={asset.prompt}
                      className="w-full max-h-[320px] object-contain bg-white"
                    />
                    <div className="p-3 space-y-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2 text-slate-700 font-medium">
                        <span className="truncate">{asset.profileLabel}</span>
                        <span className="font-mono text-slate-500 shrink-0">
                          {asset.aspectRatio} · {asset.resolution}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 truncate">
                        {asset.workspacePath}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => downloadDataUrl(asset.dataUrl, asset.fileName)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-100"
                        >
                          <Download className="w-3 h-3" />
                          <span>Télécharger</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSourceImageDataUrl(asset.dataUrl);
                            setMode('edit');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-indigo-700 hover:bg-indigo-50"
                        >
                          <Wand2 className="w-3 h-3" />
                          <span>Retoucher</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'gallery' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-600">
              Ressources enregistrées pour le projet{' '}
              <span className="font-semibold text-slate-900">{project?.name || 'global'}</span>.
            </p>
            <button
              type="button"
              onClick={() => void loadGallery()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingGallery ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>

          {gallery.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-200 rounded-2xl p-10 text-center space-y-2">
              <Save className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">Galerie vide</p>
              <p className="text-xs text-slate-500">
                Les images créées ou modifiées via ASSANE Vision s’affichent ici et peuvent être réutilisées.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {gallery.map((asset) => (
                <div
                  key={asset.id}
                  className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col"
                >
                  <img
                    src={asset.dataUrl}
                    alt={asset.prompt}
                    className="w-full h-48 object-cover bg-slate-50 border-b border-slate-100"
                  />
                  <div className="p-4 space-y-2 flex-1 flex flex-col justify-between text-xs">
                    <div className="space-y-1">
                      <p className="text-slate-800 line-clamp-2 font-medium">{asset.prompt}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {asset.profileLabel} · ~{asset.estimatedCostUsd.toFixed(2)} $
                      </p>
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        {asset.workspacePath}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => downloadDataUrl(asset.dataUrl, asset.fileName)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100"
                      >
                        <Download className="w-3 h-3" />
                        <span>Télécharger</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceImageDataUrl(asset.dataUrl);
                          setMode('edit');
                          setTab('generate');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-lg"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAsset(asset.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-white border border-rose-200 text-rose-700 rounded-lg hover:bg-rose-50 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
