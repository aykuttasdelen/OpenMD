import { useCallback, useEffect, useRef, useState } from 'react';
import type { EditorHandle } from '../components/Editor';
import type {
  HistorySettings,
  HistoryStats,
  RecoverFileResult,
  Tab,
} from '../types/electron';
import { createTabId } from './useTabs';

const DEFAULT_HISTORY_SETTINGS: HistorySettings = {
  enabled: true,
  maxVersionsPerFile: 50,
  autosaveIntervalMinutes: 3,
};

function isPathInsideDir(filePath: string, dirPath: string): boolean {
  if (!dirPath) return false;
  if (dirPath.endsWith('/') || dirPath.endsWith('\\')) {
    return filePath.startsWith(dirPath);
  }
  return filePath.startsWith(`${dirPath}/`) || filePath.startsWith(`${dirPath}\\`);
}

export interface UseHistoryOptions {
  settingsModalOpen: boolean;
  tabs: Tab[];
  setTabs: React.Dispatch<React.SetStateAction<Tab[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  openFileInTab: (filePath: string, name: string, content: string) => void;
  clearExternalConflict: (tabId: string) => void;
  rootFolderPath: string | undefined;
  handleRefreshTree: () => Promise<void>;
  editorRef: React.RefObject<EditorHandle | null>;
}

export interface UseHistoryReturn {
  historyModalOpen: boolean;
  setHistoryModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  historyModalInitialTab: 'current' | 'deleted';
  historySettings: HistorySettings;
  historyStats: HistoryStats | null;
  refreshHistoryStats: () => Promise<void>;
  openHistoryModal: (initialTab?: 'current' | 'deleted') => void;
  handleUpdateHistorySettings: (next: HistorySettings) => Promise<void>;
  handleClearAllHistory: () => Promise<void>;
  handleHistoryRestored: (filePath: string, restoredContent: string) => void;
  handleHistoryOpenCopy: (title: string, content: string) => void;
  handleHistoryRecovered: (result: RecoverFileResult) => void;
}

/**
 * Manages version history settings, statistics, modal state, and restore/recovery actions.
 */
export function useHistory(options: UseHistoryOptions): UseHistoryReturn {
  const {
    settingsModalOpen,
    tabs,
    setTabs,
    setActiveTabId,
    openFileInTab,
    clearExternalConflict,
    rootFolderPath,
    handleRefreshTree,
    editorRef,
  } = options;

  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyModalInitialTab, setHistoryModalInitialTab] = useState<'current' | 'deleted'>('current');
  const [historySettings, setHistorySettings] = useState<HistorySettings>(DEFAULT_HISTORY_SETTINGS);
  const [historyStats, setHistoryStats] = useState<HistoryStats | null>(null);

  const tabsRef = useRef<Tab[]>(tabs);
  tabsRef.current = tabs;

  const syncHistoryState = useCallback(async (includeStats: boolean, isCancelled?: () => boolean) => {
    const api = window.electronAPI;
    if (!api) return;
    if (api.historyGetSettings) {
      try {
        const nextSettings = await api.historyGetSettings();
        if (!isCancelled?.()) {
          setHistorySettings(nextSettings);
        }
      } catch (err) {
        console.warn('Failed to load history settings:', err);
      }
    }
    if (includeStats && api.historyGetStats) {
      try {
        const nextStats = await api.historyGetStats();
        if (!isCancelled?.()) {
          setHistoryStats(nextStats);
        }
      } catch (err) {
        console.warn('Failed to fetch history stats:', err);
      }
    }
  }, []);

  const refreshHistoryStats = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.historyGetStats) return;
    try {
      const nextStats = await api.historyGetStats();
      setHistoryStats(nextStats);
    } catch (err) {
      console.warn('Failed to fetch history stats:', err);
    }
  }, []);

  // Load version history settings on mount
  useEffect(() => {
    let cancelled = false;
    void syncHistoryState(false, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [syncHistoryState]);

  // Refresh version history settings & stats whenever SettingsModal opens
  useEffect(() => {
    if (!settingsModalOpen) return;
    let cancelled = false;
    void syncHistoryState(true, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [settingsModalOpen, syncHistoryState]);

  const handleUpdateHistorySettings = useCallback(async (next: HistorySettings) => {
    const api = window.electronAPI;
    if (!api?.historyUpdateSettings) return;
    const updated = await api.historyUpdateSettings(next);
    setHistorySettings(updated);
    await refreshHistoryStats();
  }, [refreshHistoryStats]);

  const handleClearAllHistory = useCallback(async () => {
    const api = window.electronAPI;
    if (!api?.historyClearAll) return;
    await api.historyClearAll();
    await refreshHistoryStats();
  }, [refreshHistoryStats]);

  const openHistoryModal = useCallback((initialTab: 'current' | 'deleted' = 'current') => {
    setHistoryModalInitialTab(initialTab);
    setHistoryModalOpen(true);
  }, []);

  const handleHistoryRestored = useCallback((filePath: string, restoredContent: string) => {
    setTabs(prev => prev.map(t => (
      t.filePath === filePath
        ? {
            ...t,
            content: restoredContent,
            savedContent: restoredContent,
            isModified: false,
          }
        : t
    )));
    const matching = tabsRef.current.filter(t => t.filePath === filePath);
    matching.forEach(t => clearExternalConflict(t.id));
    setTimeout(() => editorRef.current?.focus(), 60);
    void refreshHistoryStats();
  }, [setTabs, clearExternalConflict, editorRef, refreshHistoryStats]);

  const handleHistoryOpenCopy = useCallback((title: string, content: string) => {
    const newTab: Tab = {
      id: createTabId(),
      title,
      filePath: undefined,
      content,
      savedContent: '',
      isModified: true,
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.id);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [setTabs, setActiveTabId, editorRef]);

  const handleHistoryRecovered = useCallback((result: RecoverFileResult) => {
    const existing = tabsRef.current.find(t => t.filePath === result.filePath);
    if (existing) {
      setTabs(prev => prev.map(t => (
        t.filePath === result.filePath
          ? {
              ...t,
              title: result.fileName,
              content: result.content,
              savedContent: result.content,
              isModified: false,
            }
          : t
      )));
      setActiveTabId(existing.id);
      setTimeout(() => editorRef.current?.focus(), 60);
    } else {
      openFileInTab(result.filePath, result.fileName, result.content);
    }

    if (rootFolderPath && isPathInsideDir(result.filePath, rootFolderPath)) {
      handleRefreshTree().catch(err => console.warn('Failed to refresh tree after recovery:', err));
    }
    void refreshHistoryStats();
  }, [setTabs, setActiveTabId, editorRef, openFileInTab, rootFolderPath, handleRefreshTree, refreshHistoryStats]);

  return {
    historyModalOpen,
    setHistoryModalOpen,
    historyModalInitialTab,
    historySettings,
    historyStats,
    refreshHistoryStats,
    openHistoryModal,
    handleUpdateHistorySettings,
    handleClearAllHistory,
    handleHistoryRestored,
    handleHistoryOpenCopy,
    handleHistoryRecovered,
  };
}
