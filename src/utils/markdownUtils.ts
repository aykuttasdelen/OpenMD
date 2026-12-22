import { parseFrontmatter } from './frontmatterUtils.ts';

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  line: number;
}

export interface DocumentStats {
  words: number;
  chars: number;
  lines: number;
  readingTime: number; // in minutes
}

export function extractOutline(markdown: string): OutlineItem[] {
  const fm = parseFrontmatter(markdown);
  let targetMarkdown = markdown;
  let lineOffset = 0;

  if (fm) {
    targetMarkdown = fm.body;
    const prefix = markdown.slice(0, markdown.length - fm.body.length);
    for (let i = 0; i < prefix.length; i++) {
      if (prefix[i] === '\n') {
        lineOffset++;
      }
    }
  }

  const lines = targetMarkdown.split('\n');
  const items: OutlineItem[] = [];
  let inCodeBlock = false;
  let activeFenceChar = '';
  let activeFenceLen = 0;

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    
    if (!inCodeBlock) {
      const matchFence = trimmed.match(/^(`{3,}|~{3,})/);
      if (matchFence) {
        const fence = matchFence[1];
        const rest = trimmed.slice(fence.length);
        // If fence is opened and closed on the same line, remain outside
        if (rest.includes(fence)) {
          return;
        }
        inCodeBlock = true;
        activeFenceChar = fence[0];
        activeFenceLen = fence.length;
        return;
      }
    } else {
      // Check for closing fence matching or exceeding active fence length
      const matchClose = trimmed.match(/^(`{3,}|~{3,})/);
      if (matchClose && matchClose[1][0] === activeFenceChar && matchClose[1].length >= activeFenceLen) {
        inCodeBlock = false;
        activeFenceChar = '';
        activeFenceLen = 0;
        return;
      }
      return;
    }

    const match = line.match(/^(#{1,6})\s+(.+)$/);
    if (match) {
      const actualIndex = lineOffset + index;
      const level = match[1].length;
      // Strip trailing optional markdown hashes e.g. "## Heading ##"
      const text = match[2].replace(/\s+#+\s*$/, '').trim();
      const id = `heading-${actualIndex}-${text.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')}`;
      items.push({
        id,
        level,
        text,
        line: actualIndex + 1
      });
    }
  });

  return items;
}

export function calculateStats(markdown: string): DocumentStats {
  if (!markdown || !markdown.trim()) {
    return { words: 0, chars: markdown ? markdown.length : 0, lines: markdown ? markdown.split('\n').length : 1, readingTime: 1 };
  }

  const lines = markdown.split('\n').length;
  const chars = markdown.length;
  const words = markdown.trim().split(/\s+/).filter(Boolean).length;
  const readingTime = Math.max(1, Math.ceil(words / 200));

  return { words, chars, lines, readingTime };
}

/**
 * Toggles a GFM task checkbox in markdown text by index.
 * Aware of code block fences and supports blockquotes (> - [ ]) as well as lists.
 */
export function toggleTaskInMarkdown(markdown: string, targetIndex: number, checked: boolean): string {
  const lines = markdown.split('\n');
  let currentIndex = 0;
  let inCodeBlock = false;
  let activeFenceChar = '';
  let activeFenceLen = 0;
  const taskRegex = /^(\s*(?:>\s*)*[-*+]|\s*(?:>\s*)*\d+\.)\s+\[([ xX])\]/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inCodeBlock) {
      const matchFence = trimmed.match(/^(`{3,}|~{3,})/);
      if (matchFence) {
        const fence = matchFence[1];
        const rest = trimmed.slice(fence.length);
        if (!rest.includes(fence)) {
          inCodeBlock = true;
          activeFenceChar = fence[0];
          activeFenceLen = fence.length;
        }
        continue;
      }
    } else {
      const matchClose = trimmed.match(/^(`{3,}|~{3,})/);
      if (matchClose && matchClose[1][0] === activeFenceChar && matchClose[1].length >= activeFenceLen) {
        inCodeBlock = false;
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      continue;
    }

    if (taskRegex.test(line)) {
      if (currentIndex === targetIndex) {
        lines[i] = line.replace(taskRegex, (_match, prefix) => `${prefix} [${checked ? 'x' : ' '}]`);
        return lines.join('\n');
      }
      currentIndex++;
    }
  }

  return markdown;
}

