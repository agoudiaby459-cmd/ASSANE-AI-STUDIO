import React from 'react';
import { Play, Heart, Plus, Download, Trash2, Music } from 'lucide-react';
import { Track } from '../services/storageService';

interface TrackListProps {
  tracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onPlayTrack: (track: Track) => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToPlaylist: (track: Track) => void;
  onDeleteTrack?: (trackId: string) => void;
  showDelete?: boolean;
}

export const TrackList: React.FC<TrackListProps> = ({
  tracks,
  currentTrack,
  isPlaying,
  onPlayTrack,
  onToggleFavorite,
  onAddToPlaylist,
  onDeleteTrack,
  showDelete = false,
}) => {
  if (tracks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center text-slate-400">
        <Music className="w-12 h-12 mb-3 text-slate-600" />
        <p className="text-lg font-medium text-slate-300">Aucun morceau disponible</p>
        <p className="text-sm text-slate-500 mt-1">Ajoutez de la musique pour commencer votre écoute.</p>
      </div>
    );
  }

  const formatDuration = (secs: number) => {
    const minutes = Math.floor(secs / 60);
    const remainingSecs = Math.floor(secs % 60);
    return `${minutes}:${remainingSecs < 10 ? '0' : ''}${remainingSecs}`;
  };

  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full text-left text-sm text-slate-300">
        <thead className="bg-slate-800/50 text-xs uppercase text-slate-400 border-b border-slate-700/50">
          <tr>
            <th scope="col" className="py-3 px-4 w-12 text-center">#</th>
            <th scope="col" className="py-3 px-4">Titre</th>
            <th scope="col" className="py-3 px-4 hidden md:table-cell">Album</th>
            <th scope="col" className="py-3 px-4 text-right">Durée</th>
            <th scope="col" className="py-3 px-4 text-center w-36">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/60">
          {tracks.map((track, index) => {
            const isCurrent = currentTrack?.id === track.id;
            return (
              <tr
                key={track.id}
                className={`hover:bg-slate-800/40 transition group ${
                  isCurrent ? 'bg-indigo-950/30 text-indigo-400 font-semibold' : ''
                }`}
              >
                <td className="py-3 px-4 text-center text-slate-500">
                  <button
                    onClick={() => onPlayTrack(track)}
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-indigo-600 hover:text-white transition group-hover:flex"
                  >
                    {isCurrent && isPlaying ? (
                      <span className="flex space-x-0.5 items-end h-3">
                        <span className="w-0.5 bg-indigo-400 h-full animate-bounce" />
                        <span className="w-0.5 bg-indigo-400 h-2/3 animate-bounce delay-75" />
                        <span className="w-0.5 bg-indigo-400 h-1/3 animate-bounce delay-150" />
                      </span>
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                  <span className="group-hover:hidden">{index + 1}</span>
                </td>
                <td className="py-3 px-4 flex items-center space-x-3">
                  <img
                    src={track.coverUrl}
                    alt={track.title}
                    className="w-10 h-10 rounded object-cover shadow-sm flex-shrink-0"
                  />
                  <div className="overflow-hidden">
                    <p className={`truncate font-medium ${isCurrent ? 'text-indigo-400' : 'text-white'}`}>
                      {track.title}
                    </p>
                    <p className="text-xs text-slate-400 truncate">{track.artist}</p>
                  </div>
                </td>
                <td className="py-3 px-4 hidden md:table-cell text-slate-400 truncate max-w-xs">
                  {track.album}
                </td>
                <td className="py-3 px-4 text-right text-slate-400 font-mono text-xs">
                  {formatDuration(track.duration)}
                </td>
                <td className="py-3 px-4 text-center">
                  <div className="flex items-center justify-center space-x-1">
                    <button
                      onClick={() => onToggleFavorite(track.id)}
                      className={`p-1.5 rounded-full transition ${track.isFavorite ? 'text-red-500 bg-red-500/10' : 'text-slate-400 hover:text-white'}`}
                      title="Favoris"
                    >
                      <Heart className={`w-4 h-4 ${track.isFavorite ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      onClick={() => onAddToPlaylist(track)}
                      className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-700/50 transition"
                      title="Ajouter à une playlist"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => alert(`Téléchargement de "${track.title}" en cours (Mode Hors-ligne ASSANE)`)}
                      className={`p-1.5 rounded-full transition ${track.isDownloaded ? 'text-indigo-400 bg-indigo-500/10' : 'text-slate-400 hover:text-white'}`}
                      title="Télécharger (Hors-ligne)"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    {showDelete && onDeleteTrack && (
                      <button
                        onClick={() => onDeleteTrack(track.id)}
                        className="p-1.5 rounded-full text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition"
                        title="Supprimer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
