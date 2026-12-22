import React, { useState, useEffect, useRef, useMemo } from 'react';
import { FileText, Hash, Search, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { getOpenMDAPI } from '../api/tauriBridge';
import { rankFuzzyItems } from '../utils/fuzzySearch';
import type { OutlineItem, Tab, WorkspaceFileEntry } from '../types/electron';

export interface CommandItem {
  id: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ReactNode;
  action: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  commands: CommandItem[];
  initialQuery?: string;
  tabs?: Tab[];
  activeTabId?: string;
  outlineItems?: OutlineItem[];
  rootFolderPath?: string;
  onSelectTab?: (tabId: string) => void;
  onOpenWorkspaceFile?: (filePath: string, fileName: string) => Promise<void> | void;
  onSelectHeading?: (line: number) => void;
}

interface PaletteEntry {
  key: string;
  section: 'tabs' | 'files' | 'headings' | 'commands';
  title: string;
  subtitle?: string;
  badge?: string;
  shortcut?: string;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  commands,
  initialQuery = '',
  tabs = [],
  activeTabId,
  outlineItems = [],
  rootFolderPath,
  onSelectTab,
  onOpenWorkspaceFile,
  onSelectHeading,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery(initialQuery);
    setSelectedIndex(0);
    const timer = setTimeout(() => {
      const input = inputRef.current;
      if (input) {
        input.focus();
        const len = input.value.length;
        input.setSelectionRange(len, len);
      }
    }, 40);
    return () => clearTimeout(timer);
  }, [isOpen, initialQuery]);

  useEffect(() => {
    if (!isOpen || !rootFolderPath) {
      setWorkspaceFiles([]);
      return;
    }
    const api = getOpenMDAPI();
    if (!api?.listWorkspaceFiles) {
      setWorkspaceFiles([]);
      return;
    }

    let cancelled = false;
    api
      .listWorkspaceFiles(rootFolderPath)
      .then((res) => {
        if (!cancelled) {
          setWorkspaceFiles(res.files);
        }
      })
      .catch((err) => {
        console.warn('Failed to list workspace files for Quick Switcher:', err);
        if (!cancelled) {
          setWorkspaceFiles([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, rootFolderPath]);

  const trimmed = query.trimStart();
  const mode: 'commands' | 'headings' | 'unified' = trimmed.startsWith('>')
    ? 'commands'
    : trimmed.startsWith('#')
      ? 'headings'
      : 'unified';
  const subQuery = mode === 'unified' ? trimmed : trimmed.slice(1).trim();

  const entries: PaletteEntry[] = useMemo(() => {
    if (mode === 'commands') {
      return rankFuzzyItems(commands, subQuery, (cmd) => cmd.title).map((cmd) => ({
        key: `cmd:${cmd.id}`,
        section: 'commands',
        title: cmd.title,
        subtitle: cmd.subtitle,
        shortcut: cmd.shortcut,
        icon: cmd.icon,
        run: cmd.action,
      }));
    }

    if (mode === 'headings') {
      return rankFuzzyItems(outlineItems, subQuery, (h) => h.text).map((h) => ({
        key: `heading:${h.id}`,
        section: 'headings',
        title: h.text,
        subtitle: `H${h.level}`,
        badge: `:${h.line}`,
        icon: <Hash size={15} />,
        run: () => onSelectHeading?.(h.line),
      }));
    }

    const openFilePaths = new Set(
      tabs.map((tab) => tab.filePath).filter((p): p is string => Boolean(p)),
    );

    const rankedTabs = rankFuzzyItems(tabs, subQuery, (tab) =>
      tab.filePath ? `${tab.title} ${tab.filePath}` : tab.title,
    ).map((tab): PaletteEntry => ({
      key: `tab:${tab.id}`,
      section: 'tabs',
      title: tab.title,
      subtitle: tab.filePath,
      badge: t('command.openTabBadge'),
      icon: <FileText size={15} />,
      run: () => onSelectTab?.(tab.id),
    }));

    const unopenedFiles = workspaceFiles.filter((file) => !openFilePaths.has(file.path));
    const rankedFiles = rankFuzzyItems(
      unopenedFiles,
      subQuery,
      (file) => `${file.name} ${file.relativePath} ${file.firstHeading ?? ''}`,
    )
      .slice(0, 40)
      .map((file): PaletteEntry => ({
        key: `file:${file.path}`,
        section: 'files',
        title: file.name,
        subtitle: file.firstHeading
          ? `${file.relativePath} — ${file.firstHeading}`
          : file.relativePath,
        icon: <FileText size={15} />,
        run: () => {
          void onOpenWorkspaceFile?.(file.path, file.name);
        },
      }));

    const includeCommands = subQuery.length > 0 || (rankedTabs.length <= 1 && rankedFiles.length === 0);
    const rankedCommands = includeCommands
      ? rankFuzzyItems(commands, subQuery, (cmd) => cmd.title)
          .slice(0, subQuery.length > 0 ? 20 : 12)
          .map((cmd): PaletteEntry => ({
            key: `cmd:${cmd.id}`,
            section: 'commands',
            title: cmd.title,
            subtitle: cmd.subtitle,
            shortcut: cmd.shortcut,
            icon: cmd.icon,
            run: cmd.action,
          }))
      : [];

    return [...rankedTabs, ...rankedFiles, ...rankedCommands].slice(0, 60);
  }, [
    mode,
    subQuery,
    commands,
    outlineItems,
    tabs,
    activeTabId,
    workspaceFiles,
    t,
    onSelectTab,
    onOpenWorkspaceFile,
    onSelectHeading,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const el = itemRefs.current[selectedIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (entries.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % entries.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (entries.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + entries.length) % entries.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = entries[selectedIndex];
      if (target) {
        onClose();
        target.run();
      }
    }
  };

  if (!isOpen) return null;

  const placeholder =
    mode === 'commands'
      ? t('command.commandsPlaceholder')
      : mode === 'headings'
        ? t('command.headingsPlaceholder')
        : t('command.placeholder');

  const sectionLabel = (section: PaletteEntry['section']): string => {
    switch (section) {
      case 'tabs':
        return t('command.sectionTabs');
      case 'files':
        return t('command.sectionFiles');
      case 'headings':
        return t('command.sectionHeadings');
      case 'commands':
        return t('command.sectionCommands');
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="palette-box" onClick={(e) => e.stopPropagation()}>
        <div className="palette-input-wrapper">
          <Search size={18} color="var(--text-muted)" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            placeholder={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            spellCheck={false}
          />
          <span
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              whiteSpace: 'nowrap',
            }}
          >
            {t('command.hintModes')}
          </span>
          <button
            className="btn-icon"
            onClick={onClose}
            style={{ width: 24, height: 24 }}
            aria-label={t('common.close')}
          >
            <X size={14} />
          </button>
        </div>

        <div className="palette-list">
          {entries.length > 0 ? (
            entries.map((entry, idx) => {
              const isSelected = idx === selectedIndex;
              const prevSection = idx > 0 ? entries[idx - 1]?.section : null;
              const showSectionHeader = mode === 'unified' && entry.section !== prevSection;
              return (
                <React.Fragment key={entry.key}>
                  {showSectionHeader && (
                    <div
                      style={{
                        padding: '6px 12px 4px',
                        fontSize: 10.5,
                        fontWeight: 600,
                        letterSpacing: '0.04em',
                        textTransform: 'uppercase',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {sectionLabel(entry.section)}
                    </div>
                  )}
                  <div
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    className={`palette-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      onClose();
                      entry.run();
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                      <span style={{ color: isSelected ? 'var(--accent-primary)' : 'var(--text-muted)', flexShrink: 0 }}>
                        {entry.icon}
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            color: isSelected ? 'var(--text-primary)' : 'inherit',
                            fontWeight: isSelected ? 500 : 400,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.title}
                        </div>
                        {entry.subtitle && (
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {entry.subtitle}
                          </div>
                        )}
                      </div>
                    </div>
                    {entry.shortcut && (
                      <span className="palette-shortcut">{entry.shortcut}</span>
                    )}
                    {!entry.shortcut && entry.badge && (
                      <span className="palette-shortcut">{entry.badge}</span>
                    )}
                  </div>
                </React.Fragment>
              );
            })
          ) : (
            <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              {t('command.noResults')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
