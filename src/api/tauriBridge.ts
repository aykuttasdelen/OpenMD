import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AppDiagnostics,
  ElectronAPI,
  FileItem,
  OCRProgress,
  OCRResult,
  OCROptions,
  SaveSource,
  HistorySettings,
  SnapshotSummary,
  DeletedFileSummary,
  DiffResult,
  HistoryStats,
  RecoverFileResult,
  SessionDraftRecord,
  RecentEntries,
  ExternalChangeEvent,
  WorkspaceSearchResult,
  WorkspaceFileListResult,
  PdfExportOptions,
} from '../types/electron';
import { escapeHtml, getExternalLinkHref } from '../utils/markdownUtils';

type UnsubscribeWithReady = (() => void) & { ready?: Promise<void> };

function subscribeEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): UnsubscribeWithReady {
  let cancelled = false;
  let unlistenFn: (() => void) | null = null;

  const ready = listen<T>(eventName, (event) => {
    handler(event.payload);
  }).then(
    (fn) => {
      if (cancelled) {
        fn();
      } else {
        unlistenFn = fn;
      }
    },
    (err) => {
      console.warn(`Failed to subscribe to ${eventName}:`, err);
    }
  );

  const unlisten: UnsubscribeWithReady = () => {
    cancelled = true;
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }
  };
  unlisten.ready = ready;
  return unlisten;
}

export interface OpenFileResult {
  filePath: string;
  content: string;
  name: string;
}

export interface OpenDirectoryResult {
  dirPath: string;
  tree: FileItem[];
}

export const isTauri = (): boolean => {
  return typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
};