/**
 * Cross-platform path helpers
 */
export function getBasename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts.pop() || filePath;
}

export function getDirname(filePath: string): string {
  const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return lastSlash >= 0 ? filePath.substring(0, lastSlash) : '';
}

/**
 * Returns true if `candidatePath` equals `basePath` or is nested inside `basePath`.
 * Normalizes separators and trailing slashes safely across POSIX and Windows paths.
 */
export function isPathInsideDir(candidatePath: string, basePath: string): boolean {
  if (!candidatePath || !basePath) return false;
  const normalize = (p: string): string => {
    const slashed = p.replace(/\\/g, '/');
    const trimmed = slashed.replace(/\/+$/, '');
    return trimmed || (slashed.startsWith('/') ? '/' : '');
  };
  const normCandidate = normalize(candidatePath);
  const normBase = normalize(basePath);
  if (!normCandidate || !normBase) return false;
  return (
    normCandidate === normBase ||
    normCandidate.startsWith(normBase === '/' ? '/' : `${normBase}/`)
  );
}

export function getImageExtension(mimeType?: string): string {
  if (!mimeType) return 'png';
  const lower = mimeType.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('svg')) return 'svg';
  return 'png';
}

/**
 * Resolves a markdown image src to an absolute asset:// or file:// URL if relative and baseDir is provided.
 * Leaves http(s), data:, blob:, asset:, and file: URLs untouched.
 */
export function resolveRelativeImagePath(src: string, baseDir?: string): string {
  if (!src) return '';
  if (/^(https?:\/\/|data:|blob:|asset:\/\/)/i.test(src)) {
    return src;
  }
  if (/^file:\/\//i.test(src)) {
    // If running in Tauri webview, convert file:// to asset://
    if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__?.convertFileSrc) {
      try {
        const rawPath = decodeURIComponent(src.replace(/^file:\/\//i, ''));
        return (window as any).__TAURI_INTERNALS__.convertFileSrc(rawPath, 'asset');
      } catch {
        return src;
      }
    }
    return src;
  }
  if (!baseDir) {
    return src;
  }
  let decodedSrc = src;
  try {
    decodedSrc = decodeURIComponent(src);
  } catch {
    decodedSrc = src;
  }
  const cleanBase = baseDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanSrc = decodedSrc.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\//, '');
  const combined = `${cleanBase}/${cleanSrc}`;
  const cleanPath = combined.startsWith('/') ? combined : `/${combined}`;

  // When running inside Tauri desktop app, use convertFileSrc to generate a valid asset:// URL for WKWebView
  if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__?.convertFileSrc) {
    try {
      return (window as any).__TAURI_INTERNALS__.convertFileSrc(cleanPath, 'asset');
    } catch {
      // Fallback to file://
    }
  }

  return `file://${encodeURI(cleanPath)}`;
}

/**
 * Builds an openmd-asset:// custom protocol URL with lossless percent encoding.
 * Uses encodeURIComponent so spaces become %20 and literal '+' stays %2B.
 */
export function buildOpenmdAssetUrl(src: string, searchDirs?: string): string {
  const params = [`src=${encodeURIComponent(src)}`];
  if (searchDirs) {
    params.push(`dirs=${encodeURIComponent(searchDirs)}`);
  }
  return `openmd-asset://localhost/image?${params.join('&')}`;
}

