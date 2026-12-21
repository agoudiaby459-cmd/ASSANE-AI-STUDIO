import { useState, useEffect } from 'react';
import { storageService } from '../services/storageService';

export interface ConversionItem {
  id: string;
  title: string;
  originalUrl: string;
  convertedUrl: string;
  type: 'DEEP_LINK' | 'UNIVERSAL' | 'SHORT' | 'QR';
  packageName?: string;
  route?: string;
  createdAt: string;
}

export function useConversion() {
  const [items, setItems] = useState<ConversionItem[]>([]);

  useEffect(() => {
    const loaded = storageService.getConversions();
    setItems(loaded);
  }, []);

  const addConversion = (newItemData: Omit<ConversionItem, 'id' | 'createdAt'>) => {
    const newItem: ConversionItem = {
      ...newItemData,
      id: 'conv_' + Date.now() + Math.random().toString(36).substring(2, 7),
      createdAt: new Date().toISOString(),
    };

    const updated = [newItem, ...items];
    setItems(updated);
    storageService.saveConversions(updated);
    return newItem;
  };

  const deleteConversion = (id: string) => {
    const updated = items.filter(item => item.id !== id);
    setItems(updated);
    storageService.saveConversions(updated);
  };

  const clearAllConversions = () => {
    setItems([]);
    storageService.clearConversions();
  };

  return {
    items,
    addConversion,
    deleteConversion,
    clearAllConversions,
  };
}
