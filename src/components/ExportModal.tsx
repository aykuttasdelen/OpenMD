import React, { useState, useEffect } from 'react';
import { X, FileCode, Printer, Check, Copy, FolderOpen, ClipboardCheck } from 'lucide-react';
import {
  generateStandaloneHTML,
  hasMathSyntax,
  type ExportTemplate,
  type PaperSize,
  type PageOrientation,
  type PageMargins,
} from '../utils/markdownUtils';
import { buildRichTextPayload, copyRichTextToClipboard } from '../utils/richTextCopy';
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

export interface ExportRenderParams {
  markdownContent: string;
  activeFilePath?: string;
  defaultDir?: string | null;
  baseDir?: string;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const HAS_MERMAID_FENCE_RE = /^\s*(?:>\s*)*(`{3,}|~{3,})\s*mermaid\b/im;

/**
 * Dynamically loads the export renderer (keeping react-dom/server out of the entry chunk)
 * and produces rendered inner HTML for the current Markdown document.
 */
export async function renderExportInnerHTML({
  markdownContent,
  activeFilePath,
  defaultDir,
  baseDir,
  t,
}: ExportRenderParams): Promise<string> {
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

  const isMdx = activeFilePath?.toLowerCase().endsWith('.mdx') ?? false;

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
}

/**
 * Renders the active Markdown document via the lazy export renderer and copies
 * sanitized rich HTML + Markdown plain text to the system clipboard.
 */
export async function copyDocumentAsRichText(
  params: ExportRenderParams
): Promise<'rich' | 'plain'> {
  const innerHTML = await renderExportInnerHTML(params);
  const payload = buildRichTextPayload(innerHTML, params.markdownContent);
  return copyRichTextToClipboard(payload);
}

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
  const [copiedRichText, setCopiedRichText] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [lastSavedPath, setLastSavedPath] = useState<string | null>(null);
  const [copiedMD, setCopiedMD] = useState(false);
  const [exportTemplate, setExportTemplate] = useState<ExportTemplate>('clean');
  const [paperSize, setPaperSize] = useState<PaperSize>('A4');
  const [orientation, setOrientation] = useState<PageOrientation>('portrait');
  const [margins, setMargins] = useState<PageMargins>('normal');

  useEffect(() => {
    if (isOpen) {
      setStatus(null);
      setLastSavedPath(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const getRenderedInnerHTML = () =>
    renderExportInnerHTML({ markdownContent, activeFilePath, defaultDir, baseDir, t });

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
      exportTemplate,
      paperSize,
      orientation,
      margins,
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
      const api = window.openmdAPI ?? window.electronAPI;

      if (api) {
        const defaultName = `${documentTitle.replace(/\.mdx?$/i, '')}.pdf`;
        if (api.exportPdfNative) {
          try {
            const savedPath = await api.exportPdfNative(fullHTML, defaultName, defaultDir, {
              paperSize,
              orientation,
              margins,
            });
            if (savedPath) {
              setLastSavedPath(savedPath);
              setStatus({ kind: 'info', text: t('export.pdfSuccess', { path: savedPath }) });
            } else {
              setLastSavedPath(null);
              setStatus({ kind: 'info', text: t('export.pdfCanceled') });
            }
            return;
          } catch (nativeErr) {
            console.warn('Native PDF export failed, falling back to print sheet:', nativeErr);
            await api.exportPDF(fullHTML, defaultName);
            setLastSavedPath(null);
            setStatus({ kind: 'info', text: t('export.pdfFallback') });
            return;
          }
        }
        await api.exportPDF(fullHTML, defaultName);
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

  const handleCopyRichText = async () => {
    try {
      setExporting(true);
      const mode = await copyDocumentAsRichText({
        markdownContent,
        activeFilePath,
        defaultDir,
        baseDir,
        t,
      });
      setCopiedRichText(true);
      setTimeout(() => setCopiedRichText(false), 2000);
      setStatus({
        kind: 'info',
        text: mode === 'rich' ? t('export.richTextSuccess') : t('export.richTextPlainFallback'),
      });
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
        style={{ width: 520, maxWidth: '94vw' }}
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
                  onClick={() => (window.openmdAPI ?? window.electronAPI)?.showInFolder?.(lastSavedPath)}
                  style={{ alignSelf: 'flex-start', fontSize: 12, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <FolderOpen size={13} />
                  <span>{t('export.showInFinder')}</span>
                </button>
              )}
            </div>
          )}

          {/* Layout & Template Options */}
          <div style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-default)',
            borderRadius: 'var(--radius-md)',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-secondary)' }}>
                {t('export.templateLabel')}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                {([
                  ['clean', t('export.templateClean')],
                  ['academic', t('export.templateAcademic')],
                  ['modern', t('export.templateModern')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn-secondary ${exportTemplate === key ? 'btn-selected' : ''}`}
                    onClick={() => setExportTemplate(key)}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-secondary)' }}>
                {t('export.paperSizeLabel')} / {t('export.orientationLabel')}
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {([
                  ['A4', t('export.paperA4')],
                  ['Letter', t('export.paperLetter')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn-secondary ${paperSize === key ? 'btn-selected' : ''}`}
                    onClick={() => setPaperSize(key)}
                    style={{ padding: '4px 9px', fontSize: 12 }}
                  >
                    {label}
                  </button>
                ))}
                {([
                  ['portrait', t('export.orientationPortrait')],
                  ['landscape', t('export.orientationLandscape')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn-secondary ${orientation === key ? 'btn-selected' : ''}`}
                    onClick={() => setOrientation(key)}
                    style={{ padding: '4px 9px', fontSize: 12 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-secondary)' }}>
                {t('export.marginsLabel')}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                {([
                  ['narrow', t('export.marginsNarrow')],
                  ['normal', t('export.marginsNormal')],
                  ['wide', t('export.marginsWide')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`btn-secondary ${margins === key ? 'btn-selected' : ''}`}
                    onClick={() => setMargins(key)}
                    style={{ padding: '4px 10px', fontSize: 12 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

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
          <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
            <button 
              className="btn-secondary" 
              onClick={handleCopyRichText}
              disabled={exporting}
              style={{ flex: 1, minWidth: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              {copiedRichText ? <Check size={14} color="#10b981" /> : <ClipboardCheck size={14} />}
              <span>{copiedRichText ? t('export.copied') : t('export.copyRichText')}</span>
            </button>
            <button 
              className="btn-secondary" 
              onClick={handleCopyRenderedHTML}
              disabled={exporting}
              style={{ flex: 1, minWidth: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              {copiedHTML ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
              <span>{copiedHTML ? t('export.copied') : t('export.copyHtml')}</span>
            </button>
            <button 
              className="btn-secondary" 
              onClick={handleCopyMarkdown}
              style={{ flex: 1, minWidth: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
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
