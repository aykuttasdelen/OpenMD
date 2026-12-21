import { useCallback, useEffect, useState } from 'react';
import { getOpenMDAPI } from '../api/tauriBridge';
import type { EditorHandle } from '../components/Editor';
import type { FileItem, Tab } from '../types/electron';
import { getBasename } from '../utils/markdownUtils';
import { createTabId } from './useTabs';
import type { ToastKind } from './useToast';

const STORAGE_KEY_ROOT_FOLDER = 'openmd-session-root-folder';
const STORAGE_KEY_FILTER_MD_ONLY = 'openmd-filter-md-only';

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

function isInsidePath(candidatePath: string, basePath: string): boolean {
  return (
    candidatePath === basePath ||
    candidatePath.startsWith(`${basePath}/`) ||
    candidatePath.startsWith(`${basePath}\\`)
  );
}

export interface WorkspaceTabBridge {
  tabs: Tab[];
  activeTabId: string;
  setTabs: React.Dispatch<React.SetStateAction<Tab[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  openFileInTab: (filePath: string, name: string, content: string) => void;
  clearExternalConflict: (tabId: string) => void;
  openUnsavedModal: (action: 'window' | 'workspace') => void;
}

export interface UseWorkspaceOptions {
  editorRef: React.RefObject<EditorHandle | null>;
  tabBridgeRef: React.RefObject<WorkspaceTabBridge | null>;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pushToast: (kind: ToastKind, message: string) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export interface UseWorkspaceReturn {
  rootFolderPath: string | undefined;
  setRootFolderPath: React.Dispatch<React.SetStateAction<string | undefined>>;
  fileTree: FileItem[];
  setFileTree: React.Dispatch<React.SetStateAction<FileItem[]>>;
  filterMdOnly: boolean;
  setFilterMdOnly: React.Dispatch<React.SetStateAction<boolean>>;
  handleRefreshTree: () => Promise<void>;
  handleExpandFolder: (dirPath: string) => Promise<void>;
  handleOpenFolder: () => Promise<void>;
  performCloseWorkspace: () => void;
  handleCloseWorkspace: () => void;
  handleCreateFileInFolder: (dirPath: string, fileName: string) => Promise<void>;
  handleCreateFolderInFolder: (parentPath: string, folderName: string) => Promise<void>;
  handleRenameFile: (oldPath: string, newPath: string) => Promise<void>;
  handleDeleteFileFromTree: (filePath: string) => Promise<void>;
  handleShowInFinder: (filePath: string) => Promise<void>;
  handleFileTreeItemClick: (filePath: string, name: string) => Promise<void>;
  handleOpenWorkspaceFile: (filePath: string, fileName: string) => Promise<void>;
  handleOpenWorkspaceMatch: (filePath: string, fileName: string, lineNumber: number) => Promise<void>;
  handleOpenRecentWorkspace: (index: number) => Promise<void>;
  openFolderFromDrop: (dirPath: string) => Promise<void>;
}

/**
 * Manages workspace folder state, file tree operations, folder expansion, and workspace tab cleanup.
 */
export function useWorkspace(options: UseWorkspaceOptions): UseWorkspaceReturn {
  const {
    editorRef,
    tabBridgeRef,
    setSidebarOpen,
    pushToast,
    t,
  } = options;

  const [rootFolderPath, setRootFolderPath] = useState<string | undefined>(() => {
    return localStorage.getItem(STORAGE_KEY_ROOT_FOLDER) || undefined;
  });
  const [fileTree, setFileTree] = useState<FileItem[]>([]);
  const [filterMdOnly, setFilterMdOnly] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_FILTER_MD_ONLY);
    return saved !== null ? saved === 'true' : true;
  });

  useEffect(() => {
    if (rootFolderPath) {
      localStorage.setItem(STORAGE_KEY_ROOT_FOLDER, rootFolderPath);
    } else {
      localStorage.removeItem(STORAGE_KEY_ROOT_FOLDER);
    }
  }, [rootFolderPath]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_FILTER_MD_ONLY, String(filterMdOnly));
  }, [filterMdOnly]);

  // Restore workspace directory on startup or when filterMdOnly changes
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

  const applyRemainingTabs = useCallback((
    remaining: Tab[],
    currentActiveTabId: string,
    bridge: WorkspaceTabBridge
  ) => {
    if (remaining.length === 0) {
      const untitledPrefix = t('app.untitled');
      const newTitle = `${untitledPrefix}.md`;
      const newId = createTabId();
      bridge.setTabs([{
        id: newId,
        title: newTitle,
        content: `# ${untitledPrefix}\n\n`,
        savedContent: '',
        isModified: false,
      }]);
      bridge.setActiveTabId(newId);
    } else {
      bridge.setTabs(remaining);
      if (!remaining.some(tab => tab.id === currentActiveTabId)) {
        bridge.setActiveTabId(remaining[0].id);
      }
    }
  }, [t]);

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
  }, [filterMdOnly, setSidebarOpen, t, pushToast]);

  const performCloseWorkspace = useCallback(() => {
    const currentRoot = rootFolderPath;
    setRootFolderPath(undefined);
    setFileTree([]);

    const bridge = tabBridgeRef.current;
    if (!bridge) return;
    const currentTabs = bridge.tabs;
    const remaining = currentRoot
      ? currentTabs.filter(tab => !tab.filePath || (!tab.filePath.startsWith(currentRoot + '/') && !tab.filePath.startsWith(currentRoot + '\\')))
      : [];
    const remainingIds = new Set(remaining.map(tab => tab.id));
    for (const tab of currentTabs) {
      if (!remainingIds.has(tab.id)) {
        editorRef.current?.dropTabState(tab.id);
        bridge.clearExternalConflict(tab.id);
      }
    }

    applyRemainingTabs(remaining, bridge.activeTabId, bridge);
  }, [rootFolderPath, tabBridgeRef, editorRef, applyRemainingTabs]);

  const handleCloseWorkspace = useCallback(() => {
    const currentTabs = tabBridgeRef.current?.tabs ?? [];
    const workspaceTabs = rootFolderPath
      ? currentTabs.filter(tab => tab.filePath && (tab.filePath.startsWith(rootFolderPath + '/') || tab.filePath.startsWith(rootFolderPath + '\\')))
      : currentTabs;
    const hasUnsavedInWorkspace = workspaceTabs.some(tab => tab.isModified);
    if (hasUnsavedInWorkspace) {
      tabBridgeRef.current?.openUnsavedModal('workspace');
    } else {
      performCloseWorkspace();
    }
  }, [rootFolderPath, tabBridgeRef, performCloseWorkspace]);

  const handleCreateFileInFolder = useCallback(async (dirPath: string, fileName: string) => {
    if (!window.electronAPI) return;
    const hasExt = /\.(md|mdx)$/i.test(fileName);
    const finalName = hasExt ? fileName : `${fileName}.md`;
    const createdPath = await window.electronAPI.createFile(dirPath, finalName);
    if (createdPath) {
      await handleRefreshTree();
      const content = await window.electronAPI.readFile(createdPath);
      tabBridgeRef.current?.openFileInTab(createdPath, getBasename(createdPath), content);
    }
  }, [handleRefreshTree, tabBridgeRef]);

  const handleCreateFolderInFolder = useCallback(async (parentPath: string, folderName: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.createDirectory(parentPath, folderName);
    await handleRefreshTree();
  }, [handleRefreshTree]);

  const handleRenameFile = useCallback(async (oldPath: string, newPath: string) => {
    if (!window.electronAPI) return;
    await window.electronAPI.renameFile(oldPath, newPath);
    await handleRefreshTree();

    const newName = getBasename(newPath);
    tabBridgeRef.current?.setTabs(prev => prev.map(tab => {
      if (!tab.filePath) return tab;
      if (tab.filePath === oldPath) {
        return {
          ...tab,
          title: newName,
          filePath: newPath,
        };
      }
      if (tab.filePath.startsWith(oldPath + '/') || tab.filePath.startsWith(oldPath + '\\')) {
        return {
          ...tab,
          filePath: newPath + tab.filePath.slice(oldPath.length),
        };
      }
      return tab;
    }));

    if (rootFolderPath === oldPath) {
      setRootFolderPath(newPath);
    }
  }, [handleRefreshTree, tabBridgeRef, rootFolderPath]);

  const handleDeleteFileFromTree = useCallback(async (filePath: string) => {
    if (!window.electronAPI) return;
    try {
      await window.electronAPI.deleteFile(filePath);
      await handleRefreshTree();

      const bridge = tabBridgeRef.current;
      if (bridge) {
        const currentTabs = bridge.tabs;
        const remaining = currentTabs.filter(tab => !tab.filePath || !isInsidePath(tab.filePath, filePath));
        const remainingIds = new Set(remaining.map(tab => tab.id));
        for (const tab of currentTabs) {
          if (!remainingIds.has(tab.id)) {
            editorRef.current?.dropTabState(tab.id);
            bridge.clearExternalConflict(tab.id);
          }
        }
        applyRemainingTabs(remaining, bridge.activeTabId, bridge);
      }

      if (rootFolderPath === filePath) {
        setRootFolderPath(undefined);
      }
    } catch (err: any) {
      pushToast('error', t('sidebar.deleteError', { error: err.message }));
    }
  }, [handleRefreshTree, tabBridgeRef, editorRef, applyRemainingTabs, rootFolderPath, pushToast, t]);

  const handleShowInFinder = useCallback(async (filePath: string) => {
    if (window.electronAPI) {
      await window.electronAPI.showInFolder(filePath);
    }
  }, []);

  const handleFileTreeItemClick = useCallback(async (filePath: string, name: string) => {
    if (window.electronAPI) {
      try {
        const content = await window.electronAPI.readFile(filePath);
        tabBridgeRef.current?.openFileInTab(filePath, name, content);
        void window.electronAPI.recentsAdd?.('file', filePath).catch((err) => {
          console.warn('Failed to record recent file:', err);
        });
      } catch (err: any) {
        pushToast('error', t('app.fileOpenError', { error: err.message }));
      }
    }
  }, [tabBridgeRef, pushToast, t]);

  const handleOpenWorkspaceFile = useCallback(async (filePath: string, fileName: string) => {
    const bridge = tabBridgeRef.current;
    const existing = bridge?.tabs.find(tab => tab.filePath === filePath);
    if (existing && bridge) {
      bridge.setActiveTabId(existing.id);
      setTimeout(() => editorRef.current?.focus(), 60);
      return;
    }

    const api = getOpenMDAPI();
    if (!api) return;
    try {
      const content = await api.readFile(filePath);
      bridge?.openFileInTab(filePath, fileName, content);
      void api.recentsAdd?.('file', filePath).catch((err) => {
        console.warn('Failed to record recent file:', err);
      });
    } catch (err: any) {
      pushToast('error', t('app.fileOpenError', { error: err?.message || String(err) }));
    }
  }, [tabBridgeRef, editorRef, pushToast, t]);

  const handleOpenWorkspaceMatch = useCallback(async (
    filePath: string,
    fileName: string,
    lineNumber: number
  ) => {
    await handleOpenWorkspaceFile(filePath, fileName);
    setTimeout(() => editorRef.current?.scrollToLine(lineNumber), 80);
  }, [handleOpenWorkspaceFile, editorRef]);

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
  }, [filterMdOnly, setSidebarOpen, pushToast, t]);

  const openFolderFromDrop = useCallback(async (dirPath: string) => {
    const api = window.electronAPI;
    if (!api) return;
    try {
      const tree = await api.readDirectory(dirPath, filterMdOnly);
      if (Array.isArray(tree) && tree.length > 0) {
        setRootFolderPath(dirPath);
        setFileTree(tree);
        setSidebarOpen(true);
        void api.recentsAdd?.('workspace', dirPath).catch((err) => {
          console.warn('Failed to record recent workspace:', err);
        });
      }
    } catch {
      // Not a directory or no markdown files
    }
  }, [filterMdOnly, setSidebarOpen]);

  return {
    rootFolderPath,
    setRootFolderPath,
    fileTree,
    setFileTree,
    filterMdOnly,
    setFilterMdOnly,
    handleRefreshTree,
    handleExpandFolder,
    handleOpenFolder,
    performCloseWorkspace,
    handleCloseWorkspace,
    handleCreateFileInFolder,
    handleCreateFolderInFolder,
    handleRenameFile,
    handleDeleteFileFromTree,
    handleShowInFinder,
    handleFileTreeItemClick,
    handleOpenWorkspaceFile,
    handleOpenWorkspaceMatch,
    handleOpenRecentWorkspace,
    openFolderFromDrop,
  };
}
