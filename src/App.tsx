import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { FormattingBar } from './components/FormattingBar';
import { Editor, EditorHandle } from './components/Editor';
import { Preview } from './components/Preview';
import { StatusBar, StatusBarHandle } from './components/StatusBar';
import { CommandPalette, CommandItem } from './components/CommandPalette';
import { ExportModal, copyDocumentAsRichText } from './components/ExportModal';
import { OCRModal } from './components/OCRModal';
import { SettingsModal } from './components/SettingsModal';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
import { HistoryModal } from './components/HistoryModal';
import { ExternalChangeBanner } from './components/ExternalChangeBanner';
import { ToastContainer } from './components/ToastContainer';
import { ConfirmModal } from './components/ConfirmModal';

const WorkspaceSearchModal = React.lazy(() => import('./components/WorkspaceSearchModal'));
import { useToast } from './hooks/useToast';
import { useConfirm } from './hooks/useConfirm';
import { useDiagnostics } from './hooks/useDiagnostics';
import { useWorkspace, WorkspaceTabBridge } from './hooks/useWorkspace';
import { useTabs } from './hooks/useTabs';
import { useHistory } from './hooks/useHistory';
import { useEditorPreferences } from './hooks/useEditorPreferences';
import { ViewMode } from './types/electron';
import { getOpenMDAPI } from './api/tauriBridge';
import { useTranslation } from './i18n/LanguageContext';
import { extractOutline, calculateStats, getDirname } from './utils/markdownUtils';
import { collectPreviewScrollAnchors, createScrollSyncGuard, mapLineToPreviewScrollTop } from './utils/scrollSync';
import {
  FilePlus, FolderOpen, Save, Sidebar as SidebarIcon, Columns2, FileEdit, Eye, Share2,
  Sun, Moon, Search, ZoomIn, ZoomOut, RotateCcw, CheckCircle2, Copy,
  Settings as SettingsIcon, FolderCheck, X, XCircle, ScanText, History, TableProperties,
  Maximize2, Minimize2, AlignCenter, ArrowUpDown,
} from 'lucide-react';

