import React from 'react';
import { Link2, Clock, Smartphone, ShieldCheck, Database } from 'lucide-react';

interface SidebarProps {
  activeTab: 'converter' | 'history' | 'android' | 'system';
  setActiveTab: (tab: 'converter' | 'history' | 'android' | 'system') => void;
  historyCount: number;
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, historyCount }) => {
  const menuItems = [
    { id: 'converter', label: 'Convertisseur', icon: Link2 },
    { id: 'history', label: 'Historique', icon: Clock, badge: historyCount },
    { id: 'android', label: 'Android (Capacitor)', icon: Smartphone },
    { id: 'system', label: 'Système ASSANE AI', icon: Database },
  ];

  return (
    <aside className="w-full md:w-64 bg-slate-900 border-r border-slate-800 flex flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="px-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Navigation principale
          </span>
        </div>
        <nav className="space-y-1">
          {menuItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-lg shadow-sky-600/25'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <Icon className={`w-5 h-5 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </div>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`text-xs px-2 py-0.5 rounded-full font-mono ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-800 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="mt-8 pt-4 border-t border-slate-800/80 px-2">
        <div className="bg-slate-800/50 border border-slate-700/50 rounded-lg p-3 text-xs space-y-2">
          <div className="flex items-center space-x-2 text-sky-400 font-medium">
            <ShieldCheck className="w-4 h-4" />
            <span>Module ASSANE ID</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Paquet : <strong className="text-slate-200">com.assaneai.assane</strong>
          </p>
          <div className="pt-1 text-[10px] text-slate-500 border-t border-slate-700/30">
            Développeur : ASSANE MOUSSA GOUDIABY
          </div>
        </div>
      </div>
    </aside>
  );
};