const RAW_OPENMD_ASSET_URL_RE =
  /^(?:openmd-asset:|https?:\/\/openmd-asset\.localhost(?:[/:?#]|$))/i;

/**
 * Detects raw openmd-asset:// or http(s)://openmd-asset.localhost URLs authored in Markdown.
 */
export function isRawOpenmdAssetUrl(src: string): boolean {
  if (!src) return false;
  return RAW_OPENMD_ASSET_URL_RE.test(src.trim());
}

/**
 * Resolves a preview image src: preserves safe http(s), data:, and blob: URLs,
 * blocks raw openmd-asset:// / openmd-asset.localhost URLs authored in Markdown,
 * uses buildOpenmdAssetUrl in Tauri desktop mode, and falls back to resolveRelativeImagePath in web mode.
 */
export function resolvePreviewImageSrc(
  src: string,
  effectiveBaseDir?: string,
  searchDirs?: string,
  isTauriEnv?: boolean
): string {
  if (!src || isRawOpenmdAssetUrl(src)) return '';
  const trimmed = src.trim();
  if (/^(https?:\/\/|data:|blob:)/i.test(trimmed)) {
    return src;
  }
  const inTauri =
    isTauriEnv ??
    (typeof window !== 'undefined' &&
      ('__TAURI_INTERNALS__' in window || '__TAURI__' in window));
  if (inTauri) {
    return buildOpenmdAssetUrl(src, searchDirs || effectiveBaseDir);
  }
  return resolveRelativeImagePath(src, effectiveBaseDir);
}

const CONTROL_AND_SPACE_RE = /[\u0000-\u001f\u007f\s]+/g;
const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'openmd-asset:']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,/i;
const EXTERNAL_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * Sanitizes Markdown link and image URLs for ReactMarkdown's urlTransform.
 * Strips ASCII control chars and whitespace before checking the protocol allowlist.
 * Note: resolvePreviewImageSrc still blocks raw openmd-asset:// URLs inside <img> tags.
 */
export function sanitizeMarkdownUrl(url: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  const normalized = trimmed.replace(CONTROL_AND_SPACE_RE, '').toLowerCase();
  const schemeMatch = normalized.match(/^([a-z][a-z0-9+.-]*:)/);
  if (!schemeMatch) {
    return trimmed;
  }

  const protocol = schemeMatch[1];
  if (protocol === 'data:') {
    return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : '';
  }

  if (SAFE_URL_PROTOCOLS.has(protocol)) {
    return trimmed.toLowerCase().startsWith(protocol) ? trimmed : '';
  }

  return '';
}

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * Returns a sanitized external URL only for http:, https:, or mailto: links.
 * Returns null for anchors, relative paths, ASCII control chars, and blocked or non-external schemes.
 */
export function getExternalLinkHref(href: string | undefined): string | null {
  if (!href || ASCII_CONTROL_RE.test(href)) return null;
  const sanitized = sanitizeMarkdownUrl(href);
  if (!sanitized) return null;

  try {
    const parsed = new URL(sanitized);
    return EXTERNAL_LINK_PROTOCOLS.has(parsed.protocol) ? sanitized : null;
  } catch {
    return null;
  }
}

const HAS_MATH_SYNTAX_RE = /\$\$|\$|\\\[|\\\(/;

/**
 * Checks whether Markdown content contains inline or display math delimiters
 * so KaTeX and math plugins can be lazy-loaded only when needed.
 */
export function hasMathSyntax(content: string): boolean {
  if (!content) return false;
  return HAS_MATH_SYNTAX_RE.test(content);
}

/**
 * Validates if a file name is a Markdown file (.md or .mdx)
 */
export function isMarkdownFileName(fileName: string): boolean {
  if (!fileName) return false;
  return /\.(md|mdx)$/i.test(fileName);
}

/**
 * Determines the next available untitled filename avoiding collisions with open tabs.
 * Supports both "İsimsiz", "İsimsiz 2", "İsimsiz2", "Untitled", etc.
 */
export function getNextUntitledTitle(
  existingTitles: string[],
  prefix: string = 'İsimsiz'
): string {
  const normalizedPrefix = prefix.trim();
  const escapedPrefix = normalizedPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^(?:${escapedPrefix}|İsimsiz|Untitled)(?: ?(\\d+))?\\.md$`, 'i');

  const usedNumbers = new Set<number>();
  let hasBase = false;

  for (const title of existingTitles) {
    const cleanTitle = getBasename(title).trim();
    const match = cleanTitle.match(regex);
    if (match) {
      if (match[1]) {
        usedNumbers.add(parseInt(match[1], 10));
      } else {
        hasBase = true;
      }
    }
  }

  if (!hasBase) {
    return `${normalizedPrefix}.md`;
  }

  let counter = 2;
  while (usedNumbers.has(counter)) {
    counter++;
  }
  return `${normalizedPrefix} ${counter}.md`;
}

/**
 * Combines default directory and file name safely
 */
export function getDefaultSaveFilePath(defaultDir: string, fileName: string): string {
  const cleanDir = defaultDir.replace(/[/\\]+$/, '');
  const cleanName = getBasename(fileName);
  const isWindows = defaultDir.includes('\\');
  const separator = isWindows ? '\\' : '/';
  return `${cleanDir}${separator}${cleanName}`;
}

export function hasUnsavedChanges(tabs: { isModified: boolean }[]): boolean {
  return tabs.some(t => t.isModified);
}

export function getUnsavedTabs<T extends { isModified: boolean }>(tabs: T[]): T[] {
  return tabs.filter(t => t.isModified);
}

/**
 * Merges pre-hydration in-memory tabs with restored persisted tabs so early user
 * actions (e.g. Cmd+N or editing before SQLite hydration completes) never wipe
 * persisted drafts.
 */
export function mergeHydratedTabs<
  T extends { id: string; filePath?: string; isModified: boolean }
>(restoredTabs: T[], currentTabs: T[]): T[] {
  if (restoredTabs.length === 0) {
    return [...currentTabs];
  }

  const merged = [...restoredTabs];
  for (const tab of currentTabs) {
    const isUntouchedWelcome = tab.id === 'tab-welcome' && !tab.isModified && !tab.filePath;
    if (isUntouchedWelcome) {
      continue;
    }

    const matchIndex = merged.findIndex(
      (existing) =>
        existing.id === tab.id ||
        (Boolean(tab.filePath) && existing.filePath === tab.filePath)
    );
    if (matchIndex >= 0) {
      merged[matchIndex] = tab;
    } else {
      merged.push(tab);
    }
  }

  return merged;
}

const SLUG_DISALLOWED_RE = /[^\p{L}\p{N}\p{M}\s_-]+/gu;
const WHITESPACE_RUN_RE = /\s+/g;
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const MARKDOWN_LINK_EXT_RE = /\.(?:md|mdx|markdown)$/i;
const WIN_DRIVE_PREFIX_RE = /^([A-Za-z]:)([\\/])/;

/**
 * Generates a Unicode-aware GitHub-style heading slug.
 */
export function slugifyHeading(text: string): string {
  if (!text) return '';
  return text
    .trim()
    .toLowerCase()
    .replace(SLUG_DISALLOWED_RE, '')
    .replace(WHITESPACE_RUN_RE, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Creates a stateful per-document/per-render heading slugger that deduplicates
 * repeated headings with -1, -2, ... suffixes.
 */
export function createSlugger(): (text: string) => string {
  const used = new Map<string, number>();

  return (text: string): string => {
    const base = slugifyHeading(text) || 'section';

    if (!used.has(base)) {
      used.set(base, 1);
      return base;
    }

    let counter = used.get(base) ?? 1;
    let candidate = `${base}-${counter}`;
    while (used.has(candidate)) {
      counter++;
      candidate = `${base}-${counter}`;
    }
    used.set(base, counter + 1);
    used.set(candidate, 1);
    return candidate;
  };
}

/**
 * Resolves a relative Markdown link href against activeFilePath's directory.
 * Rejects URI schemes, absolute paths, control characters, hash-only links,
 * and non-Markdown extensions (.md, .mdx, .markdown allowed case-insensitively).
 */
export function parseRelativeMarkdownLink(
  href: string,
  activeFilePath?: string
): { targetPath: string; hash: string | null } | null {
  if (typeof href !== 'string' || typeof activeFilePath !== 'string') return null;
  if (!href || !activeFilePath) return null;
  if (ASCII_CONTROL_RE.test(href)) return null;

  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  const hasDirSep = activeFilePath.includes('/') || activeFilePath.includes('\\');
  if (!hasDirSep) return null;

  const hashIdx = trimmed.indexOf('#');
  const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawHash = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : '';

  const queryIdx = beforeHash.indexOf('?');
  const pathPart = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
  if (!pathPart || pathPart.endsWith('/') || pathPart.endsWith('\\')) return null;

  const compactForScheme = pathPart.replace(CONTROL_AND_SPACE_RE, '');
  if (
    compactForScheme.startsWith('//') ||
    pathPart.startsWith('/') ||
    pathPart.startsWith('\\') ||
    URI_SCHEME_RE.test(compactForScheme)
  ) {
    return null;
  }

  let hash: string | null = null;
  if (rawHash.length > 0) {
    try {
      const decodedHash = decodeURIComponent(rawHash);
      if (ASCII_CONTROL_RE.test(decodedHash)) return null;
      hash = decodedHash || null;
    } catch {
      hash = rawHash;
    }
  }

  const rawSegments = pathPart.split(/[/\\]/);
  const decodedSegments: string[] = [];
  for (const rawSeg of rawSegments) {
    if (!rawSeg) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (ASCII_CONTROL_RE.test(decoded)) return null;
    if (decoded.includes('/') || decoded.includes('\\')) return null;
    decodedSegments.push(decoded);
  }
  if (decodedSegments.length === 0) return null;

  const baseDir = getDirname(activeFilePath);
  const winDriveMatch = activeFilePath.match(WIN_DRIVE_PREFIX_RE);

  let prefix = '';
  let sep = '/';
  let stack: string[];

  if (winDriveMatch) {
    prefix = winDriveMatch[1];
    sep = winDriveMatch[2];
    const afterDrive = baseDir.slice(prefix.length).replace(/^[\\/]+/, '');
    stack = afterDrive ? afterDrive.split(/[/\\]/).filter(Boolean) : [];
  } else if (activeFilePath.startsWith('/')) {
    prefix = '';
    sep = '/';
    stack = baseDir.split('/').filter(Boolean);
  } else {
    stack = baseDir.split(/[/\\]/).filter(Boolean);
  }

  for (const seg of decodedSegments) {
    if (seg === '.') {
      continue;
    }
    if (seg === '..') {
      if (stack.length > 0) {
        stack.pop();
      }
      continue;
    }
    stack.push(seg);
  }

  if (stack.length === 0) return null;
  const lastSeg = stack[stack.length - 1];
  if (!MARKDOWN_LINK_EXT_RE.test(lastSeg)) return null;

  let targetPath: string;
  if (winDriveMatch) {
    targetPath = `${prefix}${sep}${stack.join(sep)}`;
  } else if (activeFilePath.startsWith('/')) {
    targetPath = `/${stack.join('/')}`;
  } else {
    targetPath = stack.join('/');
  }

  return ASCII_CONTROL_RE.test(targetPath) ? null : { targetPath, hash };
}


export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type ExportTemplate = 'clean' | 'academic' | 'modern';
export type PaperSize = 'A4' | 'Letter';
export type PageOrientation = 'portrait' | 'landscape';
export type PageMargins = 'narrow' | 'normal' | 'wide';

export interface StandaloneHTMLOptions {
  katexCss?: string;
  lang?: 'tr' | 'en';
  exportTemplate?: ExportTemplate;
  paperSize?: PaperSize;
  orientation?: PageOrientation;
  margins?: PageMargins;
}

const PAGE_MARGIN_MM: Record<PageMargins, string> = {
  narrow: '12mm',
  normal: '18mm',
  wide: '26mm',
};

function getExportTemplateCss(template: ExportTemplate): string {
  if (template === 'academic') {
    return `
    body {
      font-family: Georgia, "Times New Roman", Times, serif;
      font-size: 16px;
      line-height: 1.75;
      color: #111827;
      max-width: 740px;
    }
    h1, h2, h3, h4, h5, h6 {
      font-family: Georgia, "Times New Roman", Times, serif;
      color: #0f172a;
      font-weight: 700;
    }
    h1 {
      text-align: center;
      font-size: 2.1rem;
      border-bottom: 2px solid #334155;
      padding-bottom: 0.45em;
      margin-bottom: 1em;
    }
    h2 {
      font-size: 1.45rem;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 0.25em;
    }
    p {
      text-align: justify;
      hyphens: auto;
    }
    blockquote {
      border-left: 3px solid #475569;
      background: #f8fafc;
      font-style: italic;
      border-radius: 0;
    }
    table {
      border-top: 2px solid #0f172a;
      border-bottom: 2px solid #0f172a;
    }
    th {
      background: #f8fafc;
      border-bottom: 1px solid #334155;
    }`;
  }

  if (template === 'modern') {
    return `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      line-height: 1.7;
      color: #0f172a;
      max-width: 880px;
    }
    h1 {
      font-size: 2.1rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #ffffff;
      background: linear-gradient(135deg, #1d4ed8 0%, #0284c7 100%);
      padding: 18px 24px;
      border-radius: 12px;
      border-bottom: none;
      box-shadow: 0 10px 25px -12px rgba(37, 99, 235, 0.45);
    }
    h2 {
      color: #1e40af;
      border-bottom: 2px solid #dbeafe;
      padding-bottom: 0.3em;
    }
    blockquote {
      border-left: 4px solid #2563eb;
      background: #f0f9ff;
      border-radius: 0 10px 10px 0;
      box-shadow: 0 2px 8px rgba(37, 99, 235, 0.06);
    }
    .callout {
      border-radius: 10px;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
    }
    table {
      border-radius: 10px;
      overflow: hidden;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
    }
    th {
      background: #eff6ff;
      color: #1e3a8a;
    }`;
  }

  return `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      line-height: 1.7;
      color: #1e293b;
      max-width: 860px;
    }`;
}

export function generateStandaloneHTML(
  title: string,
  renderedHTML: string,
  options?: StandaloneHTMLOptions
): string {
  const htmlLang = options?.lang === 'en' ? 'en' : 'tr';
  const template: ExportTemplate =
    options?.exportTemplate === 'academic' || options?.exportTemplate === 'modern'
      ? options.exportTemplate
      : 'clean';
  const paper: PaperSize = options?.paperSize === 'Letter' ? 'Letter' : 'A4';
  const orientation: PageOrientation =
    options?.orientation === 'landscape' ? 'landscape' : 'portrait';
  const margins: PageMargins =
    options?.margins === 'narrow' || options?.margins === 'wide'
      ? options.margins
      : 'normal';
  const marginMm = PAGE_MARGIN_MM[margins];

  const safeKatexCss = options?.katexCss
    ? options.katexCss.replace(/<\/style/gi, '<\\/style')
    : '';
  const katexStyleTag = safeKatexCss ? `\n  <style>\n${safeKatexCss}\n  </style>` : '';
  const templateCss = getExportTemplateCss(template);

  return `<!DOCTYPE html>
<html lang="${htmlLang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>${katexStyleTag}
  <style>
    @page { size: ${paper} ${orientation}; margin: ${marginMm}; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.7;
      color: #1e293b;
      background-color: #ffffff;
      max-width: 860px;
      margin: 40px auto;
      padding: 0 24px;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #0f172a;
      font-weight: 600;
      line-height: 1.3;
      margin-top: 1.6em;
      margin-bottom: 0.6em;
    }
    h1 { font-size: 2.2rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.3em; }
    h2 { font-size: 1.65rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 0.3em; }
    p { margin-bottom: 1.2em; }
    a { color: #2563eb; text-decoration: none; }
    a:hover { text-decoration: underline; }
    blockquote {
      border-left: 4px solid #3b82f6;
      background: #f8fafc;
      padding: 12px 18px;
      margin: 1.4em 0;
      border-radius: 0 8px 8px 0;
      color: #475569;
    }
    /* GitHub Callouts */
    .callout {
      margin: 1.2em 0;
      padding: 14px 18px;
      border-radius: 8px;
      border-left: 4px solid #3b82f6;
      background: #f8fafc;
    }
    .callout-header {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      margin-bottom: 6px;
    }
    .callout-note { border-left-color: #3b82f6; background: #eff6ff; }
    .callout-note .callout-header { color: #2563eb; }
    .callout-tip { border-left-color: #10b981; background: #ecfdf5; }
    .callout-tip .callout-header { color: #059669; }
    .callout-warning { border-left-color: #f59e0b; background: #fffbeb; }
    .callout-warning .callout-header { color: #d97706; }
    .callout-important { border-left-color: #8b5cf6; background: #f5f3ff; }
    .callout-important .callout-header { color: #7c3aed; }
    .callout-caution { border-left-color: #ef4444; background: #fef2f2; }
    .callout-caution .callout-header { color: #dc2626; }

    /* Code Blocks */
    .code-block-wrapper {
      margin: 1.4em 0;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid #30363d;
      background: #0d1117;
      color: #c9d1d9;
    }
    .code-block-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #161b22;
      color: #8b949e;
      padding: 6px 14px;
      font-size: 12px;
      font-family: 'JetBrains Mono', monospace;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
    .code-block-wrapper pre {
      margin: 0;
      padding: 14px;
      background: #0d1117;
      color: #c9d1d9;
      overflow-x: auto;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.9em;
      line-height: 1.55;
    }
    .code-block-wrapper pre code {
      color: #c9d1d9;
      background: transparent;
      font-family: 'JetBrains Mono', monospace;
    }
    .copy-code-btn {
      display: none !important;
    }
    .hljs-keyword, .hljs-type { color: #ff7b72; }
    .hljs-title, .hljs-title.class_ { color: #d2a8ff; }
    .hljs-attr, .hljs-number { color: #79c0ff; }
    .hljs-string { color: #a5d6ff; }
    .hljs-built_in { color: #ffa657; }
    .hljs-comment { color: #8b949e; }
    .hljs-name { color: #7ee787; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1.5em 0;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 10px 14px;
      text-align: left;
    }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) { background: #f8fafc; }
    code {
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.9em;
      background: #f1f5f9;
      padding: 2px 6px;
      border-radius: 4px;
      color: #0284c7;
    }
    pre {
      background: #0f172a;
      color: #f8fafc;
      padding: 16px;
      border-radius: 0 0 8px 8px;
      margin: 0;
      overflow-x: auto;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.9em;
    }
    pre code {
      background: transparent;
      color: inherit;
      padding: 0;
    }
    ul, ol { padding-left: 24px; margin-bottom: 1.2em; }
    li { margin-bottom: 0.4em; }
    input[type="checkbox"] {
      margin-right: 8px;
    }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 6px;
    }
    .frontmatter-card,
    .mdx-summary-card {
      margin: 0 0 1.6em 0;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      background: #f8fafc;
      overflow: hidden;
    }
    .frontmatter-card-header,
    .mdx-summary-card-header {
      padding: 10px 14px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #475569;
      background: #f1f5f9;
      border-bottom: 1px solid #e2e8f0;
    }
    .frontmatter-grid {
      display: grid;
      grid-template-columns: minmax(120px, auto) 1fr;
      gap: 8px 16px;
      padding: 12px 14px;
      font-size: 0.92em;
    }
    .frontmatter-key {
      font-weight: 600;
      color: #475569;
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.9em;
    }
    .frontmatter-value {
      color: #0f172a;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .frontmatter-tag,
    .frontmatter-bool,
    .mdx-component-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
      background: #e2e8f0;
      color: #1e293b;
    }
    .frontmatter-bool-true { background: #dcfce7; color: #166534; }
    .frontmatter-bool-false { background: #fee2e2; color: #991b1b; }
    .mdx-summary-body {
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      font-size: 0.9em;
    }
    .mdx-summary-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
      margin-bottom: 4px;
    }
    .mdx-summary-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .mdx-summary-badges {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    h1, h2, h3, h4 { break-after: avoid; }
    pre, blockquote, table, .callout, .mermaid-wrapper { break-inside: avoid; }${templateCss}
    @media print {
      body { max-width: 100%; margin: 0; padding: 0; }
      .copy-code-btn { display: none !important; }
    }
  </style>
</head>
<body>
  ${renderedHTML}
</body>
</html>`;
}
