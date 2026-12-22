import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getOpenMDAPI, isTauri } from '../api/tauriBridge';
import type { EditorHandle } from '../components/Editor';
import type { ExternalConflictState } from '../components/ExternalChangeBanner';
import type {
  DiffResult,
  ExternalChangeEvent,
  SessionDraftRecord,
  Tab,
} from '../types/electron';
import { DEFAULT_WELCOME_MARKDOWN } from '../utils/defaultDocument';
import {
  createSlugger,
  extractOutline,
  getBasename,
  getNextUntitledTitle,
  getUnsavedTabs,
  isMarkdownFileName,
  isPathInsideDir,
  mergeHydratedTabs,
  slugifyHeading,
  toggleTaskInMarkdown,
} from '../utils/markdownUtils';
import type { ConfirmOptions } from './useConfirm';
import type { ToastKind } from './useToast';

export function createTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-${crypto.randomUUID()}`;
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const STORAGE_KEYS = {
  TABS: 'openmd-session-tabs',
  ACTIVE_TAB: 'openmd-session-active-tab',
  AUTO_SAVE: 'openmd-auto-save',
  DEFAULT_SAVE_PATH: 'openmd-default-save-path',
  AUTO_SAVE_TO_DEFAULT: 'openmd-auto-save-to-default',
  DISMISSED_PROMPT: 'openmd-dismissed-save-prompt',
  WELCOME_SHOWN: 'openmd-welcome-guide-shown-v1',
};

const PREF_MIGRATED_LOCAL_STORAGE = 'migrated_local_storage_v1';
const PREF_WELCOME_GUIDE_SHOWN = 'welcome_guide_shown_v1';
const WELCOME_FILE_NAME = 'Hoş Geldiniz.md';

function normalizeComparePath(filePath: string): string {
  const trimmed = filePath.replace(/[/\\]+$/, '');
  return trimmed || (filePath.startsWith('/') ? '/' : filePath);
}

function createWelcomeTab(): Tab {
  return {
    id: 'tab-welcome',
    title: WELCOME_FILE_NAME,
    content: DEFAULT_WELCOME_MARKDOWN,
    savedContent: DEFAULT_WELCOME_MARKDOWN,
    isModified: false,
  };
}

function createUntitledTab(untitledPrefix: string): Tab {
  const title = `${untitledPrefix}.md`;
  return {
    id: createTabId(),
    title,
    content: `# ${untitledPrefix}\n\n`,
    savedContent: '',
    isModified: false,
  };
}

function wasWelcomeShownLocally(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.WELCOME_SHOWN) === 'true';
  } catch (err: unknown) {
    console.warn('Failed to read welcome guide flag from localStorage:', err);
    return false;
  }
}

function markWelcomeShownLocally(): void {
  try {
    localStorage.setItem(STORAGE_KEYS.WELCOME_SHOWN, 'true');
  } catch (err: unknown) {
    console.warn('Failed to persist welcome guide flag to localStorage:', err);
  }
}

async function createFirstLaunchWelcomeTab(
  api: NonNullable<Window['electronAPI']>,
  configuredDefaultSavePath: string | null
): Promise<Tab> {
  try {
    let targetDir: string | null =
      configuredDefaultSavePath && configuredDefaultSavePath.trim()
        ? configuredDefaultSavePath.trim()
        : null;

    if (!targetDir) {
      const docFn = api.getDefaultDocumentsDir || api.getDocumentsDir;
      const docsDir = docFn ? await docFn() : null;
      if (docsDir && api.createDirectory) {
        targetDir = await api.createDirectory(docsDir, 'OpenMD');
      }
    }

    if (targetDir) {
      const welcomePath = `${targetDir.replace(/[/\\]+$/, '')}/${WELCOME_FILE_NAME}`;
      try {
        const existingContent = await api.readFile(welcomePath);
        return {
          id: createTabId(),
          title: WELCOME_FILE_NAME,
          filePath: welcomePath,
          content: existingContent,
          savedContent: existingContent,
          isModified: false,
        };
      } catch (_readErr: unknown) {
        // File does not exist yet — create it on disk without overwriting any user copy
      }

      await api.writeFile(welcomePath, DEFAULT_WELCOME_MARKDOWN, 'manual');
      return {
        id: createTabId(),
        title: WELCOME_FILE_NAME,
        filePath: welcomePath,
        content: DEFAULT_WELCOME_MARKDOWN,
        savedContent: DEFAULT_WELCOME_MARKDOWN,
        isModified: false,
      };
    }
  } catch (err: unknown) {
    console.warn('Failed to create first-launch welcome file, falling back to in-memory tab:', err);
  }
  return createWelcomeTab();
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
  } catch (err: unknown) {
    console.warn('Failed to parse saved tabs session:', err);
    return null;
  }
}

function saveTabsToLocalStorage(tabsToSave: Tab[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.TABS, JSON.stringify(tabsToSave));
  } catch (err: unknown) {
    console.warn('Failed to save tabs session:', err);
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
    updatedAt: Date.now(),
  };
}

function draftToTab(draft: SessionDraftRecord): Tab {
  return {
    id: draft.tabId,
    title: draft.title,
    filePath: draft.filePath ?? undefined,
    content: draft.content,
    savedContent: draft.savedContent,
    isModified: draft.isModified,
  };
}

