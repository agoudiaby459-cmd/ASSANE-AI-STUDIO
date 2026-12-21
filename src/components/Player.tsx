import React, { useState, useEffect } from 'react';
import { Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Shuffle, Repeat, Heart, Music } from 'lucide-react';
import { Track } from '../services/storageService';
import { audioService } from '../services/audioService';

interface PlayerProps {
  currentTrack: Track | null;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleFavorite: (trackId: string) => void;
}

export const Player: React.FC<PlayerProps> = ({
  currentTrack,
  isPlaying,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleFavorite,
}) => {
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);

  useEffect(() => {
    const updateProgress = () => {
      setProgress(audioService.getCurrentTime());
      setDuration(audioService.getDuration() || 0);
    };

    const interval = setInterval(updateProgress, 500);
    return () => clearInterval(interval);
  }, [currentTrack]);

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    setProgress(newTime);
    audioService.seek(newTime);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVol = parseFloat(e.target.value);
    setVolume(newVol);
    setIsMuted(newVol === 0);
    audioService.setVolume(newVol);
  };

  const toggleMute = () => {
    if (isMuted) {
      setIsMuted(false);
      audioService.setVolume(volume);
    } else {
      setIsMuted(true);
      audioService.setVolume(0);
    }
  };

  const formatTime = (secs: number) => {
    const minutes = Math.floor(secs / 60);
    const remainingSecs = Math.floor(secs % 60);
    return `${minutes}:${remainingSecs < 10 ? '0' : ''}${remainingSecs}`;
  };

  if (!currentTrack) {
    return (
      <div className="fixed bottom-0 left-0 right-0 bg-slate-900 border-t border-slate-800 text-white px-4 py-3 flex items-center justify-between z-50">
        <div className="flex items-center space-x-3">
          <div className="w-12 h-12 bg-slate-800 rounded-md flex items-center justify-center text-slate-500">
            <Music className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-400">Aucune piste en lecture</p>
            <p className="text-xs text-slate-600">Mon Espace ASSANE</p>
          </div>
        </div>
        <div className="flex items-center space-x-4 text-slate-500">
          <SkipBack className="w-5 h-5 cursor-not-allowed" />
          <div className="w-10 h-10 rounded-full bg-slate-800 flex items-center justify-center cursor-not-allowed">
            <Play className="w-5 h-5 text-slate-500" />
          </div>
          <SkipForward className="w-5 h-5 cursor-not-allowed" />
        </div>
        <div className="hidden md:flex items-center space-x-2 w-32">
          <Volume2 className="w-5 h-5 text-slate-500" />
          <div className="w-full h-1 bg-slate-800 rounded-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="fixed bottom-0 left-0 right-0 bg-slate-900 border-t border-slate-800 text-white px-4 py-3 flex flex-col md:flex-row items-center justify-between z-50 shadow-2xl">
      {/* Track Info */}
      <div className="flex items-center space-x-3 w-full md:w-1/4 mb-2 md:mb-0">
        <img
          src={currentTrack.coverUrl}
          alt={currentTrack.title}
          className="w-12 h-12 rounded-md object-cover shadow-md"
        />
        <div className="overflow-hidden">
          <h4 className="text-sm font-semibold truncate text-slate-100">{currentTrack.title}</h4>
          <p className="text-xs text-slate-400 truncate">{currentTrack.artist}</p>
        </div>
        <button
          onClick={() => onToggleFavorite(currentTrack.id)}
          className={`p-1.5 rounded-full transition ${currentTrack.isFavorite ? 'text-red-500 bg-red-500/10' : 'text-slate-400 hover:text-white'}`}
          title="Favoris"
        >
          <Heart className={`w-4 h-4 ${currentTrack.isFavorite ? 'fill-current' : ''}`} />
        </button>
      </div>

      {/* Controls & Progress */}
      <div className="flex flex-col items-center w-full md:w-2/4 space-y-1">
        <div className="flex items-center space-x-6">
          <button
            onClick={() => setIsShuffle(!isShuffle)}
            className={`p-1 transition ${isShuffle ? 'text-indigo-400' : 'text-slate-400 hover:text-white'}`}
            title="Lecture aléatoire"
          >
            <Shuffle className="w-4 h-4" />
          </button>
          <button
            onClick={onPrev}
            className="p-1 text-slate-300 hover:text-white transition"
            title="Précédent"
          >
            <SkipBack className="w-5 h-5" />
          </button>
          <button
            onClick={onTogglePlay}
            className="p-3 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white transition shadow-lg transform hover:scale-105"
            title={isPlaying ? 'Pause' : 'Lecture'}
          >
            {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-current" />}
          </button>
          <button
            onClick={onNext}
            className="p-1 text-slate-300 hover:text-white transition"
            title="Suivant"
          >
            <SkipForward className="w-5 h-5" />
          </button>
          <button
            onClick={() => setIsRepeat(!isRepeat)}
            className={`p-1 transition ${isRepeat ? 'text-indigo-400' : 'text-slate-400 hover:text-white'}`}
            title="Répéter"
          >
            <Repeat className="w-4 h-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="flex items-center space-x-2 w-full max-w-md text-xs text-slate-400">
          <span>{formatTime(progress)}</span>
          <input
            type="range"
            min={0}
            max={duration || 100}
            value={progress}
            onChange={handleSeek}
            className="w-full h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
          />
          <span>{formatTime(duration)}</span>
        </div>
      </div>

      {/* Volume & Extra */}
      <div className="hidden md:flex items-center justify-end space-x-3 w-1/4">
        <button
          onClick={toggleMute}
          className="text-slate-400 hover:text-white transition"
          title={isMuted ? 'Activer le son' : 'Couper le son'}
        >
          {isMuted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={isMuted ? 0 : volume}
          onChange={handleVolumeChange}
          className="w-24 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
        />
      </div>
    </div>
  );
};
