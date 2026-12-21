import React from 'react';
import { Globe, RefreshCw, Cpu, Layers } from 'lucide-react';

interface HeaderProps {
  onNewConversionClick: () => void;
  totalConverted: number;
}

export const Header: React.FC<HeaderProps> = ({ onNewConversionClick, totalConverted }) => {
  return (
    <header className="bg-slate-900 border-b border-slate-800 text-white px-6 py-4 flex flex-col md:flex-row items-center justify-between shadow-md">
      <div className="flex items-center space-x-3 mb-3 md:mb-0">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-sky-500 to-indigo-600 flex items-center justify-center shadow-lg">
          <Globe className="w-6 h-6 text-white animate-pulse" />
        </div>
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="font-bold text-xl tracking-tight bg-gradient-to-r from-sky-400 to-indigo-300 bg-clip-text text-transparent">
              ASSANE LinkConverter
            </h1>
            <span className="text-xs font-mono bg-sky-500/20 text-sky-400 px-2 py-0.5 rounded border border-sky-500/30">
              v2.5.0
            </span>
          </div>
          <p className="text-xs text-slate-400 flex items-center gap-1">
            <Cpu className="w-3 h-3 text-sky-400" /> Propulsé par ASSANE AI (Créateur : ASSANE MOUSSA GOUDIABY)
          </p>
        </div>
      </div>

      <div className="flex items-center space-x-4">
        <div className="hidden lg:flex items-center space-x-2 bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300">
          <Layers className="w-4 h-4 text-sky-400" />
          <span>Total convertis : <strong className="text-white font-mono">{totalConverted}</strong></span>
        </div>
        <button
          onClick={onNewConversionClick}
          className="flex items-center space-x-2 bg-sky-600 hover:bg-sky-500 text-white px-4 py-2 rounded-lg font-medium text-sm transition-all shadow-md shadow-sky-600/20 active:scale-95 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Nouvelle conversion</span>
        </button>
      </div>
    </header>
  );
};