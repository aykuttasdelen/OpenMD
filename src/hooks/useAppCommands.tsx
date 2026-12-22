import React, { useEffect, useMemo, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  FilePlus, FolderOpen, Save, Sidebar as SidebarIcon, Columns2, FileEdit, Eye, PenLine, Share2,
  Sun, Moon, Search, ZoomIn, ZoomOut, RotateCcw, CheckCircle2, Copy,
  Settings as SettingsIcon, XCircle, ScanText, History, TableProperties,
  Maximize2, AlignCenter, ArrowUpDown, BookOpen,
} from 'lucide-react';
import type { CommandItem } from '../components/CommandPalette';
import type { EditorHandle } from '../components/Editor';
import { getOpenMDAPI } from '../api/tauriBridge';
import type { Tab, ViewMode } from '../types/electron';

export interface UseAppCommandsParams {
  t: (key: string, params?: Record<string, string | number>) => string;
  editorRef: RefObject<EditorHandle | null>;
  activeTab: Tab | undefined;
  activeTabId: string;
  resolvedTheme: 'dark' | 'light';
  autoSaveEnabled: boolean;
  setAutoSaveEnabled: Dispatch<SetStateAction<boolean>>;
  zenModeRef: RefObject<boolean>;
  anyOverlayOpenRef: RefObject<boolean>;
  setViewMode: Dispatch<SetStateAction<ViewMode>>;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setCommandPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setCommandPaletteInitialQuery: Dispatch<SetStateAction<string>>;
  setWorkspaceSearchOpen: Dispatch<SetStateAction<boolean>>;
  setExportModalOpen: Dispatch<SetStateAction<boolean>>;
  setOcrModalOpen: Dispatch<SetStateAction<boolean>>;
  setOcrInitialPdfPath: Dispatch<SetStateAction<string | null>>;
  setSettingsModalOpen: Dispatch<SetStateAction<boolean>>;
  setZenMode: (value: boolean) => void;
  toggleZenMode: () => void;
  toggleTypewriterMode: () => void;
  toggleScrollSync: () => void;
  toggleTheme: () => void;
  handleZoomIn: () => void;
  handleZoomOut: () => void;
  handleResetZoom: () => void;
  handleNewFile: () => void;
  handleOpenWelcomeGuide: () => void;
  handleOpenFile: () => void;
  handleOpenFolder: () => void;
  handleCloseWorkspace: () => void;
  handleSaveFile: (saveAs?: boolean) => void;
  handleCloseTab: (id: string) => void;
  handleInsertFormat: (prefix: string, suffix?: string, defaultText?: string) => void;
  openHistoryModal: (tab: 'current' | 'deleted') => void;
  handleOpenRecentFile: (index: number) => Promise<void> | void;
  handleOpenRecentWorkspace: (index: number) => Promise<void> | void;
  handleCopyRichText: () => Promise<void> | void;
  handleOcrClipboardImage: () => Promise<void> | void;
  handleOcrImageFile: () => Promise<void> | void;
}

