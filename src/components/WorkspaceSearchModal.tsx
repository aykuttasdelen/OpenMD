import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import { FileText, Search, X } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import { getOpenMDAPI } from '../api/tauriBridge';
import type { WorkspaceSearchMatch, WorkspaceSearchResult } from '../types/electron';

export interface WorkspaceSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  rootFolderPath?: string;
  onOpenMatch: (filePath: string, fileName: string, lineNumber: number) => Promise<void> | void;
}

const DEBOUNCE_MS = 150;

const HighlightedSnippet: React.FC<{
  lineText: string;
  matchStart: number;
  matchEnd: number;
}> = React.memo(({ lineText, matchStart, matchEnd }) => {
  const safeStart = Math.max(0, Math.min(matchStart, lineText.length));
  const safeEnd = Math.max(safeStart, Math.min(matchEnd, lineText.length));
  return (
    <span
      style={{
        fontFamily: 'var(--font-editor)',
        fontSize: 12,
        color: 'var(--text-secondary)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        display: 'block',
      }}
    >
      {lineText.slice(0, safeStart)}
      <mark
        style={{
          background: 'rgba(59, 130, 246, 0.28)',
          color: 'var(--text-primary)',
          borderRadius: 3,
          padding: '0 2px',
          fontWeight: 600,
        }}
      >
        {lineText.slice(safeStart, safeEnd)}
      </mark>
      {lineText.slice(safeEnd)}
    </span>
  );
});

HighlightedSnippet.displayName = 'HighlightedSnippet';

