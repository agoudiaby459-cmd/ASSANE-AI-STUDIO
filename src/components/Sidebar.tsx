import React from 'react';
import { Home, Compass, Heart, ListMusic, PlusCircle, Radio, Sparkles } from 'lucide-react';
import { Playlist } from '../services/storageService';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  playlists: Playlist[];
  onOpenNewPlaylistModal: () => void;
  onSelectPlaylist: (playlist: Playlist) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  playlists,
  onOpenNewPlaylistModal,
  onSelectPlaylist,
}) => {
  return (
    <aside className="w-64 bg-slate-950 border-r border-slate-800 flex flex-col h-screen sticky top-0 select-none">
      <div className="p-6 flex items-center gap-3 border-b border-slate-900">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
          <Sparkles className="w-6 h-6 text-white" />
        </div>
        <div>
          <h1 className="font-bold text-slate-100 text-base tracking-tight">Mon Espace</h1>
          <p className="text-xs text-indigo-400 font-medium">ASSANE AI Music</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-8 custom-scrollbar">
        <div className="space-y-1">
          <p className="px-3 text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Menu Principal</p>
          <button
            onClick={() => setActiveTab('home')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm transition-all ${
              activeTab === 'home'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
            }`}
          >
            <Home className="w-5 h-5" />
            <span>Accueil</span>
          </button>
          <button
            onClick={() => setActiveTab('explore')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm transition-all ${
              activeTab === 'explore'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
            }`}
          >
            <Compass className="w-5 h-5" />
            <span>Explorer</span>
          </button>
          <button
            onClick={() => setActiveTab('favorites')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm transition-all ${
              activeTab === 'favorites'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
            }`}
          >
            <Heart className="w-5 h-5" />
            <span>Favoris</span>
          </button>
          <button
            onClick={() => setActiveTab('offline')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-sm transition-all ${
              activeTab === 'offline'
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
            }`}
          >
            <Radio className="w-5 h-5" />
            <span>Mode Hors-Ligne</span>
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between px-3">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Mes Playlists</p>
            <button
              onClick={onOpenNewPlaylistModal}
              className="text-slate-400 hover:text-indigo-400 transition-colors p-1"
              title="Créer une playlist"
            >
              <PlusCircle className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1 mt-2">
            {playlists.map(playlist => (
              <button
                key={playlist.id}
                onClick={() => onSelectPlaylist(playlist)}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-900 text-sm font-medium transition-colors text-left truncate"
              >
                <ListMusic className="w-4 h-4 text-indigo-400 shrink-0" />
                <span className="truncate">{playlist.name}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="p-4 border-t border-slate-900">
        <div className="bg-gradient-to-br from-indigo-900/40 to-purple-900/40 border border-indigo-500/20 rounded-2xl p-4">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <span className="text-xs font-bold text-indigo-300">ASSANE AI v2.5</span>
          </div>
          <p className="text-xs text-slate-400">Streaming haute fidélité autonome et intelligent.</p>
        </div>
      </div>
    </aside>
  );
};
