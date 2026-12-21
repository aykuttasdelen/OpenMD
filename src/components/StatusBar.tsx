import React, { useState, useImperativeHandle, forwardRef } from 'react';
import { AlignLeft, AlertTriangle, Clock, FileCode, Type, CheckCircle2, CircleDashed, ZoomIn, ZoomOut } from 'lucide-react';
import { DocumentStats } from '../utils/markdownUtils';
import { useTranslation } from '../i18n/LanguageContext';

export interface StatusBarHandle {
  setCursorPos: (line: number, col: number) => void;
}

interface StatusBarProps {
  stats: DocumentStats;
  fontSize?: number;
  autoSave?: boolean;
  historyUnavailable?: boolean;
  autoSaveError?: string | null;
  onToggleAutoSave?: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetZoom?: () => void;
}

export const StatusBar = React.memo(forwardRef<StatusBarHandle, StatusBarProps>(({
  stats,
  fontSize = 14,
  autoSave = false,
  historyUnavailable = false,
  autoSaveError = null,
  onToggleAutoSave,
  onZoomIn,
  onZoomOut,
  onResetZoom
}, ref) => {
  const { t } = useTranslation();
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  useImperativeHandle(ref, () => ({
    setCursorPos: (line: number, col: number) => {
      setCursorPos((prev) => (prev.line === line && prev.col === col ? prev : { line, col }));
    }
  }), []);

  return (
    <footer className="status-bar">
      <div className="status-bar-left">
        <div className="status-bar-item">
          <span>{t('status.cursor', { line: cursorPos.line, col: cursorPos.col })}</span>
        </div>
        <div className="status-bar-item">
          <Type size={12} />
          <span>{t('status.words', { count: stats.words.toLocaleString() })}</span>
        </div>
        <div className="status-bar-item">
          <AlignLeft size={12} />
          <span>{t('status.chars', { count: stats.chars.toLocaleString() })}</span>
        </div>
        <div className="status-bar-item">
          <Clock size={12} />
          <span>{t('status.readingTime', { time: stats.readingTime })}</span>
        </div>
      </div>

      <div className="status-bar-right">
        {historyUnavailable && (
          <div
            className="status-bar-item"
            role="status"
            title={t('status.historyUnavailable')}
            style={{ color: 'var(--warning-color)' }}
          >
            <AlertTriangle size={12} />
            <span>{t('status.historyUnavailable')}</span>
          </div>
        )}

        {autoSaveError && (
          <div
            className="status-bar-item"
            role="status"
            title={autoSaveError}
            style={{ color: 'var(--danger-color)' }}
          >
            <AlertTriangle size={12} />
            <span>{t('status.autoSaveError')}</span>
          </div>
        )}

        {onToggleAutoSave && (
          <button
            className="status-bar-btn"
            onClick={onToggleAutoSave}
            title={t('status.autoSaveToggle', {
              status: autoSave ? t('status.autoSaveOn') : t('status.autoSaveOff')
            })}
          >
            {autoSave ? (
              <CheckCircle2 size={12} color="#10b981" />
            ) : (
              <CircleDashed size={12} color="var(--text-muted)" />
            )}
            <span style={{ color: autoSave ? '#10b981' : 'inherit' }}>
              {t('status.autoSave')}: {autoSave ? t('status.autoSaveOn') : t('status.autoSaveOff')}
            </span>
          </button>
        )}

        <div className="status-bar-item" style={{ gap: 4 }}>
          {onZoomOut && (
            <button className="status-bar-zoom-btn" onClick={onZoomOut} title={t('status.zoomOut')}>
              <ZoomOut size={11} />
            </button>
          )}
          <span
            onClick={onResetZoom}
            title={t('status.zoomReset')}
            style={{ cursor: onResetZoom ? 'pointer' : 'default', padding: '0 2px' }}
          >
            {fontSize}px
          </span>
          {onZoomIn && (
            <button className="status-bar-zoom-btn" onClick={onZoomIn} title={t('status.zoomIn')}>
              <ZoomIn size={11} />
            </button>
          )}
        </div>

        <div className="status-bar-item">
          <span>UTF-8</span>
        </div>
        <div className="status-bar-item">
          <FileCode size={12} />
          <span>Markdown (GFM)</span>
        </div>
      </div>
    </footer>
  );
}));

StatusBar.displayName = 'StatusBar';
