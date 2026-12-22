import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  FolderCheck,
  FolderOpen,
  Globe,
  History,
  Info,
  Monitor,
  Moon,
  Settings as SettingsIcon,
  Sun,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import openmdLogoUrl from '../../src-tauri/icons/128x128@2x.png';
import { useTranslation } from '../i18n/LanguageContext';
import { HistorySettings, HistoryStats, ThemeMode } from '../types/electron';
import { clampHistorySettings, formatByteSize } from '../utils/historyUtils';
import { ConfirmOptions } from '../hooks/useConfirm';
import { ReadingWidth, PreviewFontFamily } from '../hooks/useEditorPreferences';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  readingWidth: ReadingWidth;
  onReadingWidthChange: (width: ReadingWidth) => void;
  fontFamily: PreviewFontFamily;
  onFontFamilyChange: (family: PreviewFontFamily) => void;
  lineHeight: number;
  onLineHeightChange: (height: number) => void;
  scrollSyncEnabled: boolean;
  onToggleScrollSync: () => void;
  typewriterMode: boolean;
  onToggleTypewriterMode: () => void;
  defaultSavePath: string | null;
  onSelectDefaultSavePath: () => Promise<void>;
  onSetDocumentsDefault?: () => Promise<void>;
  onClearDefaultSavePath: () => void;
  autoSaveEnabled: boolean;
  onToggleAutoSave: () => void;
  autoSaveToDefault: boolean;
  onToggleAutoSaveToDefault: () => void;
  filterMdOnly: boolean;
  onToggleFilterMdOnly: () => void;
  historySettings?: HistorySettings;
  historyStats?: HistoryStats | null;
  onUpdateHistorySettings?: (next: HistorySettings) => Promise<void>;
  onClearAllHistory?: () => Promise<void>;
  onOpenWelcomeGuide?: () => void;
  onConfirm: (options: ConfirmOptions) => Promise<boolean>;
}

type TabType = 'general' | 'files' | 'editor' | 'about';

const DEFAULT_HISTORY_SETTINGS: HistorySettings = {
  enabled: true,
  maxVersionsPerFile: 50,
  autosaveIntervalMinutes: 3,
};

