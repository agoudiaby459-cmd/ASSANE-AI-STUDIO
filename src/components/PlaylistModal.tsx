import React, { useState } from 'react';
import { X, Plus, ListMusic, Check } from 'lucide-react';
import { Playlist, Track } from '../services/storageService';

interface PlaylistModalProps {
  isOpen: boolean;
  onClose: () => void;
  playlists: Playlist[];
  trackToAddToPlaylist: Track | null;
  onCreatePlaylist: (name: string, description: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
}

export const PlaylistModal: React.FC<PlaylistModalProps> = ({
  isOpen,
  onClose,
  playlists,
  trackToAddToPlaylist,
  onCreatePlaylist,
  onAddTrackToPlaylist,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [addedMessage, setAddedMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreatePlaylist(newName.trim(), newDesc.trim());
    setNewName('');
    setNewDesc('');
    setIsCreating(false);
  };

  const handleSelectPlaylist = (playlistId: string) => {
    if (trackToAddToPlaylist) {
      onAddTrackToPlaylist(playlistId, trackToAddToPlaylist.id);
      setAddedMessage('Morceau ajouté avec succès à la playlist !');
      setTimeout(() => {
        setAddedMessage(null);
        onClose();
      }, 1200);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-800/40">
          <div className="flex items-center space-x-2">
            <ListMusic className="w-5 h-5 text-indigo-500" />
            <h3 className="text-lg font-semibold text-white">
              {trackToAddToPlaylist ? 'Ajouter à une playlist' : 'Gestion des Playlists'}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white transition p-1 rounded-lg hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          {addedMessage && (
            <div className="mb-4 p-3 bg-indigo-900/50 border border-indigo-500/50 text-indigo-200 rounded-lg flex items-center space-x-2 text-sm">
              <Check className="w-4 h-4 text-indigo-400" />
              <span>{addedMessage}</span>
            </div>
          )}

          {trackToAddToPlaylist && (
            <div className="mb-4 p-3 bg-slate-800/60 rounded-xl flex items-center space-x-3">
              <img
                src={trackToAddToPlaylist.coverUrl}
                alt={trackToAddToPlaylist.title}
                className="w-12 h-12 rounded object-cover"
              />
              <div className="overflow-hidden">
                <p className="text-xs text-indigo-400 font-medium uppercase tracking-wider">Morceau sélectionné</p>
                <h4 className="text-sm font-semibold text-white truncate">{trackToAddToPlaylist.title}</h4>
                <p className="text-xs text-slate-400 truncate">{trackToAddToPlaylist.artist}</p>
              </div>
            </div>
          )}

          {isCreating ? (
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Nom de la playlist</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex: Mes favoris ASSANE 🎵"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-white text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Description (optionnelle)</label>
                <textarea
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Description de votre playlist..."
                  rows={2}
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-white text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-medium rounded-lg transition"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg transition shadow-lg"
                >
                  Créer
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <button
                onClick={() => setIsCreating(true)}
                className="w-full py-2.5 px-4 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 rounded-xl flex items-center justify-center space-x-2 text-sm font-medium transition"
              >
                <Plus className="w-4 h-4" />
                <span>Créer une nouvelle playlist</span>
              </button>

              <div className="max-h-60 overflow-y-auto space-y-2 mt-3 pr-1">
                {playlists.map((playlist) => (
                  <div
                    key={playlist.id}
                    onClick={() => trackToAddToPlaylist && handleSelectPlaylist(playlist.id)}
                    className="p-3 bg-slate-800/40 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 rounded-xl flex items-center justify-between cursor-pointer transition"
                  >
                    <div>
                      <h4 className="text-sm font-medium text-white">{playlist.name}</h4>
                      <p className="text-xs text-slate-400">{playlist.trackIds.length} morceau(x)</p>
                    </div>
                    {trackToAddToPlaylist && (
                      <span className="text-xs bg-indigo-600/20 text-indigo-400 px-2.5 py-1 rounded-lg border border-indigo-500/30">
                        Ajouter
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
