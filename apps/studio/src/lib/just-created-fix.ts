import { create } from 'zustand';

interface JustCreatedFix {
  id: string | null;
  mark(id: string): void;
  clear(): void;
}

export const useJustCreatedFix = create<JustCreatedFix>((set) => ({
  id: null,
  mark: (id) => set({ id }),
  clear: () => set({ id: null }),
}));
