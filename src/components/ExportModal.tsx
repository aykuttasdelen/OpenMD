import React, { useState, useEffect } from 'react';
import { X, FileCode, Printer, Check, Copy, FolderOpen } from 'lucide-react';
import { generateStandaloneHTML, hasMathSyntax } from '../utils/markdownUtils';
import { useTranslation } from '../i18n/LanguageContext';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentTitle: string;
  markdownContent: string;
  activeFilePath?: string;
  defaultDir?: string | null;
  baseDir?: string;
}

const HAS_MERMAID_FENCE_RE = /^\s*(?:>\s*)*(`{3,}|~{3,})\s*mermaid\b/im;

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  documentTitle,
  markdownContent,
  activeFilePath,
  defaultDir,
  baseDir
}) => {
  const { t, language } = useTranslation();
  const [copiedHTML, setCopiedHTML] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [lastSavedPath, setLastSavedPath] = useState<string | null>(null);
  const [copiedMD, setCopiedMD] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setStatus(null);
      setLastSavedPath(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const getRenderedInnerHTML = async () => {
    const { renderMarkdownForExport } = await import('../utils/exportRenderer');
    const readImageBase64 = window.electronAPI?.readImageBase64;
    let renderMermaid: ((code: string) => Promise<string>) | undefined;

    if (HAS_MERMAID_FENCE_RE.test(markdownContent)) {
      const mermaidMod = await import('mermaid');
      const mermaid = mermaidMod.default;
      mermaid.initialize({
        startOnLoad: false,
        theme: 'default',
        securityLevel: 'strict',
      });
      renderMermaid = async (code: string) => {
        const id = `export-mermaid-${Math.random().toString(36).slice(2, 9)}`;
        const result = await mermaid.render(id, code);
        return result.svg;
      };
    }

    const isMdx = (activeFilePath || documentTitle).toLowerCase().endsWith('.mdx');

    return renderMarkdownForExport(markdownContent, {
      baseDir: baseDir || defaultDir || undefined,
      inlineLocalImages: Boolean(readImageBase64),
      readImageBase64,
      renderMermaid,
      isMdx,
      calloutLabels: {
        NOTE: t('preview.calloutNote'),
        TIP: t('preview.calloutTip'),
        IMPORTANT: t('preview.calloutImportant'),
        WARNING: t('preview.calloutWarning'),
        CAUTION: t('preview.calloutCaution'),
      },
      cardLabels: {
        frontmatterTitle: t('preview.frontmatterTitle'),
        mdxSummaryTitle: t('preview.mdxSummaryTitle'),
        mdxImports: t('preview.mdxImports'),
        mdxExports: t('preview.mdxExports'),
        mdxComponents: t('preview.mdxComponents'),
      },
    });
  };

  const getStandaloneExportHTML = async () => {
    const innerHTML = await getRenderedInnerHTML();
    let katexCss: string | undefined;
    if (hasMathSyntax(markdownContent)) {
      const cssMod = await import('katex/dist/katex.min.css?raw');
      katexCss = cssMod.default;
    }
    return generateStandaloneHTML(documentTitle, innerHTML, {
      katexCss,
      lang: language,
    });
  };

  const handleExportHTML = async () => {
    try {
      setExporting(true);
      const fullHTML = await getStandaloneExportHTML();

      if (window.electronAPI) {
        const defaultName = `${documentTitle.replace(/\.mdx?$/i, '')}.html`;
        const savedPath = await window.electronAPI.saveHTMLFile(fullHTML, defaultName, defaultDir);
        if (savedPath) {
          setLastSavedPath(savedPath);
          setStatus({ kind: 'info', text: t('export.htmlSuccess', { path: savedPath }) });
        } else {
          setLastSavedPath(null);
          setStatus({ kind: 'info', text: t('export.htmlCanceled') });
        }
      } else {
        const blob = new Blob([fullHTML], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${documentTitle.replace(/\.mdx?$/i, '')}.html`;
        a.click();
        URL.revokeObjectURL(url);
        setStatus({ kind: 'info', text: t('export.htmlDownloaded') });
      }
    } catch (err: any) {
      setStatus({ kind: 'error', text: t('export.error', { error: err.message }) });
    } finally {
      setExporting(false);
    }
  };

  const handleExportPDF = async () => {
    try {
      setExporting(true);
      const fullHTML = await getStandaloneExportHTML();

      if (window.electronAPI) {
        const defaultName = `${documentTitle.replace(/\.mdx?$/i, '')}.pdf`;
        await window.electronAPI.exportPDF(fullHTML, defaultName);
        setLastSavedPath(null);
        setStatus({ kind: 'info', text: t('export.pdfPrompt') });
      } else {
        window.print();
      }
    } catch (err: any) {
      setStatus({ kind: 'error', text: t('export.error', { error: err.message }) });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyRenderedHTML = async () => {
    try {
      setExporting(true);
      const innerHTML = await getRenderedInnerHTML();
      await navigator.clipboard.writeText(innerHTML);
      setCopiedHTML(true);
      setTimeout(() => setCopiedHTML(false), 2000);
    } catch (err: any) {
      setStatus({ kind: 'error', text: t('export.error', { error: err.message }) });
    } finally {
      setExporting(false);
    }
  };

  const handleCopyMarkdown = () => {
    navigator.clipboard.writeText(markdownContent);
    setCopiedMD(true);
    setTimeout(() => setCopiedMD(false), 2000);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div 
        className="palette-box" 
        style={{ width: 480 }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)'
        }}>
          <h3 style={{ fontSize: 16, fontWeight: 600 }}>{t('export.title')}</h3>
          <button 
            className="btn-icon" 
            onClick={onClose}
            style={{ width: 26, height: 26 }}
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {status && (
            <div style={{
              background: status.kind === 'error' ? 'var(--danger-subtle)' : 'var(--accent-subtle)',
              border: `1px solid ${status.kind === 'error' ? 'var(--danger-color)' : 'var(--accent-primary)'}`,
              borderRadius: 'var(--radius-sm)',
              padding: '10px 14px',
              fontSize: 13,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              color: status.kind === 'error' ? 'var(--danger-color)' : 'var(--accent-primary)'
            }}>
              <div>{status.text}</div>
              {lastSavedPath && (
                <button
                  className="btn-secondary"
                  onClick={() => window.electronAPI?.showInFolder?.(lastSavedPath)}
                  style={{ alignSelf: 'flex-start', fontSize: 12, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <FolderOpen size={13} />
                  <span>{t('export.showInFinder')}</span>
                </button>
              )}
            </div>
          )}

          {/* HTML Export Option */}
          <div style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            padding: '14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 36,
                height: 36,
                borderRadius: 'var(--radius-sm)',
                background: 'rgba(56, 189, 248, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FileCode size={20} color="#38bdf8" />
              </div>
              <div>
                <h4 style={{ fontSize: 14, fontWeight: 600 }}>HTML (.html)</h4>
                <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {t('export.htmlDesc')}
                </p>
              </div>
            </div>
            <button 
              className="btn-primary"
              onClick={handleExportHTML}
              disabled={exporting}
              style={{ whiteSpace: 'nowrap' }}
            >
              {t('export.htmlBtn')}
            </button>
          </div>

          {/* PDF Export Option */}
          <div style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            padding: '14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 36,
                height: 36,
                borderRadius: 'var(--radius-sm)',
                background: 'rgba(239, 68, 68, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <Printer size={20} color="#ef4444" />
              </div>
              <div>
                <h4 style={{ fontSize: 14, fontWeight: 600 }}>PDF (.pdf)</h4>
                <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {t('export.pdfDesc')}
                </p>
              </div>
            </div>
            <button 
              className="btn-primary"
              onClick={handleExportPDF}
              disabled={exporting}
              style={{ whiteSpace: 'nowrap' }}
            >
              {t('export.pdfBtn')}
            </button>
          </div>

          {/* Quick Copy Helpers */}
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button 
              className="btn-secondary" 
              onClick={handleCopyRenderedHTML}
              disabled={exporting}
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              {copiedHTML ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
              <span>{copiedHTML ? t('export.copied') : t('export.copyHtml')}</span>
            </button>
            <button 
              className="btn-secondary" 
              onClick={handleCopyMarkdown}
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              {copiedMD ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
              <span>{copiedMD ? t('export.copied') : t('export.copyMd')}</span>
            </button>
          </div>
        </div>

        <div style={{
          display: 'flex',
          justifyContent: 'flex-end',
          padding: '12px 20px',
          borderTop: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)'
        }}>
          <button 
            className="btn-secondary" 
            onClick={onClose}
          >
            {t('export.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
