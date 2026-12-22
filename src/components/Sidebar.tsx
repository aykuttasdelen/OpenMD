import React, { useState, useRef, useEffect } from 'react';
import { 
  Folder, 
  FolderOpen, 
  FileText, 
  ChevronRight, 
  ChevronDown, 
  FolderPlus, 
  FilePlus, 
  Trash2, 
  RefreshCw, 
  ListTree, 
  Files, 
  Search, 
  Hash, 
  Pencil, 
  ExternalLink, 
  Check, 
  X,
  XCircle,
  FileCheck2,
  ScanText,
  Loader2
} from 'lucide-react';
import { FileItem, OutlineItem } from '../types/electron';
import { getBasename, getDirname, isMarkdownFileName } from '../utils/markdownUtils';
import { useTranslation } from '../i18n/LanguageContext';
import { ToastKind } from '../hooks/useToast';
import { ConfirmOptions } from '../hooks/useConfirm';

interface SidebarProps {
  isOpen: boolean;
  rootPath?: string;
  fileTree: FileItem[];
  activeFilePath?: string;
  outlineItems: OutlineItem[];
  filterMdOnly?: boolean;
  onOpenFile: (path: string, name: string) => void;
  onOpenFolder: () => void;
  onCloseWorkspace?: () => void;
  onNewTab: () => void;
  onCreateFile: (parentDir: string, fileName: string) => Promise<void>;
  onCreateFolder: (parentDir: string, folderName: string) => Promise<void>;
  onRenameFile: (oldPath: string, newPath: string) => Promise<void>;
  onDeleteFile: (path: string) => void;
  onShowInFinder?: (path: string) => void;
  onOpenOCRForFile?: (filePath: string) => void;
  onRefreshTree: () => void;
  onExpandFolder?: (dirPath: string) => Promise<void>;
  onSelectHeading: (line: number) => void;
  onNotify: (kind: ToastKind, message: string) => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
}

interface InlineCreationState {
  type: 'file' | 'folder';
  parentPath: string;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  isOpen,
  rootPath,
  fileTree,
  activeFilePath,
  outlineItems,
  filterMdOnly = true,
  onOpenFile,
  onOpenFolder,
  onCloseWorkspace,
  onNewTab,
  onCreateFile,
  onCreateFolder,
  onRenameFile,
  onDeleteFile,
  onShowInFinder,
  onOpenOCRForFile,
  onRefreshTree,
  onExpandFolder,
  onSelectHeading,
  onNotify,
  onConfirm
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<'files' | 'outline'>('files');
  const [searchFilter, setSearchFilter] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [loadingFolders, setLoadingFolders] = useState<Record<string, boolean>>({});