export const App: React.FC = () => {
  const { t } = useTranslation();
  const { toasts, pushToast, dismissToast } = useToast();
  const { confirmState, confirm: requestConfirm, handleConfirm, handleCancel } = useConfirm();
  const { historyUnavailable, autoSaveError, setAutoSaveError } = useDiagnostics();

  // Refs (cursorPos is isolated inside StatusBar)
  const splitPaneRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<EditorHandle>(null);
  const statusBarRef = useRef<StatusBarHandle>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const scrollSyncGuardRef = useRef(createScrollSyncGuard(150));

  const {
    theme, setTheme, resolvedTheme, toggleTheme,
    fontSize, setFontSize, zoomIn: handleZoomIn, zoomOut: handleZoomOut, resetZoom: handleResetZoom,
    readingWidth, setReadingWidth, fontFamily, setFontFamily, lineHeight, setLineHeight,
    scrollSyncEnabled, toggleScrollSync,
    typewriterMode, toggleTypewriterMode,
    zenMode, setZenMode, toggleZenMode,
    splitRatio, setSplitRatio, sidebarWidth, setSidebarWidth, dragTarget, setDragTarget,
  } = useEditorPreferences({ splitPaneRef });

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteInitialQuery, setCommandPaletteInitialQuery] = useState('');
  const [workspaceSearchOpen, setWorkspaceSearchOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [ocrInitialPdfPath, setOcrInitialPdfPath] = useState<string | null>(null);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const tabBridgeRef = useRef<WorkspaceTabBridge | null>(null);
  const refreshHistoryStatsRef = useRef<() => Promise<void>>(async () => {});

  const workspace = useWorkspace({
    editorRef,
    tabBridgeRef,
    setSidebarOpen,
    pushToast,
    t,
  });

  const tabState = useTabs({
    rootFolderPath: workspace.rootFolderPath,
    handleRefreshTree: workspace.handleRefreshTree,
    performCloseWorkspace: workspace.performCloseWorkspace,
    openFolderFromDrop: workspace.openFolderFromDrop,
    refreshHistoryStatsRef,
    editorRef,
    previewScrollRef,
    setAutoSaveError,
    setOcrInitialPdfPath,
    setOcrModalOpen,
    pushToast,
    requestConfirm,
    t,
  });

  tabBridgeRef.current = {
    tabs: tabState.tabs,
    activeTabId: tabState.activeTabId,
    setTabs: tabState.setTabs,
    setActiveTabId: tabState.setActiveTabId,
    openFileInTab: tabState.openFileInTab,
    clearExternalConflict: tabState.clearExternalConflict,
    openUnsavedModal: tabState.openUnsavedModal,
  };

  const history = useHistory({
    settingsModalOpen,
    tabs: tabState.tabs,
    setTabs: tabState.setTabs,
    setActiveTabId: tabState.setActiveTabId,
    openFileInTab: tabState.openFileInTab,
    clearExternalConflict: tabState.clearExternalConflict,
    rootFolderPath: workspace.rootFolderPath,
    handleRefreshTree: workspace.handleRefreshTree,
    editorRef,
  });
  refreshHistoryStatsRef.current = history.refreshHistoryStats;

  const { activeTab, handleNavigateRelativeLink } = tabState;

  const baseDir = useMemo(() => {
    if (activeTab?.filePath) return getDirname(activeTab.filePath);
    return workspace.rootFolderPath || tabState.defaultSavePath || undefined;
  }, [activeTab?.filePath, workspace.rootFolderPath, tabState.defaultSavePath]);

  const outlineItems = useMemo(() => extractOutline(activeTab ? activeTab.content : ''), [activeTab]);
  const stats = useMemo(() => calculateStats(activeTab ? activeTab.content : ''), [activeTab]);

  const anyOverlayOpenRef = useRef(false);
  anyOverlayOpenRef.current = Boolean(
    commandPaletteOpen || workspaceSearchOpen || exportModalOpen || ocrModalOpen ||
    settingsModalOpen || history.historyModalOpen || tabState.unsavedModalOpen || confirmState
  );
  const zenModeRef = useRef(zenMode);
  zenModeRef.current = zenMode;
  const scrollSyncEnabledRef = useRef(scrollSyncEnabled);
  scrollSyncEnabledRef.current = scrollSyncEnabled;

  const handleEditorScrollLine = useCallback((line: number) => {
    const target = previewScrollRef.current;
    if (!scrollSyncEnabledRef.current || !target || !scrollSyncGuardRef.current.claim('editor')) return;
    const maxScroll = target.scrollHeight - target.clientHeight;
    if (maxScroll <= 0) return;
    const anchors = collectPreviewScrollAnchors(target);
    target.scrollTop = mapLineToPreviewScrollTop(line, anchors, target.clientHeight, maxScroll);
  }, []);

  const handlePreviewScrollLine = useCallback((topLine: number) => {
    if (!scrollSyncEnabledRef.current || !scrollSyncGuardRef.current.claim('preview')) return;
    editorRef.current?.scrollToLineTop(topLine);
  }, []);

  const handleInsertFormat = useCallback((prefix: string, suffix?: string, defaultText?: string) => {
    editorRef.current?.insertText(prefix, suffix, defaultText);
  }, []);

  const selectTabAndFocus = useCallback((id: string) => {
    tabState.setActiveTabId(id);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [tabState.setActiveTabId]);

  const handleSelectHeading = (line: number) => editorRef.current?.scrollToLine(line);
  const handleCursorChange = useCallback((line: number, col: number) => {
    statusBarRef.current?.setCursorPos(line, col);
  }, []);

  const handleCopyRichText = useCallback(async () => {
    if (!activeTab) return;
    try {
      const mode = await copyDocumentAsRichText({
        markdownContent: activeTab.content,
        activeFilePath: activeTab.filePath,
        defaultDir: activeTab.filePath ? getDirname(activeTab.filePath) : tabState.defaultSavePath,
        baseDir,
        t,
      });
      pushToast(mode === 'rich' ? 'success' : 'warning', mode === 'rich' ? t('export.richTextSuccess') : t('export.richTextPlainFallback'));
    } catch (err: any) {
      pushToast('error', t('export.error', { error: err?.message || String(err) }));
    }
  }, [activeTab, baseDir, pushToast, t, tabState.defaultSavePath]);

  // Keep latest handlers and state in a ref so native IPC listeners register only once
  const latestHandlers = {
    handleNewFile: tabState.handleNewFile,
    handleOpenFile: tabState.handleOpenFile,
    handleOpenFolder: workspace.handleOpenFolder,
    handleCloseWorkspace: workspace.handleCloseWorkspace,
    handleSaveFile: tabState.handleSaveFile,
    handleCloseTab: tabState.handleCloseTab,
    handleInsertFormat,
    openHistoryModal: history.openHistoryModal,
    handleOpenRecentFile: tabState.handleOpenRecentFile,
    handleOpenRecentWorkspace: workspace.handleOpenRecentWorkspace,
    handleDroppedPaths: tabState.handleDroppedPaths,
    handleWebDropFiles: tabState.handleWebDropFiles,
    openUnsavedModal: tabState.openUnsavedModal,
    toggleZenMode,
    toggleTypewriterMode,
    toggleScrollSync,
    handleCopyRichText,
    tabs: tabState.tabs,
    activeTabId: tabState.activeTabId,
  };
  const latestHandlersRef = useRef(latestHandlers);
  latestHandlersRef.current = latestHandlers;

  // App Close Interception
  useEffect(() => {
    if (!window.electronAPI) return;
    const cleanup = window.electronAPI.onWindowClosing(() => {
      const hasUnsaved = latestHandlersRef.current.tabs.some(tab => tab.isModified);
      if (hasUnsaved) {
        latestHandlersRef.current.openUnsavedModal('window');
      } else {
        window.electronAPI?.closeWindow(true);
      }
    });
    return cleanup;
  }, []);

  // Keyboard Shortcuts (zoom + web fallback shortcuts)
  useEffect(() => {
    const isElectron = Boolean(window.electronAPI);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && zenModeRef.current && !anyOverlayOpenRef.current) {
        e.preventDefault();
        setZenMode(false);
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); handleZoomIn(); return; }
      if (e.key === '-') { e.preventDefault(); handleZoomOut(); return; }
      if (e.key === '0') { e.preventDefault(); handleResetZoom(); return; }

      if (isElectron) return;

      if (!e.shiftKey && ((e.altKey && e.key.toLowerCase() === 'z') || (e.altKey && e.code === 'KeyZ'))) {
        e.preventDefault();
        toggleZenMode();
        return;
      }
      if (!e.shiftKey && e.altKey && (e.key.toLowerCase() === 'c' || e.code === 'KeyC')) {
        e.preventDefault();
        void handleCopyRichText();
        return;
      }
      if (e.key === ',') {
        e.preventDefault();
        setSettingsModalOpen(prev => !prev);
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setCommandPaletteInitialQuery(e.shiftKey ? '>' : '');
        setCommandPaletteOpen(prev => (e.shiftKey ? true : !prev));
      } else if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleInsertFormat('[', '](https://example.com)', 'link');
      } else if (e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExportModalOpen(prev => !prev);
      } else {
        const lower = e.key.toLowerCase();
        const shortcuts: Record<string, () => void> = {
          n: tabState.handleNewFile,
          o: () => (e.shiftKey ? workspace.handleOpenFolder() : tabState.handleOpenFile()),
          s: () => tabState.handleSaveFile(e.shiftKey),
          w: () => tabState.handleCloseTab(tabState.activeTabId),
          '\\': () => setSidebarOpen(prev => !prev),
          '1': () => setViewMode('editor'),
          '2': () => setViewMode('split'),
          '3': () => setViewMode('preview'),
          f: () => (e.shiftKey ? setWorkspaceSearchOpen(prev => !prev) : editorRef.current?.openFind()),
          b: () => handleInsertFormat('**', '**', 'bold'),
          i: () => handleInsertFormat('*', '*', 'italic'),
        };
        const action = shortcuts[lower];
        if (action) {
          e.preventDefault();
          action();
        } else if (e.shiftKey && lower === 'h') {
          e.preventDefault();
          history.openHistoryModal('current');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    tabState.activeTabId, tabState.handleNewFile, tabState.handleOpenFile,
    workspace.handleOpenFolder, tabState.handleSaveFile, tabState.handleCloseTab,
    handleInsertFormat, history.openHistoryModal, handleZoomIn, handleZoomOut,
    handleResetZoom, toggleZenMode, setZenMode, handleCopyRichText,
  ]);

  // Electron Native Menu Command Dispatcher
  useEffect(() => {
    if (!window.electronAPI) return;
    const cleanup = window.electronAPI.onMenuCommand((cmd) => {
      const h = latestHandlersRef.current;
      const simpleActions: Record<string, () => void> = {
        'new-file': h.handleNewFile,
        'open-file': h.handleOpenFile,
        'open-folder': h.handleOpenFolder,
        'close-workspace': h.handleCloseWorkspace,
        'save-file': () => h.handleSaveFile(false),
        'save-file-as': () => h.handleSaveFile(true),
        'version-history': () => h.openHistoryModal('current'),
        'close-tab': () => h.handleCloseTab(h.activeTabId),
        'toggle-sidebar': () => setSidebarOpen(prev => !prev),
        'view-editor': () => setViewMode('editor'),
        'view-split': () => setViewMode('split'),
        'view-preview': () => setViewMode('preview'),
        'search-workspace': () => setWorkspaceSearchOpen(true),
        'command-palette': () => { setCommandPaletteInitialQuery(''); setCommandPaletteOpen(true); },
        'command-palette-commands': () => { setCommandPaletteInitialQuery('>'); setCommandPaletteOpen(true); },
        'open-settings': () => setSettingsModalOpen(true),
        'export-html': () => setExportModalOpen(true),
        'export-pdf': () => setExportModalOpen(true),
        'ocr-pdf': () => { setOcrInitialPdfPath(null); setOcrModalOpen(true); },
        'find': () => editorRef.current?.openFind(),
        'format-bold': () => h.handleInsertFormat('**', '**', 'bold text'),
        'format-italic': () => h.handleInsertFormat('*', '*', 'italic text'),
        'format-code': () => h.handleInsertFormat('```\n', '\n```', '// code'),
        'format-math': () => h.handleInsertFormat('$$\n', '\n$$', 'E = mc^2'),
        'format-link': () => h.handleInsertFormat('[', '](https://example.com)', 'link'),
        'format-table': () => editorRef.current?.formatTableAtCursor(),
        'toggle-zen-mode': h.toggleZenMode,
        'toggle-typewriter-mode': h.toggleTypewriterMode,
        'toggle-scroll-sync': h.toggleScrollSync,
        'copy-rich-text': () => { void h.handleCopyRichText(); },
      };
      if (simpleActions[cmd]) {
        simpleActions[cmd]();
      } else if (cmd.startsWith('recent-file:')) {
        const idx = Number.parseInt(cmd.slice('recent-file:'.length), 10);
        if (!Number.isNaN(idx) && idx >= 0) void h.handleOpenRecentFile(idx);
      } else if (cmd.startsWith('recent-workspace:')) {
        const idx = Number.parseInt(cmd.slice('recent-workspace:'.length), 10);
        if (!Number.isNaN(idx) && idx >= 0) void h.handleOpenRecentWorkspace(idx);
      } else if (cmd === 'clear-recents') {
        void getOpenMDAPI()?.recentsClear?.().catch(err => console.warn('Failed to clear recents:', err));
      }
    });
    return cleanup;
  }, []);

  // Drag and Drop File & Folder Support
  useEffect(() => {
    const api = window.electronAPI;
    if (api?.onFileDrop) {
      return api.onFileDrop(async (paths: string[]) => {
        await latestHandlersRef.current.handleDroppedPaths(paths);
      });
    }

    const handleDragOver = (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); };
    const handleDrop = async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        await latestHandlersRef.current.handleWebDropFiles(files);
      }
    };

    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

  const commands: CommandItem[] = useMemo(() => [
    { id: 'cmd-new', title: t('command.newDoc'), shortcut: 'Cmd+N', icon: <FilePlus size={16} />, action: tabState.handleNewFile },
    { id: 'cmd-open', title: t('command.openDoc'), shortcut: 'Cmd+O', icon: <FolderOpen size={16} />, action: tabState.handleOpenFile },
    { id: 'cmd-open-folder', title: t('command.openFolder'), shortcut: 'Cmd+Shift+O', icon: <FolderOpen size={16} />, action: workspace.handleOpenFolder },
    { id: 'cmd-close-workspace', title: t('command.closeWorkspace'), icon: <XCircle size={16} />, action: workspace.handleCloseWorkspace },
    { id: 'cmd-save', title: t('command.saveDoc'), shortcut: 'Cmd+S', icon: <Save size={16} />, action: () => tabState.handleSaveFile(false) },
    { id: 'cmd-save-as', title: t('command.saveDocAs'), shortcut: 'Cmd+Shift+S', icon: <Save size={16} />, action: () => tabState.handleSaveFile(true) },
    { id: 'cmd-auto-save', title: t('command.autoSave', { status: tabState.autoSaveEnabled ? t('status.autoSaveOff') : t('status.autoSaveOn') }), icon: <CheckCircle2 size={16} />, action: () => tabState.setAutoSaveEnabled(prev => !prev) },
    { id: 'cmd-version-history', title: t('command.versionHistory'), shortcut: 'Cmd+Shift+H', icon: <History size={16} />, action: () => history.openHistoryModal('current') },
    { id: 'cmd-recover-deleted', title: t('command.recoverDeleted'), icon: <RotateCcw size={16} />, action: () => history.openHistoryModal('deleted') },
    { id: 'cmd-settings', title: t('command.settings'), shortcut: 'Cmd+,', icon: <SettingsIcon size={16} />, action: () => setSettingsModalOpen(true) },
    { id: 'cmd-export', title: t('command.export'), shortcut: 'Cmd+E', icon: <Share2 size={16} />, action: () => setExportModalOpen(true) },
    { id: 'cmd-ocr-pdf', title: t('command.ocr'), icon: <ScanText size={16} />, action: () => { setOcrInitialPdfPath(null); setOcrModalOpen(true); } },
    { id: 'cmd-copy-md', title: t('command.copyMarkdown'), icon: <Copy size={16} />, action: () => { if (activeTab) navigator.clipboard.writeText(activeTab.content); } },
    { id: 'cmd-copy-rich-text', title: t('command.copyRichText'), shortcut: 'Cmd+Alt+C', icon: <Copy size={16} />, action: () => { void handleCopyRichText(); } },
    { id: 'cmd-sidebar', title: t('command.sidebar'), shortcut: 'Cmd+\\', icon: <SidebarIcon size={16} />, action: () => setSidebarOpen(prev => !prev) },
    { id: 'cmd-editor-view', title: t('command.editorOnly'), shortcut: 'Cmd+1', icon: <FileEdit size={16} />, action: () => setViewMode('editor') },
    { id: 'cmd-split-view', title: t('command.splitView'), shortcut: 'Cmd+2', icon: <Columns2 size={16} />, action: () => setViewMode('split') },
    { id: 'cmd-preview-view', title: t('command.previewOnly'), shortcut: 'Cmd+3', icon: <Eye size={16} />, action: () => setViewMode('preview') },
    { id: 'cmd-find', title: t('command.find'), shortcut: 'Cmd+F', icon: <Search size={16} />, action: () => editorRef.current?.openFind() },
    { id: 'cmd-format-table', title: t('command.formatTable'), subtitle: t('command.formatTableDesc'), shortcut: 'Cmd+Alt+T', icon: <TableProperties size={16} />, action: () => editorRef.current?.formatTableAtCursor() },
    { id: 'cmd-search-workspace', title: t('command.searchWorkspace'), shortcut: 'Cmd+Shift+F', icon: <Search size={16} />, action: () => setWorkspaceSearchOpen(true) },
    { id: 'cmd-zoom-in', title: t('command.zoomIn'), shortcut: 'Cmd++', icon: <ZoomIn size={16} />, action: handleZoomIn },
    { id: 'cmd-zoom-out', title: t('command.zoomOut'), shortcut: 'Cmd+-', icon: <ZoomOut size={16} />, action: handleZoomOut },
    { id: 'cmd-zoom-reset', title: t('command.zoomReset'), shortcut: 'Cmd+0', icon: <RotateCcw size={16} />, action: handleResetZoom },
    { id: 'cmd-zen-mode', title: t('command.zenMode'), shortcut: 'Cmd+Alt+Z', icon: <Maximize2 size={16} />, action: toggleZenMode },
    { id: 'cmd-typewriter-mode', title: t('command.typewriterMode'), icon: <AlignCenter size={16} />, action: toggleTypewriterMode },
    { id: 'cmd-scroll-sync', title: t('command.scrollSync'), icon: <ArrowUpDown size={16} />, action: toggleScrollSync },
    { id: 'cmd-theme', title: t('command.themeToggle', { target: resolvedTheme === 'dark' ? t('settings.themeLight') : t('settings.themeDark') }), icon: resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />, action: toggleTheme },
  ], [
    t, tabState.handleNewFile, tabState.handleOpenFile, workspace.handleOpenFolder,
    workspace.handleCloseWorkspace, tabState.handleSaveFile, tabState.autoSaveEnabled,
    tabState.setAutoSaveEnabled, activeTab, resolvedTheme, toggleTheme,
    handleZoomIn, handleZoomOut, handleResetZoom, toggleZenMode, toggleTypewriterMode,
    toggleScrollSync, history.openHistoryModal, handleCopyRichText,
  ]);

  return (
    <div className={`app-container ${zenMode ? 'zen-mode' : ''}`}>
      <TitleBar
        documentTitle={activeTab?.title || t('app.title')}
        isModified={activeTab?.isModified || false}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen(prev => !prev)}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        theme={resolvedTheme}
        onToggleTheme={toggleTheme}
        zenMode={zenMode}
        onToggleZenMode={toggleZenMode}
        onNewFile={tabState.handleNewFile}
        onOpenFile={tabState.handleOpenFile}
        onSaveFile={() => tabState.handleSaveFile(false)}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenOCR={() => { setOcrInitialPdfPath(null); setOcrModalOpen(true); }}
        onOpenHistory={() => history.openHistoryModal('current')}
        onOpenCommandPalette={() => { setCommandPaletteInitialQuery(''); setCommandPaletteOpen(true); }}
        onOpenSettings={() => setSettingsModalOpen(true)}
      />

      {zenMode && (
        <button
          type="button"
          className="zen-exit-pill"
          onClick={() => setZenMode(false)}
          title={t('zen.exitTooltip')}
        >
          <Minimize2 size={13} />
          <span>{t('zen.exit')}</span>
        </button>
      )}

      <div className="main-workspace">
        <div className="sidebar-wrapper" style={{ width: sidebarOpen ? sidebarWidth : 0, display: 'flex', flexShrink: 0 }}>
          <Sidebar
            isOpen={sidebarOpen}
            rootPath={workspace.rootFolderPath}
            fileTree={workspace.fileTree}
            activeFilePath={activeTab?.filePath}
            outlineItems={outlineItems}
            filterMdOnly={workspace.filterMdOnly}
            onOpenFile={workspace.handleFileTreeItemClick}
            onOpenFolder={workspace.handleOpenFolder}
            onCloseWorkspace={workspace.handleCloseWorkspace}
            onNewTab={tabState.handleNewFile}
            onCreateFile={workspace.handleCreateFileInFolder}
            onCreateFolder={workspace.handleCreateFolderInFolder}
            onRenameFile={workspace.handleRenameFile}
            onDeleteFile={workspace.handleDeleteFileFromTree}
            onShowInFinder={workspace.handleShowInFinder}
            onOpenOCRForFile={(filePath) => { setOcrInitialPdfPath(filePath); setOcrModalOpen(true); }}
            onRefreshTree={workspace.handleRefreshTree}
            onExpandFolder={workspace.handleExpandFolder}
            onSelectHeading={handleSelectHeading}
            onNotify={pushToast}
            onConfirm={requestConfirm}
          />
        </div>

        {sidebarOpen && (
          <div
            className={`sidebar-resizer ${dragTarget === 'sidebar' ? 'dragging' : ''}`}
            onMouseDown={(e) => { e.preventDefault(); setDragTarget('sidebar'); }}
            onDoubleClick={() => setSidebarWidth(260)}
            title="Sidebar Width"
          />
        )}

        <div className="content-area">
          <TabBar
            tabs={tabState.tabs}
            activeTabId={tabState.activeTabId}
            onSelectTab={selectTabAndFocus}
            onCloseTab={tabState.handleCloseTab}
            onNewTab={tabState.handleNewFile}
          />

          {activeTab && activeTab.filePath && tabState.externalConflicts[activeTab.id] && (
            <ExternalChangeBanner
              conflictState={tabState.externalConflicts[activeTab.id]}
              fileName={activeTab.title}
              filePath={activeTab.filePath}
              diffResult={tabState.externalDiffResult}
              diffLoading={tabState.externalDiffLoading}
              diffOpen={tabState.externalDiffOpen}
              busy={tabState.externalBannerBusy}
              onReloadFromDisk={tabState.handleReloadFromDisk}
              onKeepMine={tabState.handleKeepMine}
              onToggleDiff={tabState.handleToggleExternalDiff}
              onSaveAs={() => tabState.handleSaveFile(true)}
              onCloseTab={() => tabState.handleCloseTab(activeTab.id)}
            />
          )}

          {!tabState.defaultSavePath && !tabState.dismissedPrompt && (
            <div className="default-save-banner">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <FolderCheck size={16} color="var(--accent-primary)" />
                <span>{t('app.defaultSaveLocationPrompt')}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn-primary" onClick={tabState.handleSelectDefaultSavePath} style={{ fontSize: 11.5, padding: '3px 10px' }}>
                  {t('app.chooseFolder')}
                </button>
                <button className="btn-icon" onClick={() => tabState.setDismissedPrompt(true)} style={{ width: 20, height: 20 }} title={t('app.later')}>
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {viewMode !== 'preview' && <FormattingBar onInsert={handleInsertFormat} onFormatTable={() => editorRef.current?.formatTableAtCursor()} />}

          <div ref={splitPaneRef} className="editor-preview-split" style={{ userSelect: dragTarget ? 'none' : 'auto' }}>
            {(viewMode === 'editor' || viewMode === 'split') && (
              <div className="editor-pane" style={{ width: viewMode === 'split' ? `calc(${splitRatio}% - 4px)` : '100%', flex: 'none' }}>
                <Editor
                  ref={editorRef}
                  docId={activeTab?.id || 'default-doc'}
                  value={activeTab ? activeTab.content : ''}
                  theme={resolvedTheme}
                  fontSize={fontSize}
                  typewriterMode={typewriterMode}
                  baseDir={baseDir}
                  onImageSaved={workspace.handleRefreshTree}
                  onChange={tabState.handleContentChange}
                  onScrollLine={handleEditorScrollLine}
                  onCursorChange={handleCursorChange}
                />
              </div>
            )}

            {viewMode === 'split' && (
              <div
                className={`split-resizer ${dragTarget === 'split' ? 'dragging' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); setDragTarget('split'); }}
                onDoubleClick={() => setSplitRatio(50)}
              >
                <div className="split-resizer-line" />
              </div>
            )}

            {(viewMode === 'preview' || viewMode === 'split') && (
              <div className="preview-pane" style={{ width: viewMode === 'split' ? `calc(${100 - splitRatio}% - 4px)` : '100%', flex: 'none' }}>
                <Preview
                  scrollRef={previewScrollRef}
                  content={activeTab ? activeTab.content : ''}
                  theme={resolvedTheme}
                  fontSize={fontSize}
                  activeFilePath={activeTab?.filePath}
                  rootPath={workspace.rootFolderPath}
                  baseDir={baseDir}
                  onToggleTask={tabState.handleToggleTask}
                  onNavigateRelativeLink={handleNavigateRelativeLink}
                  onPreviewScroll={handlePreviewScrollLine}
                />
              </div>
            )}
          </div>

          <StatusBar
            ref={statusBarRef}
            stats={stats}
            fontSize={fontSize}
            autoSave={tabState.autoSaveEnabled}
            historyUnavailable={historyUnavailable}
            autoSaveError={autoSaveError}
            onToggleAutoSave={() => tabState.setAutoSaveEnabled(prev => !prev)}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetZoom={handleResetZoom}
          />
        </div>
      </div>

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        commands={commands}
        initialQuery={commandPaletteInitialQuery}
        tabs={tabState.tabs}
        activeTabId={tabState.activeTabId}
        outlineItems={outlineItems}
        rootFolderPath={workspace.rootFolderPath}
        onSelectTab={selectTabAndFocus}
        onOpenWorkspaceFile={workspace.handleOpenWorkspaceFile}
        onSelectHeading={handleSelectHeading}
      />

      <Suspense fallback={null}>
        {workspaceSearchOpen && (
          <WorkspaceSearchModal
            isOpen={workspaceSearchOpen}
            onClose={() => setWorkspaceSearchOpen(false)}
            rootFolderPath={workspace.rootFolderPath}
            onOpenMatch={workspace.handleOpenWorkspaceMatch}
          />
        )}
      </Suspense>

      <ExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        documentTitle={activeTab?.title || 'Document'}
        markdownContent={activeTab ? activeTab.content : ''}
        activeFilePath={activeTab?.filePath}
        defaultDir={activeTab?.filePath ? getDirname(activeTab.filePath) : tabState.defaultSavePath}
        baseDir={baseDir}
      />

      <OCRModal
        isOpen={ocrModalOpen}
        onClose={() => setOcrModalOpen(false)}
        initialPdfPath={ocrInitialPdfPath}
        defaultOutputDir={workspace.rootFolderPath || tabState.defaultSavePath || (activeTab?.filePath ? getDirname(activeTab.filePath) : null)}
        activeTabFilePath={activeTab?.filePath}
        onComplete={tabState.handleOCRComplete}
      />

      <SettingsModal
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        theme={theme}
        onThemeChange={setTheme}
        fontSize={fontSize}
        onFontSizeChange={setFontSize}
        readingWidth={readingWidth}
        onReadingWidthChange={setReadingWidth}
        fontFamily={fontFamily}
        onFontFamilyChange={setFontFamily}
        lineHeight={lineHeight}
        onLineHeightChange={setLineHeight}
        scrollSyncEnabled={scrollSyncEnabled}
        onToggleScrollSync={toggleScrollSync}
        typewriterMode={typewriterMode}
        onToggleTypewriterMode={toggleTypewriterMode}
        defaultSavePath={tabState.defaultSavePath}
        onSelectDefaultSavePath={tabState.handleSelectDefaultSavePath}
        onSetDocumentsDefault={tabState.handleSetDocumentsDefault}
        onClearDefaultSavePath={tabState.handleClearDefaultSavePath}
        autoSaveEnabled={tabState.autoSaveEnabled}
        onToggleAutoSave={() => tabState.setAutoSaveEnabled(prev => !prev)}
        autoSaveToDefault={tabState.autoSaveToDefault}
        onToggleAutoSaveToDefault={() => tabState.setAutoSaveToDefault(prev => !prev)}
        filterMdOnly={workspace.filterMdOnly}
        onToggleFilterMdOnly={() => workspace.setFilterMdOnly(prev => !prev)}
        historySettings={history.historySettings}
        historyStats={history.historyStats}
        onUpdateHistorySettings={typeof window !== 'undefined' && window.electronAPI?.historyUpdateSettings ? history.handleUpdateHistorySettings : undefined}
        onClearAllHistory={typeof window !== 'undefined' && window.electronAPI?.historyClearAll ? history.handleClearAllHistory : undefined}
        onConfirm={requestConfirm}
      />

      <HistoryModal
        isOpen={history.historyModalOpen}
        initialTab={history.historyModalInitialTab}
        activeFilePath={activeTab?.filePath}
        activeFileTitle={activeTab?.title}
        activeContent={activeTab ? activeTab.content : ''}
        onClose={() => history.setHistoryModalOpen(false)}
        onRestored={history.handleHistoryRestored}
        onOpenCopy={history.handleHistoryOpenCopy}
        onRecovered={history.handleHistoryRecovered}
        onConfirm={requestConfirm}
      />

      <UnsavedChangesModal
        isOpen={tabState.unsavedModalOpen}
        unsavedTabs={tabState.unsavedTabs}
        onSaveAllAndClose={tabState.handleSaveAllAndClose}
        onDiscardAndClose={tabState.handleDiscardAndClose}
        onCancel={tabState.handleCancelUnsavedModal}
      />

      <ConfirmModal options={confirmState} onConfirm={handleConfirm} onCancel={handleCancel} />
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