export interface UseTabsOptions {
  rootFolderPath: string | undefined;
  handleRefreshTree: () => Promise<void>;
  performCloseWorkspace: () => void;
  openFolderFromDrop: (dirPath: string) => Promise<void>;
  refreshHistoryStatsRef: React.RefObject<() => Promise<void>>;
  editorRef: React.RefObject<EditorHandle | null>;
  previewScrollRef: React.RefObject<HTMLDivElement | null>;
  setAutoSaveError: React.Dispatch<React.SetStateAction<string | null>>;
  setOcrInitialPdfPath: React.Dispatch<React.SetStateAction<string | null>>;
  setOcrModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pushToast: (kind: ToastKind, message: string) => void;
  requestConfirm: (options: ConfirmOptions) => Promise<boolean>;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export interface UseTabsReturn {
  tabs: Tab[];
  setTabs: React.Dispatch<React.SetStateAction<Tab[]>>;
  activeTabId: string;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  activeTab: Tab | undefined;
  unsavedTabs: Tab[];
  unsavedModalOpen: boolean;
  openUnsavedModal: (action: 'window' | 'workspace') => void;
  sessionHydrated: boolean;
  autoSaveEnabled: boolean;
  setAutoSaveEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  defaultSavePath: string | null;
  autoSaveToDefault: boolean;
  setAutoSaveToDefault: React.Dispatch<React.SetStateAction<boolean>>;
  dismissedPrompt: boolean;
  setDismissedPrompt: React.Dispatch<React.SetStateAction<boolean>>;
  externalConflicts: Record<string, ExternalConflictState>;
  externalDiffOpen: boolean;
  externalDiffResult: DiffResult | null;
  externalDiffLoading: boolean;
  externalBannerBusy: boolean;
  clearExternalConflict: (tabId: string) => void;
  handleContentChange: (newContent: string, docId?: string) => void;
  handleNewFile: () => void;
  handleOpenWelcomeGuide: () => void;
  openFileInTab: (filePath: string, name: string, content: string) => void;
  handleOpenFile: () => Promise<void>;
  openExternalPaths: (paths: string[]) => Promise<void>;
  handleOpenRecentFile: (index: number) => Promise<void>;
  handleSaveFile: (saveAs?: boolean) => Promise<void>;
  handleCloseTab: (id: string) => Promise<void>;
  handleSaveAllAndClose: () => Promise<void>;
  handleDiscardAndClose: () => void;
  handleCancelUnsavedModal: () => void;
  handleSelectDefaultSavePath: () => Promise<void>;
  handleClearDefaultSavePath: () => void;
  handleSetDocumentsDefault: () => Promise<void>;
  handleToggleTask: (taskIndex: number, checked: boolean) => void;
  handleNavigateRelativeLink: (targetPath: string, hash: string | null) => Promise<void>;
  handleOCRComplete: (
    markdown: string,
    originalFileName: string,
    destination: 'newTab' | 'append',
    destinationDir?: string
  ) => Promise<void>;
  handleReloadFromDisk: () => Promise<void>;
  handleKeepMine: () => void;
  handleToggleExternalDiff: () => Promise<void>;
  handleDroppedPaths: (paths: string[]) => Promise<void>;
  handleWebDropFiles: (files: FileList) => Promise<void>;
}

/**
 * Manages open document tabs, SQLite/localStorage session hydration, auto-save,
 * external file-watcher conflict resolution, and document save/close workflows.
 */
export function useTabs(options: UseTabsOptions): UseTabsReturn {
  const {
    rootFolderPath,
    handleRefreshTree,
    performCloseWorkspace,
    openFolderFromDrop,
    refreshHistoryStatsRef,
    editorRef,
    previewScrollRef,
    setAutoSaveError,
    setOcrInitialPdfPath,
    setOcrModalOpen,
    pushToast,
    requestConfirm,
    t,
  } = options;

  // Tabs state with session restoration (SQLite on Tauri, localStorage on web)
  const [tabs, setTabs] = useState<Tab[]>(() => {
    if (!isTauri()) {
      const savedTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
      if (savedTabs) return savedTabs;
      if (wasWelcomeShownLocally()) {
        return [createUntitledTab(t('app.untitled') || 'İsimsiz')];
      }
      markWelcomeShownLocally();
      return [createWelcomeTab()];
    }
    return [];
  });

  const [activeTabId, setActiveTabId] = useState<string>(() => {
    if (!isTauri()) {
      const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
      if (savedActive && tabs.some(tab => tab.id === savedActive)) {
        return savedActive;
      }
      return tabs[0]?.id || 'tab-welcome';
    }
    return '';
  });

  // Settings & Storage Options
  const [defaultSavePath, setDefaultSavePath] = useState<string | null>(() => {
    return localStorage.getItem(STORAGE_KEYS.DEFAULT_SAVE_PATH) || null;
  });
  const [autoSaveToDefault, setAutoSaveToDefault] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AUTO_SAVE_TO_DEFAULT);
    return saved !== null ? saved === 'true' : true;
  });
  const [dismissedPrompt, setDismissedPrompt] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.DISMISSED_PROMPT) === 'true';
  });
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.AUTO_SAVE) === 'true';
  });
  const [unsavedModalOpen, setUnsavedModalOpen] = useState(false);
  const [pendingCloseAction, setPendingCloseAction] = useState<'window' | 'workspace' | null>(null);

  const openUnsavedModal = useCallback((action: 'window' | 'workspace') => {
    setPendingCloseAction(action);
    setUnsavedModalOpen(true);
  }, []);

  // External file-watcher conflict state (keyed by tabId)
  const [externalConflicts, setExternalConflicts] = useState<Record<string, ExternalConflictState>>({});
  const [externalDiffOpen, setExternalDiffOpen] = useState(false);
  const [externalDiffResult, setExternalDiffResult] = useState<DiffResult | null>(null);
  const [externalDiffLoading, setExternalDiffLoading] = useState(false);
  const [externalBannerBusy, setExternalBannerBusy] = useState(false);
  const externalDiffSeqRef = useRef(0);
  const pendingTabPathsRef = useRef<Map<string, string>>(new Map());
  const openFilesReadyRef = useRef<Promise<void> | null>(null);

  // Session hydration guards for Tauri SQLite drafts
  const sessionHydratedRef = useRef<boolean>(!isTauri());
  const [sessionHydrated, setSessionHydrated] = useState<boolean>(() => !isTauri());
  const useLocalStorageDraftsRef = useRef<boolean>(!isTauri());
  const initialTabsRef = useRef<Tab[]>(tabs);
  const dirtyBeforeHydrationRef = useRef<boolean>(false);

  const latestHandlersRef = useRef({
    tabs,
    activeTabId,
    externalConflicts,
    rootFolderPath,
    handleRefreshTree,
    handleExternalChange: async (_event: ExternalChangeEvent) => {},
    openExternalPaths: async (_paths: string[]) => {},
  });

  const activeTab = useMemo(() => {
    return tabs.find(tab => tab.id === activeTabId) || tabs[0];
  }, [tabs, activeTabId]);

  const unsavedTabs = useMemo(() => {
    return getUnsavedTabs(tabs);
  }, [tabs]);

  const clearExternalConflict = useCallback((tabId: string) => {
    setExternalConflicts(prev => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  }, []);

  // Hydrate desktop session drafts from SQLite (with one-time localStorage migration & fallback)
  useEffect(() => {
    if (!isTauri()) return;
    const api = window.electronAPI;
    const createEmptyFallbackTab = (): Tab => createUntitledTab(t('app.untitled') || 'İsimsiz');

    if (!api?.sessionLoadDrafts || !api?.sessionGetPrefs || !api?.sessionSetPref) {
      useLocalStorageDraftsRef.current = true;
      const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
      if (!dirtyBeforeHydrationRef.current) {
        if (legacyTabs) {
          markWelcomeShownLocally();
          setTabs(legacyTabs);
          const savedActive = localStorage.getItem(STORAGE_KEYS.ACTIVE_TAB);
          setActiveTabId(savedActive && legacyTabs.some(tab => tab.id === savedActive) ? savedActive : legacyTabs[0].id);
        } else if (wasWelcomeShownLocally()) {
          const blankTab = createEmptyFallbackTab();
          setTabs([blankTab]);
          setActiveTabId(blankTab.id);
        } else {
          markWelcomeShownLocally();
          setTabs([createWelcomeTab()]);
          setActiveTabId('tab-welcome');
        }
      } else if (legacyTabs) {
        markWelcomeShownLocally();
        const merged = mergeHydratedTabs(legacyTabs, latestHandlersRef.current.tabs);
        setTabs(prev => mergeHydratedTabs(legacyTabs, prev));
        setActiveTabId(prevActive =>
          merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
        );
      } else if (latestHandlersRef.current.tabs.length === 0) {
        if (wasWelcomeShownLocally()) {
          const blankTab = createEmptyFallbackTab();
          setTabs(prev => (prev.length > 0 ? prev : [blankTab]));
          setActiveTabId(prevActive => prevActive || blankTab.id);
        } else {
          markWelcomeShownLocally();
          setTabs(prev => (prev.length > 0 ? prev : [createWelcomeTab()]));
          setActiveTabId(prevActive => prevActive || 'tab-welcome');
        }
      } else {
        markWelcomeShownLocally();
      }
      sessionHydratedRef.current = true;
      setSessionHydrated(true);
      return;
    }

    let cancelled = false;

    const markWelcomeShown = () => {
      markWelcomeShownLocally();
      void api.sessionSetPref(PREF_WELCOME_GUIDE_SHOWN, 'true').catch((err: unknown) => {
        console.warn('Failed to persist welcome guide flag:', err);
      });
    };

    const persistDraftsNow = async (tabsToSave: Tab[]): Promise<boolean> => {
      if (!api.sessionSaveDrafts) {
        saveTabsToLocalStorage(tabsToSave);
        return false;
      }
      try {
        await api.sessionSaveDrafts(tabsToSave.map((tab, index) => tabToDraft(tab, index)));
        return true;
      } catch (err: unknown) {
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
          markWelcomeShown();
          sessionHydratedRef.current = true;
          setSessionHydrated(true);
          return;
        }

        // DB is empty: check whether one-time legacy localStorage migration already ran
        const prefs = await api.sessionGetPrefs();
        if (cancelled) return;

        const welcomeAlreadyShown =
          prefs[PREF_WELCOME_GUIDE_SHOWN] === 'true' || wasWelcomeShownLocally();

        const openFirstLaunchOrBlankTab = async () => {
          if (!welcomeAlreadyShown) {
            const configuredDefault = localStorage.getItem(STORAGE_KEYS.DEFAULT_SAVE_PATH) || null;
            const welcomeTab = await createFirstLaunchWelcomeTab(api, configuredDefault);
            if (cancelled) return;
            markWelcomeShown();
            setTabs(prev => (prev.length > 0 ? prev : [welcomeTab]));
            setActiveTabId(prevActive => prevActive || welcomeTab.id);
          } else {
            if (prefs[PREF_WELCOME_GUIDE_SHOWN] !== 'true') {
              markWelcomeShown();
            }
            const blankTab = createEmptyFallbackTab();
            setTabs(prev => (prev.length > 0 ? prev : [blankTab]));
            setActiveTabId(prevActive => prevActive || blankTab.id);
          }
        };

        if (prefs[PREF_MIGRATED_LOCAL_STORAGE] !== 'true') {
          const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
          if (legacyTabs) {
            if (!dirtyBeforeHydrationRef.current) {
              try {
                await api.sessionSaveDrafts(legacyTabs.map((tab, index) => tabToDraft(tab, index)));
                if (cancelled) return;
                await api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err: unknown) => {
                  console.warn('Failed to persist migration flag:', err);
                });
                if (cancelled) return;
                if (!welcomeAlreadyShown) markWelcomeShown();
                setTabs(legacyTabs);
                setActiveTabId(pickActiveTabId(legacyTabs));
              } catch (saveErr: unknown) {
                console.warn('Failed to migrate localStorage tabs to SQLite, using localStorage fallback:', saveErr);
                if (cancelled) return;
                useLocalStorageDraftsRef.current = true;
                markWelcomeShownLocally();
                setTabs(legacyTabs);
                setActiveTabId(pickActiveTabId(legacyTabs));
              }
            } else {
              const merged = mergeHydratedTabs(legacyTabs, latestHandlersRef.current.tabs);
              const saved = await persistDraftsNow(merged);
              if (cancelled) return;
              if (saved) {
                await api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err: unknown) => {
                  console.warn('Failed to persist migration flag:', err);
                });
                if (cancelled) return;
                if (!welcomeAlreadyShown) markWelcomeShown();
              } else {
                useLocalStorageDraftsRef.current = true;
                markWelcomeShownLocally();
              }
              setTabs(prev => mergeHydratedTabs(legacyTabs, prev));
              setActiveTabId(prevActive =>
                merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
              );
            }
          } else {
            api.sessionSetPref(PREF_MIGRATED_LOCAL_STORAGE, 'true').catch((err: unknown) => {
              console.warn('Failed to persist migration flag:', err);
            });
            if (dirtyBeforeHydrationRef.current && latestHandlersRef.current.tabs.length > 0) {
              await persistDraftsNow(latestHandlersRef.current.tabs);
              if (cancelled) return;
              if (!welcomeAlreadyShown) markWelcomeShown();
            } else {
              await openFirstLaunchOrBlankTab();
              if (cancelled) return;
            }
          }
        } else if (dirtyBeforeHydrationRef.current && latestHandlersRef.current.tabs.length > 0) {
          await persistDraftsNow(latestHandlersRef.current.tabs);
          if (cancelled) return;
          if (!welcomeAlreadyShown) markWelcomeShown();
        } else {
          await openFirstLaunchOrBlankTab();
          if (cancelled) return;
        }

        sessionHydratedRef.current = true;
        setSessionHydrated(true);
      } catch (err: unknown) {
        console.warn('Failed to load session drafts from SQLite, falling back to localStorage:', err);
        if (cancelled) return;
        useLocalStorageDraftsRef.current = true;
        const legacyTabs = parseStoredTabs(localStorage.getItem(STORAGE_KEYS.TABS));
        if (!dirtyBeforeHydrationRef.current) {
          if (legacyTabs) {
            markWelcomeShownLocally();
            setTabs(legacyTabs);
            setActiveTabId(pickActiveTabId(legacyTabs));
          } else if (wasWelcomeShownLocally()) {
            const blankTab = createEmptyFallbackTab();
            setTabs([blankTab]);
            setActiveTabId(blankTab.id);
          } else {
            markWelcomeShownLocally();
            setTabs([createWelcomeTab()]);
            setActiveTabId('tab-welcome');
          }
        } else if (legacyTabs) {
          markWelcomeShownLocally();
          const merged = mergeHydratedTabs(legacyTabs, latestHandlersRef.current.tabs);
          saveTabsToLocalStorage(merged);
          setTabs(prev => mergeHydratedTabs(legacyTabs, prev));
          setActiveTabId(prevActive =>
            merged.some(tab => tab.id === prevActive) ? prevActive : merged[0].id
          );
        } else if (latestHandlersRef.current.tabs.length > 0) {
          markWelcomeShownLocally();
          saveTabsToLocalStorage(latestHandlersRef.current.tabs);
        } else if (wasWelcomeShownLocally()) {
          const blankTab = createEmptyFallbackTab();
          setTabs(prev => (prev.length > 0 ? prev : [blankTab]));
          setActiveTabId(prevActive => prevActive || blankTab.id);
        } else {
          markWelcomeShownLocally();
          setTabs(prev => (prev.length > 0 ? prev : [createWelcomeTab()]));
          setActiveTabId(prevActive => prevActive || 'tab-welcome');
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
        api.sessionSaveDrafts(drafts).catch((err: unknown) => {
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
    localStorage.setItem(STORAGE_KEYS.AUTO_SAVE, String(autoSaveEnabled));
  }, [autoSaveEnabled]);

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
        } catch (err: unknown) {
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
    localStorage.setItem(STORAGE_KEYS.DISMISSED_PROMPT, String(dismissedPrompt));
  }, [dismissedPrompt]);

  useEffect(() => {
    for (const [filePath, pendingId] of pendingTabPathsRef.current.entries()) {
      if (tabs.some(tab => tab.id === pendingId || tab.filePath === filePath)) {
        pendingTabPathsRef.current.delete(filePath);
      }
    }
  }, [tabs]);

  useEffect(() => {
    externalDiffSeqRef.current++;
    setExternalDiffOpen(false);
    setExternalDiffResult(null);
    setExternalDiffLoading(false);
  }, [activeTabId]);

  const handleContentChange = useCallback((newContent: string, docId?: string) => {
    if (!sessionHydratedRef.current) dirtyBeforeHydrationRef.current = true;
    const targetId = docId || activeTabId;
    setTabs(prev => prev.map(tab => {
      if (tab.id === targetId) {
        return {
          ...tab,
          content: newContent,
          isModified: newContent !== tab.savedContent,
        };
      }
      return tab;
    }));
  }, [activeTabId]);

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
          setTabs(prev => prev.map(tab => {
            if (tab.id === targetTabId) {
              return {
                ...tab,
                title: finalTitle,
                filePath: finalPath,
                savedContent: contentToWrite,
                isModified: tab.content !== contentToWrite,
              };
            }
            return tab;
          }));
          clearExternalConflict(targetTabId);

          if (rootFolderPath) {
            handleRefreshTree();
          }
        }
      } catch (err: unknown) {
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
    handleRefreshTree,
    clearExternalConflict,
    setAutoSaveError,
  ]);

  // Draft-only new tab creation (no pre-created file on disk; persisted via session_drafts)
  const handleNewFile = useCallback(() => {
    if (!sessionHydratedRef.current) dirtyBeforeHydrationRef.current = true;
    const newId = createTabId();
    const untitledPrefix = t('app.untitled') || 'İsimsiz';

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
      isModified: false,
    };

    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newId);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [tabs, t, editorRef]);

  const handleOpenWelcomeGuide = useCallback(() => {
    if (!sessionHydratedRef.current) dirtyBeforeHydrationRef.current = true;
    const existing = latestHandlersRef.current.tabs.find(tab => tab.id === 'tab-welcome');
    if (existing) {
      setActiveTabId('tab-welcome');
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }
    const welcomeTab = createWelcomeTab();
    setTabs(prev => (prev.some(tab => tab.id === 'tab-welcome') ? prev : [...prev, welcomeTab]));
    setActiveTabId('tab-welcome');
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [editorRef]);

  const openFileInTab = useCallback((filePath: string, name: string, content: string) => {
    if (!sessionHydratedRef.current) dirtyBeforeHydrationRef.current = true;
    const existing = latestHandlersRef.current.tabs.find(tab => tab.filePath === filePath);
    if (existing) {
      setActiveTabId(existing.id);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const pendingId = pendingTabPathsRef.current.get(filePath);
    if (pendingId) {
      setActiveTabId(pendingId);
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
      isModified: false,
    };

    pendingTabPathsRef.current.set(filePath, newId);
    setTabs(prev => {
      if (prev.some(tab => tab.filePath === filePath)) {
        return prev;
      }
      return [...prev, newTab];
    });
    setActiveTabId(newId);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [editorRef]);

  const handleOpenFile = useCallback(async () => {
    if (window.electronAPI) {
      try {
        const result = await window.electronAPI.openFileDialog();
        if (result) {
          openFileInTab(result.filePath, result.name, result.content);
          void window.electronAPI.recentsAdd?.('file', result.filePath).catch((err: unknown) => {
            console.warn('Failed to record recent file:', err);
          });
        }
      } catch (err: unknown) {
        console.error('File open error:', err);
        const msg = err instanceof Error ? err.message : String(err);
        pushToast('error', t('app.fileOpenError', { error: msg }));
      }
    } else {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.mdx,.markdown,.txt';
      input.onchange = async (e: Event) => {
        const target = e.target as HTMLInputElement | null;
        const file = target?.files?.[0];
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
        void api.recentsAdd?.('file', rawPath).catch((err: unknown) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: unknown) {
        console.warn('Failed to open external file:', rawPath, err);
        const msg = err instanceof Error ? err.message : String(err);
        pushToast('error', t('app.fileOpenError', { error: msg }));
      }
    }
  }, [openFileInTab, setOcrInitialPdfPath, setOcrModalOpen, pushToast, t]);

  const handleOpenRecentFile = useCallback(async (index: number) => {
    const api = getOpenMDAPI();
    if (!api?.recentsGet) return;
    try {
      const recents = await api.recentsGet();
      const targetPath = recents.files[index];
      if (!targetPath) return;
      const content = await api.readFile(targetPath);
      openFileInTab(targetPath, getBasename(targetPath), content);
      void api.recentsAdd?.('file', targetPath).catch((err: unknown) => {
        console.warn('Failed to record recent file:', err);
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', t('app.fileOpenError', { error: msg }));
    }
  }, [openFileInTab, pushToast, t]);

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
        setTabs(prev => prev.map(tab => {
          if (tab.id === activeTab.id) {
            return {
              ...tab,
              title: fileName,
              filePath: targetPath,
              savedContent: contentToWrite,
              isModified: tab.content !== contentToWrite,
            };
          }
          return tab;
        }));
        clearExternalConflict(activeTab.id);
        if (activeTab.id === activeTabId) {
          externalDiffSeqRef.current++;
          setExternalDiffOpen(false);
          setExternalDiffResult(null);
        }

        if (rootFolderPath) {
          handleRefreshTree();
        }
        void window.electronAPI.recentsAdd?.('file', targetPath).catch((err: unknown) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        pushToast('error', t('app.fileSaveError', { error: msg }));
      }
    } else {
      const blob = new Blob([activeTab.content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeTab.title;
      a.click();
      URL.revokeObjectURL(url);
      setTabs(prev => prev.map(tab => tab.id === activeTab.id ? { ...tab, isModified: false, savedContent: tab.content } : tab));
    }
  }, [
    activeTab,
    activeTabId,
    defaultSavePath,
    rootFolderPath,
    handleRefreshTree,
    clearExternalConflict,
    setAutoSaveError,
    t,
    pushToast,
  ]);

  // Safe tab closing with unsaved warning
  const handleCloseTab = useCallback(async (id: string) => {
    const initialTabs = latestHandlersRef.current.tabs;
    const tabToClose = initialTabs.find(tab => tab.id === id);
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
        isModified: false,
      };
      setTabs([newTab]);
      setActiveTabId(newId);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const tabIndex = latestTabs.findIndex(tab => tab.id === id);
    const remaining = latestTabs.filter(tab => tab.id !== id);
    setTabs(remaining);

    if (latestActiveTabId === id) {
      const newIndex = Math.max(0, Math.min(tabIndex, remaining.length - 1));
      setActiveTabId(remaining[newIndex].id);
      setTimeout(() => editorRef.current?.focus(), 60);
    }
  }, [t, requestConfirm, editorRef, clearExternalConflict]);

  const handleSaveAllAndClose = useCallback(async () => {
    if (!window.electronAPI) return;
    const modifiedTabs = tabs.filter(tab => tab.isModified);

    for (const tab of modifiedTabs) {
      let targetPath = tab.filePath;
      if (!targetPath) {
        if (defaultSavePath) {
          targetPath = await window.electronAPI.getAvailablePath(defaultSavePath, tab.title);
        } else {
          const selected = await window.electronAPI.saveFileDialog(tab.title, tab.content, rootFolderPath || undefined);
          if (!selected) {
            return;
          }
          targetPath = selected;
        }
      }

      if (targetPath) {
        try {
          await window.electronAPI.writeFile(targetPath, tab.content, 'manual');
          const savedPath = targetPath;
          setTabs(prev => prev.map(item => item.id === tab.id ? {
            ...item,
            title: getBasename(savedPath),
            filePath: savedPath,
            savedContent: tab.content,
            isModified: false,
          } : item));
          clearExternalConflict(tab.id);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          pushToast('error', t('app.fileSaveError', { error: msg }));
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
  }, [
    tabs,
    defaultSavePath,
    rootFolderPath,
    clearExternalConflict,
    pushToast,
    t,
    setUnsavedModalOpen,
    pendingCloseAction,
    performCloseWorkspace,
    setPendingCloseAction,
  ]);

  const handleDiscardAndClose = useCallback(() => {
    setUnsavedModalOpen(false);
    if (pendingCloseAction === 'window') {
      window.electronAPI?.closeWindow(true);
    } else if (pendingCloseAction === 'workspace') {
      performCloseWorkspace();
    }
    setPendingCloseAction(null);
  }, [setUnsavedModalOpen, pendingCloseAction, performCloseWorkspace, setPendingCloseAction]);

  const handleCancelUnsavedModal = useCallback(() => {
    setUnsavedModalOpen(false);
    setPendingCloseAction(null);
    if (window.electronAPI) {
      window.electronAPI.cancelClose();
    }
  }, [setUnsavedModalOpen, setPendingCloseAction]);

  const handleSelectDefaultSavePath = useCallback(async () => {
    if (!window.electronAPI) return;
    const result = await window.electronAPI.openDirectoryDialog();
    if (result) {
      setDefaultSavePath(result.dirPath);
      setAutoSaveEnabled(true);
      setAutoSaveToDefault(true);
      setDismissedPrompt(true);
    }
  }, []);

  const handleClearDefaultSavePath = useCallback(() => {
    setDefaultSavePath(null);
  }, []);

  const handleSetDocumentsDefault = useCallback(async () => {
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
    } catch (err: unknown) {
      console.warn('Failed to set documents as default:', err);
    }
  }, []);

  const handleToggleTask = useCallback((taskIndex: number, checked: boolean) => {
    if (!activeTab) return;
    const updatedContent = toggleTaskInMarkdown(activeTab.content, taskIndex, checked);
    handleContentChange(updatedContent, activeTab.id);
  }, [activeTab, handleContentChange]);

  const handleNavigateRelativeLink = useCallback(async (targetPath: string, hash: string | null) => {
    const existing = latestHandlersRef.current.tabs.find(tab => tab.filePath === targetPath);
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
        void api.recentsAdd?.('file', targetPath).catch((err: unknown) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (_err: unknown) {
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
  }, [openFileInTab, editorRef, previewScrollRef, pushToast, t]);

  const handleOCRComplete = useCallback(async (
    markdown: string,
    originalFileName: string,
    destination: 'newTab' | 'append',
    destinationDir?: string
  ) => {
    if (!sessionHydratedRef.current) dirtyBeforeHydrationRef.current = true;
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

      const newId = createTabId();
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
        } catch (err: unknown) {
          console.warn('Failed to resolve target directory for OCR tab:', err);
        }
      }

      let finalTitle = desiredTitle;
      let finalFilePath: string | undefined = undefined;

      if (targetDir && window.electronAPI?.getAvailablePath) {
        try {
          finalFilePath = await window.electronAPI.getAvailablePath(targetDir, desiredTitle);
          finalTitle = getBasename(finalFilePath);
        } catch (err: unknown) {
          console.warn('Failed to resolve available path for OCR document:', err);
        }
      }

      if (finalFilePath && window.electronAPI?.writeFile) {
        try {
          await window.electronAPI.writeFile(finalFilePath, markdown, 'initial');
        } catch (err: unknown) {
          console.error('Failed to save OCR file to disk:', err);
        }
      }

      const newTab: Tab = {
        id: newId,
        title: finalTitle,
        filePath: finalFilePath,
        content: markdown,
        savedContent: finalFilePath ? markdown : '',
        isModified: !finalFilePath,
      };

      setTabs(prev => [...prev, newTab]);
      setActiveTabId(newId);
      setTimeout(() => editorRef.current?.focus(), 60);

      if (rootFolderPath && finalFilePath && isPathInsideDir(finalFilePath, rootFolderPath)) {
        handleRefreshTree();
      }
    }
  }, [activeTab, defaultSavePath, rootFolderPath, handleContentChange, handleRefreshTree, editorRef]);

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
        await api.historyRecordPreRestore(targetPath, currentContent).catch((err: unknown) => {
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
      externalDiffSeqRef.current++;
      setExternalDiffOpen(false);
      setExternalDiffResult(null);
      pushToast('info', t('watcher.reloadedToast', { fileName: targetTitle }));
      void refreshHistoryStatsRef.current?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', t('watcher.reloadError', { error: msg }));
    } finally {
      setExternalBannerBusy(false);
    }
  }, [activeTab, clearExternalConflict, pushToast, refreshHistoryStatsRef, t]);

  const handleKeepMine = useCallback(() => {
    if (!activeTab) return;
    clearExternalConflict(activeTab.id);
    externalDiffSeqRef.current++;
    setExternalDiffOpen(false);
    setExternalDiffResult(null);
  }, [activeTab, clearExternalConflict]);

  const handleToggleExternalDiff = useCallback(async () => {
    if (externalDiffOpen) {
      externalDiffSeqRef.current++;
      setExternalDiffOpen(false);
      return;
    }
    const api = getOpenMDAPI();
    if (!api?.diffStrings || !activeTab?.filePath) return;

    const targetTabId = activeTab.id;
    const targetFilePath = activeTab.filePath;
    const targetContent = activeTab.content;
    const seq = ++externalDiffSeqRef.current;
    const isStale = () =>
      seq !== externalDiffSeqRef.current || latestHandlersRef.current.activeTabId !== targetTabId;

    setExternalDiffOpen(true);
    setExternalDiffLoading(true);
    setExternalDiffResult(null);
    try {
      const diskContent = await api.readFile(targetFilePath);
      if (isStale()) return;
      const diff = await api.diffStrings(diskContent, targetContent);
      if (isStale()) return;
      setExternalDiffResult(diff);
    } catch (err: unknown) {
      if (isStale()) return;
      setExternalDiffOpen(false);
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', t('watcher.diffError', { error: msg }));
    } finally {
      if (!isStale()) {
        setExternalDiffLoading(false);
      }
    }
  }, [externalDiffOpen, activeTab, pushToast, t]);

  const handleExternalChange = useCallback(async (event: ExternalChangeEvent) => {
    const api = getOpenMDAPI();
    if (!api) return;

    if (event.treeDirty && latestHandlersRef.current.rootFolderPath) {
      latestHandlersRef.current.handleRefreshTree().catch((err: unknown) => {
        console.warn('Failed to refresh file tree after external change:', err);
      });
    }

    const changedSet = new Set(event.changedPaths.map(normalizeComparePath));
    const removedPaths = Array.from(new Set(event.removedPaths.map(normalizeComparePath)));
    const currentTabs = latestHandlersRef.current.tabs;

    for (const tab of currentTabs) {
      if (!tab.filePath) continue;
      const normPath = normalizeComparePath(tab.filePath);

      if (changedSet.has(normPath)) {
        if (!tab.isModified) {
          try {
            const diskContent = await api.readFile(tab.filePath);
            const latestTab = latestHandlersRef.current.tabs.find(item => item.id === tab.id);
            if (!latestTab) continue;
            if (latestTab.isModified) {
              setExternalConflicts(prev => ({ ...prev, [tab.id]: 'modified' }));
              continue;
            }
            setTabs(prev => prev.map(item => {
              if (item.id !== tab.id || item.isModified) return item;
              if (item.content === diskContent && item.savedContent === diskContent) {
                return item;
              }
              return {
                ...item,
                content: diskContent,
                savedContent: diskContent,
                isModified: false,
              };
            }));
            clearExternalConflict(tab.id);
          } catch (err: unknown) {
            console.warn('Failed to silently live-reload clean tab:', tab.filePath, err);
          }
        } else {
          setExternalConflicts(prev => ({ ...prev, [tab.id]: 'modified' }));
          if (tab.id === latestHandlersRef.current.activeTabId) {
            externalDiffSeqRef.current++;
            setExternalDiffOpen(false);
            setExternalDiffResult(null);
          }
        }
      } else if (removedPaths.some((rm) => isPathInsideDir(normPath, rm))) {
        setExternalConflicts(prev => ({ ...prev, [tab.id]: 'removed' }));
      }
    }
  }, [clearExternalConflict]);

  const handleDroppedPaths = useCallback(async (paths: string[]) => {
    const api = window.electronAPI;
    if (!api) return;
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
          openFileInTab(droppedPath, name, content);
          void api.recentsAdd?.('file', droppedPath).catch((err: unknown) => console.warn('Failed to record recent file:', err));
        } catch (err: unknown) {
          console.warn('Failed to open file:', droppedPath, err);
        }
        continue;
      }
      await openFolderFromDrop(droppedPath);
    }
  }, [openFileInTab, openFolderFromDrop, setOcrInitialPdfPath, setOcrModalOpen]);

  const handleWebDropFiles = useCallback(async (files: FileList) => {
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
          openFileInTab(file.name, file.name, content);
        } catch (err: unknown) {
          console.warn('Failed to open file:', file.name, err);
        }
      }
    }
  }, [openFileInTab, setOcrInitialPdfPath, setOcrModalOpen]);

  latestHandlersRef.current = {
    tabs,
    activeTabId,
    externalConflicts,
    rootFolderPath,
    handleRefreshTree,
    handleExternalChange,
    openExternalPaths,
  };

  // Finder Open Files (warm-start event + cold-start pending queue)
  useEffect(() => {
    const api = getOpenMDAPI();
    if (!api?.onOpenFiles) {
      openFilesReadyRef.current = null;
      return;
    }
    const unlisten = api.onOpenFiles((paths) => {
      void latestHandlersRef.current.openExternalPaths(paths);
    });
    openFilesReadyRef.current = unlisten?.ready ?? null;
    return () => {
      openFilesReadyRef.current = null;
      unlisten();
    };
  }, []);

  useEffect(() => {
    if (!sessionHydrated) return;
    const api = getOpenMDAPI();
    if (!api?.consumePendingOpenedFiles) return;
    let cancelled = false;
    const syncPendingOpenedFiles = async () => {
      if (openFilesReadyRef.current) {
        await openFilesReadyRef.current;
      }
      if (cancelled) return;
      const paths = await api.consumePendingOpenedFiles!();
      if (!cancelled && paths.length > 0) {
        void latestHandlersRef.current.openExternalPaths(paths);
      }
    };
    syncPendingOpenedFiles()
      .catch((err: unknown) => console.warn('Failed to consume pending opened files:', err));
    return () => { cancelled = true; };
  }, [sessionHydrated]);

  // Sync file watcher targets whenever workspace root or open file paths change
  const openFilePathsKey = useMemo(() => {
    const unique = Array.from(
      new Set(tabs.map(tab => tab.filePath).filter((p): p is string => Boolean(p)))
    );
    return unique.join('\0');
  }, [tabs]);

  useEffect(() => {
    const api = getOpenMDAPI();
    if (!api?.watcherSetTargets) return;
    const paths = openFilePathsKey ? openFilePathsKey.split('\0') : [];
    api.watcherSetTargets(rootFolderPath ?? null, paths).catch((err: unknown) => {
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

  // Web fallback beforeunload warning
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (tabs.some(tab => tab.isModified)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [tabs]);

  return {
    tabs,
    setTabs,
    activeTabId,
    setActiveTabId,
    activeTab,
    unsavedTabs,
    unsavedModalOpen,
    openUnsavedModal,
    sessionHydrated,
    autoSaveEnabled,
    setAutoSaveEnabled,
    defaultSavePath,
    autoSaveToDefault,
    setAutoSaveToDefault,
    dismissedPrompt,
    setDismissedPrompt,
    externalConflicts,
    externalDiffOpen,
    externalDiffResult,
    externalDiffLoading,
    externalBannerBusy,
    clearExternalConflict,
    handleContentChange,
    handleNewFile,
    handleOpenWelcomeGuide,
    openFileInTab,
    handleOpenFile,
    openExternalPaths,
    handleOpenRecentFile,
    handleSaveFile,
    handleCloseTab,
    handleSaveAllAndClose,
    handleDiscardAndClose,
    handleCancelUnsavedModal,
    handleSelectDefaultSavePath,
    handleClearDefaultSavePath,
    handleSetDocumentsDefault,
    handleToggleTask,
    handleNavigateRelativeLink,
    handleOCRComplete,
    handleReloadFromDisk,
    handleKeepMine,
    handleToggleExternalDiff,
    handleDroppedPaths,
    handleWebDropFiles,
  };
}
