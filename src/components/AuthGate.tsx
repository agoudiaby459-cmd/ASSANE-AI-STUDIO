import { useState } from 'react';
import {
  ArrowRight,
  Code2,
  Database,
  Globe,
  Layers,
  Palette,
  ShieldCheck,
  Smartphone,
  Terminal,
} from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import type { InfraStatusReport } from '../types.ts';

interface AuthGateProps {
  infraStatus: InfraStatusReport | null;
}

export function AuthGate({ infraStatus }: AuthGateProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de finaliser la connexion Google.'
      );
    } finally {
      setLoading(false);
    }
  };

  const capabilities = [
    {
      icon: Layers,
      title: 'Mission Autonome Multi-Fichiers',
      desc: 'Planification et génération coordonnée Frontend, Backend, CSS, JS et SQL avec boucle 5 briques.',
    },
    {
      icon: Palette,
      title: 'Studio Identité & Icônes Web',
      desc: 'Génération automatique de logo vectoriel, favicon et manifeste web PWA.',
    },
    {
      icon: Smartphone,
      title: 'Aperçu Responsive en Direct',
      desc: 'Rendu interactif sur ordinateur, tablette et mobile avec validation isolée.',
    },
    {
      icon: Database,
      title: 'Données & Schémas Isolés',
      desc: 'Persistance sécurisée par utilisateur sur ASSANE Cloud DB et migrations SQL.',
    },
    {
      icon: Terminal,
      title: 'Workspace Isolé & Tests',
      desc: 'Exécution contrôlée côté serveur, audits DOM et export ZIP complet.',
    },
    {
      icon: Globe,
      title: 'Connectivité ASSANE Cloud',
      desc: 'État réel des services ASSANE Edge Web, ASSANE Cloud Build, ASSANE Vault DB et ASSANE Code Sync.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="border-b border-slate-200 bg-white px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <a
          href="/"
          className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center shadow-xs">
            <svg className="w-4 h-4" viewBox="0 0 128 128" fill="none" aria-hidden="true">
              <path d="M64 22L100 96H79L64 62L49 96H28L64 22Z" fill="#FFFFFF" />
              <path d="M51 82H77" stroke="#312E81" strokeWidth="7" strokeLinecap="round" />
            </svg>
          </div>
          <span>Assane AI Studio</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-500">
          <a href="#capacites" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Capacités
          </a>
          <a href="#studio-icones" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Design & Icônes
          </a>
          <a href="#infrastructure" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
            Cloudflare & GitHub
          </a>
        </nav>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors whitespace-nowrap shrink-0"
        >
          {loading ? 'Connexion...' : 'Connexion Google'}
        </button>
      </header>

      {/* Main Hero + Sign-In Split */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-20 space-y-16">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="inline-flex w-fit items-center gap-2 px-3 py-1 rounded-full bg-white border border-slate-200 text-xs font-medium text-slate-700 shadow-xs">
              <span className="w-2 h-2 rounded-full bg-indigo-600" />
              <span>Assane AI Studio · Sites Web & Cloudflare Pages</span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12] text-balance">
              Créez vos idées avec Assane AI.
            </h1>

            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
              ASSANE AI orchestre la génération de code multi-fichiers, les tables SQL, l&apos;identité visuelle complète et la prévisualisation en direct, avec chaque projet isolé dans votre compte Google.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loading}
                className="inline-flex items-center gap-3 px-6 py-3 text-sm font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-full transition-colors shadow-xs"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                  />
                </svg>
                <span>{loading ? 'Ouverture Google...' : 'Continuer avec Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2 text-xs text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Vérification de session ASSANE active côté serveur</span>
              </div>
            </div>

            {error && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {error}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-6 shadow-xs">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <span className="font-display text-sm font-semibold text-slate-900">
                  État réel du serveur
                </span>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {infraStatus?.backend.nodeVersion || 'Node.js'}
                </span>
              </div>

              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-600">Serveur Central ASSANE</span>
                  <span className={infraStatus?.backend.active ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                    {infraStatus?.backend.active ? 'Actif' : 'Vérification...'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-600">ASSANE Auth & Cloud DB</span>
                  <span className={infraStatus?.firebase.configured ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    {infraStatus?.firebase.configured ? 'Configuré' : 'Non configuré'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-600">Moteur IA actif</span>
                  <span className="text-indigo-700 font-mono text-xs">
                    {infraStatus?.ai.activeEngine || 'Vérification...'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-600">Générateur Web & Cloudflare Pages</span>
                  <span className="text-emerald-700 font-medium">Prêt</span>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
              Chaque compte Google dispose de ses propres projets, fichiers, schémas de tables et journaux d&apos;opérations isolés par règles de sécurité ASSANE.
            </div>
          </div>
        </section>

        {/* Capabilities Grid */}
        <section id="capacites" className="space-y-6 pt-4 border-t border-slate-200">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-slate-900">
                Architecture de l&apos;atelier Assane AI Studio
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                Outils intégrés pour concevoir, prévisualiser et exporter vos projets sans quitter l&apos;interface.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {capabilities.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2.5 shadow-xs"
                >
                  <div className="flex items-center gap-2.5 text-indigo-600">
                    <Icon className="w-4 h-4 shrink-0" />
                    <h3 className="font-display text-sm font-semibold text-slate-900">{item.title}</h3>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Brand & Android Preview Callout */}
        <section
          id="studio-icones"
          className="bg-white border border-slate-200 rounded-2xl p-6 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center shadow-xs"
        >
          <div className="lg:col-span-7 space-y-3">
            <h2 className="font-display text-xl font-bold text-slate-900">
              Module automatique d&apos;icônes et d&apos;identité visuelle
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Dès la création d&apos;un site web, ASSANE AI génère un logo vectoriel unique, le favicon SVG/ICO, les icônes PWA, puis prépare un déploiement propre sur Cloudflare Pages et GitHub.
            </p>
          </div>
          <div id="infrastructure" className="lg:col-span-5 flex flex-wrap gap-2.5 lg:justify-end text-xs font-mono text-slate-700">
            <span className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full">index.html</span>
            <span className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full">favicon.ico</span>
            <span className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full">manifest.webmanifest</span>
            <span className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-full">pages.dev</span>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white px-6 lg:px-10 py-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <Code2 className="w-3.5 h-3.5" />
          <span>Assane AI Studio</span>
        </div>
        <span>ASSANE AI · Créé par ASSANE MOUSSA GOUDIABY · Plateforme Web & Cloudflare Pages</span>
      </footer>
    </div>
  );
}
