import React, { useState } from 'react';
import { Copy, Trash2, ExternalLink, QrCode, Search, Filter, Check } from 'lucide-react';
import { ConversionItem } from '../hooks/useConversion';

interface ConversionListProps {
  items: ConversionItem[];
  onDelete: (id: string) => void;
  onPreview: (item: ConversionItem) => void;
  onClearAll: () => void;
}

export const ConversionList: React.FC<ConversionListProps> = ({
  items,
  onDelete,
  onPreview,
  onClearAll
}) => {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('ALL');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const filteredItems = items.filter(item => {
    const matchesSearch = item.originalUrl.toLowerCase().includes(search.toLowerCase()) ||
                          item.convertedUrl.toLowerCase().includes(search.toLowerCase()) ||
                          item.title.toLowerCase().includes(search.toLowerCase());
    const matchesFilter = filterType === 'ALL' || item.type === filterType;
    return matchesSearch && matchesFilter;
  });

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-xl">
      <div className="flex flex-col md:flex-row justify-between items-center mb-6 gap-4">
        <div>
          <h3 className="text-xl font-bold text-white flex items-center gap-2">
            <span>Historique des Conversions</span>
            <span className="text-xs bg-indigo-600 text-white px-2 py-0.5 rounded-full">
              {items.length}
            </span>
          </h3>
          <p className="text-sm text-slate-400">Gérez et visualisez vos liens convertis par ASSANE AI.</p>
        </div>

        {items.length > 0 && (
          <button
            onClick={onClearAll}
            className="flex items-center gap-2 text-red-400 hover:text-red-300 text-sm bg-red-950/40 border border-red-900/50 px-3 py-2 rounded-lg transition"
          >
            <Trash2 className="w-4 h-4" />
            Tout effacer
          </button>
        )}
      </div>

      <div className="flex flex-col md:flex-row gap-3 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Rechercher dans l'historique..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-10 pr-4 py-2 text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-2 md:pb-0">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          {['ALL', 'DEEP_LINK', 'UNIVERSAL', 'SHORT', 'QR'].map(type => (
            <button
              key={type}
              onClick={() => setFilterType(type)}
              className={`px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                filterType === type
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {type === 'ALL' ? 'Tous' : type.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-slate-800 rounded-xl">
          <p className="text-slate-400">Aucun lien converti trouvé.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map(item => (
            <div
              key={item.id}
              className="bg-slate-950 border border-slate-800/80 rounded-xl p-4 hover:border-slate-700 transition flex flex-col md:flex-row justify-between items-start md:items-center gap-4"
            >
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800/50">
                    {item.type}
                  </span>
                  <h4 className="text-white font-medium truncate">{item.title}</h4>
                </div>
                <p className="text-xs text-slate-400 truncate">Original : {item.originalUrl}</p>
                <p className="text-xs text-indigo-400 font-mono truncate">Converti : {item.convertedUrl}</p>
                <span className="text-[10px] text-slate-500 block">{new Date(item.createdAt).toLocaleString()}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                <button
                  onClick={() => handleCopy(item.convertedUrl, item.id)}
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition" 
                  title="Copier le lien"
                >
                  {copiedId === item.id ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => onPreview(item)}
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition"
                  title="Prévisualiser & QR Code"
                >
                  <QrCode className="w-4 h-4" />
                </button>
                <a
                  href={item.convertedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition"
                  title="Ouvrir le lien"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  onClick={() => onDelete(item.id)}
                  className="p-2 bg-red-950/40 hover:bg-red-900/60 text-red-400 rounded-lg transition"
                  title="Supprimer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
