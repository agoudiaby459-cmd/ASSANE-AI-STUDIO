import { ConversionItem } from '../hooks/useConversion';

const STORAGE_KEY = 'assane_linkconverter_history_v1';

export const storageService = {
  getConversions(): ConversionItem[] {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (!data) return [];
      return JSON.parse(data);
    } catch (error) {
      console.error('Erreur de lecture du stockage local ASSANE AI:', error);
      return [];
    }
  },

  saveConversions(items: ConversionItem[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (error) {
      console.error('Erreur d\'écriture du stockage local ASSANE AI:', error);
    }
  },

  clearConversions(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      console.error('Erreur de suppression du stockage local ASSANE AI:', error);
    }
  }
};
