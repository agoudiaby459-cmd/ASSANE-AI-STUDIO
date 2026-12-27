/**
 * Proper multi-event Server-Sent Events (SSE) fetch consumer.
 * Correctly handles:
 *  - Arbitrary chunk boundaries (UTF-8 streaming)
 *  - Multiple `data:` lines inside a single SSE event block
 *  - Comment keepalive lines (`: keepalive`)
 *  - Clean AbortController cancellation and reader release
 */

export async function consumeSseStream<T = Record<string, unknown>>(params: {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
  signal?: AbortSignal;
  onEvent: (event: T) => void | Promise<void>;
}): Promise<void> {
  const resp = await fetch(params.url, {
    method: 'POST',
    headers: {
      ...params.headers,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(params.body),
    signal: params.signal,
  });

  if (!resp.ok || !resp.body) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `HTTP ${resp.status} sur ${params.url}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatchBlock = async (block: string) => {
    const lines = block.replace(/\r\n/g, '\n').split('\n');
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;

    // Support both single multi-line JSON block and consecutive `data:` lines
    const joined = dataLines.join('\n');
    try {
      const parsed = JSON.parse(joined) as T;
      await params.onEvent(parsed);
      return;
    } catch {
      // Fallback: parse each `data:` line individually if server sent multiple JSON events in one block
      for (const single of dataLines) {
        if (!single || single === '[DONE]') continue;
        try {
          const parsed = JSON.parse(single) as T;
          await params.onEvent(parsed);
        } catch {
          // Skip malformed event line
        }
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const normalized = buffer.replace(/\r\n/g, '\n');
      const blocks = normalized.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        await dispatchBlock(block);
      }
    }
    if (buffer.trim()) {
      await dispatchBlock(buffer);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore already-closed reader
    }
  }
}
