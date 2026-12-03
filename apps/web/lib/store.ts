'use client';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AppState {
  organizationId: string | null;
  repositoryId: string | null;
  branch: string | null;
  theme: 'dark' | 'light';
  sidebarOpen: boolean;
  setOrganization: (id: string | null) => void;
  setRepository: (id: string | null, branch?: string | null) => void;
  setBranch: (b: string | null) => void;
  setTheme: (t: 'dark' | 'light') => void;
  setSidebarOpen: (o: boolean) => void;
}

/** Global client state: workspace selection and UI preferences (persisted locally, no secrets). */
export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      organizationId: null,
      repositoryId: null,
      branch: null,
      theme: 'dark',
      sidebarOpen: false,
      setOrganization: (organizationId) => set({ organizationId, repositoryId: null, branch: null }),
      setRepository: (repositoryId, branch = null) => set({ repositoryId, branch }),
      setBranch: (branch) => set({ branch }),
      setTheme: (theme) => set({ theme }),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    }),
    { name: 'codemind-ui', partialize: (s) => ({ organizationId: s.organizationId, repositoryId: s.repositoryId, branch: s.branch, theme: s.theme }) },
  ),
);