export const tauriAPI = {
  readFile: async (filePath: string): Promise<string> => {
    return invoke<string>('read_file', { filePath });
  },

  writeFile: async (
    filePath: string,
    content: string,
    saveSource?: SaveSource
  ): Promise<boolean> => {
    return invoke<boolean>('write_file', {
      filePath,
      content,
      saveSource: saveSource || null,
    });
  },

  openFileDialog: async (): Promise<OpenFileResult | null> => {
    return invoke<OpenFileResult | null>('open_file_dialog');
  },

  openPdfDialog: async (): Promise<string | null> => {
    return invoke<string | null>('open_pdf_dialog');
  },

  openImageDialog: async (): Promise<string | null> => {
    return invoke<string | null>('open_image_dialog');
  },

  saveFileDialog: async (
    defaultName?: string,
    content?: string,
    defaultDir?: string
  ): Promise<string | null> => {
    return invoke<string | null>('save_file_dialog', {
      defaultName: defaultName || null,
      defaultDir: defaultDir || null,
      content: content || null,
    });
  },

  openDirectoryDialog: async (
    markdownOnly = true
  ): Promise<OpenDirectoryResult | null> => {
    return invoke<OpenDirectoryResult | null>('open_directory_dialog', {
      markdownOnly,
    });
  },

  readDirectory: async (
    dirPath: string,
    markdownOnly = true
  ): Promise<FileItem[]> => {
    return invoke<FileItem[]>('scan_directory', { dirPath, markdownOnly });
  },

  readDirectoryShallow: async (
    dirPath: string,
    markdownOnly = true
  ): Promise<FileItem[]> => {
    return invoke<FileItem[]>('scan_directory_shallow', { dirPath, markdownOnly });
  },

  createFile: async (dirPath: string, fileName: string): Promise<string> => {
    return invoke<string>('create_file', { dirPath, fileName });
  },

  createDirectory: async (
    parentPath: string,
    dirName: string
  ): Promise<string> => {
    return invoke<string>('create_directory', { parentPath, dirName });
  },

  deleteFile: async (filePath: string): Promise<boolean> => {
    return invoke<boolean>('delete_file', { filePath });
  },

  renameFile: async (oldPath: string, newPath: string): Promise<boolean> => {
    return invoke<boolean>('rename_file', { oldPath, newPath });
  },

  getAvailablePath: async (baseDir: string, fileName: string): Promise<string> => {
    return invoke<string>('get_available_path', { baseDir, fileName });
  },

  saveImage: async (
    baseDir: string,
    base64Data: string,
    mimeType: string
  ): Promise<string> => {
    return invoke<string>('save_image', { baseDir, base64Data, mimeType });
  },

  readImageBase64: async (
    filePath: string,
    baseDir?: string
  ): Promise<string> => {
    return invoke<string>('read_image_base64', {
      filePath,
      baseDir: baseDir || null,
    });
  },

  showInFolder: async (filePath: string): Promise<void> => {
    return invoke<void>('show_in_folder', { filePath });
  },

  openExternalUrl: async (url: string): Promise<void> => {
    const safeUrl = getExternalLinkHref(url);
    if (!safeUrl) {
      return;
    }
    await openUrl(safeUrl);
  },

  exportPDF: async (
    htmlContent?: string,
    defaultTitle?: string
  ): Promise<boolean> => {
    if (htmlContent) {
      let contentToPrint = htmlContent;
      if (defaultTitle && !/<title>/i.test(htmlContent)) {
        contentToPrint = htmlContent.replace(
          /<head([^>]*)>/i,
          `<head$1><title>${escapeHtml(defaultTitle)}</title>`
        );
      }

      const printFrame = document.createElement('iframe');
      printFrame.style.position = 'fixed';
      printFrame.style.right = '0';
      printFrame.style.bottom = '0';
      printFrame.style.width = '0';
      printFrame.style.height = '0';
      printFrame.style.border = '0';
      document.body.appendChild(printFrame);

      let printed = false;
      let cleaned = false;
      let frameWindowRef: Window | null = null;
      let fallbackPrintTimer: ReturnType<typeof setTimeout> | null = null;
      let focusCleanupTimer: ReturnType<typeof setTimeout> | null = null;
      let safetyTimer: ReturnType<typeof setTimeout> | null = null;

      const onParentFocus = () => {
        if (!printed || cleaned || focusCleanupTimer !== null) return;
        focusCleanupTimer = setTimeout(cleanup, 500);
      };

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (fallbackPrintTimer !== null) {
          clearTimeout(fallbackPrintTimer);
          fallbackPrintTimer = null;
        }
        if (focusCleanupTimer !== null) {
          clearTimeout(focusCleanupTimer);
          focusCleanupTimer = null;
        }
        if (safetyTimer !== null) {
          clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        window.removeEventListener('focus', onParentFocus);
        if (frameWindowRef) {
          try {
            frameWindowRef.removeEventListener('afterprint', cleanup);
          } catch {
            // Frame may already be detached
          }
          frameWindowRef = null;
        }
        if (printFrame.parentNode) {
          printFrame.parentNode.removeChild(printFrame);
        }
      };

      const doPrint = () => {
        if (printed || cleaned) return;
        printed = true;
        if (fallbackPrintTimer !== null) {
          clearTimeout(fallbackPrintTimer);
          fallbackPrintTimer = null;
        }
        const frameWindow = printFrame.contentWindow;
        if (!frameWindow) {
          cleanup();
          return;
        }
        frameWindowRef = frameWindow;
        frameWindow.addEventListener('afterprint', cleanup);
        frameWindow.focus();
        frameWindow.print();
        window.addEventListener('focus', onParentFocus);
      };

      printFrame.onload = () => {
        doPrint();
      };

      printFrame.srcdoc = contentToPrint;

      fallbackPrintTimer = setTimeout(() => {
        doPrint();
      }, 500);

      safetyTimer = setTimeout(cleanup, 120_000);

      return true;
    }
    window.print();
    return true;
  },

  saveHTMLFile: async (
    htmlContent: string,
    defaultName?: string,
    defaultDir?: string | null
  ): Promise<string | null> => {
    return invoke<string | null>('save_html', {
      htmlContent,
      defaultName: defaultName || null,
      defaultDir: defaultDir || null,
    });
  },

  exportPdfNative: async (
    htmlContent: string,
    defaultName?: string,
    defaultDir?: string | null,
    options?: PdfExportOptions
  ): Promise<string | null> => {
    return invoke<string | null>('export_pdf_native', {
      htmlContent,
      defaultName: defaultName || null,
      defaultDir: defaultDir || null,
      options: options || null,
    });
  },

  getAppVersion: async (): Promise<string> => {
    if (!isTauri()) {
      return '1.2.0';
    }
    return getVersion();
  },

  getAppDiagnostics: async (): Promise<AppDiagnostics> => {
    return invoke<AppDiagnostics>('get_app_diagnostics');
  },

  getDocumentsDir: async (): Promise<string> => {
    return invoke<string>('get_default_documents_dir');
  },

  getDefaultDocumentsDir: async (): Promise<string> => {
    return invoke<string>('get_default_documents_dir');
  },

  toggleMaximize: async (): Promise<void> => {
    return invoke<void>('toggle_maximize');
  },

  setWindowTheme: async (theme: 'light' | 'dark' | 'auto'): Promise<void> => {
    try {
      await invoke<void>('set_window_theme', { theme });
    } catch (err) {
      console.warn('Failed to set window theme:', err);
    }
  },

  setLanguage: async (lang: string): Promise<boolean> => {
    try {
      await invoke<void>('set_menu_language', { lang });
      return true;
    } catch (err) {
      console.warn('Failed to set menu language:', err);
      return false;
    }
  },

  setMenuLanguage: async (lang: 'tr' | 'en'): Promise<void> => {
    return invoke<void>('set_menu_language', { lang });
  },

  closeWindow: async (force = false): Promise<void> => {
    return invoke<void>('close_window', { force });
  },

  cancelClose: async (): Promise<void> => {
    return invoke<void>('cancel_close');
  },

  processPdfOCR: async (options: OCROptions): Promise<OCRResult> => {
    return invoke<OCRResult>('process_pdf_ocr', {
      pdfPath: options.pdfPath,
      pages: options.pages || null,
      languages: options.languages || null,
      mode: options.mode || null,
      extractImages: options.extractImages ?? true,
      outputDir: options.outputDir || null,
      subfolder: options.subfolder || null,
      imagePlacement: options.imagePlacement || null,
    });
  },

  ocrImageFile: async (imagePath: string, languages?: string): Promise<OCRResult> => {
    return invoke<OCRResult>('ocr_image_file', {
      imagePath,
      languages: languages || null,
    });
  },

  ocrClipboardImage: async (
    languages?: string,
    fallbackBase64?: string
  ): Promise<OCRResult> => {
    return invoke<OCRResult>('ocr_clipboard_image', {
      languages: languages || null,
      fallbackBase64: fallbackBase64 || null,
    });
  },

  onOCRProgress: (callback: (progress: OCRProgress) => void): (() => void) => {
    return subscribeEvent<OCRProgress>('ocr:progress', callback);
  },

  onMenuCommand: (callback: (command: string) => void): (() => void) => {
    return subscribeEvent<string>('menu:command', callback);
  },

  onWindowClosing: (callback: () => void): (() => void) => {
    return subscribeEvent<void>('app:window-closing', () => callback());
  },

  consumePendingOpenedFiles: async (): Promise<string[]> => {
    return invoke<string[]>('consume_pending_opened_files');
  },

  onOpenFiles: (callback: (paths: string[]) => void): UnsubscribeWithReady => {
    return subscribeEvent<string[]>('app:open-files', callback);
  },

  recentsGet: async (): Promise<RecentEntries> => {
    return invoke<RecentEntries>('recents_get');
  },

  recentsAdd: async (kind: 'file' | 'workspace', path: string): Promise<RecentEntries> => {
    return invoke<RecentEntries>('recents_add', { kind, path });
  },

  recentsClear: async (): Promise<RecentEntries> => {
    return invoke<RecentEntries>('recents_clear');
  },

  onFileDrop: (callback: (paths: string[]) => void): (() => void) => {
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
          callback(event.payload.paths);
        }
      })
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlistenFn = fn;
        }
      });

    return () => {
      cancelled = true;
      if (unlistenFn) {
        unlistenFn();
        unlistenFn = null;
      }
    };
  },

  historyGetSettings: async (): Promise<HistorySettings> => {
    return invoke<HistorySettings>('history_get_settings');
  },

  historyUpdateSettings: async (settings: HistorySettings): Promise<HistorySettings> => {
    return invoke<HistorySettings>('history_update_settings', { settings });
  },

  historyListSnapshots: async (filePath: string): Promise<SnapshotSummary[]> => {
    return invoke<SnapshotSummary[]>('history_list_snapshots', { filePath });
  },

  historyListSnapshotsByFileId: async (fileId: number): Promise<SnapshotSummary[]> => {
    return invoke<SnapshotSummary[]>('history_list_snapshots_by_file_id', { fileId });
  },

  historyGetSnapshotContent: async (snapshotId: number): Promise<string> => {
    return invoke<string>('history_get_snapshot_content', { snapshotId });
  },

  historyDiffSnapshot: async (
    snapshotId: number,
    currentContent: string
  ): Promise<DiffResult> => {
    return invoke<DiffResult>('history_diff_snapshot', { snapshotId, currentContent });
  },

  historyRestoreSnapshot: async (
    filePath: string,
    snapshotId: number,
    currentContent: string
  ): Promise<string> => {
    return invoke<string>('history_restore_snapshot', {
      filePath,
      snapshotId,
      currentContent,
    });
  },

  historyListDeletedFiles: async (): Promise<DeletedFileSummary[]> => {
    return invoke<DeletedFileSummary[]>('history_list_deleted_files');
  },

  historyRecoverFile: async (
    fileId: number,
    snapshotId: number,
    targetDir?: string | null
  ): Promise<RecoverFileResult> => {
    return invoke<RecoverFileResult>('history_recover_file', {
      fileId,
      snapshotId,
      targetDir: targetDir ?? null,
    });
  },

  historyDeleteFileHistory: async (fileId: number): Promise<boolean> => {
    return invoke<boolean>('history_delete_file_history', { fileId });
  },

  historyClearAll: async (): Promise<boolean> => {
    return invoke<boolean>('history_clear_all');
  },

  historyGetStats: async (): Promise<HistoryStats> => {
    return invoke<HistoryStats>('history_get_stats');
  },

  sessionLoadDrafts: async (): Promise<SessionDraftRecord[]> => {
    return invoke<SessionDraftRecord[]>('session_load_drafts');
  },

  sessionSaveDrafts: async (drafts: SessionDraftRecord[]): Promise<boolean> => {
    return invoke<boolean>('session_save_drafts', { drafts });
  },

  sessionGetPrefs: async (): Promise<Record<string, string>> => {
    return invoke<Record<string, string>>('session_get_prefs');
  },

  sessionSetPref: async (key: string, value: string): Promise<boolean> => {
    return invoke<boolean>('session_set_pref', { key, value });
  },

  watcherSetTargets: async (
    workspaceRoot: string | null,
    openFilePaths: string[]
  ): Promise<boolean> => {
    return invoke<boolean>('watcher_set_targets', { workspaceRoot, openFilePaths });
  },

  onExternalChange: (callback: (event: ExternalChangeEvent) => void): (() => void) => {
    return subscribeEvent<ExternalChangeEvent>('fs:external-change', callback);
  },

  diffStrings: async (oldContent: string, newContent: string): Promise<DiffResult> => {
    return invoke<DiffResult>('diff_strings', { oldContent, newContent });
  },

  historyRecordPreRestore: async (
    filePath: string,
    content: string
  ): Promise<boolean> => {
    return invoke<boolean>('history_record_pre_restore', { filePath, content });
  },

  searchWorkspaceFiles: async (
    rootDir: string,
    query: string,
    options?: { caseSensitive?: boolean; useRegex?: boolean; maxResults?: number }
  ): Promise<WorkspaceSearchResult> => {
    return invoke<WorkspaceSearchResult>('search_workspace_files', {
      rootDir,
      query,
      caseSensitive: options?.caseSensitive ?? false,
      useRegex: options?.useRegex ?? false,
      maxResults: options?.maxResults ?? null,
    });
  },

  listWorkspaceFiles: async (
    rootDir: string,
    maxFiles?: number
  ): Promise<WorkspaceFileListResult> => {
    return invoke<WorkspaceFileListResult>('list_workspace_files', {
      rootDir,
      maxFiles: maxFiles ?? null,
    });
  },
};

// Initialize bridge on window
if (typeof window !== 'undefined') {
  if (isTauri()) {
    (window as any).openmdAPI = tauriAPI;
    (window as any).electronAPI = tauriAPI;
    (window as any).tauriAPI = tauriAPI;
  } else if ((window as any).electronAPI && !(window as any).openmdAPI) {
    (window as any).openmdAPI = (window as any).electronAPI;
  }
}

/**
 * Returns the active desktop bridge API (`window.openmdAPI` or legacy `window.electronAPI`).
 */
export function getOpenMDAPI(): ElectronAPI | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.openmdAPI ?? window.electronAPI;
}
