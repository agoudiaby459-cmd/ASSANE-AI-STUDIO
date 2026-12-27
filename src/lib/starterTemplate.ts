/**
 * ASSANE AI Studio — Pre-configured Web Starter Template
 *
 * Seeds every new Studio QA web project with a complete React + Vite + Tailwind + TypeScript
 * skeleton so the AI never wastes tokens or API turns recreating base configuration files.
 */

export const STARTER_TEMPLATE_PACKAGES = [
  'react',
  'react-dom',
  'lucide-react',
  'framer-motion',
  'clsx',
  'tailwind-merge',
] as const;

export const STARTER_TEMPLATE_DEV_PACKAGES = [
  'vite',
  '@vitejs/plugin-react',
  'tailwindcss',
  'postcss',
  'autoprefixer',
  'typescript',
  '@types/react',
  '@types/react-dom',
] as const;

export const DEFAULT_MAIN_TSX_CODE = `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
`;

export const STARTER_TEMPLATE_FILES: Record<string, string> = {
  'package.json': JSON.stringify(
    {
      name: 'assane-web-app',
      private: true,
      version: '1.0.0',
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'vite build',
        preview: 'vite preview',
      },
      dependencies: {
        react: '^18.3.1',
        'react-dom': '^18.3.1',
        'lucide-react': '^0.454.0',
        'framer-motion': '^11.15.0',
        clsx: '^2.1.1',
        'tailwind-merge': '^2.5.4',
      },
      devDependencies: {
        '@types/react': '^18.3.12',
        '@types/react-dom': '^18.3.1',
        '@vitejs/plugin-react': '^4.3.3',
        autoprefixer: '^10.4.20',
        postcss: '^8.4.47',
        tailwindcss: '^3.4.14',
        typescript: '^5.6.3',
        vite: '^5.4.10',
      },
    },
    null,
    2
  ),

  'index.html': `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Application Web — ASSANE AI Studio</title>
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2216%22%20fill%3D%22%234f46e5%22%2F%3E%3Ctext%20x%3D%2250%25%22%20y%3D%2254%25%22%20dominant-baseline%3D%22middle%22%20text-anchor%3D%22middle%22%20font-size%3D%2234%22%3E%E2%9A%A1%3C%2Ftext%3E%3C%2Fsvg%3E" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap"
      rel="stylesheet"
    />
  </head>
  <body class="bg-zinc-50 text-zinc-900 antialiased selection:bg-indigo-500/20">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,

  'vite.config.ts': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
  },
});
`,

  'tailwind.config.js': `/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
`,

  'postcss.config.js': `export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
`,

  'tsconfig.json': JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        useDefineForClassFields: true,
        lib: ['ES2020', 'DOM', 'DOM.Iterable'],
        module: 'ESNext',
        skipLibCheck: true,
        moduleResolution: 'bundler',
        allowImportingTsExtensions: true,
        isolatedModules: true,
        moduleDetection: 'force',
        noEmit: true,
        jsx: 'react-jsx',
        strict: true,
      },
      include: ['src'],
    },
    null,
    2
  ),

  'src/index.css': `@tailwind base;
@tailwind components;
@tailwind utilities;

@layer base {
  html {
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    scroll-behavior: smooth;
  }

  h1, h2, h3, h4, .font-display {
    font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
  }
}
`,

  'src/utils/cn.ts': `import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
`,

  'src/main.tsx': DEFAULT_MAIN_TSX_CODE,

  'src/App.tsx': `export default function App() {
  return (
    <main className="min-h-screen bg-zinc-50 text-zinc-900 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm text-center space-y-2">
        <h1 className="font-display text-2xl font-bold tracking-tight">
          Prêt à construire
        </h1>
        <p className="text-sm text-zinc-600">
          Le template React + Vite + Tailwind + TypeScript est initialisé.
        </p>
      </div>
    </main>
  );
}
`,
};

export function inferStarterFileLanguage(filePath: string): string {
  const ext = (filePath.split('.').pop() || '').toLowerCase();
  if (ext === 'tsx' || ext === 'ts') return 'typescript';
  if (ext === 'jsx' || ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css') return 'css';
  if (ext === 'json') return 'json';
  return 'plaintext';
}

/**
 * Auto-creates src/main.tsx if index.html references /src/main.tsx and the entry file is missing.
 */
export function ensureMainTsxEntry(
  existingFiles: Record<string, string>
): { files: Record<string, string>; created: boolean } {
  const html = existingFiles['index.html'] || '';
  const referencesMainTsx =
    /<script\b[^>]*\bsrc\s*=\s*["'](?:\.?\/)?src\/main\.tsx(?:\?[^"']*)?["']/i.test(html);
  const hasMain = Boolean(existingFiles['src/main.tsx'] || existingFiles['src/main.jsx']);

  if (referencesMainTsx && !hasMain) {
    return {
      files: {
        ...existingFiles,
        'src/main.tsx': DEFAULT_MAIN_TSX_CODE,
      },
      created: true,
    };
  }
  return { files: existingFiles, created: false };
}

/**
 * Seeds missing starter template files into an existing virtual project file map.
 * Never overwrites files the user or AI has already created.
 */
export function seedStarterTemplate(
  existingFiles: Record<string, string>
): { files: Record<string, string>; seededPaths: string[] } {
  const next: Record<string, string> = { ...existingFiles };
  const seededPaths: string[] = [];

  for (const [filePath, content] of Object.entries(STARTER_TEMPLATE_FILES)) {
    if (!(filePath in next)) {
      next[filePath] = content;
      seededPaths.push(filePath);
    }
  }

  return { files: next, seededPaths };
}
