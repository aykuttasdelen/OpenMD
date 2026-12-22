import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { FormattingBar } from './components/FormattingBar';
import { Editor, EditorHandle } from './components/Editor';
import { Preview } from './components/Preview';
import { StatusBar, StatusBarHandle } from './components/StatusBar';
import { CommandPalette } from './components/CommandPalette';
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
import { useAppCommands } from './hooks/useAppCommands';
import { useImageOcr } from './hooks/useImageOcr';
import { ViewMode } from './types/electron';
import { useTranslation } from './i18n/LanguageContext';
import { extractOutline, calculateStats, getDirname } from './utils/markdownUtils';
import { collectPreviewScrollAnchors, createScrollSyncGuard, mapLineToPreviewScrollTop } from './utils/scrollSync';
import { FolderCheck, X, Minimize2 } from 'lucide-react';

export const App: React.FC = () => {
  const { t, language } = useTranslation();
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
    resetSplitRatio, resetSidebarWidth, dragTarget, setDragTarget,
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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast('error', t('export.error', { error: msg }));
    }
  }, [activeTab, baseDir, pushToast, t, tabState.defaultSavePath]);

  const { handleOcrClipboardImage, handleOcrImageFile } = useImageOcr({
    editorRef,
    pushToast,
    language,
    t,
  });

  // Keep latest handlers and state in a ref so native IPC listeners register only once
  const latestHandlers = {
    handleDroppedPaths: tabState.handleDroppedPaths,
    handleWebDropFiles: tabState.handleWebDropFiles,
    openUnsavedModal: tabState.openUnsavedModal,
    tabs: tabState.tabs,
  };
  const latestHandlersRef = useRef(latestHandlers);
  latestHandlersRef.current = latestHandlers;

  const { commands } = useAppCommands({
    t,
    editorRef,
    activeTab,
    activeTabId: tabState.activeTabId,
    resolvedTheme,
    autoSaveEnabled: tabState.autoSaveEnabled,
    setAutoSaveEnabled: tabState.setAutoSaveEnabled,
    zenModeRef,
    anyOverlayOpenRef,
    setViewMode,
    setSidebarOpen,
    setCommandPaletteOpen,
    setCommandPaletteInitialQuery,
    setWorkspaceSearchOpen,
    setExportModalOpen,
    setOcrModalOpen,
    setOcrInitialPdfPath,
    setSettingsModalOpen,
    setZenMode,
    toggleZenMode,
    toggleTypewriterMode,
    toggleScrollSync,
    toggleTheme,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    handleNewFile: tabState.handleNewFile,
    handleOpenWelcomeGuide: tabState.handleOpenWelcomeGuide,
    handleOpenFile: tabState.handleOpenFile,
    handleOpenFolder: workspace.handleOpenFolder,
    handleCloseWorkspace: workspace.handleCloseWorkspace,
    handleSaveFile: tabState.handleSaveFile,
    handleCloseTab: tabState.handleCloseTab,
    handleInsertFormat,
    openHistoryModal: history.openHistoryModal,
    handleOpenRecentFile: tabState.handleOpenRecentFile,
    handleOpenRecentWorkspace: workspace.handleOpenRecentWorkspace,
    handleCopyRichText,
    handleOcrClipboardImage,
    handleOcrImageFile,
  });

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
        <div className={`sidebar-wrapper ${sidebarOpen ? '' : 'is-collapsed'}`}>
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
            onDoubleClick={resetSidebarWidth}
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
              <div className="default-save-banner__group">
                <FolderCheck size={16} color="var(--accent-primary)" />
                <span>{t('app.defaultSaveLocationPrompt')}</span>
              </div>
              <div className="default-save-banner__group">
                <button className="btn-primary default-save-banner__btn" onClick={tabState.handleSelectDefaultSavePath}>
                  {t('app.chooseFolder')}
                </button>
                <button className="btn-icon default-save-banner__close" onClick={() => tabState.setDismissedPrompt(true)} title={t('app.later')}>
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {viewMode !== 'preview' && <FormattingBar onInsert={handleInsertFormat} onFormatTable={() => editorRef.current?.formatTableAtCursor()} />}

          <div ref={splitPaneRef} className={`editor-preview-split ${dragTarget ? 'is-dragging' : ''}`}>
            {!tabState.sessionHydrated ? (
              <div className="session-hydrating-placeholder" aria-hidden="true" />
            ) : (
              <>
                {(viewMode === 'editor' || viewMode === 'split' || viewMode === 'live') && (
                  <div className={`editor-pane ${viewMode === 'split' ? 'editor-pane--split' : 'editor-pane--full'}`}>
                    <Editor
                      ref={editorRef}
                      docId={activeTab?.id || 'default-doc'}
                      value={activeTab ? activeTab.content : ''}
                      theme={resolvedTheme}
                      fontSize={fontSize}
                      typewriterMode={typewriterMode}
                      livePreview={viewMode === 'live'}
                      activeFilePath={activeTab?.filePath}
                      baseDir={baseDir}
                      onImageSaved={workspace.handleRefreshTree}
                      onNavigateRelativeLink={handleNavigateRelativeLink}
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
                    onDoubleClick={resetSplitRatio}
                  >
                    <div className="split-resizer-line" />
                  </div>
                )}

                {(viewMode === 'preview' || viewMode === 'split') && (
                  <div className={`preview-pane ${viewMode === 'split' ? 'preview-pane--split' : 'preview-pane--full'}`}>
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
              </>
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
        onOpenWelcomeGuide={tabState.handleOpenWelcomeGuide}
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
