import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { FormattingBar } from './components/FormattingBar';
import { Editor, EditorHandle } from './components/Editor';
import { Preview } from './components/Preview';
import { StatusBar, StatusBarHandle } from './components/StatusBar';
import { CommandPalette, CommandItem } from './components/CommandPalette';
import { ExportModal } from './components/ExportModal';
import { OCRModal } from './components/OCRModal';
import { SettingsModal } from './components/SettingsModal';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
import { HistoryModal } from './components/HistoryModal';
import { ExternalChangeBanner, ExternalConflictState } from './components/ExternalChangeBanner';
import { ToastContainer } from './components/ToastContainer';
import { ConfirmModal } from './components/ConfirmModal';

const WorkspaceSearchModal = React.lazy(() => import('./components/WorkspaceSearchModal'));
import { useToast } from './hooks/useToast';
import { useConfirm } from './hooks/useConfirm';
import {
  Tab,
  FileItem,
  ViewMode,
  ThemeMode,
  DiffResult,
  ExternalChangeEvent,
  HistorySettings,
  HistoryStats,
  RecoverFileResult,
  SessionDraftRecord
} from './types/electron';
import { getOpenMDAPI, isTauri } from './api/tauriBridge';
import { DEFAULT_WELCOME_MARKDOWN } from './utils/defaultDocument';
import { useTranslation } from './i18n/LanguageContext';
import { 
  extractOutline, 
  calculateStats, 
  toggleTaskInMarkdown,
  getBasename,
  getDirname,
  isMarkdownFileName,
  getDefaultSaveFilePath,
  getUnsavedTabs,
  getNextUntitledTitle,
  mergeHydratedTabs,
  createSlugger,
  slugifyHeading
} from './utils/markdownUtils';
import { 
  FilePlus, 
  FolderOpen, 
  Save, 
  Sidebar as SidebarIcon, 
  Columns2, 
  FileEdit, 
  Eye, 
  Share2, 
  Sun, 
  Moon, 
  Search,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  CheckCircle2,
  Copy,
  Settings as SettingsIcon,
  FolderCheck,
  X,
  XCircle,
  ScanText,
  History
} from 'lucide-react';

