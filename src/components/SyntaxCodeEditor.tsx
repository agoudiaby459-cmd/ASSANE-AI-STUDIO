import { useMemo, useRef } from 'react';

interface SyntaxCodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  language?: string;
  readOnly?: boolean;
  className?: string;
}

const KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'as', 'const', 'let', 'var', 'function',
  'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
  'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'implements',
  'interface', 'type', 'enum', 'namespace', 'public', 'private', 'protected', 'readonly',
  'static', 'async', 'await', 'yield', 'void', 'null', 'undefined', 'true', 'false',
  'this', 'super', 'typeof', 'instanceof', 'in', 'of', 'keyof', 'declare',
  'satisfies', 'def', 'elif', 'lambda', 'with', 'pass', 'raise', 'None', 'True', 'False',
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'CREATE', 'TABLE', 'ALTER', 'DROP', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'AND',
  'OR', 'NOT', 'NULL', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'ORDER', 'BY', 'GROUP',
  'LIMIT', 'AS', 'val', 'fun', 'object', 'package', 'when', 'override',
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function span(cls: string, text: string): string {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

function highlightJson(code: string): string {
  const tokenRegex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:]/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(code.slice(lastIndex, match.index));
    }
    const [full, str, colon, boolOrNull] = match;
    if (str !== undefined) {
      if (colon) {
        result += span('text-orange-600 font-medium', str) + span('text-sky-600', colon);
      } else {
        result += span('text-emerald-700', str);
      }
    } else if (boolOrNull) {
      result += span('text-rose-600 font-medium', boolOrNull);
    } else if (/^-?\d/.test(full)) {
      result += span('text-amber-600', full);
    } else {
      result += span('text-sky-600', full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    result += escapeHtml(code.slice(lastIndex));
  }
  return result;
}

function highlightCss(code: string): string {
  const tokenRegex = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[a-zA-Z-]+|#[0-9a-fA-F]{3,8}\b|[a-zA-Z-]+(?=\s*:)|[.#][a-zA-Z_-][a-zA-Z0-9_-]*|-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|deg)?\b|[{}:;,()]/g;
  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(code.slice(lastIndex, match.index));
    }
    const full = match[0];
    if (full.startsWith('/*')) {
      result += span('text-slate-400 italic', full);
    } else if (full.startsWith('"') || full.startsWith("'")) {
      result += span('text-emerald-700', full);
    } else if (full.startsWith('@')) {
      result += span('text-rose-600 font-medium', full);
    } else if (full.startsWith('#') && /^#[0-9a-fA-F]{3,8}$/.test(full)) {
      result += span('text-amber-600', full);
    } else if (full.startsWith('.') || full.startsWith('#')) {
      result += span('text-orange-600', full);
    } else if (/^-?\d/.test(full)) {
      result += span('text-amber-600', full);
    } else if (/^[a-zA-Z-]+$/.test(full)) {
      result += span('text-orange-600', full);
    } else {
      result += span('text-sky-600', full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    result += escapeHtml(code.slice(lastIndex));
  }
  return result;
}

function highlightCode(code: string, language: string): string {
  const lang = language.toLowerCase();
  if (lang === 'json') return highlightJson(code);
  if (lang === 'css') return highlightCss(code);

  const tokenRegex = new RegExp(
    [
      '(<!--([\\s\\S]*?)-->)',
      '(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*)',
      '(`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\')',
      '(<\\/?[A-Za-z][A-Za-z0-9._-]*|\\/>)',
      '(\\b\\d+(?:\\.\\d+)?\\b)',
      '(\\b[A-Za-z_$][A-Za-z0-9_$]*)(?=\\s*\\()',
      '(\\b[A-Za-z_$][A-Za-z0-9_$]*)(?=\\s*=\\s*[{"\'`])',
      '(\\b[A-Za-z_$][A-Za-z0-9_$]*\\b)',
      '([{}()\\[\\];:,.?+\\-*/=!<>|&]+)',
    ].join('|'),
    'g'
  );

  let result = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIndex) {
      result += escapeHtml(code.slice(lastIndex, match.index));
    }
    const full = match[0];
    if (match[1] || match[3]) {
      result += span('text-slate-400 italic', full);
    } else if (match[4]) {
      result += span('text-emerald-700', full);
    } else if (match[5]) {
      result += span('text-orange-600 font-medium', full);
    } else if (match[6]) {
      result += span('text-amber-600 font-medium', full);
    } else if (match[7]) {
      result += KEYWORDS.has(full)
        ? span('text-rose-600 font-medium', full)
        : span('text-amber-600 font-medium', full);
    } else if (match[8]) {
      result += KEYWORDS.has(full)
        ? span('text-rose-600 font-medium', full)
        : span('text-orange-600', full);
    } else if (match[9]) {
      if (KEYWORDS.has(full)) {
        result += span('text-rose-600 font-medium', full);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(full)) {
        result += span('text-amber-700 font-medium', full);
      } else {
        result += escapeHtml(full);
      }
    } else if (match[10]) {
      result += span('text-sky-600', full);
    } else {
      result += escapeHtml(full);
    }
    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    result += escapeHtml(code.slice(lastIndex));
  }
  return code.endsWith('\n') ? `${result} ` : result;
}

export function SyntaxCodeEditor({
  value,
  onChange,
  language = 'typescript',
  readOnly = false,
  className = '',
}: SyntaxCodeEditorProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);

  const lineCount = useMemo(() => Math.max(1, value.split('\n').length), [value]);
  const highlightedHtml = useMemo(
    () => highlightCode(value, language),
    [value, language]
  );

  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = target.scrollTop;
    }
    if (preRef.current) {
      preRef.current.scrollTop = target.scrollTop;
      preRef.current.scrollLeft = target.scrollLeft;
    }
  };

  return (
    <div className={`flex-1 flex min-h-0 overflow-hidden bg-white ${className}`}>
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="py-3 px-2.5 bg-slate-50 border-r border-slate-200 text-right font-mono text-[11px] leading-6 text-slate-400 select-none overflow-hidden shrink-0 tabular-nums"
      >
        {Array.from({ length: lineCount }, (_, idx) => (
          <div key={idx}>{idx + 1}</div>
        ))}
      </div>

      <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-0 py-3 px-4 font-mono text-[12px] leading-6 text-slate-800 whitespace-pre overflow-hidden"
          dangerouslySetInnerHTML={{ __html: highlightedHtml }}
        />
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="relative w-full h-full py-3 px-4 bg-transparent font-mono text-[12px] leading-6 text-transparent caret-slate-900 selection:bg-indigo-200/60 selection:text-transparent resize-none focus:outline-none overflow-auto whitespace-pre"
        />
      </div>
    </div>
  );
}