  // Inline creation & rename state
  const [creationState, setCreationState] = useState<InlineCreationState | null>(null);
  const [creationName, setCreationName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState('');

  const creationInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creationState) {
      creationInputRef.current?.focus();
      creationInputRef.current?.select();
    }
  }, [creationState]);

  useEffect(() => {
    if (renamingPath) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingPath]);

  useEffect(() => {
    setExpandedFolders({});
    setLoadingFolders({});
  }, [rootPath]);

  useEffect(() => {
    const unloadedPaths = new Set<string>();
    const collectUnloaded = (items: FileItem[]) => {
      for (const item of items) {
        if (item.isDirectory) {
          if (item.hasUnloadedChildren) {
            unloadedPaths.add(item.path);
          }
          if (item.children && item.children.length > 0) {
            collectUnloaded(item.children);
          }
        }
      }
    };
    collectUnloaded(fileTree);
    if (unloadedPaths.size === 0) return;

    setExpandedFolders(prev => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [key, val] of Object.entries(prev)) {
        if (unloadedPaths.has(key)) {
          changed = true;
        } else {
          next[key] = val;
        }
      }
      return changed ? next : prev;
    });
  }, [fileTree]);

  const toggleFolder = async (item: FileItem) => {
    if (loadingFolders[item.path]) {
      return;
    }

    if (item.hasUnloadedChildren && onExpandFolder) {
      setLoadingFolders(prev => ({ ...prev, [item.path]: true }));
      try {
        await onExpandFolder(item.path);
        setExpandedFolders(prev => ({ ...prev, [item.path]: true }));
      } catch {
        // Error notification is handled by parent onExpandFolder
      } finally {
        setLoadingFolders(prev => {
          const next = { ...prev };
          delete next[item.path];
          return next;
        });
      }
      return;
    }

    setExpandedFolders(prev => {
      const currentlyExpanded = prev[item.path] !== false;
      return {
        ...prev,
        [item.path]: !currentlyExpanded
      };
    });
  };

  const startCreate = (type: 'file' | 'folder', parentPath?: string) => {
    const targetParent = parentPath || rootPath;
    if (!targetParent) {
      if (type === 'file') {
        onNewTab();
      } else {
        onOpenFolder();
      }
      return;
    }
    setCreationState({ type, parentPath: targetParent });
    setCreationName(type === 'file' ? `${t('app.untitled')}.md` : t('sidebar.defaultFolderName'));
    setExpandedFolders(prev => ({ ...prev, [targetParent]: true }));
  };

  const submitCreate = async () => {
    if (!creationState || !creationName.trim()) {
      setCreationState(null);
      return;
    }
    const { type, parentPath } = creationState;
    const name = creationName.trim();
    setCreationState(null);
    try {
      if (type === 'file') {
        await onCreateFile(parentPath, name);
      } else {
        await onCreateFolder(parentPath, name);
      }
    } catch (err: any) {
      onNotify('error', t('app.errorPrefix', { error: err.message }));
    }
  };

  const startRename = (path: string, currentName: string) => {
    setRenamingPath(path);
    setRenamingName(currentName);
  };

  const submitRename = async () => {
    if (!renamingPath) {
      setRenamingPath(null);
      return;
    }
    const trimmedName = renamingName.trim();
    if (!trimmedName) {
      setRenamingPath(null);
      return;
    }
    if (trimmedName === '.' || trimmedName === '..' || trimmedName.includes('/') || trimmedName.includes('\\')) {
      onNotify('error', t('app.errorPrefix', { error: 'Invalid file name' }));
      return;
    }
    const oldPath = renamingPath;
    const dir = getDirname(oldPath);
    const sep = oldPath.includes('\\') ? '\\' : '/';
    const newPath = dir ? `${dir}${sep}${trimmedName}` : trimmedName;
    setRenamingPath(null);

    if (oldPath !== newPath) {
      try {
        await onRenameFile(oldPath, newPath);
      } catch (err: any) {
        onNotify('error', t('app.errorPrefix', { error: err.message }));
      }
    }
  };

  const handleConfirmDelete = async (item: FileItem) => {
    const key = item.isDirectory ? 'sidebar.confirmDeleteFolder' : 'sidebar.confirmDeleteFile';
    const confirmed = await onConfirm({
      title: t('sidebar.delete'),
      message: t(key, { name: item.name }),
      destructive: true,
    });
    if (confirmed) {
      onDeleteFile(item.path);
    }
  };

  const itemMatchesFilter = (item: FileItem, query: string, mdOnly: boolean): boolean => {
    if (!item.isDirectory) {
      if (mdOnly && !isMarkdownFileName(item.name)) {
        return false;
      }
      return !query || item.name.toLowerCase().includes(query);
    }
    if (!query) {
      return true;
    }
    if (item.name.toLowerCase().includes(query)) {
      return true;
    }
    return Boolean(item.children?.some(child => itemMatchesFilter(child, query, mdOnly)));
  };

  const renderInlineCreation = (parentPath: string, depth: number) => {
    if (!creationState || creationState.parentPath !== parentPath) return null;

    return (
      <div 
        style={{ 
          paddingLeft: `${depth * 12 + 16}px`, 
          display: 'flex', 
          alignItems: 'center', 
          gap: 6,
          paddingTop: 4,
          paddingBottom: 4
        }}
      >
        {creationState.type === 'file' ? (
          <FileText size={14} color="#38bdf8" />
        ) : (
          <Folder size={14} color="#60a5fa" />
        )}
        <input
          ref={creationInputRef}
          type="text"
          value={creationName}
          onChange={e => setCreationName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') submitCreate();
            if (e.key === 'Escape') setCreationState(null);
          }}
          onBlur={submitCreate}
          style={{
            flex: 1,
            background: 'var(--bg-input)',
            border: '1px solid var(--accent-primary)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--text-primary)',
            fontSize: 12,
            padding: '2px 6px',
            outline: 'none'
          }}
        />
        <button 
          className="btn-icon" 
          style={{ width: 18, height: 18 }} 
          onMouseDown={(e) => { e.preventDefault(); submitCreate(); }}
          onClick={submitCreate}
        >
          <Check size={11} color="#10b981" />
        </button>
        <button 
          className="btn-icon" 
          style={{ width: 18, height: 18 }} 
          onMouseDown={(e) => { e.preventDefault(); setCreationState(null); }}
          onClick={() => setCreationState(null)}
        >
          <X size={11} color="#ef4444" />
        </button>
      </div>
    );
  };

  const renderTree = (items: FileItem[], depth = 0) => {
    const query = searchFilter.trim().toLowerCase();
    return items
      .filter(item => itemMatchesFilter(item, query, filterMdOnly))
      .map(item => {
        const isExpanded = query
          ? true
          : item.hasUnloadedChildren
            ? expandedFolders[item.path] === true
            : expandedFolders[item.path] !== false;
        const isLoading = Boolean(loadingFolders[item.path]);
        const isMarkdown = isMarkdownFileName(item.name);
        const isActive = activeFilePath === item.path;
        const isRenaming = renamingPath === item.path;

        if (item.isDirectory) {
          return (
            <div key={item.path} style={{ paddingLeft: `${depth * 12}px` }}>
              <div 
                className="file-tree-item"
                onClick={() => { void toggleFolder(item); }}
              >
                <div className="file-tree-item-name">
                  {isLoading ? (
                    <Loader2 size={14} className="spin" />
                  ) : isExpanded ? (
                    <ChevronDown size={14} />
                  ) : (
                    <ChevronRight size={14} />
                  )}
                  {isExpanded ? <FolderOpen size={15} color="#60a5fa" /> : <Folder size={15} color="#60a5fa" />}
                  {isRenaming ? (
                    <input
                      ref={renameInputRef}
                      type="text"
                      value={renamingName}
                      onClick={e => e.stopPropagation()}
                      onChange={e => setRenamingName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') submitRename();
                        if (e.key === 'Escape') setRenamingPath(null);
                      }}
                      onBlur={submitRename}
                      style={{
                        background: 'var(--bg-input)',
                        border: '1px solid var(--accent-primary)',
                        borderRadius: 3,
                        color: 'var(--text-primary)',
                        fontSize: 12,
                        padding: '1px 4px',
                        outline: 'none'
                      }}
                    />
                  ) : (
                    <span>{item.name}</span>
                  )}
                </div>

                {/* Folder action buttons */}
                <div style={{ display: 'flex', gap: 2 }} onClick={e => e.stopPropagation()}>
                  <button 
                    className="btn-icon"
                    style={{ width: 18, height: 18, opacity: 0.6 }}
                    title={t('sidebar.newFileInFolder')}
                    onClick={() => startCreate('file', item.path)}
                  >
                    <FilePlus size={12} />
                  </button>
                  <button 
                    className="btn-icon"
                    style={{ width: 18, height: 18, opacity: 0.6 }}
                    title={t('sidebar.newFolderInFolder')}
                    onClick={() => startCreate('folder', item.path)}
                  >
                    <FolderPlus size={12} />
                  </button>
                  <button 
                    className="btn-icon"
                    style={{ width: 18, height: 18, opacity: 0.6 }}
                    title={t('sidebar.rename')}
                    onClick={() => startRename(item.path, item.name)}
                  >
                    <Pencil size={11} />
                  </button>
                  {onShowInFinder && (
                    <button 
                      className="btn-icon"
                      style={{ width: 18, height: 18, opacity: 0.6 }}
                      title={t('sidebar.showInFinder')}
                      onClick={() => onShowInFinder(item.path)}
                    >
                      <ExternalLink size={11} />
                    </button>
                  )}
                  <button 
                    className="btn-icon"
                    style={{ width: 18, height: 18, opacity: 0.6 }}
                    title={t('sidebar.delete')}
                    onClick={() => { void handleConfirmDelete(item); }}
                  >
                    <Trash2 size={11} color="#ef4444" />
                  </button>
                </div>
              </div>

              {/* Subfolder contents and inline create inside folder */}
              {isExpanded && (
                <div>
                  {renderInlineCreation(item.path, depth + 1)}
                  {item.children && renderTree(item.children, depth + 1)}
                </div>
              )}
            </div>
          );
        }

        return (
          <div 
            key={item.path} 
            style={{ paddingLeft: `${depth * 12 + 16}px` }}
            className={`file-tree-item ${isActive ? 'active' : ''}`}
            onClick={() => onOpenFile(item.path, item.name)}
          >
            <div className="file-tree-item-name">
              <FileText size={14} color={isMarkdown ? '#38bdf8' : '#94a3b8'} />
              {isRenaming ? (
                <input
                  ref={renameInputRef}
                  type="text"
                  value={renamingName}
                  onClick={e => e.stopPropagation()}
                  onChange={e => setRenamingName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') submitRename();
                    if (e.key === 'Escape') setRenamingPath(null);
                  }}
                  onBlur={submitRename}
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--accent-primary)',
                    borderRadius: 3,
                    color: 'var(--text-primary)',
                    fontSize: 12,
                    padding: '1px 4px',
                    outline: 'none'
                  }}
                />
              ) : (
                <span>{item.name}</span>
              )}
            </div>

            {/* File action buttons */}
            <div style={{ display: 'flex', gap: 2 }} onClick={e => e.stopPropagation()}>
              {item.name.toLowerCase().endsWith('.pdf') && onOpenOCRForFile && (
                <button
                  className="btn-icon"
                  style={{ width: 18, height: 18, opacity: 0.8, color: '#38bdf8' }}
                  title={t('sidebar.ocrPdf')}
                  onClick={() => onOpenOCRForFile(item.path)}
                >
                  <ScanText size={11} />
                </button>
              )}
              <button 
                className="btn-icon"
                style={{ width: 18, height: 18, opacity: 0.6 }}
                title={t('sidebar.rename')}
                onClick={() => startRename(item.path, item.name)}
              >
                <Pencil size={11} />
              </button>
              {onShowInFinder && (
                <button 
                  className="btn-icon"
                  style={{ width: 18, height: 18, opacity: 0.6 }}
                  title={t('sidebar.showInFinder')}
                  onClick={() => onShowInFinder(item.path)}
                >
                  <ExternalLink size={11} />
                </button>
              )}
              <button 
                className="btn-icon"
                style={{ width: 18, height: 18, opacity: 0.6 }}
                title={t('sidebar.delete')}
                onClick={() => { void handleConfirmDelete(item); }}
              >
                <Trash2 size={11} color="#ef4444" />
              </button>
            </div>
          </div>
        );
      });
  };

  return (
    <aside className={`sidebar ${isOpen ? '' : 'collapsed'}`}>
      {/* Sidebar Tabs */}
      <div className="sidebar-tabs">
        <button 
          className={`sidebar-tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => setActiveTab('files')}
        >
          <Files size={14} />
          <span>{t('sidebar.filesTab')}</span>
        </button>
        <button 
          className={`sidebar-tab-btn ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => setActiveTab('outline')}
        >
          <ListTree size={14} />
          <span>{t('sidebar.outlineTab')} ({outlineItems.length})</span>
        </button>
      </div>

      <div className="sidebar-content">
        {activeTab === 'files' ? (
          <div>
            <div className="sidebar-header-actions">
              <span className="sidebar-section-title">
                {rootPath ? getBasename(rootPath) : t('sidebar.filesTab')}
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button 
                  className="btn-icon" 
                  style={{ width: 24, height: 24 }}
                  onClick={onOpenFolder}
                  title={t('sidebar.openFolder')}
                >
                  <FolderOpen size={14} />
                </button>
                <button 
                  className="btn-icon" 
                  style={{ width: 24, height: 24 }}
                  onClick={() => startCreate('file')}
                  title={rootPath ? t('sidebar.newFile') : t('tabbar.newTab')}
                >
                  <FilePlus size={14} />
                </button>
                <button 
                  className="btn-icon" 
                  style={{ width: 24, height: 24 }}
                  onClick={() => startCreate('folder')}
                  title={t('sidebar.newFolder')}
                >
                  <FolderPlus size={14} />
                </button>
                <button 
                  className="btn-icon" 
                  style={{ width: 24, height: 24 }}
                  onClick={onRefreshTree}
                  title={t('sidebar.refresh')}
                >
                  <RefreshCw size={13} />
                </button>
                {rootPath && onCloseWorkspace && (
                  <button 
                    className="btn-icon" 
                    style={{ width: 24, height: 24 }}
                    onClick={onCloseWorkspace}
                    title={t('sidebar.closeWorkspace')}
                  >
                    <XCircle size={14} color="var(--danger-color)" />
                  </button>
                )}
              </div>
            </div>

            {/* Filter Notice Badge when folder is open */}
            {rootPath && filterMdOnly && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 11,
                color: 'var(--text-muted)',
                padding: '4px 8px',
                marginBottom: 8,
                background: 'rgba(56, 189, 248, 0.08)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid rgba(56, 189, 248, 0.15)'
              }}>
                <FileCheck2 size={12} color="#38bdf8" />
                <span>{t('sidebar.onlyMarkdownNotice')}</span>
              </div>
            )}

            {/* Search Input */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              padding: '4px 8px',
              marginBottom: 10
            }}>
              <Search size={13} color="var(--text-muted)" />
              <input 
                type="text" 
                placeholder={t('sidebar.searchFiles')}
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: 'var(--text-primary)',
                  fontSize: 12,
                  width: '100%'
                }}
              />
            </div>

            {/* Root-level inline creation */}
            {rootPath && renderInlineCreation(rootPath, 0)}

            {fileTree.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {renderTree(fileTree)}
              </div>
            ) : (
              <div style={{ 
                padding: '24px 12px', 
                textAlign: 'center', 
                color: 'var(--text-muted)',
                fontSize: 12.5 
              }}>
                <p style={{ marginBottom: 10 }}>{t('sidebar.noOpenFolder')}</p>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                  <button 
                    className="btn-icon" 
                    onClick={onOpenFolder}
                    style={{ 
                      width: 'auto', 
                      padding: '6px 12px', 
                      background: 'var(--bg-elevated)', 
                      border: '1px solid var(--border-subtle)',
                      fontSize: 12
                    }}
                  >
                    {t('sidebar.openFolder')}
                  </button>
                  <button 
                    className="btn-icon" 
                    onClick={onNewTab}
                    style={{ 
                      width: 'auto', 
                      padding: '6px 12px', 
                      background: 'var(--accent-subtle)', 
                      color: 'var(--accent-primary)',
                      border: '1px solid rgba(59, 130, 246, 0.3)',
                      fontSize: 12
                    }}
                  >
                    {t('sidebar.newFile')}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="sidebar-header-actions">
              <span className="sidebar-section-title">{t('sidebar.outlineTab')}</span>
            </div>
            {outlineItems.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {outlineItems.map(item => (
                  <div
                    key={item.id}
                    className="file-tree-item"
                    style={{ paddingLeft: `${(item.level - 1) * 14 + 6}px` }}
                    onClick={() => onSelectHeading(item.line)}
                    title={`L${item.line}`}
                  >
                    <div className="file-tree-item-name" style={{ fontSize: item.level === 1 ? 13 : 12 }}>
                      <Hash size={item.level === 1 ? 14 : 12} color="#3b82f6" />
                      <span>{item.text}</span>
                    </div>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>L{item.line}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ 
                padding: '24px 12px', 
                textAlign: 'center', 
                color: 'var(--text-muted)',
                fontSize: 12.5 
              }}>
                {t('sidebar.noHeadingsDesc')}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
});
