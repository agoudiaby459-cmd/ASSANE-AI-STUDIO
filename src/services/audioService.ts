export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string;
  audioUrl: string;
  genre: string;
  isFavorite?: boolean;
}

class AudioService {
  private audioElement: HTMLAudioElement;
  private queue: Track[] = [];
  private currentIndex: number = 0;
  private listeners: { [key: string]: Function[] } = {};

  constructor() {
    this.audioElement = new Audio();
    this.audioElement.addEventListener('timeupdate', () => {
      this.emit('timeupdate', this.audioElement.currentTime);
    });
    this.audioElement.addEventListener('ended', () => {
      this.emit('ended');
      this.next();
    });
    this.audioElement.addEventListener('play', () => {
      this.emit('play', true);
    });
    this.audioElement.addEventListener('pause', () => {
      this.emit('pause', false);
    });
  }

  public setQueue(tracks: Track[], startIndex: number = 0) {
    this.queue = tracks;
    this.currentIndex = startIndex;
    if (this.queue.length > 0) {
      this.loadAndPlayCurrent();
    }
  }

  public loadAndPlayCurrent() {
    const currentTrack = this.getCurrentTrack();
    if (currentTrack) {
      this.audioElement.src = currentTrack.audioUrl;
      this.audioElement.play().catch(err => {
        console.error("Erreur de lecture audio :", err);
      });
      this.emit('trackchange', currentTrack);
    }
  }

  public play() {
    this.audioElement.play();
  }

  public pause() {
    this.audioElement.pause();
  }

  public togglePlay() {
    if (this.audioElement.paused) {
      this.play();
    } else {
      this.pause();
    }
  }

  public seek(time: number) {
    this.audioElement.currentTime = time;
  }

  public setVolume(volume: number) {
    this.audioElement.volume = Math.max(0, Math.min(1, volume));
  }

  public next() {
    if (this.queue.length === 0) return;
    this.currentIndex = (this.currentIndex + 1) % this.queue.length;
    this.loadAndPlayCurrent();
  }

  public previous() {
    if (this.queue.length === 0) return;
    this.currentIndex = (this.currentIndex - 1 + this.queue.length) % this.queue.length;
    this.loadAndPlayCurrent();
  }

  public getCurrentTrack(): Track | null {
    return this.queue[this.currentIndex] || null;
  }

  public isPlaying(): boolean {
    return !this.audioElement.paused;
  }

  public on(event: string, callback: Function) {
    if (!this.listeners[event]) {
      this.listeners[event] = [];
    }
    this.listeners[event].push(callback);
  }

  public off(event: string, callback: Function) {
    if (!this.listeners[event]) return;
    this.listeners[event] = this.listeners[event].filter(cb => cb !== callback);
  }

  private emit(event: string, data?: any) {
    if (!this.listeners[event]) return;
    this.listeners[event].forEach(cb => cb(data));
  }
}

export const audioService = new AudioService();
