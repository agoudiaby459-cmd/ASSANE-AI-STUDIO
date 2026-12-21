import { Track } from './audioService';

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: string;
}

class StorageService {
  private FAVORITES_KEY = 'assane_music_favorites';
  private PLAYLISTS_KEY = 'assane_music_playlists';
  private RECENT_KEY = 'assane_music_recent';

  public getFavorites(): string[] {
    try {
      const data = localStorage.getItem(this.FAVORITES_KEY);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      return [];
    }
  }

  public toggleFavorite(trackId: string): string[] {
    const favorites = this.getFavorites();
    let updated: string[];
    if (favorites.includes(trackId)) {
      updated = favorites.filter(id => id !== trackId);
    } else {
      updated = [...favorites, trackId];
    }
    localStorage.setItem(this.FAVORITES_KEY, JSON.stringify(updated));
    return updated;
  }

  public isFavorite(trackId: string): boolean {
    return this.getFavorites().includes(trackId);
  }

  public getPlaylists(): Playlist[] {
    try {
      const data = localStorage.getItem(this.PLAYLISTS_KEY);
      return data ? JSON.parse(data) : [
        {
          id: 'p1',
          name: 'Favoris ASSANE AI',
          description: 'Les sons incontournables de la plateforme',
          trackIds: ['1', '2'],
          createdAt: new Date().toISOString()
        }
      ];
    } catch (e) {
      return [];
    }
  }

  public savePlaylist(playlist: Playlist): Playlist[] {
    const playlists = this.getPlaylists();
    const index = playlists.findIndex(p => p.id === playlist.id);
    let updated: Playlist[];
    if (index >= 0) {
      playlists[index] = playlist;
      updated = [...playlists];
    } else {
      updated = [...playlists, playlist];
    }
    localStorage.setItem(this.PLAYLISTS_KEY, JSON.stringify(updated));
    return updated;
  }

  public deletePlaylist(playlistId: string): Playlist[] {
    const playlists = this.getPlaylists();
    const updated = playlists.filter(p => p.id !== playlistId);
    localStorage.setItem(this.PLAYLISTS_KEY, JSON.stringify(updated));
    return updated;
  }

  public getRecentTracks(): string[] {
    try {
      const data = localStorage.getItem(this.RECENT_KEY);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      return [];
    }
  }

  public addRecentTrack(trackId: string) {
    const recent = this.getRecentTracks().filter(id => id !== trackId);
    const updated = [trackId, ...recent].slice(0, 10);
    localStorage.setItem(this.RECENT_KEY, JSON.stringify(updated));
  }
}

export const storageService = new StorageService();
