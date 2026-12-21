import React from 'react';
import { Search, Bell, User, Sparkles } from 'lucide-react';

interface HeaderProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
}

export const Header: React.FC<HeaderProps> = ({ searchQuery, onSearchChange }) => {
  return (
    <header className="h-20 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 px-6 flex items-center justify-between sticky top-0 z-30">
      <div className="flex items-center gap-4 flex-1 max-w-xl">
        <div className="relative w-full">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Rechercher un artiste, un titre, un genre..."
            className="w-full bg-slate-800/80 border border-slate-700/60 rounded-full py-2.5 pl-12 pr-4 text-slate-100 placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all text-sm"
          />
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="hidden md:flex items-center gap-2 bg-indigo-950/50 border border-indigo-500/30 px-3 py-1.5 rounded-full text-indigo-300 text-xs font-medium">
          <Sparkles className="w-4 h-4 text-indigo-400" />
          <span>Propulsé par ASSANE AI</span>
        </div>

        <button
          onClick={() => alert('Aucune nouvelle notification pour le moment.')}
          className="relative p-2.5 text-slate-400 hover:text-slate-100 bg-slate-800/50 hover:bg-slate-800 rounded-full transition-colors"
          title="Notifications"
        >
          <Bell className="w-5 h-5" />
          <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-indigo-500 rounded-full"></span>
        </button>

        <div className="flex items-center gap-3 pl-2 border-l border-slate-800">
          <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white font-bold shadow-lg shadow-indigo-500/20">
            <User className="w-5 h-5" />
          </div>
          <div className="hidden lg:block">
            <div className="text-sm font-semibold text-slate-100">Assane Moussa</div>
            <div className="text-xs text-indigo-400">Créateur & Administrateur</div>
          </div>
        </div>
      </div>
    </header>
  );
};