export const WorkspaceSearchModal: React.FC<WorkspaceSearchModalProps> = ({
  isOpen,
  onClose,
  rootFolderPath,
  onOpenMatch,
}) => {
  const { t } = useTranslation();

  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [results, setResults] = useState<WorkspaceSearchResult | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const requestIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const matches: WorkspaceSearchMatch[] = useMemo(
    () => results?.matches ?? [],
    [results],
  );

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const executeSearch = useCallback(
    async (searchQuery: string, cs: boolean, re: boolean) => {
      if (!rootFolderPath) return;

      const trimmed = searchQuery.trim();
      if (trimmed.length === 0) {
        setResults(null);
        setError(null);
        setIsSearching(false);
        return;
      }

      const api = getOpenMDAPI();
      if (!api?.searchWorkspaceFiles) {
        setError(t('search.desktopOnly'));
        setResults(null);
        setIsSearching(false);
        return;
      }

      const currentRequestId = ++requestIdRef.current;
      setIsSearching(true);
      setError(null);

      try {
        const result = await api.searchWorkspaceFiles(rootFolderPath, trimmed, {
          caseSensitive: cs,
          useRegex: re,
        });
        if (currentRequestId !== requestIdRef.current) return;
        setResults(result);
        setSelectedIndex(0);
      } catch (err: unknown) {
        if (currentRequestId !== requestIdRef.current) return;
        const message = err instanceof Error ? err.message : String(err || t('search.error'));
        setError(message);
        setResults(null);
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setIsSearching(false);
        }
      }
    },
    [rootFolderPath, t],
  );

  useEffect(() => {
    if (!isOpen || !rootFolderPath) return;
    clearDebounce();
    debounceTimerRef.current = setTimeout(() => {
      void executeSearch(query, caseSensitive, useRegex);
    }, DEBOUNCE_MS);
    return clearDebounce;
  }, [query, caseSensitive, useRegex, isOpen, rootFolderPath, clearDebounce, executeSearch]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setResults(null);
      setError(null);
      setIsSearching(false);
      setSelectedIndex(0);
      clearDebounce();
      requestIdRef.current += 1;
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen, clearDebounce]);

  useEffect(() => {
    const el = itemRefs.current[selectedIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleOpenSelected = useCallback(
    (match: WorkspaceSearchMatch) => {
      onClose();
      void onOpenMatch(match.filePath, match.fileName, match.lineNumber);
    },
    [onClose, onOpenMatch],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (matches.length > 0) {
          setSelectedIndex((prev) => (prev + 1) % matches.length);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (matches.length > 0) {
          setSelectedIndex((prev) => (prev - 1 + matches.length) % matches.length);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const match = matches[selectedIndex];
        if (match) {
          handleOpenSelected(match);
        }
      }
    },
    [matches, selectedIndex, onClose, handleOpenSelected],
  );

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose} role="presentation">
      <div
        className="palette-box"
        style={{ width: 680 }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label={t('search.placeholder')}
      >
        <div className="palette-input-wrapper">
          <Search size={18} color="var(--text-muted)" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            placeholder={t('search.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={!rootFolderPath}
            autoComplete="off"
            spellCheck={false}
            aria-label={t('search.placeholder')}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className={`btn-icon ${caseSensitive ? 'active' : ''}`}
              onClick={() => setCaseSensitive((prev) => !prev)}
              title={t('search.caseSensitive')}
              aria-pressed={caseSensitive}
              aria-label={t('search.caseSensitive')}
              style={{
                width: 28,
                height: 26,
                fontSize: 12,
                fontWeight: 600,
                fontFamily: 'var(--font-editor)',
                borderRadius: 6,
                border: caseSensitive ? '1px solid var(--accent-primary)' : '1px solid transparent',
                background: caseSensitive ? 'var(--accent-subtle)' : 'transparent',
                color: caseSensitive ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              Aa
            </button>
            <button
              type="button"
              className={`btn-icon ${useRegex ? 'active' : ''}`}
              onClick={() => setUseRegex((prev) => !prev)}
              title={t('search.regex')}
              aria-pressed={useRegex}
              aria-label={t('search.regex')}
              style={{
                width: 28,
                height: 26,
                fontSize: 12,
                fontWeight: 600,
                fontFamily: 'var(--font-editor)',
                borderRadius: 6,
                border: useRegex ? '1px solid var(--accent-primary)' : '1px solid transparent',
                background: useRegex ? 'var(--accent-subtle)' : 'transparent',
                color: useRegex ? 'var(--accent-primary)' : 'var(--text-muted)',
              }}
            >
              .*
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={onClose}
              aria-label={t('common.close')}
              style={{ width: 24, height: 24 }}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {!rootFolderPath ? (
          <div
            style={{
              padding: '28px 20px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: 13,
            }}
          >
            {t('search.noWorkspace')}
          </div>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                style={{
                  padding: '10px 16px',
                  fontSize: 12.5,
                  color: '#f87171',
                  background: 'rgba(239, 68, 68, 0.1)',
                  borderBottom: '1px solid var(--border-subtle)',
                }}
              >
                {error}
              </div>
            )}

            {isSearching && !error && (
              <div style={{ padding: '14px 18px', fontSize: 12.5, color: 'var(--text-muted)' }}>
                {t('search.searching')}
              </div>
            )}

            {!isSearching &&
              !error &&
              query.trim().length > 0 &&
              results !== null &&
              matches.length === 0 && (
                <div
                  style={{
                    padding: '24px',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: 13,
                  }}
                >
                  {t('search.noResults')}
                </div>
              )}

            {matches.length > 0 && (
              <div className="palette-list" style={{ maxHeight: 400 }} role="listbox">
                {matches.map((match, index) => {
                  const isSelected = index === selectedIndex;
                  return (
                    <button
                      key={`${match.filePath}:${match.lineNumber}:${match.matchStart}:${index}`}
                      ref={(el) => {
                        itemRefs.current[index] = el;
                      }}
                      type="button"
                      className={`palette-item ${isSelected ? 'selected' : ''}`}
                      style={{
                        width: '100%',
                        border: 'none',
                        background: isSelected ? 'var(--accent-subtle)' : 'transparent',
                        textAlign: 'left',
                        flexDirection: 'column',
                        alignItems: 'stretch',
                        gap: 4,
                      }}
                      onClick={() => handleOpenSelected(match)}
                      onMouseEnter={() => setSelectedIndex(index)}
                      role="option"
                      aria-selected={isSelected}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <FileText
                            size={13}
                            color={isSelected ? 'var(--accent-primary)' : 'var(--text-muted)'}
                          />
                          <span
                            style={{
                              fontSize: 12.5,
                              fontWeight: 500,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {match.relativePath}
                          </span>
                        </div>
                        <span className="palette-shortcut">:{match.lineNumber}</span>
                      </div>
                      <HighlightedSnippet
                        lineText={match.lineText}
                        matchStart={match.matchStart}
                        matchEnd={match.matchEnd}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 16px',
                borderTop: '1px solid var(--border-subtle)',
                fontSize: 11.5,
                color: 'var(--text-muted)',
                background: 'var(--bg-elevated)',
              }}
            >
              <span>
                {results
                  ? `${t('search.stats', {
                      matches: results.matches.length,
                      files: results.scannedFiles,
                      time: results.elapsedMs,
                    })}${results.truncated ? ` ${t('search.truncated')}` : ''}`
                  : t('search.openHint')}
              </span>
              {results && <span>{t('search.openHint')}</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default WorkspaceSearchModal;
