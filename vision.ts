/**
 * ASSANE Vision — permet à l'agent de VOIR des images (captures Playwright,
 * images envoyées par l'utilisateur) grâce à des modèles multimodaux gratuits.
 *
 * Ordre d'essai :
 *   1. Gemini (offre gratuite) : gemini-4-hydrogen puis gemini-3.5-flash-lite
 *   2. Z.ai : glm-4.6v-flash (modèle de vision gratuit)
 */
import { GoogleGenAI } from '@google/genai';

const GEMINI_VISION_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
const ZAI_VISION_MODELS = ['glm-4.6v-flash'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export interface VisionResult {
  ok: boolean;
  description: string;
  engine: string;
  error?: string;
}

export function guessImageMime(fileName: string, buffer?: Buffer): string {
  const lower = fileName.toLowerCase();
  if (buffer && buffer.length > 4) {
    if (buffer[0] === 0x89 && buffer[1] === 0x50) return 'image/png';
    if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'image/jpeg';
    if (buffer[0] === 0x47 && buffer[1] === 0x49) return 'image/gif';
    if (buffer.slice(0, 4).toString() === 'RIFF') return 'image/webp';
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/png';
}

function firstGeminiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw) return null;
  return raw.split(',').map((k) => k.trim()).filter(Boolean)[0] || null;
}

export async function analyzeImageWithVision(params: {
  buffer: Buffer;
  mimeType?: string;
  question?: string;
  signal?: AbortSignal;
}): Promise<VisionResult> {
  const { buffer } = params;
  if (!buffer || buffer.length === 0) {
    return { ok: false, description: '', engine: 'none', error: 'Image vide.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, description: '', engine: 'none', error: 'Image trop lourde (max 8 Mo).' };
  }
  const mimeType = params.mimeType || guessImageMime('image.png', buffer);
  const question =
    params.question?.trim() ||
    "Décris précisément cette image en français : contenu, textes visibles, mise en page, couleurs, et tout problème visuel (éléments cassés, texte illisible, chevauchements, page blanche, erreurs affichées).";
  const base64 = buffer.toString('base64');
  const errors: string[] = [];

  // 1. Gemini
  const geminiKey = firstGeminiKey();
  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    for (const model of GEMINI_VISION_MODELS) {
      if (params.signal?.aborted) break;
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [{ inlineData: { mimeType, data: base64 } }, { text: question }],
            },
          ],
          config: { maxOutputTokens: 2048, temperature: 0.2, abortSignal: AbortSignal.timeout(60_000) },
        });
        const text = (response.text || '').trim();
        if (text) return { ok: true, description: text, engine: 'ASSANE Vision (Core)' };
        errors.push(`${model}: réponse vide`);
      } catch (err) {
        errors.push(`${model}: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
      }
    }
  }

  // 2. Z.ai vision gratuite
  const zaiKey = process.env.ZAI_API_KEY?.trim();
  if (zaiKey) {
    for (const model of ZAI_VISION_MODELS) {
      if (params.signal?.aborted) break;
      try {
        const response = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${zaiKey}` },
          body: JSON.stringify({
            model,
            max_tokens: 2048,
            temperature: 0.2,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
                  { type: 'text', text: question },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) {
          errors.push(`${model}: HTTP ${response.status} ${(await response.text()).slice(0, 160)}`);
          continue;
        }
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { ok: true, description: text, engine: 'ASSANE Vision (Flash)' };
        errors.push(`${model}: réponse vide`);
      } catch (err) {
        errors.push(`${model}: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}`);
      }
    }
  }

  return {
    ok: false,
    description: '',
    engine: 'none',
    error: errors.length
      ? `Analyse visuelle impossible : ${errors.join(' | ')}`
      : 'Aucune clé GEMINI_API_KEY ou ZAI_API_KEY configurée pour la vision.',
  };
}
