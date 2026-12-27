/**
 * ASSANE AI — Multi-Adapter Visual & Image Generation Studio
 *
 * Capabilities:
 *  - Real AI image generation & editing via server-side @google/genai Interactions API
 *    (internal model IDs are strictly mapped to ASSANE Vision profiles so third-party
 *    vendor names NEVER leak to the client UI).
 *  - Real deterministic vector brand engine (SVG + ICO + light/dark variants) with zero API cost.
 *  - Honest billing/quota reporting: NEVER fakes or simulates a generated image on error.
 *  - Persistent per-user/project gallery & operation log under /tmp/assane-media.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { buildDefaultLogoSvg } from './branding.ts';

type IconStyle = 'geometric' | 'monogram' | 'emblem' | 'minimal';

const MEDIA_ROOT = path.resolve('/tmp', 'assane-media');
const MAX_PROMPT_LENGTH = 2000;
const MAX_SOURCE_IMAGE_BYTES = 6 * 1024 * 1024;

export type AssaneImageProfileId =
  | 'assane-vision-fast'
  | 'assane-vision-pro'
  | 'assane-vision-hd'
  | 'assane-vision-studio';

export type ImageAssetCategory =
  | 'banner'
  | 'illustration'
  | 'background'
  | 'poster'
  | 'product'
  | 'logo'
  | 'icon'
  | 'freeform';

export type ImageStylePreset =
  | 'photorealistic'
  | 'minimalist'
  | 'flat'
  | '3d_render'
  | 'editorial'
  | 'isometric'
  | 'watercolor'
  | 'luxury'
  | 'tech';

export type ImageAspectRatio =
  | '1:1'
  | '16:9'
  | '9:16'
  | '4:3'
  | '3:4'
  | '3:2'
  | '2:3'
  | '21:9';

export type ImageResolution = '1K' | '2K' | '4K';

export interface AssaneImageProfile {
  id: AssaneImageProfileId;
  label: string;
  description: string;
  supportsEditing: boolean;
  supportedResolutions: ImageResolution[];
  supportedAspectRatios: ImageAspectRatio[];
  maxVariants: number;
  tier: 'paid';
  estimatedCostUsdPerImage: number;
  billingNotice: string;
  available: boolean;
}

interface InternalModelSpec extends Omit<AssaneImageProfile, 'available'> {
  internalModel: string;
}

const IMAGE_PROFILES_INTERNAL: readonly InternalModelSpec[] = [
  {
    id: 'assane-vision-fast',
    label: 'ASSANE Vision Fast',
    description: 'Rapide et polyvalent pour bannières, produits, illustrations et éditions.',
    internalModel: 'gemini-3.1-flash-lite-image',
    supportsEditing: true,
    supportedResolutions: ['1K'],
    supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
    maxVariants: 4,
    tier: 'paid',
    estimatedCostUsdPerImage: 0.02,
    billingNotice:
      'Génération raster réelle soumise à facturation et quotas du compte moteur serveur (~0,02 $ / image estimé, variable selon le tarif officiel en vigueur).',
  },
  {
    id: 'assane-vision-pro',
    label: 'ASSANE Vision Pro',
    description: 'Équilibre netteté/détails pour visuels marketing, affiches et scènes produit.',
    internalModel: 'gemini-3.1-flash-image',
    supportsEditing: true,
    supportedResolutions: ['1K'],
    supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
    maxVariants: 4,
    tier: 'paid',
    estimatedCostUsdPerImage: 0.04,
    billingNotice:
      'Génération raster haute fidélité soumise à facturation et quotas (~0,04 $ / image estimé, variable selon le tarif officiel en vigueur).',
  },
  {
    id: 'assane-vision-hd',
    label: 'ASSANE Vision HD (1K–4K)',
    description: 'Haute résolution jusqu’à 4K pour visuels héro, impression et édition avancée.',
    internalModel: 'gemini-nano-banana-3',
    supportsEditing: true,
    supportedResolutions: ['1K', '2K', '4K'],
    supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
    maxVariants: 4,
    tier: 'paid',
    estimatedCostUsdPerImage: 0.08,
    billingNotice:
      'Génération HD/4K soumise à facturation (~0,08 $ / image 1K, davantage en 2K/4K selon le tarif officiel en vigueur).',
  },
  {
    id: 'assane-vision-studio',
    label: 'ASSANE Vision Studio',
    description: 'Rendu éditorial premium pour campagnes visuelles, logos artistiques et direction créative.',
    internalModel: 'gemini-3-pro-image',
    supportsEditing: true,
    supportedResolutions: ['1K', '2K', '4K'],
    supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
    maxVariants: 2,
    tier: 'paid',
    estimatedCostUsdPerImage: 0.12,
    billingNotice:
      'Profil Studio premium soumis à facturation (~0,12 $ / image estimé selon résolution et tarif officiel en vigueur).',
  },
];

const STYLE_PROMPTS: Record<ImageStylePreset, string> = {
  photorealistic: 'photorealistic photography, crisp natural lighting, high dynamic range, editorial lens depth',
  minimalist: 'clean minimalist composition, generous negative space, restrained refined palette, sharp shapes',
  flat: 'modern flat vector-inspired editorial illustration, clean color blocking, crisp geometry',
  '3d_render': 'polished 3D studio render, soft global illumination, subtle ambient occlusion, tactile materials',
  editorial: 'high-end magazine editorial visual, balanced art direction, subtle film grain, cohesive color grading',
  isometric: 'precision isometric illustration, clean architectural perspective, harmonious studio lighting',
  watercolor: 'expressive fine-art watercolor wash on textured paper, delicate pigments, organic edges',
  luxury: 'luxury commercial photography, moody sculpted lighting, premium metallic and matte textures',
  tech: 'sleek contemporary technology aesthetic, crisp surfaces, subtle luminous accents, sharp focus',
};

const CATEGORY_HINTS: Record<ImageAssetCategory, string> = {
  banner: 'wide web hero banner composition with balanced focal point and clean space for headline overlay',
  illustration: 'custom cohesive digital illustration suitable for modern web and SaaS interfaces',
  background: 'seamless ambient visual background without distracting text or clutter',
  poster: 'striking promotional poster layout with strong focal hierarchy, no illegible gibberish text',
  product: 'clean studio product photography on tasteful pedestal or neutral backdrop, commercial sharpness',
  logo: 'clean centered brand mark symbol on solid background, iconic silhouette, no cluttered text',
  icon: 'simple centered square app icon motif with clear recognizable shape and generous padding',
  freeform: 'high-craft visual faithful to every detail of the prompt',
};

export interface ImageStudioAsset {
  id: string;
  projectId: string;
  fileName: string;
  workspacePath: string;
  prompt: string;
  category: ImageAssetCategory;
  style: ImageStylePreset;
  profileId: AssaneImageProfileId | 'assane-vector';
  profileLabel: string;
  mode: 'generate' | 'edit' | 'vector';
  mimeType: string;
  aspectRatio: ImageAspectRatio;
  resolution: ImageResolution | 'vector';
  width?: number;
  height?: number;
  bytesLength: number;
  estimatedCostUsd: number;
  dataUrl: string;
  createdAt: string;
}

export interface ImageStudioResult {
  ok: boolean;
  assets: ImageStudioAsset[];
  profileUsed: string;
  estimatedTotalCostUsd: number;
  billingRequired?: boolean;
  quotaExceeded?: boolean;
  error?: string;
  note?: string;
}

export interface BrandVectorPackOptions {
  appName: string;
  tagline?: string;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  iconStyle: IconStyle;
  variant?: 'dark' | 'light';
  selectedFiles: string[];
  logoSvgOverride?: string;
}

function getEngineApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || '';
}

function getAiClient(): GoogleGenAI {
  const apiKey = getEngineApiKey();
  if (!apiKey) {
    throw new Error('Moteur ASSANE Vision non configuré côté serveur.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function sanitizeSegment(raw: string, fallback = 'default'): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || fallback;
}

function getProjectMediaDir(uid: string, projectId: string): string {
  const safeUid = sanitizeSegment(uid, 'user');
  const safePid = sanitizeSegment(projectId, 'project');
  const full = path.resolve(MEDIA_ROOT, safeUid, safePid);
  if (!full.startsWith(MEDIA_ROOT + path.sep)) {
    throw new Error('Chemin média non autorisé.');
  }
  fs.mkdirSync(full, { recursive: true, mode: 0o700 });
  return full;
}

function getManifestPath(uid: string, projectId: string): string {
  return path.join(getProjectMediaDir(uid, projectId), 'manifest.json');
}

function appendMediaLog(
  uid: string,
  projectId: string,
  entry: {
    action: string;
    profileId: string;
    mode: string;
    ok: boolean;
    assetsCount: number;
    estimatedCostUsd: number;
    error?: string;
  }
): void {
  try {
    const logPath = path.join(getProjectMediaDir(uid, projectId), 'operations.jsonl');
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      ...entry,
      ...(entry.error ? { error: entry.error.slice(0, 240) } : {}),
    });
    fs.appendFileSync(logPath, line + '\n', { encoding: 'utf-8', mode: 0o600 });
  } catch {
    // Non-blocking audit log
  }
}

export function getImageStudioStatus(): {
  configured: boolean;
  vectorEngineAvailable: boolean;
  profiles: AssaneImageProfile[];
  styles: ImageStylePreset[];
  categories: ImageAssetCategory[];
  aspectRatios: ImageAspectRatio[];
  billingSummary: string;
} {
  const available = Boolean(getEngineApiKey());
  return {
    configured: available,
    vectorEngineAvailable: true,
    profiles: IMAGE_PROFILES_INTERNAL.map(({ internalModel: _omit, ...pub }) => ({
      ...pub,
      available,
    })),
    styles: Object.keys(STYLE_PROMPTS) as ImageStylePreset[],
    categories: Object.keys(CATEGORY_HINTS) as ImageAssetCategory[],
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'],
    billingSummary:
      'Le moteur vectoriel SVG/ICO est immédiat et gratuit. La génération et la modification d’images raster réelles (ASSANE Vision) nécessitent un compte API facturable avec quotas actifs.',
  };
}

function normalizeErrorForUi(err: unknown): {
  message: string;
  billingRequired: boolean;
  quotaExceeded: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err);
  // Strip any vendor names from upstream error messages before showing them in ASSANE UI
  const scrubbed = raw
    .replace(/google\s+gemini|gemini|generativelanguage\.googleapis\.com|nano\s*banana/gi, 'ASSANE Vision')
    .replace(/z\.ai|glm/gi, 'ASSANE Flash')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[SECRET_MASQUÉ]');

  const lower = raw.toLowerCase();
  const billingRequired =
    /billing|paid|402|permission_denied|403|free tier|not available on free/i.test(lower);
  const quotaExceeded = /resource_exhausted|429|quota|rate limit/i.test(lower);

  if (quotaExceeded) {
    return {
      message:
        'Quota ASSANE Vision atteint ou facturation requise pour ce modèle d’image. Aucune image n’a été générée ni simulée.',
      billingRequired: true,
      quotaExceeded: true,
    };
  }
  if (billingRequired) {
    return {
      message:
        'Accès ASSANE Vision refusé : vérifiez que la clé moteur serveur dispose de la facturation et des droits de génération d’images. Aucune image simulée.',
      billingRequired: true,
      quotaExceeded: false,
    };
  }
  return {
    message: scrubbed.slice(0, 360) || 'Erreur lors de la génération d’image.',
    billingRequired: false,
    quotaExceeded: false,
  };
}

function readManifestRaw(uid: string, projectId: string): Array<Omit<ImageStudioAsset, 'dataUrl'>> {
  try {
    const manifestPath = getManifestPath(uid, projectId);
    if (!fs.existsSync(manifestPath)) return [];
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeManifestRaw(
  uid: string,
  projectId: string,
  items: Array<Omit<ImageStudioAsset, 'dataUrl'>>
): void {
  const manifestPath = getManifestPath(uid, projectId);
  fs.writeFileSync(manifestPath, JSON.stringify(items.slice(0, 80), null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function saveAssetBinary(
  uid: string,
  projectId: string,
  meta: Omit<ImageStudioAsset, 'dataUrl'>,
  buffer: Buffer
): ImageStudioAsset {
  const dir = getProjectMediaDir(uid, projectId);
  const safeName = path.basename(meta.fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fullPath = path.resolve(dir, safeName);
  if (!fullPath.startsWith(dir + path.sep)) {
    throw new Error('Nom de fichier média invalide.');
  }
  fs.writeFileSync(fullPath, buffer, { mode: 0o600 });

  const existing = readManifestRaw(uid, projectId).filter((a) => a.id !== meta.id);
  writeManifestRaw(uid, projectId, [{ ...meta, fileName: safeName }, ...existing]);

  return {
    ...meta,
    fileName: safeName,
    dataUrl: `data:${meta.mimeType};base64,${buffer.toString('base64')}`,
  };
}

export function listProjectMediaAssets(uid: string, projectId: string): ImageStudioAsset[] {
  const dir = getProjectMediaDir(uid, projectId);
  const items = readManifestRaw(uid, projectId);
  const result: ImageStudioAsset[] = [];
  for (const item of items) {
    const safeName = path.basename(item.fileName);
    const fullPath = path.resolve(dir, safeName);
    if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) continue;
    try {
      const buf = fs.readFileSync(fullPath);
      result.push({
        ...item,
        dataUrl: `data:${item.mimeType};base64,${buf.toString('base64')}`,
      });
    } catch {
      // Skip unreadable entries
    }
  }
  return result;
}

export function deleteProjectMediaAsset(
  uid: string,
  projectId: string,
  assetId: string
): boolean {
  const dir = getProjectMediaDir(uid, projectId);
  const items = readManifestRaw(uid, projectId);
  const target = items.find((i) => i.id === assetId);
  if (!target) return false;
  const fullPath = path.resolve(dir, path.basename(target.fileName));
  if (fullPath.startsWith(dir + path.sep) && fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
  writeManifestRaw(
    uid,
    projectId,
    items.filter((i) => i.id !== assetId)
  );
  return true;
}

function parseDataUrlOrBase64(input: string): { mimeType: string; base64: string } {
  const trimmed = String(input || '').trim();
  const match = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (match) {
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const base64 = match[2].replace(/\s+/g, '');
    return { mimeType, base64 };
  }
  throw new Error('Format image source invalide. Formats acceptés : PNG, JPEG, WebP, GIF.');
}

function extForMime(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/svg+xml') return 'svg';
  if (mimeType === 'image/x-icon') return 'ico';
  return 'png';
}

function slugifyFile(raw: string): string {
  return (
    raw
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'visual'
  );
}

export async function generateOrEditImagesWithAssaneVision(params: {
  uid: string;
  projectId: string;
  prompt: string;
  mode?: 'generate' | 'edit';
  profileId?: AssaneImageProfileId;
  category?: ImageAssetCategory;
  style?: ImageStylePreset;
  aspectRatio?: ImageAspectRatio;
  resolution?: ImageResolution;
  variants?: number;
  sourceImageDataUrl?: string;
  confirmPaidGeneration?: boolean;
}): Promise<ImageStudioResult> {
  const prompt = String(params.prompt || '').trim();
  if (!prompt) {
    return {
      ok: false,
      assets: [],
      profileUsed: 'ASSANE Vision',
      estimatedTotalCostUsd: 0,
      error: 'Veuillez saisir une description visuelle.',
    };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      ok: false,
      assets: [],
      profileUsed: 'ASSANE Vision',
      estimatedTotalCostUsd: 0,
      error: `Description trop longue (max ${MAX_PROMPT_LENGTH} caractères).`,
    };
  }

  const profile =
    IMAGE_PROFILES_INTERNAL.find((p) => p.id === params.profileId) || IMAGE_PROFILES_INTERNAL[0];
  const mode: 'generate' | 'edit' = params.mode === 'edit' ? 'edit' : 'generate';
  const category: ImageAssetCategory =
    params.category && params.category in CATEGORY_HINTS ? params.category : 'freeform';
  const style: ImageStylePreset =
    params.style && params.style in STYLE_PROMPTS ? params.style : 'photorealistic';
  const aspectRatio: ImageAspectRatio = profile.supportedAspectRatios.includes(
    params.aspectRatio as ImageAspectRatio
  )
    ? (params.aspectRatio as ImageAspectRatio)
    : '1:1';
  const resolution: ImageResolution = profile.supportedResolutions.includes(
    params.resolution as ImageResolution
  )
    ? (params.resolution as ImageResolution)
    : '1K';
  const variants = Math.max(
    1,
    Math.min(profile.maxVariants, mode === 'edit' ? 1 : Math.round(params.variants || 1))
  );
  const resMultiplier = resolution === '4K' ? 2.5 : resolution === '2K' ? 1.5 : 1;
  const perImageCost = Number((profile.estimatedCostUsdPerImage * resMultiplier).toFixed(3));
  const estimatedTotalCostUsd = Number((perImageCost * variants).toFixed(3));

  if (!params.confirmPaidGeneration) {
    return {
      ok: false,
      assets: [],
      profileUsed: profile.label,
      estimatedTotalCostUsd,
      billingRequired: true,
      error: `Confirmation requise avant facturation estimée (~${estimatedTotalCostUsd.toFixed(2)} $ pour ${variants} image(s)).`,
    };
  }

  if (!getEngineApiKey()) {
    return {
      ok: false,
      assets: [],
      profileUsed: profile.label,
      estimatedTotalCostUsd: 0,
      error: 'Moteur ASSANE Vision non configuré côté serveur.',
    };
  }

  let sourceParsed: { mimeType: string; base64: string } | null = null;
  if (mode === 'edit') {
    if (!params.sourceImageDataUrl) {
      return {
        ok: false,
        assets: [],
        profileUsed: profile.label,
        estimatedTotalCostUsd: 0,
        error: 'Veuillez importer ou sélectionner une image source à modifier.',
      };
    }
    try {
      sourceParsed = parseDataUrlOrBase64(params.sourceImageDataUrl);
      const byteLen = Buffer.byteLength(sourceParsed.base64, 'base64');
      if (byteLen > MAX_SOURCE_IMAGE_BYTES) {
        return {
          ok: false,
          assets: [],
          profileUsed: profile.label,
          estimatedTotalCostUsd: 0,
          error: 'Image source trop lourde (maximum 6 Mo).',
        };
      }
    } catch (err) {
      return {
        ok: false,
        assets: [],
        profileUsed: profile.label,
        estimatedTotalCostUsd: 0,
        error: err instanceof Error ? err.message : 'Image source invalide.',
      };
    }
  }

  const enrichedPrompt =
    mode === 'edit'
      ? `${prompt}. Maintain high visual coherence and clean quality (${STYLE_PROMPTS[style]}).`
      : `${prompt}. Purpose: ${CATEGORY_HINTS[category]}. Style: ${STYLE_PROMPTS[style]}.`;

  const ai = getAiClient();
  const createdAssets: ImageStudioAsset[] = [];

  try {
    for (let i = 0; i < variants; i += 1) {
      const responseFormat: Record<string, unknown> = {
        type: 'image',
        aspect_ratio: aspectRatio,
      };
      if (profile.supportedResolutions.length > 1) {
        responseFormat.image_size = resolution;
      }

      const input =
        mode === 'edit' && sourceParsed
          ? [
              {
                type: 'image' as const,
                mime_type: sourceParsed.mimeType,
                data: sourceParsed.base64,
              },
              {
                type: 'text' as const,
                text: enrichedPrompt,
              },
            ]
          : enrichedPrompt;

      const interaction = await ai.interactions.create({
        model: profile.internalModel,
        input,
        response_format: responseFormat as {
          type: 'image';
          aspect_ratio?: string;
          image_size?: string;
        },
        store: false,
      });

      const img = interaction.output_image;
      if (!img?.data) {
        throw new Error(
          `Le moteur ${profile.label} n’a retourné aucune image (statut : ${interaction.status || 'inconnu'}).`
        );
      }

      const mimeType = img.mime_type || 'image/png';
      const buf = Buffer.from(img.data, 'base64');
      if (buf.byteLength === 0) {
        throw new Error('Image retournée vide par le moteur ASSANE Vision.');
      }

      const id = `img_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const ext = extForMime(mimeType);
      const baseSlug = slugifyFile(prompt.split(/\s+/).slice(0, 4).join(' '));
      const fileName = `${baseSlug}_${i + 1}_${id.slice(-6)}.${ext}`;

      const saved = saveAssetBinary(
        params.uid,
        params.projectId,
        {
          id,
          projectId: params.projectId,
          fileName,
          workspacePath: `public/assets/images/${fileName}`,
          prompt,
          category,
          style,
          profileId: profile.id,
          profileLabel: profile.label,
          mode,
          mimeType,
          aspectRatio,
          resolution,
          bytesLength: buf.byteLength,
          estimatedCostUsd: perImageCost,
          createdAt: new Date().toISOString(),
        },
        buf
      );
      createdAssets.push(saved);
    }

    appendMediaLog(params.uid, params.projectId, {
      action: mode,
      profileId: profile.id,
      mode,
      ok: true,
      assetsCount: createdAssets.length,
      estimatedCostUsd: estimatedTotalCostUsd,
    });

    return {
      ok: true,
      assets: createdAssets,
      profileUsed: profile.label,
      estimatedTotalCostUsd,
      note: `${createdAssets.length} image(s) réelle(s) générée(s) via ${profile.label}.`,
    };
  } catch (err) {
    const normalized = normalizeErrorForUi(err);
    appendMediaLog(params.uid, params.projectId, {
      action: mode,
      profileId: profile.id,
      mode,
      ok: false,
      assetsCount: createdAssets.length,
      estimatedCostUsd: Number((perImageCost * createdAssets.length).toFixed(3)),
      error: normalized.message,
    });
    return {
      ok: false,
      assets: createdAssets,
      profileUsed: profile.label,
      estimatedTotalCostUsd: Number((perImageCost * createdAssets.length).toFixed(3)),
      billingRequired: normalized.billingRequired,
      quotaExceeded: normalized.quotaExceeded,
      error: normalized.message,
    };
  }
}

/**
 * Generates deterministic, crisp SVG vector branding files (zero API cost).
 * Distinct from raster AI image generation.
 */
