/**
 * ASSANE Web Search — recherche sur Internet sans clé payante.
 *
 * Ordre d'essai :
 *   1. Gemini + Google Search (inclus dans l'offre gratuite, avec limites journalières)
 *   2. DuckDuckGo HTML (gratuit, peut être bloqué depuis certains serveurs)
 *   3. Wikipédia (toujours disponible, pour les définitions et faits généraux)
 */
import { GoogleGenAI } from '@google/genai';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOutcome {
  ok: boolean;
  query: string;
  engine: string;
  answer?: string;
  results: WebSearchResult[];
  error?: string;
}

const GEMINI_SEARCH_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

function decodeHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function searchWithGemini(query: string, signal?: AbortSignal): Promise<WebSearchOutcome | null> {
  const key = process.env.GEMINI_API_KEY?.split(',').map((k) => k.trim()).filter(Boolean)[0];
  if (!key) return null;
  const ai = new GoogleGenAI({ apiKey: key });
  for (const model of GEMINI_SEARCH_MODELS) {
    if (signal?.aborted) return null;
    try {
      const response = await ai.models.generateContent({
        model,
        contents: `Recherche sur le web et réponds de façon factuelle et concise (en français) : ${query}`,
        config: {
          tools: [{ googleSearch: {} }],
          maxOutputTokens: 2048,
          temperature: 0.1,
          abortSignal: AbortSignal.timeout(45_000),
        },
      });
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const results: WebSearchResult[] = chunks
        .map((c) => ({ title: c.web?.title || '', url: c.web?.uri || '', snippet: '' }))
        .filter((r) => r.url)
        .slice(0, 8);
      const answer = (response.text || '').trim();
      if (answer || results.length) {
        return { ok: true, query, engine: 'Google Search (Gemini)', answer, results };
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function searchWithDuckDuckGo(query: string, signal?: AbortSignal): Promise<WebSearchOutcome | null> {
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=fr-fr`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const results: WebSearchResult[] = [];
    const blockRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(html)) && results.length < 8) {
      let url = m[1];
      const uddg = /[?&]uddg=([^&]+)/.exec(url);
      if (uddg) url = decodeURIComponent(uddg[1]);
      if (url.startsWith('//')) url = `https:${url}`;
      results.push({ title: decodeHtml(m[2]), url, snippet: decodeHtml(m[3] || '') });
    }
    if (!results.length) return null;
    return { ok: true, query, engine: 'DuckDuckGo', results };
  } catch {
    return null;
  }
}

async function searchWithWikipedia(query: string, signal?: AbortSignal): Promise<WebSearchOutcome | null> {
  try {
    const url = `https://fr.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=6&origin=*`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'ASSANE-AI/1.0 (agent de recherche)' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { query?: { search?: Array<{ title: string; snippet: string }> } };
    const results = (data.query?.search || []).map((r) => ({
      title: r.title,
      url: `https://fr.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
      snippet: decodeHtml(r.snippet),
    }));
    if (!results.length) return null;
    return { ok: true, query, engine: 'Wikipédia', results };
  } catch {
    return null;
  }
}

export async function searchTheWeb(rawQuery: string, signal?: AbortSignal): Promise<WebSearchOutcome> {
  const query = String(rawQuery || '').trim().slice(0, 300);
  if (!query) return { ok: false, query, engine: 'none', results: [], error: 'Requête vide.' };

  const outcome =
    (await searchWithGemini(query, signal)) ||
    (await searchWithDuckDuckGo(query, signal)) ||
    (await searchWithWikipedia(query, signal));

  return (
    outcome || {
      ok: false,
      query,
      engine: 'none',
      results: [],
      error: 'Aucun moteur de recherche disponible (quota Gemini atteint et DuckDuckGo/Wikipédia injoignables).',
    }
  );
}
