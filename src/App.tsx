import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
import { Player } from './components/Player';
import { TrackList } from './components/TrackList';
import { PlaylistModal } from './components/PlaylistModal';
import { storageService, Track, Playlist } from './services/storageService';
import { audioService } from './services/audioService';
import { Music, Heart, Download, Plus, Sparkles, Play } from 'lucide-react';

export function App() {
  const [currentView, setCurrentView] = useState<'home' | 'explorer' | 'favorites' | 'offline' | 'playlist'>('home');
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [trackToAddToPlaylist, setTrackToAddToPlaylist] = useState<Track | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState(false);

  useEffect(() => {
    setTracks(storageService.getTracks());
    setPlaylists(storageService.getPlaylists());
  }, []);

  const handleToggleFavorite = (trackId: string) => {
    storageService.toggleFavorite(trackId);
    setTracks(storageService.getTracks());
    if (currentTrack?.id === trackId) {
      setCurrentTrack({ ...currentTrack, isFavorite: !currentTrack.isFavorite });
    }
  };

  const handlePlayTrack = (track: Track) => {
    setCurrentTrack(track);
    setIsPlaying(true);
    audioService.play(track.audioUrl);
  };

  const handleTogglePlay = () => {
    if (!currentTrack && tracks.length > 0) {
      handlePlayTrack(tracks[0]);
      return;
    }
    if (isPlaying) {
      audioService.pause();
      setIsPlaying(false);
    } else if (currentTrack) {
      audioService.resume();
      setIsPlaying(true);
    }
  };

  const handleNext = () => {
    if (!currentTrack || tracks.length === 0) return;
    const currentIndex = tracks.findIndex((t) => t.id === currentTrack.id);
    const nextIndex = (currentIndex + 1) % tracks.length;
    handlePlayTrack(tracks[nextIndex]);
  };

  const handlePrev = () => {
    if (!currentTrack || tracks.length === 0) return;
    const currentIndex = tracks.findIndex((t) => t.id === currentTrack.id);
    const prevIndex = (currentIndex - 1 + tracks.length) % tracks.length;
    handlePlayTrack(tracks[prevIndex]);
  };

  const handleCreatePlaylist = (name: string, description: string) => {
    storageService.createPlaylist(name, description);
    setPlaylists(storageService.getPlaylists());
  };

  const handleAddTrackToPlaylist = (playlistId: string, trackId: string) => {
    storageService.addTrackToPlaylist(playlistId, trackId);
    setPlaylists(storageService.getPlaylists());
  };

  const openAddToPlaylistModal = (track: Track) => {
    setTrackToAddToPlaylist(track);
    setIsPlaylistModalOpen(true);
  };

  // Filter tracks based on current view & search
  const getFilteredTracks = () => {
    let result = tracks;

    if (currentView === 'favorites') {
      result = result.filter((t) => t.isFavorite);
    } else if (currentView === 'offline') {
      result = result.filter((t) => t.isDownloaded);
    } else if (currentView === 'playlist' && activePlaylistId) {
      const playlist = playlists.find((p) => p.id === activePlaylistId);
      if (playlist) {
        result = result.filter((t) => playlist.trackIds.includes(t.id));
      }
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q) || t.album.toLowerCase().includes(q)
      );
    }

    return result;
  };

  const filteredTracks = getFilteredTracks();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-indigo-500 selection:text-white pb-24">
      {/* Header */}
      <Header
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        isOfflineMode={isOfflineMode}
        onToggleOfflineMode={() => setIsOfflineMode(!isOfflineMode)}
      />

      <div className="flex flex-1 pt-16">
        {/* Sidebar */}
        <Sidebar
          currentView={currentView}
          onSelectView={(view) => {
            setCurrentView(view);
            setActivePlaylistId(null);
          }}
          playlists={playlists}
          activePlaylistId={activePlaylistId}
          onSelectPlaylist={(id) => {
            setCurrentView('playlist');
            setActivePlaylistId(id);
          }}
          onOpenNewPlaylistModal={() => {
            setTrackToAddToPlaylist(null);
            setIsPlaylistModalOpen(true);
          }}
        />

        {/* Main Content Area */}
        <main className="flex-1 md:ml-64 p-6 lg:p-8 overflow-y-auto min-h-[calc(100vh-4rem-5rem)]">
          {/* Hero Banner (Home View) */}
          {currentView === 'home' && !searchQuery && (
            <div className="mb-8 rounded-3xl bg-gradient-to-r from-indigo-900 via-purple-900 to-slate-900 p-8 md:p-10 border border-indigo-500/20 shadow-2xl relative overflow-hidden">
              <div className="absolute right-0 bottom-0 translate-x-8 translate-y-8 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
              <div className="max-w-2xl relative z-10">
                <div className="inline-flex items-center space-x-2 px-3 py-1 bg-indigo-500/20 border border-indigo-400/30 rounded-full text-indigo-300 text-xs font-semibold mb-4">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Mon Espace ASSANE - Streaming Musical Autonome</span>
                </div>
                <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight text-white mb-4">
                  Écoutez la musique qui vous inspire. 🎵
                </h1>
                <p className="text-slate-300 text-sm md:text-base mb-6 leading-relaxed">
                  Propulsé par <strong className="text-indigo-400">ASSANE AI</strong>. Profitez de vos morceaux favoris, créez des playlists illimitées et vivez l'expérience hors-ligne en toute liberté.
                </p>
                {tracks.length > 0 && (
                  <button
                    onClick={() => handlePlayTrack(tracks[0])}
                    className="px-6 py-3 bg-white text-slate-950 font-bold rounded-full shadow-lg hover:bg-slate-200 transition flex items-center space-x-2 transform hover:scale-105"
                  >
                    <Play className="w-5 h-5 fill-current" />
                    <span>Lecture immédiate</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* View Title */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-2xl font-bold text-white capitalize">
                {currentView === 'home'
                  ? 'Morceaux Populaires'
                  : currentView === 'explorer'
                  ? 'Explorer le Catalogue'
                  : currentView === 'favorites'
                  ? 'Mes Morceaux Favoris ❤️'
                  : currentView === 'offline'
                  ? 'Mode Hors-Ligne'
                  : playlists.find((p) => p.id === activePlaylistId)?.name || 'Playlist'}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {filteredTracks.length} morceau(x) disponible(s)
              </p>
            </div>
          </div>

          {/* Tracks Table */}
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl overflow-hidden shadow-xl backdrop-blur-md">
            <TrackList
              tracks={filteredTracks}
              currentTrack={currentTrack}
              isPlaying={isPlaying}
              onPlayTrack={handlePlayTrack}
              onToggleFavorite={handleToggleFavorite}
              onAddToPlaylist={openAddToPlaylistModal}
            />
          </div>
        </main>
      </div>

      {/* Sticky Audio Player Bar */}
      <Player
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onNext={handleNext}
        onPrev={handlePrev}
        onToggleFavorite={handleToggleFavorite}
      />

      {/* Playlist Modal */}
      <PlaylistModal
        isOpen={isPlaylistModalOpen}
        onClose={() => setIsPlaylistModalOpen(false)}
        playlists={playlists}
        trackToAddToPlaylist={trackToAddToPlaylist}
        onCreatePlaylist={handleCreatePlaylist}
        onAddTrackToPlaylist={handleAddTrackToPlaylist}
      />
    </div>
  );
}