export function buildSelectiveVectorBrandFiles(options: BrandVectorPackOptions): {
  logoSvg: string;
  logoLightSvg: string;
  logoDarkSvg: string;
  files: Array<{ path: string; language: string; content: string }>;
  note: string;
} {
  const safeName = options.appName.trim() || 'ASSANE App';
  const safePrimary = /^#[0-9a-fA-F]{6}$/.test(options.primaryColor) ? options.primaryColor : '#4F46E5';
  const safeSecondary = /^#[0-9a-fA-F]{6}$/.test(options.secondaryColor) ? options.secondaryColor : '#0EA5E9';
  const safeBg = /^#[0-9a-fA-F]{6}$/.test(options.backgroundColor) ? options.backgroundColor : '#0B0F19';
  const safeStyle: IconStyle = ['geometric', 'monogram', 'emblem', 'minimal'].includes(options.iconStyle)
    ? options.iconStyle
    : 'geometric';

  const logoDarkSvg =
    options.logoSvgOverride && options.logoSvgOverride.includes('<svg')
      ? options.logoSvgOverride
      : buildDefaultLogoSvg(safeName, safePrimary, safeSecondary, safeBg, safeStyle);
  const logoLightSvg = buildDefaultLogoSvg(safeName, safePrimary, safeSecondary, '#FFFFFF', safeStyle);
  const logoSvg = options.variant === 'light' ? logoLightSvg : logoDarkSvg;

  const selected = new Set(options.selectedFiles.map((s) => s.toLowerCase()));
  const files: Array<{ path: string; language: string; content: string }> = [];

  if (selected.has('logo.svg')) {
    files.push({ path: 'public/logo.svg', language: 'xml', content: logoSvg });
  }
  if (selected.has('favicon.svg')) {
    files.push({ path: 'public/favicon.svg', language: 'xml', content: logoSvg });
  }
  if (selected.has('manifest.webmanifest')) {
    const manifestIcons: Array<{ src: string; sizes: string; type: string }> = [];
    if (selected.has('icon-192.png')) {
      manifestIcons.push({ src: '/icon-192.png', sizes: '192x192', type: 'image/png' });
    }
    if (selected.has('icon-512.png')) {
      manifestIcons.push({ src: '/icon-512.png', sizes: '512x512', type: 'image/png' });
    }
    if (manifestIcons.length === 0) {
      manifestIcons.push({ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' });
    }
    files.push({
      path: 'public/manifest.webmanifest',
      language: 'json',
      content: JSON.stringify(
        {
          name: safeName,
          short_name: safeName.slice(0, 14),
          description: (options.tagline || '').slice(0, 140),
          start_url: '/',
          display: 'standalone',
          theme_color: safePrimary,
          background_color: options.variant === 'light' ? '#FFFFFF' : safeBg,
          icons: manifestIcons,
        },
        null,
        2
      ),
    });
  }

  return {
    logoSvg,
    logoLightSvg,
    logoDarkSvg,
    files,
    note: 'Moteur vectoriel SVG ASSANE (instantané, gratuit). Distinct de la génération raster ASSANE Vision.',
  };
}
