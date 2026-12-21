import React, { useState } from 'react';
import { Link, Sparkles, Copy, QrCode, Globe, Shield, Check } from 'lucide-react';

interface LinkInputFormProps {
  onConvert: (url: string, title: string, format: string) => void;
}

export const LinkInputForm: React.FC<LinkInputFormProps> = ({ onConvert }) => {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState('deep-link');
  const [copied, setCopied] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    onConvert(url, title || 'Lien Converti ASSANE', format);
    setUrl('');
    setTitle('');
  };

  const handleQuickPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrl(text);
    } catch (err) {
      console.error('Erreur lecture presse-papier :', err);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-xl border border-slate-100 p-6 md:p-8">
      <div className="flex items-center space-x-3 mb-6">
        <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center font-bold">
          <Sparkles className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-900">Conversion Intelligente de Liens</h2>
          <p className="text-xs text-slate-500">
            Transformez n'importe quel URL en Deep Link, QR Code ou package Android sécurisé.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
            URL de la cible *
          </label>
          <div className="relative flex items-center">
            <div className="absolute left-3 text-slate-400">
              <Link className="w-5 h-5" />
            </div>
            <input
              type="url"
              required
              placeholder="https://example.com/mon-lien"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full pl-11 pr-24 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white transition-all text-sm"
            />
            <button
              type="button"
              onClick={handleQuickPaste}
              className="absolute right-2 px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              Coller
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
              Titre personnalisé (Optionnel)
            </label>
            <input
              type="text"
              placeholder="Ex: Portail Client ASSANE"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white transition-all text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
              Format de Sortie
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white transition-all text-sm cursor-pointer"
            >
              <option value="deep-link">Deep Link Universel (com.assaneai.assane)</option>
              <option value="qr-code">QR Code Haute Définition</option>
              <option value="capacitor-intent">Intent Android natif</option>
              <option value="secure-redirect">Redirection cryptée ASSANE</option>
            </select>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            className="w-full py-3.5 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white font-semibold rounded-xl shadow-lg shadow-sky-600/30 transition-all flex items-center justify-center space-x-2 cursor-pointer active:scale-[0.99]"
          >
            <Sparkles className="w-5 h-5" />
            <span>Convertir immédiatement avec ASSANE AI</span>
          </button>
        </div>
      </form>
    </div>
  );
};