export function useAppCommands({
  t,
  editorRef,
  activeTab,
  activeTabId,
  resolvedTheme,
  autoSaveEnabled,
  setAutoSaveEnabled,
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
  handleNewFile,
  handleOpenWelcomeGuide,
  handleOpenFile,
  handleOpenFolder,
  handleCloseWorkspace,
  handleSaveFile,
  handleCloseTab,
  handleInsertFormat,
  openHistoryModal,
  handleOpenRecentFile,
  handleOpenRecentWorkspace,
  handleCopyRichText,
  handleOcrClipboardImage,
  handleOcrImageFile,
}: UseAppCommandsParams): { commands: CommandItem[] } {
  const latestHandlers = {
    handleNewFile,
    handleOpenFile,
    handleOpenFolder,
    handleCloseWorkspace,
    handleSaveFile,
    handleCloseTab,
    handleInsertFormat,
    openHistoryModal,
    handleOpenRecentFile,
    handleOpenRecentWorkspace,
    toggleZenMode,
    toggleTypewriterMode,
    toggleScrollSync,
    handleCopyRichText,
    handleOcrClipboardImage,
    handleOcrImageFile,
    activeTabId,
  };
  const latestHandlersRef = useRef(latestHandlers);
  latestHandlersRef.current = latestHandlers;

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
      if (!e.shiftKey && e.altKey && (e.key.toLowerCase() === 'v' || e.code === 'KeyV')) {
        e.preventDefault();
        void handleOcrClipboardImage();
        return;
      }
      if (!e.shiftKey && e.altKey && (e.key.toLowerCase() === 'i' || e.code === 'KeyI')) {
        e.preventDefault();
        void handleOcrImageFile();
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
          n: handleNewFile,
          o: () => (e.shiftKey ? handleOpenFolder() : handleOpenFile()),
          s: () => handleSaveFile(e.shiftKey),
          w: () => handleCloseTab(activeTabId),
          '\\': () => setSidebarOpen(prev => !prev),
          '1': () => setViewMode('editor'),
          '2': () => setViewMode('split'),
          '3': () => setViewMode('preview'),
          '4': () => setViewMode('live'),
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
          openHistoryModal('current');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeTabId, handleNewFile, handleOpenFile,
    handleOpenFolder, handleSaveFile, handleCloseTab,
    handleInsertFormat, openHistoryModal, handleZoomIn, handleZoomOut,
    handleResetZoom, toggleZenMode, setZenMode, handleCopyRichText,
    handleOcrClipboardImage, handleOcrImageFile,
  ]);

  // Native Menu Command Dispatcher (single registration with [] deps)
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
        'view-live': () => setViewMode('live'),
        'search-workspace': () => setWorkspaceSearchOpen(true),
        'command-palette': () => { setCommandPaletteInitialQuery(''); setCommandPaletteOpen(true); },
        'command-palette-commands': () => { setCommandPaletteInitialQuery('>'); setCommandPaletteOpen(true); },
        'open-settings': () => setSettingsModalOpen(true),
        'export-html': () => setExportModalOpen(true),
        'export-pdf': () => setExportModalOpen(true),
        'ocr-pdf': () => { setOcrInitialPdfPath(null); setOcrModalOpen(true); },
        'ocr-clipboard-image': () => { void h.handleOcrClipboardImage(); },
        'ocr-image-file': () => { void h.handleOcrImageFile(); },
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

  const commands: CommandItem[] = useMemo(() => [
    { id: 'cmd-new', title: t('command.newDoc'), shortcut: 'Cmd+N', icon: <FilePlus size={16} />, action: handleNewFile },
    { id: 'cmd-open', title: t('command.openDoc'), shortcut: 'Cmd+O', icon: <FolderOpen size={16} />, action: handleOpenFile },
    { id: 'cmd-open-folder', title: t('command.openFolder'), shortcut: 'Cmd+Shift+O', icon: <FolderOpen size={16} />, action: handleOpenFolder },
    { id: 'cmd-close-workspace', title: t('command.closeWorkspace'), icon: <XCircle size={16} />, action: handleCloseWorkspace },
    { id: 'cmd-save', title: t('command.saveDoc'), shortcut: 'Cmd+S', icon: <Save size={16} />, action: () => handleSaveFile(false) },
    { id: 'cmd-save-as', title: t('command.saveDocAs'), shortcut: 'Cmd+Shift+S', icon: <Save size={16} />, action: () => handleSaveFile(true) },
    { id: 'cmd-auto-save', title: t('command.autoSave', { status: autoSaveEnabled ? t('status.autoSaveOff') : t('status.autoSaveOn') }), icon: <CheckCircle2 size={16} />, action: () => setAutoSaveEnabled(prev => !prev) },
    { id: 'cmd-version-history', title: t('command.versionHistory'), shortcut: 'Cmd+Shift+H', icon: <History size={16} />, action: () => openHistoryModal('current') },
    { id: 'cmd-recover-deleted', title: t('command.recoverDeleted'), icon: <RotateCcw size={16} />, action: () => openHistoryModal('deleted') },
    { id: 'cmd-settings', title: t('command.settings'), shortcut: 'Cmd+,', icon: <SettingsIcon size={16} />, action: () => setSettingsModalOpen(true) },
    { id: 'cmd-export', title: t('command.export'), shortcut: 'Cmd+E', icon: <Share2 size={16} />, action: () => setExportModalOpen(true) },
    { id: 'cmd-ocr-pdf', title: t('command.ocr'), icon: <ScanText size={16} />, action: () => { setOcrInitialPdfPath(null); setOcrModalOpen(true); } },
    { id: 'cmd-ocr-clipboard', title: t('command.ocrClipboard'), shortcut: 'Cmd+Alt+V', icon: <ScanText size={16} />, action: () => { void handleOcrClipboardImage(); } },
    { id: 'cmd-ocr-image', title: t('command.ocrImage'), shortcut: 'Cmd+Alt+I', icon: <ScanText size={16} />, action: () => { void handleOcrImageFile(); } },
    { id: 'cmd-copy-md', title: t('command.copyMarkdown'), icon: <Copy size={16} />, action: () => { if (activeTab) navigator.clipboard.writeText(activeTab.content); } },
    { id: 'cmd-copy-rich-text', title: t('command.copyRichText'), shortcut: 'Cmd+Alt+C', icon: <Copy size={16} />, action: () => { void handleCopyRichText(); } },
    { id: 'cmd-sidebar', title: t('command.sidebar'), shortcut: 'Cmd+\\', icon: <SidebarIcon size={16} />, action: () => setSidebarOpen(prev => !prev) },
    { id: 'cmd-editor-view', title: t('command.editorOnly'), shortcut: 'Cmd+1', icon: <FileEdit size={16} />, action: () => setViewMode('editor') },
    { id: 'cmd-split-view', title: t('command.splitView'), shortcut: 'Cmd+2', icon: <Columns2 size={16} />, action: () => setViewMode('split') },
    { id: 'cmd-preview-view', title: t('command.previewOnly'), shortcut: 'Cmd+3', icon: <Eye size={16} />, action: () => setViewMode('preview') },
    { id: 'cmd-live-view', title: t('command.liveMode'), shortcut: 'Cmd+4', icon: <PenLine size={16} />, action: () => setViewMode('live') },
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
    { id: 'cmd-open-welcome', title: t('command.openWelcomeGuide'), icon: <BookOpen size={16} />, action: handleOpenWelcomeGuide },
  ], [
    t, handleNewFile, handleOpenWelcomeGuide, handleOpenFile, handleOpenFolder,
    handleCloseWorkspace, handleSaveFile, autoSaveEnabled,
    setAutoSaveEnabled, activeTab, resolvedTheme, toggleTheme,
    handleZoomIn, handleZoomOut, handleResetZoom, toggleZenMode, toggleTypewriterMode,
    toggleScrollSync, openHistoryModal, handleCopyRichText,
    handleOcrClipboardImage, handleOcrImageFile,
  ]);

  return { commands };
}
