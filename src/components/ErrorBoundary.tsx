import React from 'react';
import { AlertTriangle, Check, Copy, RefreshCw } from 'lucide-react';
import { getTranslation, Language } from '../i18n/translations';
import { LANGUAGE_STORAGE_KEY } from '../i18n/LanguageContext';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  errorInfo: React.ErrorInfo | null;
  copied: boolean;
}

function resolveCurrentLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === 'en' || saved === 'tr') {
      return saved;
    }
  } catch {
    // Ignore storage access failures in restricted contexts
  }
  const navLang = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'tr';
  return navLang.startsWith('tr') ? 'tr' : 'en';
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      copied: false
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('Uncaught application error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  componentWillUnmount(): void {
    if (this.copiedTimer !== null) {
      clearTimeout(this.copiedTimer);
      this.copiedTimer = null;
    }
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleCopyDetails = async (): Promise<void> => {
    const { error, errorInfo } = this.state;
    const details = [
      error ? `${error.name}: ${error.message}` : 'Unknown error',
      error?.stack ? `\nStack:\n${error.stack}` : '',
      errorInfo?.componentStack ? `\nComponent Stack:${errorInfo.componentStack}` : ''
    ].join('\n').trim();

    try {
      await navigator.clipboard.writeText(details);
      this.setState({ copied: true });
      if (this.copiedTimer !== null) {
        clearTimeout(this.copiedTimer);
      }
      this.copiedTimer = setTimeout(() => {
        this.copiedTimer = null;
        this.setState({ copied: false });
      }, 2000);
    } catch (err) {
      console.error('Failed to copy error details:', err);
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const lang = resolveCurrentLanguage();
    const t = (key: string) => getTranslation(lang, key);
    const summary = this.state.error?.message || String(this.state.error ?? '');

    return (
      <div
        role="alert"
        style={{
          height: '100vh',
          width: '100vw',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          backgroundColor: 'var(--bg-app)',
          color: 'var(--text-primary)',
          fontFamily: 'var(--font-ui)'
        }}
      >
        <div
          style={{
            maxWidth: 540,
            width: '100%',
            padding: 28,
            borderRadius: 'var(--radius-lg)',
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-default)',
            boxShadow: 'var(--shadow-lg)',
            display: 'flex',
            flexDirection: 'column',
            gap: 16
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--danger-subtle)',
                color: 'var(--danger-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <AlertTriangle size={20} />
            </div>
            <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>
              {t('errorBoundary.title')}
            </h1>
          </div>

          <p style={{ fontSize: 13.5, lineHeight: 1.55, color: 'var(--text-secondary)', margin: 0 }}>
            {t('errorBoundary.desc')}
          </p>

          {summary && (
            <pre
              style={{
                margin: 0,
                padding: '12px 14px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                fontFamily: 'var(--font-editor)',
                fontSize: 12,
                lineHeight: 1.5,
                color: 'var(--text-primary)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: 180,
                overflow: 'auto',
                userSelect: 'text'
              }}
            >
              {summary}
            </pre>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
            <button
              type="button"
              onClick={this.handleCopyDetails}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 14px',
                fontSize: 13,
                fontWeight: 500,
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-default)',
                cursor: 'pointer'
              }}
            >
              {this.state.copied ? <Check size={14} color="var(--success-color)" /> : <Copy size={14} />}
              <span>{this.state.copied ? t('errorBoundary.copied') : t('errorBoundary.copyDetails')}</span>
            </button>

            <button
              type="button"
              onClick={this.handleReload}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 14px',
                fontSize: 13,
                fontWeight: 500,
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--accent-primary)',
                color: '#ffffff',
                border: 'none',
                cursor: 'pointer'
              }}
            >
              <RefreshCw size={14} />
              <span>{t('errorBoundary.reload')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