function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-${crypto.randomUUID()}`;
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const DEFAULT_HISTORY_SETTINGS: HistorySettings = {
  enabled: true,
  maxVersionsPerFile: 50,
  autosaveIntervalMinutes: 3
};

function isPathInsideDir(filePath: string, dirPath: string): boolean {
  if (!dirPath) return false;
  if (dirPath.endsWith('/') || dirPath.endsWith('\\')) {
    return filePath.startsWith(dirPath);
  }
  return filePath.startsWith(`${dirPath}/`) || filePath.startsWith(`${dirPath}\\`);
}

function normalizeComparePath(filePath: string): string {
  const trimmed = filePath.replace(/[/\\]+$/, '');
  return trimmed || (filePath.startsWith('/') ? '/' : filePath);
}

/**
 * Immutably splices `children` into the directory matching `dirPath` and clears `hasUnloadedChildren`.
 */
function spliceDirectoryChildren(
  tree: FileItem[],
  dirPath: string,
  children: FileItem[]
): FileItem[] {
  let changed = false;
  const next = tree.map(item => {
    if (item.isDirectory && item.path === dirPath) {
      changed = true;
      const updated: FileItem = { ...item, children };
      delete updated.hasUnloadedChildren;
      return updated;
    }
    if (item.isDirectory && item.children && item.children.length > 0) {
      const updatedChildren = spliceDirectoryChildren(item.children, dirPath, children);
      if (updatedChildren !== item.children) {
        changed = true;
        return { ...item, children: updatedChildren };
      }
    }
    return item;
  });
  return changed ? next : tree;
}

const STORAGE_KEYS = {
  THEME: 'openmd-theme',
  TABS: 'openmd-session-tabs',
  ACTIVE_TAB: 'openmd-session-active-tab',
  ROOT_FOLDER: 'openmd-session-root-folder',
  AUTO_SAVE: 'openmd-auto-save',
  FONT_SIZE: 'openmd-font-size',
  SPLIT_RATIO: 'openmd-split-ratio',
  SIDEBAR_WIDTH: 'openmd-sidebar-width',
  DEFAULT_SAVE_PATH: 'openmd-default-save-path',
  AUTO_SAVE_TO_DEFAULT: 'openmd-auto-save-to-default',
  FILTER_MD_ONLY: 'openmd-filter-md-only',
  DISMISSED_PROMPT: 'openmd-dismissed-save-prompt'
};

const PREF_MIGRATED_LOCAL_STORAGE = 'migrated_local_storage_v1';

function createWelcomeTab(): Tab {
  return {
    id: 'tab-welcome',
    title: 'Hoş Geldiniz.md',
    content: DEFAULT_WELCOME_MARKDOWN,
    savedContent: DEFAULT_WELCOME_MARKDOWN,
    isModified: false
  };
}

function parseStoredTabs(raw: string | null): Tab[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = parsed.filter(
      (item): item is Tab =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.content === 'string' &&
        typeof item.savedContent === 'string' &&
        typeof item.isModified === 'boolean'
    );
    return valid.length > 0 ? valid : null;
  } catch (e) {
    console.warn('Failed to parse saved tabs session:', e);
    return null;
  }
}

function saveTabsToLocalStorage(tabsToSave: Tab[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TABS, JSON.stringify(tabsToSave));
  } catch (e) {
    console.warn('Failed to save tabs session:', e);
  }
}

function tabToDraft(tab: Tab, sortOrder: number): SessionDraftRecord {
  return {
    tabId: tab.id,
    title: tab.title,
    filePath: tab.filePath ?? null,
    content: tab.content,
    savedContent: tab.savedContent,
    isModified: tab.isModified,
    sortOrder,
    updatedAt: Date.now()
  };
}

function draftToTab(draft: SessionDraftRecord): Tab {
  return {
    id: draft.tabId,
    title: draft.title,
    filePath: draft.filePath ?? undefined,
    content: draft.content,
    savedContent: draft.savedContent,
    isModified: draft.isModified
  };
}

export const App: React.FC = () => {
  const { t, language } = useTranslation();
  const { toasts, pushToast, dismissToast } = useToast();
  const { confirmState, confirm: requestConfirm, handleConfirm, handleCancel } = useConfirm();

  // Theme state
  const [theme, setTheme] = useState<ThemeMode>(() => {
    return (localStorage.getItem(STORAGE_KEYS.THEME) as ThemeMode) || 'dark';
  });

  // Tabs state with session restoration (SQLite on Tauri, localStorage on web)
  const [tabs, setTabs] = useState<Tab[]>(() => {
    if (!isTauri()) {
      const savedTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
      if (savedTabs) return savedTabs;
    }
    return [createWelcomeTab()];
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
    if (savedActive && tabs.some(t => t.id === savedActive)) {
      return savedActive;
    }
    return tabs[0]?.id || 'tab-welcome';
  });

  // View state
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteInitialQuery, setCommandPaletteInitialQuery] = useState('');
  const [workspaceSearchOpen, setWorkspaceSearchOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [ocrInitialPdfPath, setOcrInitialPdfPath] = useState<string | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyModalInitialTab, setHistoryModalInitialTab] = useState<'current' | 'deleted'>('current');
  const [historySettings, setHistorySettings] = useState<HistorySettings>(DEFAULT_HISTORY_SETTINGS);
  const [historyStats, setHistoryStats] = useState<HistoryStats | null>(null);
  const [unsavedModalOpen, setUnsavedModalOpen] = useState(false);
  const [pendingCloseAction, setPendingCloseAction] = useState<'window' | 'workspace' | null>(null);

  // Settings & Storage Options
  const [defaultSavePath, setDefaultSavePath] = useState<string | null>(() => {
    return localStorage.getItem(STORAGE_KEYS.DEFAULT_SAVE_PATH) || null;
  });
  const [autoSaveToDefault, setAutoSaveToDefault] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AUTO_SAVE_TO_DEFAULT);
    return saved !== null ? saved === 'true' : true;
  });
  const [filterMdOnly, setFilterMdOnly] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.FILTER_MD_ONLY);
    return saved !== null ? saved === 'true' : true;
  });
  const [dismissedPrompt, setDismissedPrompt] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.DISMISSED_PROMPT) === 'true';
  });

  // Layout sizing state (Resizable Sidebar & Split Pane)
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.SPLIT_RATIO);
    return saved ? parseFloat(saved) : 50;
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.SIDEBAR_WIDTH);
    return saved ? parseInt(saved, 10) : 260;
  });
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isDraggingSidebar, setIsDraggingSidebar] = useState(false);
  const splitPaneRef = useRef<HTMLDivElement>(null);

  // Auto-Save & Font Size Zoom
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.AUTO_SAVE) === 'true';
  });
  const [fontSize, setFontSize] = useState<number>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.FONT_SIZE);
    return saved ? parseInt(saved, 10) : 14;
  });

  // File tree state
  const [rootFolderPath, setRootFolderPath] = useState<string | undefined>(() => {
    return localStorage.getItem(STORAGE_KEYS.ROOT_FOLDER) || undefined;
  });
  const [fileTree, setFileTree] = useState<FileItem[]>([]);

  // Diagnostics & status warnings
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);

  // External file-watcher conflict state (keyed by tabId)
  const [externalConflicts, setExternalConflicts] = useState<Record<string, ExternalConflictState>>({});
  const [externalDiffOpen, setExternalDiffOpen] = useState(false);
  const [externalDiffResult, setExternalDiffResult] = useState<DiffResult | null>(null);
  const [externalDiffLoading, setExternalDiffLoading] = useState(false);
  const [externalBannerBusy, setExternalBannerBusy] = useState(false);

  // Editor & status bar refs (cursorPos is isolated inside StatusBar)
  const editorRef = useRef<EditorHandle>(null);
  const statusBarRef = useRef<StatusBarHandle>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);

  // Session hydration guards for Tauri SQLite drafts
  const sessionHydratedRef = useRef<boolean>(!isTauri());
  const [sessionHydrated, setSessionHydrated] = useState<boolean>(() => !isTauri());
  const useLocalStorageDraftsRef = useRef<boolean>(!isTauri());
  const initialTabsRef = useRef<Tab[]>(tabs);
  const dirtyBeforeHydrationRef = useRef<boolean>(false);

  // Active tab helper
  const activeTab = useMemo(() => {
    return tabs.find(t => t.id === activeTabId) || tabs[0];
  }, [tabs, activeTabId]);

  const baseDir = useMemo(() => {
    if (activeTab?.filePath) {
      return getDirname(activeTab.filePath);
    }
    return rootFolderPath || defaultSavePath || undefined;
  }, [activeTab?.filePath, rootFolderPath, defaultSavePath]);

  // Document outline and stats
  const outlineItems = useMemo(() => {
    return extractOutline(activeTab ? activeTab.content : '');
  }, [activeTab]);

  const stats = useMemo(() => {
    return calculateStats(activeTab ? activeTab.content : '');
  }, [activeTab]);

  // Unsaved tabs list
  const unsavedTabs = useMemo(() => {
    return getUnsavedTabs(tabs);
  }, [tabs]);

  // Apply theme to document element and synchronize native window appearance
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    if (window.electronAPI?.setWindowTheme) {
      window.electronAPI.setWindowTheme(theme);
    }
  }, [theme]);

  // Fetch startup diagnostics (e.g. SQLite history DB availability)
  useEffect(() => {
    let cancelled = false;
    const api = window.electronAPI;
    if (!isTauri() || !api?.getAppDiagnostics) return;

    api.getAppDiagnostics()
      .then((diag) => {
        if (!cancelled) {
          setHistoryUnavailable(!diag.historyAvailable);
        }
      })
      .catch((err) => {
        console.warn('Failed to load app diagnostics:', err);
        if (!cancelled) {
          setHistoryUnavailable(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Hydrate desktop session drafts from SQLite (with one-time localStorage migration & fallback)
  useEffect(() => {
    if (!isTauri()) return;
    const api = window.electronAPI;
    if (!api?.sessionLoadDrafts || !api?.sessionGetPrefs || !api?.sessionSetPref) {
      useLocalStorageDraftsRef.current = true;
      const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
      if (legacyTabs && !dirtyBeforeHydrationRef.current) {
        setTabs(legacyTabs);
        const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
        setActiveTabId(savedActive && legacyTabs.some(tab => tab.id === savedActive) ? savedActive : legacyTabs[0].id);
      }
      sessionHydratedRef.current = true;
      return;
    }

    let cancelled = false;

    const persistDraftsNow = async (tabsToSave: Tab[]): Promise<boolean> => {
      if (!api.sessionSaveDrafts) {
        saveTabsToLocalStorage(tabsToSave);
        return false;
      }
      try {
        await api.sessionSaveDrafts(tabsToSave.map((tab, index) => tabToDraft(tab, index)));
        return true;
      } catch (err) {
        console.warn('Failed to save session drafts to SQLite, falling back to localStorage:', err);
        saveTabsToLocalStorage(tabsToSave);
        return false;
      }
    };

    const pickActiveTabId = (nextTabs: Tab[]): string => {
      const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
      return savedActive && nextTabs.some(tab => tab.id === savedActive)
        ? savedActive
        : nextTabs[0].id;
    };

    const hydrate = async () => {
      try {
        const drafts = await api.sessionLoadDrafts();
        if (cancelled) return;

        if (drafts.length > 0) {
          const restoredTabs = [...drafts]
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .map(draftToTab);
          if (!dirtyBeforeHydrationRef.current) {
            setTabs(restoredTabs);
            setActiveTabId(pickActiveTabId(restoredTabs));
          } else {
            const merged = mergeHydratedTabs(restoredTabs, latestHandlersRef.current.tabs);
            const saved = await persistDraftsNow(merged);
            if (cancelled) return;
            if (!saved) {
              useLocalStorageDraftsRef.current = true;
            }
            setTabs(prev => mergeHydratedTabs(restoredTabs, prev));
            setActiveTabId(prevActive =>
              merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
            );
          }
          sessionHydratedRef.current = true;
          setSessionHydrated(true);
          return;
        }

        // DB is empty: check whether one-time legacy localStorage migration already ran
        const prefs = await api.sessionGetPrefs();
        if (cancelled) return;

        if (prefs[PREF_MIGRATED_LOCAL_STORAGE] !== 'true') {
          const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
          if (legacyTabs) {
            if (!dirtyBeforeHydrationRef.current) {
              try {
                await api.sessionSaveDrafts(legacyTabs.map((tab, index) => tabToDraft(tab, index)));
                if (cancelled) return;
                await api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err) => {
                  console.warn('Failed to persist migration flag:', err);
                });
                if (cancelled) return;
                setTabs(legacyTabs);
                setActiveTabId(pickActiveTabId(legacyTabs));
              } catch (saveErr) {
                console.warn('Failed to migrate localStorage tabs to SQLite, using localStorage fallback:', saveErr);
                if (cancelled) return;
                useLocalStorageDraftsRef.current = true;
                setTabs(legacyTabs);
                setActiveTabId(pickActiveTabId(legacyTabs));
              }
            } else {
              const merged = mergeHydratedTabs(legacyTabs, latestHandlersRef.current.tabs);
              const saved = await persistDraftsNow(merged);
              if (cancelled) return;
              if (saved) {
                await api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err) => {
                  console.warn('Failed to persist migration flag:', err);
                });
                if (cancelled) return;
              } else {
                useLocalStorageDraftsRef.current = true;
              }
              setTabs(prev => mergeHydratedTabs(legacyTabs, prev));
              setActiveTabId(prevActive =>
                merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
              );
            }
          } else {
            api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err) => {
              console.warn('Failed to persist migration flag:', err);
            });
            if (dirtyBeforeHydrationRef.current) {
              await persistDraftsNow(latestHandlersRef.current.tabs);
              if (cancelled) return;
            }
          }
        } else if (dirtyBeforeHydrationRef.current) {
          await persistDraftsNow(latestHandlersRef.current.tabs);
          if (cancelled) return;
        }

        sessionHydratedRef.current = true;
        setSessionHydrated(true);
      } catch (err) {
        console.warn('Failed to load session drafts from SQLite, falling back to localStorage:', err);
        if (cancelled) return;
        useLocalStorageDraftsRef.current = true;
        const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
        if (!dirtyBeforeHydrationRef.current) {
          if (legacyTabs) {
            setTabs(legacyTabs);
            setActiveTabId(pickActiveTabId(legacyTabs));
          }
        } else if (legacyTabs) {
          const merged = mergeHydratedTabs(legacyTabs, latestHandlersRef.current.tabs);
          saveTabsToLocalStorage(merged);
          setTabs(prev => mergeHydratedTabs(legacyTabs, prev));
          setActiveTabId(prevActive =>
            merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
          );
        } else {
          saveTabsToLocalStorage(latestHandlersRef.current.tabs);
        }
        sessionHydratedRef.current = true;
        setSessionHydrated(true);
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced session persistence synchronization
  useEffect(() => {
    if (!sessionHydratedRef.current) {
      if (tabs !== initialTabsRef.current) {
        dirtyBeforeHydrationRef.current = true;
      }
      return;
    }

    const timer = setTimeout(() => {
      const api = window.electronAPI;
      if (isTauri() && !useLocalStorageDraftsRef.current && api?.sessionSaveDrafts) {
        const drafts = tabs.map((tab, index) => tabToDraft(tab, index));
        api.sessionSaveDrafts(drafts).catch((err) => {
          console.warn('Failed to save session drafts to SQLite, falling back to localStorage:', err);
          saveTabsToLocalStorage(tabs);
        });
      } else {
        saveTabsToLocalStorage(tabs);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [tabs]);

  useEffect(() => {
    if (!sessionHydratedRef.current) return;
    localStorage.setItem(STORAGE_KEYS.ACTIVE_TAB, activeTabId);
  }, [activeTabId]);

  useEffect(() => {
    if (rootFolderPath) {
      localStorage.setItem(STORAGE_KEYS.ROOT_FOLDER, rootFolderPath);
    } else {
      localStorage.removeItem(STORAGE_KEYS.ROOT_FOLDER);
    }
  }, [rootFolderPath]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.AUTO_SAVE, String(autoSaveEnabled));
  }, [autoSaveEnabled]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.FONT_SIZE, String(fontSize));
  }, [fontSize]);

  // Initialize default save path to Documents if not already configured
  useEffect(() => {
    const initDefaultDocumentsPath = async () => {
      const saved = localStorage.getItem(STORAGE_KEYS.DEFAULT_SAVE_PATH);
      if (!saved && window.electronAPI) {
        try {
          const docFn = window.electronAPI.getDefaultDocumentsDir || window.electronAPI.getDocumentsDir;
          if (docFn) {
            const dir = await docFn();
            if (dir) {
              setDefaultSavePath(dir);
              localStorage.setItem(STORAGE_KEYS.DEFAULT_SAVE_PATH, dir);
            }
          }
        } catch (err) {
          console.warn('Failed to retrieve default documents directory:', err);
        }
      }
    };
    initDefaultDocumentsPath();
  }, []);

  useEffect(() => {
    if (defaultSavePath) {
      localStorage.setItem(STORAGE_KEYS.DEFAULT_SAVE_PATH, defaultSavePath);
    } else {
      localStorage.removeItem(STORAGE_KEYS.DEFAULT_SAVE_PATH);
    }
  }, [defaultSavePath]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.AUTO_SAVE_TO_DEFAULT, String(autoSaveToDefault));
  }, [autoSaveToDefault]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.FILTER_MD_ONLY, String(filterMdOnly));
  }, [filterMdOnly]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.DISMISSED_PROMPT, String(dismissedPrompt));
  }, [dismissedPrompt]);

  // Restore workspace directory on startup
  useEffect(() => {
    if (rootFolderPath && window.electronAPI) {
      window.electronAPI.readDirectory(rootFolderPath, filterMdOnly)
        .then(tree => setFileTree(tree))
        .catch(err => {
          console.warn('Failed to restore workspace folder:', err);
          setRootFolderPath(undefined);
        });
    }
  }, [filterMdOnly]);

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

  // Content change handler with docId support
  const handleContentChange = useCallback((newContent: string, docId?: string) => {
    const targetId = docId || activeTabId;
    setTabs(prev => prev.map(t => {
      if (t.id === targetId) {
        return {
          ...t,
          content: newContent,
          isModified: newContent !== t.savedContent
        };
      }
      return t;
    }));
  }, [activeTabId]);

  const clearExternalConflict = useCallback((tabId: string) => {
    setExternalConflicts(prev => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  }, []);

  useEffect(() => {
    setExternalDiffOpen(false);
    setExternalDiffResult(null);
    setExternalDiffLoading(false);
  }, [activeTabId]);

  const handleRefreshTree = useCallback(async () => {
    if (rootFolderPath && window.electronAPI) {
      const tree = await window.electronAPI.readDirectory(rootFolderPath, filterMdOnly);
      setFileTree(tree);
    }
  }, [rootFolderPath, filterMdOnly]);

  const handleExpandFolder = useCallback(async (dirPath: string) => {
    const api = getOpenMDAPI();
    if (!api) return;
    const reader = api.readDirectoryShallow ?? api.readDirectory;
    if (!reader) return;
    try {
      const children = await reader(dirPath, filterMdOnly);
      setFileTree(prev => spliceDirectoryChildren(prev, dirPath, children));
    } catch (err: any) {
      console.error('Folder expand error:', err);
      pushToast('error', t('app.folderOpenError', { error: err?.message || String(err) }));
      throw err;
    }
  }, [filterMdOnly, pushToast, t]);

  // Auto-Save effect supporting both existing files and untitled documents with default save location
  useEffect(() => {
    if (
      !autoSaveEnabled ||
      !activeTab?.isModified ||
      !window.electronAPI ||
      externalConflicts[activeTab.id]
    ) {
      return;
    }

    // If active tab has no file path yet, check if defaultSavePath is configured
    if (!activeTab.filePath && (!defaultSavePath || !autoSaveToDefault)) {
      return;
    }

    const targetTabId = activeTab.id;
    const targetFilePath = activeTab.filePath;
    const targetTitle = activeTab.title;
    const contentToWrite = activeTab.content;

    const timer = setTimeout(async () => {
      try {
        if (!window.electronAPI || latestHandlersRef.current.externalConflicts[targetTabId]) {
          return;
        }
        let finalPath = targetFilePath;
        let finalTitle = targetTitle;
        if (!finalPath && defaultSavePath) {
          finalPath = await window.electronAPI.getAvailablePath(defaultSavePath, targetTitle);
          finalTitle = getBasename(finalPath);
        }

        if (finalPath) {
          if (latestHandlersRef.current.externalConflicts[targetTabId]) {
            return;
          }
          await window.electronAPI.writeFile(finalPath, contentToWrite, 'autosave');
          setAutoSaveError(null);
          setTabs(prev => prev.map(t => {
            if (t.id === targetTabId) {
              return {
                ...t,
                title: finalTitle,
                filePath: finalPath,
                savedContent: contentToWrite,
                isModified: t.content !== contentToWrite
              };
            }
            return t;
          }));
          clearExternalConflict(targetTabId);

          if (rootFolderPath) {
            handleRefreshTree();
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setAutoSaveError(msg || 'Auto-save error');
        console.error('Auto-save error:', err);
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    autoSaveEnabled, 
    autoSaveToDefault, 
    defaultSavePath, 
    activeTab?.content, 
    activeTab?.filePath, 
    activeTab?.isModified, 
    activeTab?.id, 
    activeTab?.title, 
    externalConflicts,
    rootFolderPath, 
    handleRefreshTree
  ]);

  // Synchronized scroll from editor to preview
  const handleEditorScroll = (scrollPercentage: number) => {
    if (previewScrollRef.current) {
      const target = previewScrollRef.current;
      const maxScroll = target.scrollHeight - target.clientHeight;
      if (maxScroll > 0) {
        target.scrollTop = scrollPercentage * maxScroll;
      }
    }
  };

  // Draft-only new tab creation (no pre-created file on disk; persisted via session_drafts)
  const handleNewFile = useCallback(() => {
    const newId = createTabId();
    const untitledPrefix = t('app.untitled') || 'İsimsiz';

    // Collect existing open tab titles to avoid collisions with open tabs
    const existingTitles = tabs.map(tab => tab.title);
    tabs.forEach(tab => {
      if (tab.filePath) existingTitles.push(getBasename(tab.filePath));
    });

    const finalTitle = getNextUntitledTitle(existingTitles, untitledPrefix);
    const initialContent = `# ${finalTitle.replace(/\.md$/, '')}\n\n`;

    const newTab: Tab = {
      id: newId,
      title: finalTitle,
      filePath: undefined,
      content: initialContent,
      savedContent: '',
      isModified: false
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newId);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [tabs, t]);

  const openFileInTab = useCallback((filePath: string, name: string, content: string) => {
    const existing = latestHandlersRef.current.tabs.find(t => t.filePath === filePath);
    if (existing) {
      setActiveTabId(existing.id);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const newId = createTabId();
    const newTab: Tab = {
      id: newId,
      title: name,
      filePath,
      content,
      savedContent: content,
      isModified: false
    };

    setTabs(prev => {
      if (prev.some(t => t.filePath === filePath)) {
        return prev;
      }
      return [...prev, newTab];
    });
    setActiveTabId(newId);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, []);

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
            isModified: false
          }
        : t
    )));
    const matching = latestHandlersRef.current.tabs.filter(t => t.filePath === filePath);
    matching.forEach(t => clearExternalConflict(t.id));
    setTimeout(() => editorRef.current?.focus(), 60);
    void refreshHistoryStats();
  }, [refreshHistoryStats, clearExternalConflict]);

  const handleHistoryOpenCopy = useCallback((title: string, content: string) => {
    const newTab: Tab = {
      id: createTabId(),
      title,
      filePath: undefined,
      content,
      savedContent: '',
      isModified: true
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.id);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, []);

  const handleHistoryRecovered = useCallback((result: RecoverFileResult) => {
    const existing = tabs.find(t => t.filePath === result.filePath);
    if (existing) {
      setTabs(prev => prev.map(t => (
        t.filePath === result.filePath
          ? {
              ...t,
              title: result.fileName,
              content: result.content,
              savedContent: result.content,
              isModified: false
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
  }, [tabs, openFileInTab, rootFolderPath, handleRefreshTree, refreshHistoryStats]);

  const handleOCRComplete = useCallback(async (
    markdown: string,
    originalFileName: string,
    destination: 'newTab' | 'append',
    destinationDir?: string
  ) => {
    if (destination === 'append' && activeTab) {
      if (destinationDir && !defaultSavePath) {
        setDefaultSavePath(destinationDir);
        localStorage.setItem(STORAGE_KEYS.DEFAULT_SAVE_PATH, destinationDir);
      }
      const updated = activeTab.content ? `${activeTab.content}\n\n---\n\n${markdown}` : markdown;
      handleContentChange(updated, activeTab.id);
    } else {
      const baseName = originalFileName.replace(/\.pdf$/i, '').trim() || 'Belge';
      const desiredTitle = `${baseName} (OCR).md`;

      const newId = `tab-${Date.now()}`;
      let targetDir = destinationDir || defaultSavePath;
      if (!targetDir && window.electronAPI) {
        try {
          const docFn = window.electronAPI.getDefaultDocumentsDir || window.electronAPI.getDocumentsDir;
          if (docFn) {
            targetDir = await docFn();
            if (targetDir) {
              setDefaultSavePath(targetDir);
              localStorage.setItem(STORAGE_KEYS.DEFAULT_SAVE_PATH, targetDir);
            }
          }
        } catch (err) {
          console.warn('Failed to resolve target directory for OCR tab:', err);
        }
      }

      let finalTitle = desiredTitle;
      let finalFilePath: string | undefined = undefined;

      if (targetDir && window.electronAPI?.getAvailablePath) {
        try {
          finalFilePath = await window.electronAPI.getAvailablePath(targetDir, desiredTitle);
          finalTitle = getBasename(finalFilePath);
        } catch (e) {
          console.warn('Failed to resolve available path for OCR document:', e);
        }
      }

      if (finalFilePath && window.electronAPI?.writeFile) {
        try {
          await window.electronAPI.writeFile(finalFilePath, markdown, 'initial');
        } catch (e) {
          console.error('Failed to save OCR file to disk:', e);
        }
      }

      const newTab: Tab = {
        id: newId,
        title: finalTitle,
        filePath: finalFilePath,
        content: markdown,
        savedContent: finalFilePath ? markdown : '',
        isModified: !finalFilePath
      };

      setTabs(prev => [...prev, newTab]);
      setActiveTabId(newId);
      setTimeout(() => editorRef.current?.focus(), 60);

      if (rootFolderPath && finalFilePath?.startsWith(rootFolderPath)) {
        handleRefreshTree();
      }
    }
  }, [activeTab, defaultSavePath, rootFolderPath, handleContentChange, handleRefreshTree]);

  const handleOpenFolder = useCallback(async () => {
    if (window.electronAPI) {
      try {
        const result = await window.electronAPI.openDirectoryDialog(filterMdOnly);
        if (result) {
          setRootFolderPath(result.dirPath);
          setFileTree(result.tree);
          setSidebarOpen(true);
          void window.electronAPI.recentsAdd?.('workspace', result.dirPath).catch((err) => {
            console.warn('Failed to record recent workspace:', err);
          });
        }
      } catch (err: any) {
        console.error('Folder open error:', err);
        pushToast('error', t('app.folderOpenError', { error: err.message }));
      }
    } else {
      pushToast('warning', t('app.electronOnly'));
    }
  }, [filterMdOnly, t, pushToast]);

  const performCloseWorkspace = useCallback(() => {
    const currentRoot = rootFolderPath;
    setRootFolderPath(undefined);
    setFileTree([]);

    const remaining = currentRoot
      ? tabs.filter(t => !t.filePath || (!t.filePath.startsWith(currentRoot + '/') && !t.filePath.startsWith(currentRoot + '\\')))
      : [];

    if (remaining.length === 0) {
      const untitledPrefix = t('app.untitled');
      const newTitle = `${untitledPrefix}.md`;
      const newId = createTabId();
      setTabs([{
        id: newId,
        title: newTitle,
        content: `# ${untitledPrefix}\n\n`,
        savedContent: '',
        isModified: false
      }]);
      setActiveTabId(newId);
    } else {
      setTabs(remaining);
      if (!remaining.some(t => t.id === activeTabId)) {
        setActiveTabId(remaining[0].id);
      }
    }
  }, [rootFolderPath, tabs, activeTabId, t]);

  // Close workspace folder with unsaved changes verification (Task 2)
  const handleCloseWorkspace = useCallback(() => {
    const workspaceTabs = rootFolderPath 
      ? tabs.filter(t => t.filePath && (t.filePath.startsWith(rootFolderPath + '/') || t.filePath.startsWith(rootFolderPath + '\\')))
      : tabs;
    const hasUnsavedInWorkspace = workspaceTabs.some(t => t.isModified);
    if (hasUnsavedInWorkspace) {
      setPendingCloseAction('workspace');
      setUnsavedModalOpen(true);
    } else {
      performCloseWorkspace();
    }
  }, [tabs, rootFolderPath, performCloseWorkspace]);

  const handleOpenFile = useCallback(async () => {
    if (window.electronAPI) {
      try {
        const result = await window.electronAPI.openFileDialog();
        if (result) {
          openFileInTab(result.filePath, result.name, result.content);
          void window.electronAPI.recentsAdd?.('file', result.filePath).catch((err) => {
            console.warn('Failed to record recent file:', err);
          });
        }
      } catch (err: any) {
        console.error('File open error:', err);
        pushToast('error', t('app.fileOpenError', { error: err.message }));
      }
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.mdx,.markdown,.txt';
      input.onchange = async (e: any) => {
        const file = e.target.files?.[0];
        if (file) {
          const content = await file.text();
          openFileInTab(file.name, file.name, content);
        }
      };
      input.click();
    }
  }, [openFileInTab, t, pushToast]);

  const openExternalPaths = useCallback(async (paths: string[]) => {
    const api = getOpenMDAPI();
    if (!api || paths.length === 0) return;

    const seen = new Set<string>();
    for (const rawPath of paths) {
      if (!rawPath || seen.has(rawPath)) continue;
      seen.add(rawPath);

      const name = getBasename(rawPath);
      if (rawPath.toLowerCase().endsWith('.pdf')) {
        setOcrInitialPdfPath(rawPath);
        setOcrModalOpen(true);
        continue;
      }

      if (!isMarkdownFileName(name) && !/\.markdown$/i.test(name)) {
        continue;
      }

      try {
        const content = await api.readFile(rawPath);
        openFileInTab(rawPath, name, content);
        void api.recentsAdd?.('file', rawPath).catch((err) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: any) {
        console.warn('Failed to open external file:', rawPath, err);
        pushToast('error', t('app.fileOpenError', { error: err?.message || String(err) }));
      }
    }
  }, [openFileInTab, pushToast, t]);

  const handleOpenRecentFile = useCallback(async (index: number) => {
    const api = getOpenMDAPI();
    if (!api?.recentsGet) return;
    try {
      const recents = await api.recentsGet();
      const targetPath = recents.files[index];
      if (!targetPath) return;
      const content = await api.readFile(targetPath);
      openFileInTab(targetPath, getBasename(targetPath), content);
      void api.recentsAdd?.('file', targetPath).catch((err) => {
        console.warn('Failed to record recent file:', err);
      });
    } catch (err: any) {
      pushToast('error', t('app.fileOpenError', { error: err?.message || String(err) }));
    }
  }, [openFileInTab, pushToast, t]);

  const handleOpenRecentWorkspace = useCallback(async (index: number) => {
    const api = getOpenMDAPI();
    if (!api?.recentsGet) return;
    try {
      const recents = await api.recentsGet();
      const targetDir = recents.workspaces[index];
      if (!targetDir) return;
      const tree = await api.readDirectory(targetDir, filterMdOnly);
      setRootFolderPath(targetDir);
      setFileTree(tree);
      setSidebarOpen(true);
      void api.recentsAdd?.('workspace', targetDir).catch((err) => {
        console.warn('Failed to record recent workspace:', err);
      });
    } catch (err: any) {
      pushToast('error', t('app.folderOpenError', { error: err?.message || String(err) }));
    }
  }, [filterMdOnly, pushToast, t]);

  const handleSaveFile = useCallback(async (saveAs = false) => {
    if (!activeTab) return;

    if (window.electronAPI) {
      try {
        let targetPath = activeTab.filePath;
        const contentToWrite = activeTab.content;

        if (!targetPath || saveAs) {
          const defaultDir = rootFolderPath || defaultSavePath || undefined;
          const selectedPath = await window.electronAPI.saveFileDialog(activeTab.title, contentToWrite, defaultDir);
          if (!selectedPath) return;
          targetPath = selectedPath;
        } else {
          await window.electronAPI.writeFile(targetPath, contentToWrite, 'manual');
        }

        setAutoSaveError(null);
        const fileName = getBasename(targetPath) || activeTab.title;
        setTabs(prev => prev.map(t => {
          if (t.id === activeTab.id) {
            return {
              ...t,
              title: fileName,
              filePath: targetPath,
              savedContent: contentToWrite,
              isModified: t.content !== contentToWrite
            };
          }
          return t;
        }));
        clearExternalConflict(activeTab.id);
        if (activeTab.id === activeTabId) {
          setExternalDiffOpen(false);
          setExternalDiffResult(null);
        }

        if (rootFolderPath) {
          handleRefreshTree();
        }
        void window.electronAPI.recentsAdd?.('file', targetPath).catch((err) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: any) {
        pushToast('error', t('app.fileSaveError', { error: err.message }));
      }
    } else {
      const blob = new Blob([activeTab.content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeTab.title;
      a.click();
      URL.revokeObjectURL(url);
      setTabs(prev => prev.map(t => t.id === activeTab.id ? { ...t, isModified: false, savedContent: t.content } : t));
    }
  }, [activeTab, defaultSavePath, rootFolderPath, handleRefreshTree, t, pushToast]);

  // Safe tab closing with unsaved warning
  const handleCloseTab = useCallback(async (id: string) => {
    const initialTabs = latestHandlersRef.current.tabs;
    const tabToClose = initialTabs.find(t => t.id === id);
    if (!tabToClose) return;

    if (tabToClose.isModified) {
      const confirmClose = await requestConfirm({
        title: tabToClose.title,
        message: t('app.confirmCloseModified', { title: tabToClose.title }),
        destructive: true,
      });
      if (!confirmClose) return;
    }

    const latestTabs = latestHandlersRef.current.tabs;
    const latestActiveTabId = latestHandlersRef.current.activeTabId;
    if (!latestTabs.some(t => t.id === id)) return;

    editorRef.current?.dropTabState(id);
    clearExternalConflict(id);

    if (latestTabs.length <= 1) {
      const newId = createTabId();
      const newTab: Tab = {
        id: newId,
        title: `${t('app.untitled')}.md`,
        content: `# ${t('app.untitled')}\n\n`,
        savedContent: '',
        isModified: false
      };
      setTabs([newTab]);
      setActiveTabId(newId);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const tabIndex = latestTabs.findIndex(t => t.id === id);
    const remaining = latestTabs.filter(t => t.id !== id);
    setTabs(remaining);

    if (latestActiveTabId === id) {
      const newIndex = Math.max(0, Math.min(tabIndex, remaining.length - 1));
      setActiveTabId(remaining[newIndex].id);
      setTimeout(() => editorRef.current?.focus(), 60);
    }
  }, [t, requestConfirm]);

  // Unsaved Changes Modal Actions (Task 2)
  const handleSaveAllAndClose = async () => {
    if (!window.electronAPI) return;
    const modifiedTabs = tabs.filter(t => t.isModified);

    for (const tab of modifiedTabs) {
      let targetPath = tab.filePath;
      if (!targetPath) {
        if (defaultSavePath) {
          targetPath = await window.electronAPI.getAvailablePath(defaultSavePath, tab.title);
        } else {
          const selected = await window.electronAPI.saveFileDialog(tab.title, tab.content, rootFolderPath || undefined);
          if (!selected) {
            // User canceled save dialog! Abort to avoid losing work!
            return;
          }
          targetPath = selected;
        }
      }

      if (targetPath) {
        try {
          await window.electronAPI.writeFile(targetPath, tab.content, 'manual');
          const savedPath = targetPath;
          setTabs(prev => prev.map(t => t.id === tab.id ? {
            ...t,
            title: getBasename(savedPath),
            filePath: savedPath,
            savedContent: tab.content,
            isModified: false
          } : t));
          clearExternalConflict(tab.id);
        } catch (err: any) {
          pushToast('error', t('app.fileSaveError', { error: err.message }));
          return;
        }
      }
    }

    setUnsavedModalOpen(false);

    if (pendingCloseAction === 'window') {
      window.electronAPI.closeWindow(true);
    } else if (pendingCloseAction === 'workspace') {
      performCloseWorkspace();
    }
    setPendingCloseAction(null);
  };

  const handleDiscardAndClose = () => {
    setUnsavedModalOpen(false);
    if (pendingCloseAction === 'window') {
      window.electronAPI?.closeWindow(true);
    } else if (pendingCloseAction === 'workspace') {
      performCloseWorkspace();
    }
    setPendingCloseAction(null);
  };

  const handleCancelUnsavedModal = () => {
    setUnsavedModalOpen(false);
    setPendingCloseAction(null);
    if (window.electronAPI) {
      window.electronAPI.cancelClose();
    }
  };

  // Default Save Location Selection (Task 3)
  const handleSelectDefaultSavePath = async () => {
    if (!window.electronAPI) return;
    const result = await window.electronAPI.openDirectoryDialog();
    if (result) {
      setDefaultSavePath(result.dirPath);
      setAutoSaveEnabled(true);
      setAutoSaveToDefault(true);
      setDismissedPrompt(true);
    }
  };

  const handleClearDefaultSavePath = () => {
    setDefaultSavePath(null);
  };

  const handleSetDocumentsDefault = async () => {
    if (!window.electronAPI) return;
    try {
      const docFn = window.electronAPI.getDefaultDocumentsDir || window.electronAPI.getDocumentsDir;
      if (docFn) {
        const dir = await docFn();
        if (dir) {
          setDefaultSavePath(dir);
          setAutoSaveEnabled(true);
          setAutoSaveToDefault(true);
          setDismissedPrompt(true);
        }
      }
    } catch (e) {
      console.warn('Failed to set documents as default:', e);
    }
  };

  const handleCreateFileInFolder = async (dirPath: string, fileName: string) => {
    if (!window.electronAPI) return;
    const hasExt = /\.(md|mdx)$/i.test(fileName);
    const finalName = hasExt ? fileName : `${fileName}.md`;
    const createdPath = await window.electronAPI.createFile(dirPath, finalName);
    if (createdPath) {
      await handleRefreshTree();
      const content = await window.electronAPI.readFile(createdPath);
      openFileInTab(createdPath, getBasename(createdPath), content);
    }
  };

  const handleCreateFolderInFolder = async (parentPath: string, folderName: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.createDirectory(parentPath, folderName);
    await handleRefreshTree();
  };

  const handleRenameFile = async (oldPath: string, newPath: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.renameFile(oldPath, newPath);
    await handleRefreshTree();

    const newName = getBasename(newPath);
    setTabs(prev => prev.map(t => {
      if (!t.filePath) return t;
      if (t.filePath === oldPath) {
        return {
          ...t,
          title: newName,
          filePath: newPath
        };
      }
      if (t.filePath.startsWith(oldPath + '/') || t.filePath.startsWith(oldPath + '\\')) {
        const updatedFilePath = newPath + t.filePath.slice(oldPath.length);
        return {
          ...t,
          filePath: updatedFilePath
        };
      }
      return t;
    }));

    if (rootFolderPath === oldPath) {
      setRootFolderPath(newPath);
    }
  };

  const handleDeleteFileFromTree = async (filePath: string) => {
    if (!window.electronAPI) return;
    try {
      await window.electronAPI.deleteFile(filePath);
      await handleRefreshTree();

      const remaining = tabs.filter(t => !t.filePath || (
        t.filePath !== filePath &&
        !t.filePath.startsWith(filePath + '/') &&
        !t.filePath.startsWith(filePath + '\\')
      ));

      if (remaining.length === 0) {
        const untitledPrefix = t('app.untitled');
        const newTitle = `${untitledPrefix}.md`;
        const newId = createTabId();
        setTabs([{
          id: newId,
          title: newTitle,
          content: `# ${untitledPrefix}\n\n`,
          savedContent: '',
          isModified: false
        }]);
        setActiveTabId(newId);
      } else {
        setTabs(remaining);
        if (!remaining.some(t => t.id === activeTabId)) {
          setActiveTabId(remaining[0].id);
        }
      }

      if (rootFolderPath === filePath) {
        setRootFolderPath(undefined);
      }
    } catch (err: any) {
      pushToast('error', t('sidebar.deleteError', { error: err.message }));
    }
  };

  const handleShowInFinder = async (filePath: string) => {
    if (window.electronAPI) {
      await window.electronAPI.showInFolder(filePath);
    }
  };

  const handleFileTreeItemClick = async (filePath: string, name: string) => {
    if (window.electronAPI) {
      try {
        const content = await window.electronAPI.readFile(filePath);
        openFileInTab(filePath, name, content);
        void window.electronAPI.recentsAdd?.('file', filePath).catch((err) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: any) {
        pushToast('error', t('app.fileOpenError', { error: err.message }));
      }
    }
  };

  // Interactive task checkbox toggle handler
  const handleToggleTask = (taskIndex: number, checked: boolean) => {
    if (!activeTab) return;
    const updatedContent = toggleTaskInMarkdown(activeTab.content, taskIndex, checked);
    handleContentChange(updatedContent, activeTab.id);
  };

  // Formatting insert helper
  const handleInsertFormat = useCallback((prefix: string, suffix?: string, defaultText?: string) => {
    editorRef.current?.insertText(prefix, suffix, defaultText);
  }, []);

  // Jump to heading line
  const handleSelectHeading = (line: number) => {
    editorRef.current?.scrollToLine(line);
  };

  const handleOpenWorkspaceFile = useCallback(async (filePath: string, fileName: string) => {
    const existing = latestHandlersRef.current.tabs.find(t => t.filePath === filePath);
    if (existing) {
      setActiveTabId(existing.id);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const api = getOpenMDAPI();
    if (!api) return;
    try {
      const content = await api.readFile(filePath);
      openFileInTab(filePath, fileName, content);
      void api.recentsAdd?.('file', filePath).catch((err) => {
        console.warn('Failed to record recent file:', err);
      });
    } catch (err: any) {
      pushToast('error', t('app.fileOpenError', { error: err?.message || String(err) }));
    }
  }, [openFileInTab, pushToast, t]);

  const handleOpenWorkspaceMatch = useCallback(async (
    filePath: string,
    fileName: string,
    lineNumber: number
  ) => {
    await handleOpenWorkspaceFile(filePath, fileName);
    setTimeout(() => editorRef.current?.scrollToLine(lineNumber), 80);
  }, [handleOpenWorkspaceFile]);

  const handleNavigateRelativeLink = useCallback(async (targetPath: string, hash: string | null) => {
    const existing = latestHandlersRef.current.tabs.find(t => t.filePath === targetPath);
    let targetContent: string | undefined;

    if (existing) {
      setActiveTabId(existing.id);
      targetContent = existing.content;
      setTimeout(() => editorRef.current?.focus(), 60);
    } else {
      const api = getOpenMDAPI();
      if (!api) {
        pushToast('warning', t('preview.linkTargetNotFound', { path: getBasename(targetPath) }));
        return;
      }
      try {
        const content = await api.readFile(targetPath);
        openFileInTab(targetPath, getBasename(targetPath), content);
        targetContent = content;
        void api.recentsAdd?.('file', targetPath).catch((err) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch {
        pushToast('warning', t('preview.linkTargetNotFound', { path: getBasename(targetPath) }));
        return;
      }
    }

    if (hash && targetContent !== undefined) {
      const slugger = createSlugger();
      const outlineWithSlugs = extractOutline(targetContent).map((item) => ({
        ...item,
        slug: slugger(item.text),
      }));
      const normalizedHash = hash.toLowerCase();
      const normalizedSlug = slugifyHeading(hash);
      const targetHeading =
        outlineWithSlugs.find((item) => item.slug === hash) ||
        outlineWithSlugs.find((item) => item.slug === normalizedHash) ||
        outlineWithSlugs.find((item) => item.slug === normalizedSlug);

      setTimeout(() => {
        if (targetHeading) {
          editorRef.current?.scrollToLine(targetHeading.line);
        }
        const container = previewScrollRef.current;
        if (container) {
          const targetSlug = targetHeading?.slug ?? hash;
          const targetEl = Array.from(container.querySelectorAll<HTMLElement>('[id]'))
            .find((el) => el.id === targetSlug || el.id === hash || el.id === normalizedHash);
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      }, 80);
    }
  }, [openFileInTab, pushToast, t]);

  // Font size zoom controls
  const handleZoomIn = () => setFontSize(prev => Math.min(28, prev + 1));
  const handleZoomOut = () => setFontSize(prev => Math.max(11, prev - 1));
  const handleResetZoom = () => setFontSize(14);

  const handleCursorChange = useCallback((line: number, col: number) => {
    statusBarRef.current?.setCursorPos(line, col);
  }, []);

  const handleReloadFromDisk = useCallback(async () => {
    const api = getOpenMDAPI();
    if (!api || !activeTab?.filePath) return;

    const targetTabId = activeTab.id;
    const targetPath = activeTab.filePath;
    const targetTitle = activeTab.title;
    const currentContent = activeTab.content;
    const wasModified = activeTab.isModified;

    setExternalBannerBusy(true);
    try {
      const diskContent = await api.readFile(targetPath);
      if (wasModified && api.historyRecordPreRestore) {
        await api.historyRecordPreRestore(targetPath, currentContent).catch((err) => {
          console.warn('Failed to save pre-restore snapshot before external reload:', err);
        });
      }

      setTabs(prev => prev.map(tab => (
        tab.id === targetTabId
          ? {
              ...tab,
              content: diskContent,
              savedContent: diskContent,
              isModified: false,
            }
          : tab
      )));
      clearExternalConflict(targetTabId);
      setExternalDiffOpen(false);
      setExternalDiffResult(null);
      pushToast('info', t('watcher.reloadedToast', { fileName: targetTitle }));
      void refreshHistoryStats();
    } catch (err: any) {
      pushToast('error', t('watcher.reloadError', { error: err?.message || String(err) }));
    } finally {
      setExternalBannerBusy(false);
    }
  }, [activeTab, clearExternalConflict, pushToast, refreshHistoryStats, t]);

  const handleKeepMine = useCallback(() => {
    if (!activeTab) return;
    clearExternalConflict(activeTab.id);
    setExternalDiffOpen(false);
    setExternalDiffResult(null);
  }, [activeTab, clearExternalConflict]);

  const handleToggleExternalDiff = useCallback(async () => {
    if (externalDiffOpen) {
      setExternalDiffOpen(false);
      return;
    }
    const api = getOpenMDAPI();
    if (!api?.diffStrings || !activeTab?.filePath) return;

    setExternalDiffOpen(true);
    setExternalDiffLoading(true);
    setExternalDiffResult(null);
    try {
      const diskContent = await api.readFile(activeTab.filePath);
      const diff = await api.diffStrings(diskContent, activeTab.content);
      setExternalDiffResult(diff);
    } catch (err: any) {
      setExternalDiffOpen(false);
      pushToast('error', t('watcher.diffError', { error: err?.message || String(err) }));
    } finally {
      setExternalDiffLoading(false);
    }
  }, [externalDiffOpen, activeTab, pushToast, t]);

  const handleExternalChange = useCallback(async (event: ExternalChangeEvent) => {
    const api = getOpenMDAPI();
    if (!api) return;

    if (event.treeDirty && latestHandlersRef.current.rootFolderPath) {
      latestHandlersRef.current.handleRefreshTree().catch((err) => {
        console.warn('Failed to refresh file tree after external change:', err);
      });
    }

    const changedSet = new Set(event.changedPaths.map(normalizeComparePath));
    const removedSet = new Set(event.removedPaths.map(normalizeComparePath));
    const currentTabs = latestHandlersRef.current.tabs;

    for (const tab of currentTabs) {
      if (!tab.filePath) continue;
      const normPath = normalizeComparePath(tab.filePath);

      if (changedSet.has(normPath)) {
        if (!tab.isModified) {
          try {
            const diskContent = await api.readFile(tab.filePath);
            const latestTab = latestHandlersRef.current.tabs.find(t => t.id === tab.id);
            if (!latestTab) continue;
            if (latestTab.isModified) {
              setExternalConflicts(prev => ({ ...prev, [tab.id]: 'modified' }));
              continue;
            }
            setTabs(prev => prev.map(t => {
              if (t.id !== tab.id || t.isModified) return t;
              if (t.content === diskContent && t.savedContent === diskContent) {
                return t;
              }
              return {
                ...t,
                content: diskContent,
                savedContent: diskContent,
                isModified: false,
              };
            }));
            clearExternalConflict(tab.id);
          } catch (err) {
            console.warn('Failed to silently live-reload clean tab:', tab.filePath, err);
          }
        } else {
          setExternalConflicts(prev => ({ ...prev, [tab.id]: 'modified' }));
          if (tab.id === latestHandlersRef.current.activeTabId) {
            setExternalDiffOpen(false);
            setExternalDiffResult(null);
          }
        }
      } else if (removedSet.has(normPath)) {
        setExternalConflicts(prev => ({ ...prev, [tab.id]: 'removed' }));
      }
    }
  }, [clearExternalConflict]);

  // Keep latest handlers and state in a ref so native IPC listeners register only once
  const latestHandlersRef = useRef({
    handleNewFile,
    handleOpenFile,
    handleOpenFolder,
    handleCloseWorkspace,
    handleSaveFile,
    handleCloseTab,
    handleInsertFormat,
    openHistoryModal,
    openFileInTab,
    openExternalPaths,
    handleOpenRecentFile,
    handleOpenRecentWorkspace,
    handleRefreshTree,
    handleExternalChange,
    tabs,
    activeTabId,
    externalConflicts,
    rootFolderPath,
    filterMdOnly
  });
  latestHandlersRef.current = {
    handleNewFile,
    handleOpenFile,
    handleOpenFolder,
    handleCloseWorkspace,
    handleSaveFile,
    handleCloseTab,
    handleInsertFormat,
    openHistoryModal,
    openFileInTab,
    openExternalPaths,
    handleOpenRecentFile,
    handleOpenRecentWorkspace,
    handleRefreshTree,
    handleExternalChange,
    tabs,
    activeTabId,
    externalConflicts,
    rootFolderPath,
    filterMdOnly
  };

  // Sync file watcher targets whenever workspace root or open file paths change
  const openFilePathsKey = useMemo(() => {
    const unique = Array.from(
      new Set(tabs.map(t => t.filePath).filter((p): p is string => Boolean(p)))
    );
    return unique.join('\0');
  }, [tabs]);

  useEffect(() => {
    const api = getOpenMDAPI();
    if (!api?.watcherSetTargets) return;
    const paths = openFilePathsKey ? openFilePathsKey.split('\0') : [];
    api.watcherSetTargets(rootFolderPath ?? null, paths).catch((err) => {
      console.warn('Failed to update file watcher targets:', err);
    });
  }, [rootFolderPath, openFilePathsKey]);

  // Subscribe to external filesystem changes from Rust WorkspaceWatcher
  useEffect(() => {
    const api = getOpenMDAPI();
    if (!api?.onExternalChange) return;
    return api.onExternalChange((event) => {
      void latestHandlersRef.current.handleExternalChange(event);
    });
  }, []);

  // App Close Interception (Task 2)
  useEffect(() => {
    if (!window.electronAPI) return;

    const cleanup = window.electronAPI.onWindowClosing(() => {
      const hasUnsaved = latestHandlersRef.current.tabs.some(t => t.isModified);
      if (hasUnsaved) {
        setPendingCloseAction('window');
        setUnsavedModalOpen(true);
      } else {
        window.electronAPI?.closeWindow(true);
      }
    });

    return cleanup;
  }, []);

  // Web fallback beforeunload warning
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (tabs.some(t => t.isModified)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [tabs]);

  // Keyboard Shortcuts
  useEffect(() => {
    const isElectron = Boolean(window.electronAPI);

    const handleKeyDown = (e: KeyboardEvent) => {
      const isCmd = e.metaKey || e.ctrlKey;

      // Zoom shortcuts
      if (isCmd && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        handleZoomIn();
        return;
      }
      if (isCmd && e.key === '-') {
        e.preventDefault();
        handleZoomOut();
        return;
      }
      if (isCmd && e.key === '0') {
        e.preventDefault();
        handleResetZoom();
        return;
      }

      if (isElectron) return;

      // Web Fallback Shortcuts (including Cmd+, which is handled by native menu in Tauri)
      if (isCmd && e.key === ',') {
        e.preventDefault();
        setSettingsModalOpen(prev => !prev);
      } else if (isCmd && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (e.shiftKey) {
          setCommandPaletteInitialQuery('>');
          setCommandPaletteOpen(true);
        } else {
          setCommandPaletteInitialQuery('');
          setCommandPaletteOpen(prev => !prev);
        }
      } else if (isCmd && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleInsertFormat('[', '](https://example.com)', 'link');
      } else if (isCmd && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExportModalOpen(prev => !prev);
      } else if (isCmd && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewFile();
      } else if (isCmd && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        if (e.shiftKey) {
          handleOpenFolder();
        } else {
          handleOpenFile();
        }
      } else if (isCmd && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveFile(e.shiftKey);
      } else if (isCmd && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        handleCloseTab(activeTabId);
      } else if (isCmd && e.key === '\\') {
        e.preventDefault();
        setSidebarOpen(prev => !prev);
      } else if (isCmd && e.key === '1') {
        e.preventDefault();
        setViewMode('editor');
      } else if (isCmd && e.key === '2') {
        e.preventDefault();
        setViewMode('split');
      } else if (isCmd && e.key === '3') {
        e.preventDefault();
        setViewMode('preview');
      } else if (isCmd && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (e.shiftKey) {
          setWorkspaceSearchOpen(prev => !prev);
        } else {
          editorRef.current?.openFind();
        }
      } else if (isCmd && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleInsertFormat('**', '**', 'bold');
      } else if (isCmd && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        handleInsertFormat('*', '*', 'italic');
      } else if (isCmd && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        openHistoryModal('current');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTabId, 
    handleNewFile, 
    handleOpenFile, 
    handleOpenFolder, 
    handleSaveFile, 
    handleCloseTab,
    handleInsertFormat,
    openHistoryModal
  ]);

  // Electron Native Menu Command Dispatcher
  useEffect(() => {
    if (!window.electronAPI) return;

    const cleanup = window.electronAPI.onMenuCommand((cmd) => {
      const h = latestHandlersRef.current;
      switch (cmd) {
        case 'new-file': h.handleNewFile(); break;
        case 'open-file': h.handleOpenFile(); break;
        case 'open-folder': h.handleOpenFolder(); break;
        case 'close-workspace': h.handleCloseWorkspace(); break;
        case 'save-file': h.handleSaveFile(false); break;
        case 'save-file-as': h.handleSaveFile(true); break;
        case 'version-history': h.openHistoryModal('current'); break;
        case 'close-tab': h.handleCloseTab(h.activeTabId); break;
        case 'toggle-sidebar': setSidebarOpen(prev => !prev); break;
        case 'view-editor': setViewMode('editor'); break;
        case 'view-split': setViewMode('split'); break;
        case 'view-preview': setViewMode('preview'); break;
        case 'search-workspace': setWorkspaceSearchOpen(true); break;
        case 'command-palette':
          setCommandPaletteInitialQuery('');
          setCommandPaletteOpen(true);
          break;
        case 'command-palette-commands':
          setCommandPaletteInitialQuery('>');
          setCommandPaletteOpen(true);
          break;
        case 'open-settings': setSettingsModalOpen(true); break;
        case 'export-html': setExportModalOpen(true); break;
        case 'export-pdf': setExportModalOpen(true); break;
        case 'ocr-pdf':
          setOcrInitialPdfPath(null);
          setOcrModalOpen(true);
          break;
        case 'find': editorRef.current?.openFind(); break;
        case 'format-bold': h.handleInsertFormat('**', '**', 'bold text'); break;
        case 'format-italic': h.handleInsertFormat('*', '*', 'italic text'); break;
        case 'format-code': h.handleInsertFormat('```\n', '\n```', '// code'); break;
        case 'format-math': h.handleInsertFormat('$$\n', '\n$$', 'E = mc^2'); break;
        case 'format-link': h.handleInsertFormat('[', '](https://example.com)', 'link'); break;
        default: {
          if (cmd.startsWith('recent-file:')) {
            const idx = Number.parseInt(cmd.slice('recent-file:'.length), 10);
            if (!Number.isNaN(idx) && idx >= 0) {
              void h.handleOpenRecentFile(idx);
            }
          } else if (cmd.startsWith('recent-workspace:')) {
            const idx = Number.parseInt(cmd.slice('recent-workspace:'.length), 10);
            if (!Number.isNaN(idx) && idx >= 0) {
              void h.handleOpenRecentWorkspace(idx);
            }
          } else if (cmd === 'clear-recents') {
            void getOpenMDAPI()?.recentsClear?.().catch((err) => {
              console.warn('Failed to clear recents:', err);
            });
          }
          break;
        }
      }
    });

    return cleanup;
  }, []);

  // Finder Open Files (warm-start event + cold-start pending queue)
  useEffect(() => {
    const api = getOpenMDAPI();
    if (!api?.onOpenFiles) return;
    return api.onOpenFiles((paths) => {
      void latestHandlersRef.current.openExternalPaths(paths);
    });
  }, []);

  useEffect(() => {
    if (!sessionHydrated) return;
    const api = getOpenMDAPI();
    if (!api?.consumePendingOpenedFiles) return;

    let cancelled = false;
    api.consumePendingOpenedFiles()
      .then((paths) => {
        if (!cancelled && paths.length > 0) {
          void latestHandlersRef.current.openExternalPaths(paths);
        }
      })
      .catch((err) => {
        console.warn('Failed to consume pending opened files:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionHydrated]);

  // Drag and Drop File & Folder Support
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.onFileDrop) {
      return api.onFileDrop(async (paths: string[]) => {
        for (const droppedPath of paths) {
          const name = getBasename(droppedPath);

          if (droppedPath.toLowerCase().endsWith('.pdf')) {
            setOcrInitialPdfPath(droppedPath);
            setOcrModalOpen(true);
            continue;
          }

          if (isMarkdownFileName(name) || /\.markdown$/i.test(name)) {
            try {
              const content = await api.readFile(droppedPath);
              latestHandlersRef.current.openFileInTab(droppedPath, name, content);
              void api.recentsAdd?.('file', droppedPath).catch((err) => {
                console.warn('Failed to record recent file:', err);
              });
            } catch (e) {
              console.warn('Failed to open file:', droppedPath, e);
            }
            continue;
          }

          try {
            const tree = await api.readDirectory(droppedPath, latestHandlersRef.current.filterMdOnly);
            if (Array.isArray(tree) && tree.length > 0) {
              setRootFolderPath(droppedPath);
              setFileTree(tree);
              setSidebarOpen(true);
              void api.recentsAdd?.('workspace', droppedPath).catch((err) => {
                console.warn('Failed to record recent workspace:', err);
              });
            }
          } catch {
            // Not a directory or no markdown files
          }
        }
      });
    }

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleDrop = async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.name.toLowerCase().endsWith('.pdf')) {
          setOcrInitialPdfPath(null);
          setOcrModalOpen(true);
          continue;
        }
        if (isMarkdownFileName(file.name)) {
          try {
            const content = await file.text();
            latestHandlersRef.current.openFileInTab(file.name, file.name, content);
          } catch (e) {
            console.warn('Failed to open file:', file.name, e);
          }
        }
      }
    };

    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

  // Keep refs for smooth mouseup localStorage persistence
  const splitRatioRef = useRef(splitRatio);
  useEffect(() => {
    splitRatioRef.current = splitRatio;
  }, [splitRatio]);

  const sidebarWidthRef = useRef(sidebarWidth);
  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);

  // Split Pane Resizing Handlers with requestAnimationFrame & is-resizing guard
  const handleSplitMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSplit(true);
    document.body.classList.add('is-resizing');
  };

  useEffect(() => {
    if (!isDraggingSplit) return;

    let rafId: number | null = null;

    const handleMouseMove = (e: MouseEvent) => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!splitPaneRef.current) return;
        const rect = splitPaneRef.current.getBoundingClientRect();
        const offset = e.clientX - rect.left;
        const newRatio = Math.max(20, Math.min(80, (offset / rect.width) * 100));
        setSplitRatio(newRatio);
      });
    };

    const handleMouseUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      setIsDraggingSplit(false);
      document.body.classList.remove('is-resizing');
      localStorage.setItem(STORAGE_KEYS.SPLIT_RATIO, String(splitRatioRef.current));
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.classList.remove('is-resizing');
    };
  }, [isDraggingSplit]);

  // Sidebar Resizing Handlers with requestAnimationFrame & is-resizing guard
  const handleSidebarMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingSidebar(true);
    document.body.classList.add('is-resizing');
  };

  useEffect(() => {
    if (!isDraggingSidebar) return;

    let rafId: number | null = null;

    const handleMouseMove = (e: MouseEvent) => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const newWidth = Math.max(180, Math.min(500, e.clientX));
        setSidebarWidth(newWidth);
      });
    };

    const handleMouseUp = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      setIsDraggingSidebar(false);
      document.body.classList.remove('is-resizing');
      localStorage.setItem(STORAGE_KEYS.SIDEBAR_WIDTH, String(sidebarWidthRef.current));
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.classList.remove('is-resizing');
    };
  }, [isDraggingSidebar]);

  // Command Palette Items (Localized with dynamic t)
  const commands: CommandItem[] = useMemo(() => [
    {
      id: 'cmd-new',
      title: t('command.newDoc'),
      shortcut: 'Cmd+N',
      icon: <FilePlus size={16} />,
      action: handleNewFile
    },
    {
      id: 'cmd-open',
      title: t('command.openDoc'),
      shortcut: 'Cmd+O',
      icon: <FolderOpen size={16} />,
      action: handleOpenFile
    },
    {
      id: 'cmd-open-folder',
      title: t('command.openFolder'),
      shortcut: 'Cmd+Shift+O',
      icon: <FolderOpen size={16} />,
      action: handleOpenFolder
    },
    {
      id: 'cmd-close-workspace',
      title: t('command.closeWorkspace'),
      icon: <XCircle size={16} />,
      action: handleCloseWorkspace
    },
    {
      id: 'cmd-save',
      title: t('command.saveDoc'),
      shortcut: 'Cmd+S',
      icon: <Save size={16} />,
      action: () => handleSaveFile(false)
    },
    {
      id: 'cmd-save-as',
      title: t('command.saveDocAs'),
      shortcut: 'Cmd+Shift+S',
      icon: <Save size={16} />,
      action: () => handleSaveFile(true)
    },
    {
      id: 'cmd-auto-save',
      title: t('command.autoSave', { status: autoSaveEnabled ? t('status.autoSaveOff') : t('status.autoSaveOn') }),
      icon: <CheckCircle2 size={16} />,
      action: () => setAutoSaveEnabled(prev => !prev)
    },
    {
      id: 'cmd-version-history',
      title: t('command.versionHistory'),
      shortcut: 'Cmd+Shift+H',
      icon: <History size={16} />,
      action: () => openHistoryModal('current')
    },
    {
      id: 'cmd-recover-deleted',
      title: t('command.recoverDeleted'),
      icon: <RotateCcw size={16} />,
      action: () => openHistoryModal('deleted')
    },
    {
      id: 'cmd-settings',
      title: t('command.settings'),
      shortcut: 'Cmd+,',
      icon: <SettingsIcon size={16} />,
      action: () => setSettingsModalOpen(true)
    },
    {
      id: 'cmd-export',
      title: t('command.export'),
      shortcut: 'Cmd+E',
      icon: <Share2 size={16} />,
      action: () => setExportModalOpen(true)
    },
    {
      id: 'cmd-ocr-pdf',
      title: t('command.ocr'),
      icon: <ScanText size={16} />,
      action: () => {
        setOcrInitialPdfPath(null);
        setOcrModalOpen(true);
      }
    },
    {
      id: 'cmd-copy-md',
      title: t('command.copyMarkdown'),
      icon: <Copy size={16} />,
      action: () => {
        if (activeTab) navigator.clipboard.writeText(activeTab.content);
      }
    },
    {
      id: 'cmd-sidebar',
      title: t('command.sidebar'),
      shortcut: 'Cmd+\\',
      icon: <SidebarIcon size={16} />,
      action: () => setSidebarOpen(prev => !prev)
    },
    {
      id: 'cmd-editor-view',
      title: t('command.editorOnly'),
      shortcut: 'Cmd+1',
      icon: <FileEdit size={16} />,
      action: () => setViewMode('editor')
    },
    {
      id: 'cmd-split-view',
      title: t('command.splitView'),
      shortcut: 'Cmd+2',
      icon: <Columns2 size={16} />,
      action: () => setViewMode('split')
    },
    {
      id: 'cmd-preview-view',
      title: t('command.previewOnly'),
      shortcut: 'Cmd+3',
      icon: <Eye size={16} />,
      action: () => setViewMode('preview')
    },
    {
      id: 'cmd-find',
      title: t('command.find'),
      shortcut: 'Cmd+F',
      icon: <Search size={16} />,
      action: () => editorRef.current?.openFind()
    },
    {
      id: 'cmd-search-workspace',
      title: t('command.searchWorkspace'),
      shortcut: 'Cmd+Shift+F',
      icon: <Search size={16} />,
      action: () => setWorkspaceSearchOpen(true)
    },
    {
      id: 'cmd-zoom-in',
      title: t('command.zoomIn'),
      shortcut: 'Cmd++',
      icon: <ZoomIn size={16} />,
      action: handleZoomIn
    },
    {
      id: 'cmd-zoom-out',
      title: t('command.zoomOut'),
      shortcut: 'Cmd+-',
      icon: <ZoomOut size={16} />,
      action: handleZoomOut
    },
    {
      id: 'cmd-zoom-reset',
      title: t('command.zoomReset'),
      shortcut: 'Cmd+0',
      icon: <RotateCcw size={16} />,
      action: handleResetZoom
    },
    {
      id: 'cmd-theme',
      title: t('command.themeToggle', { target: theme === 'dark' ? t('settings.themeLight') : t('settings.themeDark') }),
      icon: theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />,
      action: () => setTheme(prev => prev === 'dark' ? 'light' : 'dark')
    }
  ], [
    t, 
    handleNewFile, 
    handleOpenFile, 
    handleOpenFolder, 
    handleCloseWorkspace,
    handleSaveFile, 
    autoSaveEnabled, 
    activeTab, 
    theme,
    openHistoryModal
  ]);

  return (
    <div className="app-container">
      {/* TitleBar */}
      <TitleBar
        documentTitle={activeTab?.title || t('app.title')}
        isModified={activeTab?.isModified || false}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen(prev => !prev)}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        theme={theme}
        onToggleTheme={() => setTheme(prev => prev === 'dark' ? 'light' : 'dark')}
        onNewFile={handleNewFile}
        onOpenFile={handleOpenFile}
        onSaveFile={() => handleSaveFile(false)}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenOCR={() => {
          setOcrInitialPdfPath(null);
          setOcrModalOpen(true);
        }}
        onOpenHistory={() => openHistoryModal('current')}
        onOpenCommandPalette={() => {
          setCommandPaletteInitialQuery('');
          setCommandPaletteOpen(true);
        }}
        onOpenSettings={() => setSettingsModalOpen(true)}
      />

      {/* Main Workspace */}
      <div className="main-workspace">
        {/* Sidebar */}
        <div style={{ width: sidebarOpen ? sidebarWidth : 0, display: 'flex', flexShrink: 0 }}>
          <Sidebar
            isOpen={sidebarOpen}
            rootPath={rootFolderPath}
            fileTree={fileTree}
            activeFilePath={activeTab?.filePath}
            outlineItems={outlineItems}
            filterMdOnly={filterMdOnly}
            onOpenFile={handleFileTreeItemClick}
            onOpenFolder={handleOpenFolder}
            onCloseWorkspace={handleCloseWorkspace}
            onNewTab={handleNewFile}
            onCreateFile={handleCreateFileInFolder}
            onCreateFolder={handleCreateFolderInFolder}
            onRenameFile={handleRenameFile}
            onDeleteFile={handleDeleteFileFromTree}
            onShowInFinder={handleShowInFinder}
            onOpenOCRForFile={(filePath) => {
              setOcrInitialPdfPath(filePath);
              setOcrModalOpen(true);
            }}
            onRefreshTree={handleRefreshTree}
            onExpandFolder={handleExpandFolder}
            onSelectHeading={handleSelectHeading}
            onNotify={pushToast}
            onConfirm={requestConfirm}
          />
        </div>

        {/* Sidebar Resizer Handle */}
        {sidebarOpen && (
          <div 
            className={`sidebar-resizer ${isDraggingSidebar ? 'dragging' : ''}`}
            onMouseDown={handleSidebarMouseDown}
            onDoubleClick={() => setSidebarWidth(260)}
            title="Sidebar Width"
          />
        )}

        {/* Content Area */}
        <div className="content-area">
          {/* Tab Bar */}
          <TabBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={(id) => {
              setActiveTabId(id);
              setTimeout(() => editorRef.current?.focus(), 60);
            }}
            onCloseTab={handleCloseTab}
            onNewTab={handleNewFile}
          />

          {/* External File Change / Conflict Banner */}
          {activeTab && activeTab.filePath && externalConflicts[activeTab.id] && (
            <ExternalChangeBanner
              conflictState={externalConflicts[activeTab.id]}
              fileName={activeTab.title}
              filePath={activeTab.filePath}
              diffResult={externalDiffResult}
              diffLoading={externalDiffLoading}
              diffOpen={externalDiffOpen}
              busy={externalBannerBusy}
              onReloadFromDisk={handleReloadFromDisk}
              onKeepMine={handleKeepMine}
              onToggleDiff={handleToggleExternalDiff}
              onSaveAs={() => handleSaveFile(true)}
              onCloseTab={() => handleCloseTab(activeTab.id)}
            />
          )}

          {/* Default Save Location Setup Prompt Banner (Task 3) */}
          {!defaultSavePath && !dismissedPrompt && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 16px',
              background: 'linear-gradient(90deg, rgba(37, 99, 235, 0.12) 0%, rgba(56, 189, 248, 0.08) 100%)',
              borderBottom: '1px solid rgba(56, 189, 248, 0.2)',
              fontSize: 12.5,
              color: 'var(--text-primary)',
              animation: 'fadeIn 0.2s ease-out'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FolderCheck size={16} color="var(--accent-primary)" />
                <span>{t('app.defaultSaveLocationPrompt')}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  className="btn-primary"
                  onClick={handleSelectDefaultSavePath}
                  style={{ fontSize: 11.5, padding: '3px 10px' }}
                >
                  {t('app.chooseFolder')}
                </button>
                <button
                  className="btn-icon"
                  onClick={() => setDismissedPrompt(true)}
                  style={{ width: 20, height: 20 }}
                  title={t('app.later')}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Formatting Bar */}
          {viewMode !== 'preview' && (
            <FormattingBar onInsert={handleInsertFormat} />
          )}

          {/* Editor & Preview Split Area */}
          <div 
            ref={splitPaneRef}
            className="editor-preview-split"
            style={{ userSelect: isDraggingSplit || isDraggingSidebar ? 'none' : 'auto' }}
          >
            {/* Editor Pane */}
            {(viewMode === 'editor' || viewMode === 'split') && (
              <div 
                className="editor-pane"
                style={{ 
                  width: viewMode === 'split' ? `calc(${splitRatio}% - 4px)` : '100%', 
                  flex: 'none' 
                }}
              >
                <Editor
                  ref={editorRef}
                  docId={activeTab?.id || 'default-doc'}
                  value={activeTab ? activeTab.content : ''}
                  theme={theme}
                  fontSize={fontSize}
                  baseDir={baseDir}
                  onImageSaved={handleRefreshTree}
                  onChange={handleContentChange}
                  onScroll={handleEditorScroll}
                  onCursorChange={handleCursorChange}
                />
              </div>
            )}

            {/* Split Resizer Divider Handle */}
            {viewMode === 'split' && (
              <div 
                className={`split-resizer ${isDraggingSplit ? 'dragging' : ''}`}
                onMouseDown={handleSplitMouseDown}
                onDoubleClick={() => setSplitRatio(50)}
              >
                <div className="split-resizer-line" />
              </div>
            )}

            {/* Preview Pane */}
            {(viewMode === 'preview' || viewMode === 'split') && (
              <div 
                className="preview-pane"
                style={{ 
                  width: viewMode === 'split' ? `calc(${100 - splitRatio}% - 4px)` : '100%', 
                  flex: 'none' 
                }}
              >
                <Preview
                  scrollRef={previewScrollRef}
                  content={activeTab ? activeTab.content : ''}
                  theme={theme}
                  fontSize={fontSize}
                  activeFilePath={activeTab?.filePath}
                  rootPath={rootFolderPath}
                  baseDir={baseDir}
                  onToggleTask={handleToggleTask}
                  onNavigateRelativeLink={handleNavigateRelativeLink}
                />
              </div>
            )}
          </div>

          {/* Status Bar */}
          <StatusBar
            ref={statusBarRef}
            stats={stats}
            fontSize={fontSize}
            autoSave={autoSaveEnabled}
            historyUnavailable={historyUnavailable}
            autoSaveError={autoSaveError}
            onToggleAutoSave={() => setAutoSaveEnabled(prev => !prev)}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetZoom={handleResetZoom}
          />
        </div>
      </div>

      {/* Command Palette / Unified Quick Switcher */}
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        commands={commands}
        initialQuery={commandPaletteInitialQuery}
        tabs={tabs}
        activeTabId={activeTabId}
        outlineItems={outlineItems}
        rootFolderPath={rootFolderPath}
        onSelectTab={(id) => {
          setActiveTabId(id);
          setTimeout(() => editorRef.current?.focus(), 60);
        }}
        onOpenWorkspaceFile={handleOpenWorkspaceFile}
        onSelectHeading={handleSelectHeading}
      />

      {/* Lazy-loaded Workspace Search Modal (Cmd+Shift+F) */}
      <Suspense fallback={null}>
        {workspaceSearchOpen && (
          <WorkspaceSearchModal
            isOpen={workspaceSearchOpen}
            onClose={() => setWorkspaceSearchOpen(false)}
            rootFolderPath={rootFolderPath}
            onOpenMatch={handleOpenWorkspaceMatch}
          />
        )}
      </Suspense>

      {/* Export Modal */}
      <ExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        documentTitle={activeTab?.title || 'Document'}
        markdownContent={activeTab ? activeTab.content : ''}
        activeFilePath={activeTab?.filePath}
        defaultDir={activeTab?.filePath ? getDirname(activeTab.filePath) : defaultSavePath}
        baseDir={baseDir}
      />

      {/* OCR Modal */}
      <OCRModal
        isOpen={ocrModalOpen}
        onClose={() => setOcrModalOpen(false)}
        initialPdfPath={ocrInitialPdfPath}
        defaultOutputDir={rootFolderPath || defaultSavePath || (activeTab?.filePath ? getDirname(activeTab.filePath) : null)}
        activeTabFilePath={activeTab?.filePath}
        onComplete={handleOCRComplete}
      />

      {/* Settings Modal (Task 4) */}
      <SettingsModal
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        theme={theme}
        onThemeChange={setTheme}
        fontSize={fontSize}
        onFontSizeChange={setFontSize}
        defaultSavePath={defaultSavePath}
        onSelectDefaultSavePath={handleSelectDefaultSavePath}
        onSetDocumentsDefault={handleSetDocumentsDefault}
        onClearDefaultSavePath={handleClearDefaultSavePath}
        autoSaveEnabled={autoSaveEnabled}
        onToggleAutoSave={() => setAutoSaveEnabled(prev => !prev)}
        autoSaveToDefault={autoSaveToDefault}
        onToggleAutoSaveToDefault={() => setAutoSaveToDefault(prev => !prev)}
        filterMdOnly={filterMdOnly}
        onToggleFilterMdOnly={() => setFilterMdOnly(prev => !prev)}
        historySettings={historySettings}
        historyStats={historyStats}
        onUpdateHistorySettings={typeof window !== 'undefined' && window.electronAPI?.historyUpdateSettings ? handleUpdateHistorySettings : undefined}
        onClearAllHistory={typeof window !== 'undefined' && window.electronAPI?.historyClearAll ? handleClearAllHistory : undefined}
        onConfirm={requestConfirm}
      />

      {/* Version History Modal */}
      <HistoryModal
        isOpen={historyModalOpen}
        initialTab={historyModalInitialTab}
        activeFilePath={activeTab?.filePath}
        activeFileTitle={activeTab?.title}
        activeContent={activeTab ? activeTab.content : ''}
        onClose={() => setHistoryModalOpen(false)}
        onRestored={handleHistoryRestored}
        onOpenCopy={handleHistoryOpenCopy}
        onRecovered={handleHistoryRecovered}
        onConfirm={requestConfirm}
      />

      {/* Unsaved Workspace / Window Changes Modal (Task 2) */}
      <UnsavedChangesModal
        isOpen={unsavedModalOpen}
        unsavedTabs={unsavedTabs}
        onSaveAllAndClose={handleSaveAllAndClose}
        onDiscardAndClose={handleDiscardAndClose}
        onCancel={handleCancelUnsavedModal}
      />

      {/* Non-blocking Confirm Modal & Toast Notifications */}
      <ConfirmModal
        options={confirmState}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
      />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
