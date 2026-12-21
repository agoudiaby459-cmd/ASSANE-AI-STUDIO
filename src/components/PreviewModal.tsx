import React, { useState } from 'react';
import { X, Copy, Download, ExternalLink, Check, Smartphone } from 'lucide-react';
import { ConversionItem } from '../hooks/useConversion';

interface PreviewModalProps {
  item: ConversionItem | null;
  onClose: () => void;
}

export const PreviewModal: React.FC<PreviewModalProps> = ({ item, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [simulatedDevice, setSimulatedDevice] = useState<'ios' | 'android'>('android');

  if (!item) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(item.convertedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        <div className="flex justify-between items-center p-6 border-b border-slate-800">
          <div>
            <span className="text-xs font-semibold px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-800/50 mb-1 inline-block">
              {item.type}
            </span>
            <h3 className="text-xl font-bold text-white">{item.title}</h3>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white bg-slate-800/50 hover:bg-slate-800 rounded-xl transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          <div>
            <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-2">
              URL Convertie ASSANE AI
            </label>
            <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3">
              <input
                type="text"
                readOnly
                value={item.convertedUrl}
                className="bg-transparent text-indigo-400 font-mono text-sm w-full focus:outline-none"
              />
              <button
                onClick={handleCopy}
                className="flex items-center gap-1 bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-2 rounded-lg text-xs font-medium transition shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col items-center justify-center text-center">
              <h4 className="text-sm font-semibold text-slate-300 mb-3">QR Code de redirection</h4>
              <div className="bg-white p-4 rounded-xl shadow-inner mb-3">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(item.convertedUrl)}`}
                  alt="QR Code"
                  className="w-36 h-36"
                />
              </div>
              <a
                href={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(item.convertedUrl)}`}
                download="qrcode.png"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-xs text-indigo-400 hover:text-indigo-300 font-medium"
              >
                <Download className="w-4 h-4" /> Télécharger le QR Code
              </a>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-col">
              <div className="flex justify-between items-center mb-3">
                <h4 className="text-sm font-semibold text-slate-300 flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-indigo-400" /> Simulation App
                </h4>
                <div className="flex bg-slate-900 rounded-lg p-1 border border-slate-800">
                  <button
                    onClick={() => setSimulatedDevice('android')}
                    className={`px-2 py-1 rounded text-[10px] font-medium transition ${
                      simulatedDevice === 'android' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    Android
                  </button>
                  <button
                    onClick={() => setSimulatedDevice('ios')}
                    className={`px-2 py-1 rounded text-[10px] font-medium transition ${
                      simulatedDevice === 'ios' ? 'bg-indigo-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    iOS
                  </button>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex-1 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="text-xs text-slate-400">App cible : <span className="text-white font-medium">{item.packageName || 'com.assaneai.assane'}</span></div>
                  <div className="text-xs text-slate-400">Schéma : <span className="text-indigo-400 font-mono">assane://</span></div>
                  <div className="p-2 bg-slate-950 rounded-lg border border-slate-800 text-[11px] text-slate-300 font-mono">
                    Route : {item.route || '/home'}
                  </div>
                </div>

                <a
                  href={item.convertedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 w-full bg-indigo-600 hover:bg-indigo-500 text-white py-2 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition"
                >
                  <ExternalLink className="w-4 h-4" /> Tester la redirection
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="bg-slate-800 hover:bg-slate-700 text-white px-5 py-2 rounded-xl text-sm font-medium transition"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
