export interface RichTextPayload {
  html: string;
  text: string;
}

const EVENT_HANDLER_RE =
  /\s*\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s"'=<>`]+|"[^">]*|'[^'>]*|`[^`>]*)/gi;
const HREF_SRC_ATTR_RE =
  /\s*\b(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\s"'=<>`]+)|"([^">]*)|'([^'>]*)|`([^`>]*))/gi;
const ENTITY_RE = /&(?:#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);?/g;

const FULL_STRIP_TAGS = ['script', 'style', 'iframe', 'object'] as const;
const VOID_STRIP_TAGS = ['embed'] as const;

const NAMED_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  tab: '\u0009',
  newline: '\u000a',
  colon: ':',
  sol: '/',
  lpar: '(',
  rpar: ')',
  quot: '"',
  apos: "'",
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
});

function decodeHtmlEntities(str: string): string {
  return str.replace(ENTITY_RE, (match) => {
    const hexMatch = match.match(/^&#[xX]([0-9a-fA-F]+);?$/);
    if (hexMatch) {
      const cp = parseInt(hexMatch[1], 16);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }

    const decMatch = match.match(/^&#(\d+);?$/);
    if (decMatch) {
      const cp = parseInt(decMatch[1], 10);
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }

    const name = match.replace(/^&/, '').replace(/;$/, '').toLowerCase();
    return name in NAMED_ENTITIES ? NAMED_ENTITIES[name] : match;
  });
}

function isDangerousUrl(rawValue: string): boolean {
  const decoded = decodeHtmlEntities(rawValue);
  const stripped = decoded.replace(/[\u0000-\u001f\u007f\s]/g, '').toLowerCase();
  return (
    stripped.startsWith('javascript:') ||
    stripped.startsWith('vbscript:') ||
    stripped.startsWith('data:text/html')
  );
}

function sanitizeTag(tag: string): string {
  if (tag.startsWith('</')) {
    return tag;
  }

  let result = tag.replace(EVENT_HANDLER_RE, '');
  result = result.replace(
    HREF_SRC_ATTR_RE,
    (
      match: string,
      _attrName: string,
      dqValue: string | undefined,
      sqValue: string | undefined,
      btValue: string | undefined,
      uqValue: string | undefined,
      uqDqValue: string | undefined,
      uqSqValue: string | undefined,
      uqBtValue: string | undefined
    ) => {
      const rawValue =
        dqValue ?? sqValue ?? btValue ?? uqValue ?? uqDqValue ?? uqSqValue ?? uqBtValue ?? '';
      return isDangerousUrl(rawValue) ? '' : match;
    }
  );
  return result;
}

function isTagStart(html: string, index: number): boolean {
  let pos = index + 1;
  if (html[pos] === '/') {
    pos++;
  }
  if (pos >= html.length) {
    return false;
  }
  const code = html.charCodeAt(pos);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Linear O(N) quote-aware HTML tag scanner replacing regex-based tag matching
 * so quoted `>` characters and unbalanced quotes cannot backtrack or truncate tags.
 */
function sanitizeHtmlTags(html: string): string {
  const parts: string[] = [];
  const missingQuote: { '"': boolean; "'": boolean } = { '"': false, "'": false };
  let cursor = 0;
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      break;
    }

    if (!isTagStart(html, lt)) {
      i = lt + 1;
      continue;
    }

    let j = lt + 1;
    if (html[j] === '/') {
      j++;
    }
    j++;

    let tagEnd = -1;
    while (j < html.length) {
      const ch = html[j];
      if (ch === '"' || ch === "'") {
        if (!missingQuote[ch]) {
          const closeQuote = html.indexOf(ch, j + 1);
          if (closeQuote !== -1) {
            j = closeQuote + 1;
            continue;
          }
          missingQuote[ch] = true;
        }
        j++;
        continue;
      }
      if (ch === '>') {
        tagEnd = j;
        break;
      }
      j++;
    }

    if (tagEnd === -1) {
      break;
    }

    if (lt > cursor) {
      parts.push(html.slice(cursor, lt));
    }
    parts.push(sanitizeTag(html.slice(lt, tagEnd + 1)));
    cursor = tagEnd + 1;
    i = cursor;
  }

  if (cursor === 0) {
    return html;
  }
  if (cursor < html.length) {
    parts.push(html.slice(cursor));
  }
  return parts.join('');
}

function sanitizeHtml(html: string): string {
  let current = html || '';
  let previous: string;

  do {
    previous = current;

    for (const tagName of FULL_STRIP_TAGS) {
      const pairedRe = new RegExp(
        `<${tagName}\\b[^>]*>[\\s\\S]*?<\\/\\s*${tagName}\\s*>`,
        'gi'
      );
      current = current.replace(pairedRe, '');

      const unclosedEndRe = new RegExp(`<${tagName}\\b[^>]*[\\s\\S]*$`, 'i');
      current = current.replace(unclosedEndRe, '');

      const closingRe = new RegExp(`<\\/\\s*${tagName}\\s*>`, 'gi');
      current = current.replace(closingRe, '');
    }

    for (const tagName of VOID_STRIP_TAGS) {
      const openRe = new RegExp(`<${tagName}\\b[^>]*/?>`, 'gi');
      current = current.replace(openRe, '');

      const closeRe = new RegExp(`<\\/\\s*${tagName}\\s*>`, 'gi');
      current = current.replace(closeRe, '');
    }
  } while (current !== previous);

  return sanitizeHtmlTags(current);
}

/**
 * Sanitizes rendered HTML for safe rich-text clipboard pasting while keeping
 * semantic formatting and original Markdown plain-text fallback.
 */
export function buildRichTextPayload(
  renderedHtml: string,
  markdown: string
): RichTextPayload {
  return {
    html: sanitizeHtml(renderedHtml).trim(),
    text: markdown ?? '',
  };
}

/**
 * Copies rich HTML + plain text to clipboard via ClipboardItem, falling back
 * gracefully to plain text when rich clipboard writes are unsupported.
 */
export async function copyRichTextToClipboard(
  payload: RichTextPayload
): Promise<'rich' | 'plain'> {
  const canUseClipboardItem =
    typeof ClipboardItem !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function';

  if (canUseClipboardItem) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([payload.html], { type: 'text/html' }),
          'text/plain': new Blob([payload.text], { type: 'text/plain' }),
        }),
      ]);
      return 'rich';
    } catch {
      // Fall back to plain-text copy if rich ClipboardItem fails in the host webview.
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    await navigator.clipboard.writeText(payload.text);
    return 'plain';
  }

  throw new Error('Clipboard API is unavailable');
}