const MAX_VERSIONS_PRESETS = [20, 50, 100, 200] as const;
const AUTOSAVE_INTERVAL_OPTIONS = [1, 3, 5, 10, 15, 30] as const;

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err;
  }
  return String(err);
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  theme,
  onThemeChange,
  fontSize,
  onFontSizeChange,
  readingWidth,
  onReadingWidthChange,
  fontFamily,
  onFontFamilyChange,
  lineHeight,
  onLineHeightChange,
  scrollSyncEnabled,
  onToggleScrollSync,
  typewriterMode,
  onToggleTypewriterMode,
  defaultSavePath,
  onSelectDefaultSavePath,
  onSetDocumentsDefault,
  onClearDefaultSavePath,
  autoSaveEnabled,
  onToggleAutoSave,
  autoSaveToDefault,
  onToggleAutoSaveToDefault,
  filterMdOnly,
  onToggleFilterMdOnly,
  historySettings,
  historyStats,
  onUpdateHistorySettings,
  onClearAllHistory,
  onOpenWelcomeGuide,
  onConfirm,
}) => {
  const { language, setLanguage, t } = useTranslation();
  const [activeTab, setActiveTab] = useState<TabType>('general');

  const currentHistorySettings = historySettings ?? DEFAULT_HISTORY_SETTINGS;
  const [maxVersionsDraft, setMaxVersionsDraft] = useState<string>(
    String(currentHistorySettings.maxVersionsPerFile)
  );
  const [historyBusy, setHistoryBusy] = useState(false);
  const [appVersion, setAppVersion] = useState<string>('1.2.0');
  const [historyFeedback, setHistoryFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const isMountedRef = useRef(true);
  const historyBusyRef = useRef(false);
  const openSessionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    openSessionRef.current += 1;
    if (!isOpen) {
      setHistoryFeedback(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    window.electronAPI
      ?.getAppVersion()
      .then((version) => {
        if (!cancelled && version) {
          setAppVersion(version);
        }
      })
      .catch((_err: unknown) => {
        // Keep fallback version when version lookup fails
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    setMaxVersionsDraft(String(currentHistorySettings.maxVersionsPerFile));
  }, [currentHistorySettings.maxVersionsPerFile, isOpen]);

  if (!isOpen) return null;

  const canMutateHistory = Boolean(onUpdateHistorySettings) && !historyBusy;
  const canClearHistory = Boolean(onClearAllHistory) && !historyBusy;
  const historyControlsDisabled = !canMutateHistory || !currentHistorySettings.enabled;

  const intervalOptions = AUTOSAVE_INTERVAL_OPTIONS.includes(
    currentHistorySettings.autosaveIntervalMinutes as (typeof AUTOSAVE_INTERVAL_OPTIONS)[number]
  )
    ? [...AUTOSAVE_INTERVAL_OPTIONS]
    : [...AUTOSAVE_INTERVAL_OPTIONS, currentHistorySettings.autosaveIntervalMinutes].sort(
        (a, b) => a - b
      );

  const saveHistorySettings = async (nextSettings: HistorySettings) => {
    if (!onUpdateHistorySettings || historyBusyRef.current) return;
    const clamped = clampHistorySettings(nextSettings);
    const sessionId = openSessionRef.current;

    historyBusyRef.current = true;
    setHistoryBusy(true);
    setHistoryFeedback(null);
    try {
      await onUpdateHistorySettings(clamped);
    } catch (err: unknown) {
      if (isMountedRef.current && sessionId === openSessionRef.current) {
        setMaxVersionsDraft(String(currentHistorySettings.maxVersionsPerFile));
        setHistoryFeedback({
          kind: 'error',
          message: formatErrorMessage(err),
        });
      }
    } finally {
      historyBusyRef.current = false;
      if (isMountedRef.current) {
        setHistoryBusy(false);
      }
    }
  };

  const handleToggleHistoryEnabled = () => {
    void saveHistorySettings({
      ...currentHistorySettings,
      enabled: !currentHistorySettings.enabled,
    });
  };

  const commitMaxVersionsDraft = () => {
    if (historyBusyRef.current) return;
    const trimmed = maxVersionsDraft.trim();
    if (!trimmed) {
      setMaxVersionsDraft(String(currentHistorySettings.maxVersionsPerFile));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setMaxVersionsDraft(String(currentHistorySettings.maxVersionsPerFile));
      return;
    }
    const clamped = clampHistorySettings({
      ...currentHistorySettings,
      maxVersionsPerFile: parsed,
    });
    setMaxVersionsDraft(String(clamped.maxVersionsPerFile));
    if (clamped.maxVersionsPerFile !== currentHistorySettings.maxVersionsPerFile) {
      void saveHistorySettings(clamped);
    }
  };

  const applyMaxVersionsPreset = (preset: number) => {
    if (!onUpdateHistorySettings || historyBusyRef.current || !currentHistorySettings.enabled) return;
    const clamped = clampHistorySettings({
      ...currentHistorySettings,
      maxVersionsPerFile: preset,
    });
    setMaxVersionsDraft(String(clamped.maxVersionsPerFile));
    if (clamped.maxVersionsPerFile !== currentHistorySettings.maxVersionsPerFile) {
      void saveHistorySettings(clamped);
    }
  };

  const handleAutosaveIntervalChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const parsed = Number(e.target.value);
    if (!Number.isFinite(parsed)) return;
    const clamped = clampHistorySettings({
      ...currentHistorySettings,
      autosaveIntervalMinutes: parsed,
    });
    if (clamped.autosaveIntervalMinutes !== currentHistorySettings.autosaveIntervalMinutes) {
      void saveHistorySettings(clamped);
    }
  };

  const handleClearAllHistory = async () => {
    if (!onClearAllHistory || historyBusyRef.current) return;
    const confirmed = await onConfirm({
      title: t('settings.historyClearAll'),
      message: t('settings.historyClearAllConfirm'),
      destructive: true,
    });
    if (!confirmed) return;

    const sessionId = openSessionRef.current;
    historyBusyRef.current = true;
    setHistoryBusy(true);
    setHistoryFeedback(null);
    try {
      await onClearAllHistory();
      if (isMountedRef.current && sessionId === openSessionRef.current) {
        setHistoryFeedback({
          kind: 'success',
          message: t('settings.historyCleared'),
        });
      }
    } catch (err: unknown) {
      if (isMountedRef.current && sessionId === openSessionRef.current) {
        setHistoryFeedback({
          kind: 'error',
          message: formatErrorMessage(err),
        });
      }
    } finally {
      historyBusyRef.current = false;
      if (isMountedRef.current) {
        setHistoryBusy(false);
      }
    }
  };

  const tabTitles: Record<TabType, string> = {
    general: t('settings.tabGeneral'),
    files: t('settings.tabFiles'),
    editor: t('settings.tabEditor'),
    about: t('settings.tabAbout'),
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="palette-box settings-modal-box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={e => e.stopPropagation()}
      >
        {/* Left Navigation Sidebar */}
        <aside className="settings-sidebar">
          <div className="settings-sidebar-header">
            <div className="settings-sidebar-brand-icon">
              <SettingsIcon size={16} />
            </div>
            <div className="settings-sidebar-brand-text">
              <span className="settings-sidebar-title">{t('settings.title')}</span>
              <span className="settings-sidebar-subtitle">OpenMD</span>
            </div>
          </div>

          <nav className="settings-nav" role="tablist" aria-orientation="vertical" aria-label={t('settings.title')}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'general'}
              className={`settings-nav-item ${activeTab === 'general' ? 'active' : ''}`}
              onClick={() => setActiveTab('general')}
            >
              <Globe size={16} />
              <span>{t('settings.tabGeneral')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'files'}
              className={`settings-nav-item ${activeTab === 'files' ? 'active' : ''}`}
              onClick={() => setActiveTab('files')}
            >
              <FolderCheck size={16} />
              <span>{t('settings.tabFiles')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'editor'}
              className={`settings-nav-item ${activeTab === 'editor' ? 'active' : ''}`}
              onClick={() => setActiveTab('editor')}
            >
              <Type size={16} />
              <span>{t('settings.tabEditor')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'about'}
              className={`settings-nav-item ${activeTab === 'about' ? 'active' : ''}`}
              onClick={() => setActiveTab('about')}
            >
              <Info size={16} />
              <span>{t('settings.tabAbout')}</span>
            </button>
          </nav>
        </aside>

        {/* Right Content Pane */}
        <div className="settings-main">
          <div className="settings-main-header">
            <h3 id="settings-modal-title" className="settings-main-title">
              {tabTitles[activeTab]}
            </h3>
            <button
              type="button"
              className="btn-icon settings-close-btn"
              onClick={onClose}
              title={t('settings.close')}
              aria-label={t('settings.close')}
            >
              <X size={16} />
            </button>
          </div>

          <div className="settings-content" role="tabpanel">
            {/* GENERAL TAB */}
            {activeTab === 'general' && (
              <div className="settings-panel">
                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionAppearance')}</h4>
                  <div className="settings-card">
                    {/* Language Selection */}
                    <div className="settings-row settings-row--wrap">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.language')}</div>
                        <div className="settings-desc">{t('settings.languageDesc')}</div>
                      </div>
                      <div className="settings-segmented">
                        <button
                          type="button"
                          className={`settings-segment-btn ${language === 'tr' ? 'is-active' : ''}`}
                          onClick={() => setLanguage('tr')}
                        >
                          <span>🇹🇷 Türkçe</span>
                        </button>
                        <button
                          type="button"
                          className={`settings-segment-btn ${language === 'en' ? 'is-active' : ''}`}
                          onClick={() => setLanguage('en')}
                        >
                          <span>🇬🇧 English</span>
                        </button>
                      </div>
                    </div>

                    {/* Theme Selection */}
                    <div className="settings-row settings-row--wrap">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.theme')}</div>
                        <div className="settings-desc">{t('settings.themeDesc')}</div>
                      </div>
                      <div className="settings-segmented">
                        <button
                          type="button"
                          className={`settings-segment-btn ${theme === 'dark' ? 'is-active' : ''}`}
                          onClick={() => onThemeChange('dark')}
                        >
                          <Moon size={14} />
                          <span>{t('settings.themeDark')}</span>
                        </button>
                        <button
                          type="button"
                          className={`settings-segment-btn ${theme === 'light' ? 'is-active' : ''}`}
                          onClick={() => onThemeChange('light')}
                        >
                          <Sun size={14} />
                          <span>{t('settings.themeLight')}</span>
                        </button>
                        <button
                          type="button"
                          className={`settings-segment-btn ${theme === 'auto' ? 'is-active' : ''}`}
                          onClick={() => onThemeChange('auto')}
                        >
                          <Monitor size={14} />
                          <span>{t('settings.themeAuto')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* FILES & STORAGE TAB */}
            {activeTab === 'files' && (
              <div className="settings-panel">
                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionSaveLocation')}</h4>
                  <div className="settings-card">
                    <div className="settings-row settings-row--stacked">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.defaultSavePath')}</div>
                        <div className="settings-desc">{t('settings.defaultSavePathDesc')}</div>
                      </div>

                      <div className={`settings-path-box ${defaultSavePath ? '' : 'is-empty'}`}>
                        <FolderOpen size={15} className="settings-accent-icon settings-path-icon" />
                        <span className="settings-path-text">
                          {defaultSavePath || t('settings.defaultSavePathNotSet')}
                        </span>
                      </div>

                      <div className="settings-path-actions">
                        {onSetDocumentsDefault && (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={onSetDocumentsDefault}
                            title={t('settings.useDocumentsDefault')}
                          >
                            <FolderCheck size={14} className="settings-accent-icon" />
                            <span>{t('settings.useDocumentsDefault')}</span>
                          </button>
                        )}
                        {defaultSavePath && (
                          <button
                            type="button"
                            className="btn-secondary settings-btn-danger-ghost"
                            onClick={onClearDefaultSavePath}
                          >
                            <Trash2 size={14} />
                            <span>{t('settings.clear')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={onSelectDefaultSavePath}
                        >
                          <FolderOpen size={14} />
                          <span>{t('settings.browse')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionSavingBehavior')}</h4>
                  <div className="settings-card">
                    {/* Auto Save To Default Path Toggle */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.autoSaveToDefault')}</div>
                        <div className="settings-desc">{t('settings.autoSaveToDefaultDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={autoSaveToDefault}
                          onChange={onToggleAutoSaveToDefault}
                          disabled={!defaultSavePath}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>

                    {/* Auto Save General Toggle */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.autoSave')}</div>
                        <div className="settings-desc">{t('settings.autoSaveDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={autoSaveEnabled}
                          onChange={onToggleAutoSave}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>

                    {/* Only .md and .mdx Filter Toggle */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.filterMdOnly')}</div>
                        <div className="settings-desc">{t('settings.filterMdOnlyDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={filterMdOnly}
                          onChange={onToggleFilterMdOnly}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                </section>

                {/* Local Version History Card */}
                <section className="settings-section">
                  <div className="settings-card">
                    <div className="settings-card-header">
                      <History size={16} className="settings-accent-icon" />
                      <span>{t('settings.historyTitle')}</span>
                    </div>

                    {/* Enable Version History Toggle */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.historyEnabled')}</div>
                        <div className="settings-desc">{t('settings.historyEnabledDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          aria-label={t('settings.historyEnabled')}
                          checked={currentHistorySettings.enabled}
                          onChange={handleToggleHistoryEnabled}
                          disabled={!canMutateHistory}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>

                    {/* Max Versions per File */}
                    <div
                      className={`settings-row settings-row--wrap ${
                        currentHistorySettings.enabled ? '' : 'settings-row--disabled'
                      }`}
                    >
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.historyMaxVersions')}</div>
                        <div className="settings-desc">{t('settings.historyMaxVersionsDesc')}</div>
                      </div>
                      <div className="settings-history-controls">
                        <input
                          type="number"
                          className="settings-number-input"
                          min={5}
                          max={200}
                          aria-label={t('settings.historyMaxVersions')}
                          value={maxVersionsDraft}
                          onChange={e => setMaxVersionsDraft(e.target.value)}
                          onBlur={commitMaxVersionsDraft}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitMaxVersionsDraft();
                            }
                          }}
                          disabled={historyControlsDisabled}
                        />
                        <div className="settings-segmented">
                          {MAX_VERSIONS_PRESETS.map(preset => (
                            <button
                              key={preset}
                              type="button"
                              className={`settings-segment-btn settings-preset-btn ${
                                currentHistorySettings.maxVersionsPerFile === preset ? 'is-active' : ''
                              }`}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => applyMaxVersionsPreset(preset)}
                              disabled={historyControlsDisabled}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Auto-Save Snapshot Interval */}
                    <div
                      className={`settings-row settings-row--wrap ${
                        currentHistorySettings.enabled ? '' : 'settings-row--disabled'
                      }`}
                    >
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.historyAutosaveInterval')}</div>
                        <div className="settings-desc">{t('settings.historyAutosaveIntervalDesc')}</div>
                      </div>
                      <select
                        className="settings-select"
                        aria-label={t('settings.historyAutosaveInterval')}
                        value={currentHistorySettings.autosaveIntervalMinutes}
                        onChange={handleAutosaveIntervalChange}
                        disabled={historyControlsDisabled}
                      >
                        {intervalOptions.map(minutes => (
                          <option key={minutes} value={minutes}>
                            {t('settings.historyMinutes', { count: minutes })}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Storage Stats & Clear All Footer */}
                    <div className="settings-row settings-row--wrap">
                      <div className="settings-history-stats">
                        {t('settings.historyStorageStats', {
                          files: historyStats?.totalFiles ?? 0,
                          snapshots: historyStats?.totalSnapshots ?? 0,
                          size: formatByteSize(historyStats?.dbSizeBytes ?? 0),
                        })}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary settings-btn-danger-ghost"
                        onClick={handleClearAllHistory}
                        disabled={!canClearHistory}
                      >
                        <Trash2 size={14} />
                        <span>{t('settings.historyClearAll')}</span>
                      </button>
                    </div>

                    {historyFeedback && (
                      <div className="settings-feedback-row">
                        <div
                          role={historyFeedback.kind === 'error' ? 'alert' : 'status'}
                          className={`settings-feedback ${
                            historyFeedback.kind === 'error' ? 'is-error' : 'is-success'
                          }`}
                        >
                          {historyFeedback.message}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* EDITOR TAB */}
            {activeTab === 'editor' && (
              <div className="settings-panel">
                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionTypography')}</h4>
                  <div className="settings-card">
                    {/* Font Size */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.fontSize')}</div>
                        <div className="settings-desc">{t('settings.fontSizeDesc')}</div>
                      </div>
                      <div className="settings-range-group">
                        <input
                          type="range"
                          className="settings-range-input"
                          min="11"
                          max="28"
                          value={fontSize}
                          onChange={e => onFontSizeChange(parseInt(e.target.value, 10))}
                        />
                        <span className="settings-range-value">{fontSize}px</span>
                      </div>
                    </div>

                    {/* Reading Width */}
                    <div className="settings-row settings-row--wrap">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.readingWidth')}</div>
                        <div className="settings-desc">{t('settings.readingWidthDesc')}</div>
                      </div>
                      <div className="settings-segmented">
                        {([
                          ['narrow', t('settings.widthNarrow')],
                          ['medium', t('settings.widthMedium')],
                          ['wide', t('settings.widthWide')],
                          ['full', t('settings.widthFull')],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            className={`settings-segment-btn ${readingWidth === key ? 'is-active' : ''}`}
                            onClick={() => onReadingWidthChange(key)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Preview Font Family */}
                    <div className="settings-row settings-row--wrap">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.fontFamily')}</div>
                        <div className="settings-desc">{t('settings.fontFamilyDesc')}</div>
                      </div>
                      <div className="settings-segmented">
                        {([
                          ['sans', t('settings.fontSans')],
                          ['serif', t('settings.fontSerif')],
                          ['mono', t('settings.fontMono')],
                        ] as const).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            className={`settings-segment-btn ${fontFamily === key ? 'is-active' : ''}`}
                            onClick={() => onFontFamilyChange(key)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Line Height */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.lineHeight')}</div>
                        <div className="settings-desc">{t('settings.lineHeightDesc')}</div>
                      </div>
                      <div className="settings-range-group">
                        <input
                          type="range"
                          className="settings-range-input"
                          min="1.4"
                          max="2.0"
                          step="0.05"
                          value={lineHeight}
                          onChange={e => onLineHeightChange(parseFloat(e.target.value))}
                        />
                        <span className="settings-range-value">{lineHeight.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionBehavior')}</h4>
                  <div className="settings-card">
                    {/* Bidirectional Scroll Sync */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.scrollSync')}</div>
                        <div className="settings-desc">{t('settings.scrollSyncDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={scrollSyncEnabled}
                          onChange={onToggleScrollSync}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>

                    {/* Typewriter Mode */}
                    <div className="settings-row">
                      <div className="settings-info">
                        <div className="settings-label">{t('settings.typewriterMode')}</div>
                        <div className="settings-desc">{t('settings.typewriterModeDesc')}</div>
                      </div>
                      <label className="toggle-switch">
                        <input
                          type="checkbox"
                          checked={typewriterMode}
                          onChange={onToggleTypewriterMode}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* ABOUT TAB */}
            {activeTab === 'about' && (
              <div className="settings-panel">
                <div className="settings-card settings-about-hero">
                  <img
                    src={openmdLogoUrl}
                    alt="OpenMD"
                    className="settings-about-logo"
                  />
                  <div className="settings-about-heading">
                    <h2 className="settings-about-title">OpenMD</h2>
                    <span className="settings-about-version">
                      {t('settings.aboutVersion')} {appVersion}
                    </span>
                  </div>
                  <p className="settings-about-desc">{t('settings.aboutDesc')}</p>
                  {onOpenWelcomeGuide && (
                    <button
                      type="button"
                      className="btn-secondary settings-about-welcome-btn"
                      onClick={() => {
                        onOpenWelcomeGuide();
                        onClose();
                      }}
                    >
                      <BookOpen size={15} className="settings-accent-icon" />
                      <span>{t('settings.aboutOpenWelcome')}</span>
                    </button>
                  )}
                </div>

                <section className="settings-section">
                  <h4 className="settings-section-title">{t('settings.sectionAppInfo')}</h4>
                  <div className="settings-card">
                    <div className="settings-row settings-about-meta-row">
                      <span className="settings-about-meta-key">{t('settings.aboutArch')}</span>
                      <span className="settings-about-meta-val">
                        Rust (Tauri v2) + React 19 + TypeScript + CodeMirror 6
                      </span>
                    </div>
                    <div className="settings-row settings-about-meta-row">
                      <span className="settings-about-meta-key">{t('settings.aboutPlatform')}</span>
                      <span className="settings-about-meta-val">
                        macOS (Apple Silicon &amp; Intel) Native WKWebView
                      </span>
                    </div>
                    <div className="settings-row settings-about-meta-row">
                      <span className="settings-about-meta-key">{t('settings.aboutAuthor')}</span>
                      <span className="settings-about-meta-val">Aykut Taşdelen</span>
                    </div>
                    <div className="settings-row settings-about-meta-row">
                      <span className="settings-about-meta-key">{t('settings.aboutSource')}</span>
                      <a
                        href="https://github.com/aykuttasdelen/OpenMD"
                        target="_blank"
                        rel="noreferrer"
                        className="settings-about-link"
                      >
                        github.com/aykuttasdelen/OpenMD
                      </a>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="settings-footer">
            <button type="button" className="btn-secondary settings-close-footer-btn" onClick={onClose}>
              {t('settings.close')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
