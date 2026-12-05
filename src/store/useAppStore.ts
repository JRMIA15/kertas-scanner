import { create } from 'zustand';
import type { QuadPoints, RotationDegrees } from '../types/scanner';
import { applyTheme, getInitialTheme, type ThemeMode } from '../utils/theme';

export type AppScreen =
  | { name: 'home' }
  | { name: 'camera'; appendToDocId?: string }
  | {
      name: 'crop';
      mode: 'new-single' | 're-crop';
      documentId?: string;
      pageId?: string;
      rawBlob: Blob;
      rawWidth: number;
      rawHeight: number;
      initialQuad: QuadPoints;
      initialRotation?: RotationDegrees;
    }
  | { name: 'editor'; documentId: string; initialPageId?: string };

export type OpencvStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface BatchProgress {
  label: string;
  current: number;
  total: number;
}

interface AppState {
  screen: AppScreen;
  theme: ThemeMode;
  opencvStatus: OpencvStatus;
  opencvError: string | null;
  batchProgress: BatchProgress | null;
  globalError: string | null;

  setScreen: (screen: AppScreen) => void;
  goHome: () => void;
  toggleTheme: () => void;
  setOpencvStatus: (status: OpencvStatus, error?: string | null) => void;
  setBatchProgress: (progress: BatchProgress | null) => void;
  setGlobalError: (message: string | null) => void;
}

const initialTheme = getInitialTheme();
applyTheme(initialTheme);

export const useAppStore = create<AppState>((set) => ({
  screen: { name: 'home' },
  theme: initialTheme,
  opencvStatus: 'idle',
  opencvError: null,
  batchProgress: null,
  globalError: null,

  setScreen: (screen) => set({ screen }),
  goHome: () => set({ screen: { name: 'home' } }),
  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === 'light' ? 'dark' : 'light';
      applyTheme(next);
      return { theme: next };
    }),
  setOpencvStatus: (opencvStatus, opencvError = null) =>
    set({ opencvStatus, opencvError }),
  setBatchProgress: (batchProgress) => set({ batchProgress }),
  setGlobalError: (globalError) => set({ globalError }),
}));
