import React, { useState, useEffect } from 'react';
import { Link, Globe, Copy, Trash2, ExternalLink, RefreshCw, Smartphone, ShieldCheck, Check } from 'lucide-react';

interface ConvertedLink {
  id: string;
  originalUrl: string;
  convertedUrl: string;
  platform: string;
  createdAt: string;
}

export default function App() {
  const [urlInput, setUrlInput] = useState('');
  const [platform, setPlatform] = useState('universal');
  const [links, setLinks] = useState<ConvertedLink[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('assane_links');
    if (saved) {
      try {
        setLinks(JSON.parse(saved));
      } catch (e) {
        console.error('Erreur chargement localStorage', e);
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('assane_links', JSON.stringify(links));
  }, [links]);

  const handleConvert = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;

    let converted = urlInput.trim();
    if (platform === 'deeplink') {
      converted = `assane://navigate?url=${encodeURIComponent(urlInput)}`;
    } else if (platform === 'universal') {
      converted = `https://link.assaneai.com/redirect?to=${encodeURIComponent(urlInput)}`;
    } else if (platform === 'api') {
      converted = `https://api.assaneai.com/v1/resolve?target=${btoa(urlInput)}`;
    }

    const newLink: ConvertedLink = {
      id: Date.now().toString(),
      originalUrl: urlInput,
      convertedUrl: converted,
      platform,
      createdAt: new Date().toLocaleString()
    };

    setLinks([newLink, ...links]);
    setUrlInput('');
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDelete = (id: string) => {
    setLinks(links.filter(l => l.id !== id));
  };

  const handleClearAll = () => {
    setLinks([]);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <header className="border-b border-slate-800 bg-slate-900/50 backdrop-blur sticky top-0 z-50 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="bg-blue-600 p-2 rounded-xl text-white shadow-lg shadow-blue-500/30">
            <Smartphone className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-bold text-lg text-white flex items-center gap-2">
              ASSANE LinkConverter
              <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full border border-blue-500/30">com.assaneai.assane</span>
            </h1>
            <p className="text-xs text-slate-400">Propulsé par ASSANE AI • Créé par ASSANE MOUSSA GOUDIABY</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg">
          <ShieldCheck className="w-4 h-4" />
          <span>Système Autonome Actif</span>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 space-y-8">
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
          <h2 className="text-xl font-semibold mb-4 text-white flex items-center gap-2">
            <RefreshCw className="w-5 h-5 text-blue-500" />
            Convertisseur de Liens Mobiles
          </h2>
          <form onSubmit={handleConvert} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1">URL Originale ou Cible</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                  <Link className="w-5 h-5" />
                </span>
                <input
                  type="url"
                  required
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://exemple.com/ressource"
                  className="w-full pl-10 pr-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Format de Conversion</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="universal">Lien Universel (HTTPS)</option>
                  <option value="deeplink">Deep Link Natif (assane://)</option>
                  <option value="api">API Résolution (Base64)</option>
                </select>
              </div>

              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  className="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 px-6 rounded-xl transition-all shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2"
                >
                  <Globe className="w-5 h-5" />
                  Convertir et Générer le Lien
                </button>
              </div>
            </div>
          </form>
        </section>

        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
          <div className="flex items-center justify-between mb-6">
            <h3 className="text-lg font-semibold text-white">Historique des Conversions ({links.length})</h3>
            {links.length > 0 && (
              <button
                onClick={handleClearAll}
                className="text-xs text-red-400 hover:text-red-300 bg-red-500/10 border border-red-500/20 px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Tout effacer
              </button>
            )}
          </div>

          {links.length === 0 ? (
            <div className="text-center py-12 text-slate-500">
              <Globe className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>Aucun lien converti pour le moment.</p>
              <p className="text-xs mt-1">Utilisez le formulaire ci-dessus pour générer vos premiers liens ASSANE LinkConverter.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {links.map((link) => (
                <div key={link.id} className="bg-slate-950 border border-slate-800 p-4 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="space-y-1 overflow-hidden">
                    <div className="flex items-center gap-2">
                      <span className="text-xs uppercase bg-blue-500/10 text-blue-400 border border-blue-500/20 px-2 py-0.5 rounded font-mono">
                        {link.platform}
                      </span>
                      <span className="text-xs text-slate-500">{link.createdAt}</span>
                    </div>
                    <p className="text-sm font-mono text-slate-300 truncate max-w-md" title={link.convertedUrl}>
                      {link.convertedUrl}
                    </p>
                    <p className="text-xs text-slate-500 truncate max-w-md">
                      Origine : {link.originalUrl}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 self-end md:self-center">
                    <button
                      onClick={() => handleCopy(link.convertedUrl, link.id)}
                      className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-2 rounded-lg text-xs flex items-center gap-1 transition-colors"
                    >
                      {copiedId === link.id ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                      {copiedId === link.id ? 'Copié !' : 'Copier'}
                    </button>
                    <a
                      href={link.convertedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 p-2 rounded-lg transition-colors"
                      title="Tester le lien"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                    <button
                      onClick={() => handleDelete(link.id)}
                      className="bg-red-500/10 hover:bg-red-500/20 text-red-400 p-2 rounded-lg transition-colors"
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-slate-900 py-6 text-center text-xs text-slate-500">
        <p>ASSANE LinkConverter • Architecture autonome créée par ASSANE MOUSSA GOUDIABY.</p>
      </footer>
    </div>
  );
}
