import React, { useCallback } from 'react';
import {
  AlertTriangle,
  Check,
  FileWarning,
  GitCompare,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext';
import type { DiffLine, DiffResult } from '../types/electron';

export type ExternalConflictState = 'modified' | 'removed';

export interface ExternalChangeBannerProps {
  conflictState: ExternalConflictState;
  fileName: string;
  filePath: string;
  diffResult: DiffResult | null;
  diffLoading: boolean;
  diffOpen: boolean;
  busy: boolean;
  onReloadFromDisk: () => void;
  onKeepMine: () => void;
  onToggleDiff: () => void;
  onSaveAs: () => void;
  onCloseTab: () => void;
}

const DIFF_LINE_CLASS: Record<DiffLine['tag'], string> = {
  insert: 'is-insert',
  delete: 'is-delete',
  equal: 'is-equal',
};

const DIFF_LINE_MARKER: Record<DiffLine['tag'], string> = {
  insert: '+',
  delete: '-',
  equal: ' ',
};

export const ExternalChangeBanner: React.FC<ExternalChangeBannerProps> = ({
  conflictState,
  fileName,
  filePath,
  diffResult,
  diffLoading,
  diffOpen,
  busy,
  onReloadFromDisk,
  onKeepMine,
  onToggleDiff,
  onSaveAs,
  onCloseTab,
}) => {
  const { t } = useTranslation();

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape' && diffOpen) {
        event.stopPropagation();
        onToggleDiff();
      }
    },
    [diffOpen, onToggleDiff]
  );

  const isModified = conflictState === 'modified';
  const isRemoved = conflictState === 'removed';
  const bannerVariant = isRemoved
    ? 'external-change-banner--danger'
    : 'external-change-banner--warning';

  return (
    <div
      className={`external-change-banner ${bannerVariant}`}
      role="alert"
      aria-live="assertive"
      onKeyDown={handleKeyDown}
    >
      <div className="external-change-banner__row">
        <div className="external-change-banner__info">
          <span className="external-change-banner__icon" aria-hidden="true">
            {isRemoved ? <FileWarning size={16} /> : <AlertTriangle size={16} />}
          </span>
          <span className="external-change-banner__message" title={filePath}>
            {isModified
              ? t('watcher.modifiedMessage', { fileName })
              : t('watcher.removedMessage', { fileName })}
          </span>
        </div>

        <div className="external-change-banner__actions">
          {isModified && (
            <>
              <button
                type="button"
                className="external-banner-btn external-banner-btn--primary"
                onClick={onReloadFromDisk}
                disabled={busy}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{t('watcher.reloadFromDisk')}</span>
              </button>
              <button
                type="button"
                className="external-banner-btn"
                onClick={onKeepMine}
                disabled={busy}
              >
                <Check size={13} aria-hidden="true" />
                <span>{t('watcher.keepMine')}</span>
              </button>
              <button
                type="button"
                className="external-banner-btn"
                onClick={onToggleDiff}
                disabled={busy}
                aria-expanded={diffOpen}
                aria-controls="external-change-diff-drawer"
              >
                <GitCompare size={13} aria-hidden="true" />
                <span>{diffOpen ? t('watcher.hideDiff') : t('watcher.viewDiff')}</span>
              </button>
            </>
          )}

          {isRemoved && (
            <>
              <button
                type="button"
                className="external-banner-btn external-banner-btn--primary"
                onClick={onSaveAs}
                disabled={busy}
              >
                <Save size={13} aria-hidden="true" />
                <span>{t('watcher.saveAs')}</span>
              </button>
              <button
                type="button"
                className="external-banner-btn"
                onClick={onCloseTab}
                disabled={busy}
              >
                <X size={13} aria-hidden="true" />
                <span>{t('watcher.closeTab')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {isModified && diffOpen && (
        <div
          id="external-change-diff-drawer"
          className="external-change-diff-drawer"
          role="region"
          aria-label={t('watcher.viewDiff')}
        >
          <div className="external-change-diff-header">
            <span>{t('watcher.diffDirection')}</span>
            {!diffLoading && diffResult && (
              <span className="history-diff-stats">
                {diffResult.addedCount > 0 || diffResult.removedCount > 0
                  ? t('watcher.diffStats', {
                      added: diffResult.addedCount,
                      removed: diffResult.removedCount,
                    })
                  : t('watcher.diffUnchanged')}
              </span>
            )}
          </div>

          {diffResult?.truncated && (
            <div className="external-change-diff-truncated">{t('watcher.diffTruncated')}</div>
          )}

          {diffLoading ? (
            <div className="external-change-diff-status">{t('watcher.loadingDiff')}</div>
          ) : diffResult && diffResult.lines.length > 0 ? (
            <div className="history-diff-viewer external-change-diff-viewer">
              <div className="history-diff-lines">
                {diffResult.lines.map((line, index) => (
                  <div
                    key={`${index}-${line.oldLineNo ?? 'x'}-${line.newLineNo ?? 'x'}`}
                    className={`history-diff-line ${DIFF_LINE_CLASS[line.tag]}`}
                  >
                    <span className="history-diff-ln">{line.oldLineNo ?? ''}</span>
                    <span className="history-diff-ln">{line.newLineNo ?? ''}</span>
                    <span className="history-diff-marker">{DIFF_LINE_MARKER[line.tag]}</span>
                    <span className="history-diff-code">
                      {line.content.length > 0 ? line.content : ' '}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="external-change-diff-status">{t('watcher.diffUnchanged')}</div>
          )}
        </div>
      )}
    </div>
  );
};

export default ExternalChangeBanner;
