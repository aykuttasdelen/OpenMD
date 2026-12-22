import { parseFrontmatter } from './frontmatterUtils.ts';
import { getExternalLinkHref, parseRelativeMarkdownLink } from './markdownUtils.ts';

export type LivePreviewDecoKind = 'mark' | 'replace';

export interface LivePreviewDecoration {
  lineNumber: number;
  from: number;
  to: number;
  kind: LivePreviewDecoKind;
  className: string;
  href?: string;
  checked?: boolean;
}

export interface LivePreviewOptions {
  activeFilePath?: string;
  startLine?: number;
  endLine?: number;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const THEMATIC_BREAK_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const FRONTMATTER_DELIM_RE = /^---[ \t]*$/;
const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}]/u;
const WHITESPACE_RE = /\s/;

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

function isWhitespace(ch: string | undefined): boolean {
  return ch !== undefined && WHITESPACE_RE.test(ch);
}

/**
 * Returns the 1-based closing line number of a valid leading YAML frontmatter block,
 * or 0 if line 1 does not start a valid frontmatter block.
 */
function getFrontmatterEndLine(lines: string[]): number {
  if (lines.length < 2 || !FRONTMATTER_DELIM_RE.test(stripCr(lines[0]))) {
    return 0;
  }
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (FRONTMATTER_DELIM_RE.test(stripCr(lines[i]))) {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) return 0;
  const candidate = lines.slice(0, closeIdx + 1).map(stripCr).join('\n');
  return parseFrontmatter(candidate) ? closeIdx + 1 : 0;
}

interface LineParseMemo {
  nextSameBacktickRun: Map<number, number>;
  noCodeSpanFrom: Map<string, number>;
  bracketMatch: Map<number, number>;
  parenMatch: Map<number, number>;
  noCloseFrom: Map<string, number>;
}

function createLineParseMemo(line: string): LineParseMemo {
  const len = line.length;
  const nextSameBacktickRun = new Map<number, number>();
  const lastBacktickStartByLen = new Map<number, number>();

  // Pass 1: link each maximal backtick run to the next run of equal length (O(N)).
  // Backslashes are literal inside code spans, so we scan raw backtick runs here.
  let i = 0;
  while (i < len) {
    if (line[i] === '`') {
      const runStart = i;
      let runEnd = i + 1;
      while (runEnd < len && line[runEnd] === '`') runEnd++;
      const tickLen = runEnd - runStart;
      const prevStart = lastBacktickStartByLen.get(tickLen);
      if (prevStart !== undefined) {
        nextSameBacktickRun.set(prevStart, runStart);
      }
      lastBacktickStartByLen.set(tickLen, runStart);
      i = runEnd;
      continue;
    }
    i++;
  }

  // Pass 2: precompute matching () and [] pairs in O(N) via stacks.
  const parenMatch = new Map<number, number>();
  const parenStack: number[] = [];
  i = 0;
  while (i < len) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      parenStack.push(i);
    } else if (ch === ')') {
      const open = parenStack.pop();
      if (open !== undefined) {
        parenMatch.set(open, i);
      }
    }
    i++;
  }

  const bracketMatch = new Map<number, number>();
  const bracketStack: number[] = [];
  const noCodeSpanFrom = new Map<string, number>();
  const memo: LineParseMemo = {
    nextSameBacktickRun,
    noCodeSpanFrom,
    bracketMatch,
    parenMatch,
    noCloseFrom: new Map(),
  };

  i = 0;
  while (i < len) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < len) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let runEnd = i + 1;
      while (runEnd < len && line[runEnd] === '`') runEnd++;
      const closeCode = findCodeSpanClose(line, runEnd, runEnd - i, len, memo);
      i = closeCode !== -1 ? closeCode + (runEnd - i) : runEnd;
      continue;
    }
    if (ch === '[') {
      bracketStack.push(i);
    } else if (ch === ']') {
      const open = bracketStack.pop();
      if (open !== undefined) {
        bracketMatch.set(open, i);
      }
    }
    i++;
  }

  return memo;
}

function findCodeSpanClose(
  line: string,
  openEnd: number,
  tickLen: number,
  end: number,
  memo: LineParseMemo
): number {
  const openStart = openEnd - tickLen;
  if (openStart === 0 || line[openStart - 1] !== '`') {
    const closeStart = memo.nextSameBacktickRun.get(openStart);
    return closeStart !== undefined && closeStart + tickLen <= end ? closeStart : -1;
  }

  const key = `${tickLen}:${end}`;
  const failedFrom = memo.noCodeSpanFrom.get(key);
  if (failedFrom !== undefined && openEnd >= failedFrom) {
    return -1;
  }

  let j = openEnd;
  while (j < end) {
    if (line[j] === '`') {
      let runEnd = j + 1;
      while (runEnd < end && line[runEnd] === '`') runEnd++;
      if (runEnd - j === tickLen && j > openEnd) {
        return j;
      }
      j = runEnd;
      continue;
    }
    j++;
  }

  memo.noCodeSpanFrom.set(key, failedFrom !== undefined ? Math.min(failedFrom, openEnd) : openEnd);
  return -1;
}

function findBracketClose(
  _line: string,
  openBracket: number,
  end: number,
  memo: LineParseMemo
): number {
  const close = memo.bracketMatch.get(openBracket);
  return close !== undefined && close < end ? close : -1;
}

function findParenClose(
  _line: string,
  openParen: number,
  end: number,
  memo: LineParseMemo
): number {
  const close = memo.parenMatch.get(openParen);
  return close !== undefined && close < end ? close : -1;
}

function extractLinkUrl(rawDest: string): string {
  const trimmed = rawDest.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('<')) {
    const gt = trimmed.indexOf('>');
    return gt > 1 ? trimmed.slice(1, gt).trim() : '';
  }
  const match = trimmed.match(/^(\S+)/);
  return match ? match[1] : '';
}

function resolveSafeLinkHref(url: string, activeFilePath?: string): string | undefined {
  if (!url) return undefined;
  const externalHref = getExternalLinkHref(url);
  if (externalHref) return externalHref;
  if (parseRelativeMarkdownLink(url, activeFilePath)) {
    return url;
  }
  return undefined;
}

function matchLinkAt(
  line: string,
  openBracket: number,
  end: number,
  memo: LineParseMemo
): { closeBracket: number; urlOpen: number; urlClose: number } | null {
  const closeBracket = findBracketClose(line, openBracket, end, memo);
  if (closeBracket === -1 || closeBracket + 1 >= end || line[closeBracket + 1] !== '(') {
    return null;
  }
  const urlOpen = closeBracket + 1;
  const urlClose = findParenClose(line, urlOpen, end, memo);
  if (urlClose === -1) return null;
  return { closeBracket, urlOpen, urlClose };
}

function findClosingDelimiter(
  line: string,
  contentStart: number,
  end: number,
  delim: '***' | '**' | '__' | '~~' | '*' | '_',
  memo: LineParseMemo
): number {
  const noCloseKey = `${delim}:${end}`;
  const failedFrom = memo.noCloseFrom.get(noCloseKey);
  if (failedFrom !== undefined && contentStart >= failedFrom) {
    return -1;
  }

  const ch = delim[0];
  const delimLen = delim.length;
  const checkWordBoundary = ch === '_';
  let j = contentStart;
  let skippedDoubleBracket = false;

  while (j <= end - delimLen) {
    const curr = line[j];
    if (curr === '\\' && j + 1 < end) {
      j += 2;
      continue;
    }
    if (curr === '`') {
      let runEnd = j + 1;
      while (runEnd < end && line[runEnd] === '`') runEnd++;
      const closeCode = findCodeSpanClose(line, runEnd, runEnd - j, end, memo);
      j = closeCode !== -1 ? closeCode + (runEnd - j) : runEnd;
      continue;
    }
    if (curr === '!' && j + 1 < end && line[j + 1] === '[') {
      const img = matchLinkAt(line, j + 1, end, memo);
      if (img) {
        j = img.urlClose + 1;
        continue;
      }
    }
    if (curr === '[') {
      const link = matchLinkAt(line, j, end, memo);
      if (link) {
        if (j + 1 < end && line[j + 1] === '[') {
          skippedDoubleBracket = true;
        }
        j = link.urlClose + 1;
        continue;
      }
    }

    if (curr === ch) {
      let runEnd = j + 1;
      while (runEnd < end && line[runEnd] === ch) runEnd++;
      const runLen = runEnd - j;

      if (delimLen === 1) {
        if (runLen === 1 && j > contentStart && !isWhitespace(line[j - 1])) {
          const nextChar = j + 1 < end ? line[j + 1] : undefined;
          if (!checkWordBoundary || !isWordChar(nextChar)) {
            return j;
          }
        }
      } else if (delim === '***') {
        if (runLen === 3 && j > contentStart && !isWhitespace(line[j - 1])) {
          return j;
        }
      } else if (runLen === 3 && j > contentStart && !isWhitespace(line[j - 1]) && (ch === '*' || ch === '_')) {
        const nextChar = j + 3 < end ? line[j + 3] : undefined;
        if (!checkWordBoundary || !isWordChar(nextChar)) {
          return j + 1;
        }
      } else if (runLen >= delimLen && j > contentStart && !isWhitespace(line[j - 1])) {
        const nextChar = j + delimLen < end ? line[j + delimLen] : undefined;
        if (!checkWordBoundary || !isWordChar(nextChar)) {
          return j;
        }
      }
      j = runEnd;
      continue;
    }

    j++;
  }

  if (!skippedDoubleBracket) {
    memo.noCloseFrom.set(
      noCloseKey,
      failedFrom !== undefined ? Math.min(failedFrom, contentStart) : contentStart
    );
  }
  return -1;
}

function parseInlineRange(
  line: string,
  lineNumber: number,
  start: number,
  end: number,
  activeFilePath: string | undefined,
  memo: LineParseMemo,
  out: LivePreviewDecoration[]
): void {
  let i = start;

  while (i < end) {
    const ch = line[i];

    // Escaped characters (\*, \_, \`, \[, \~)
    if (ch === '\\' && i + 1 < end) {
      i += 2;
      continue;
    }

    // Inline code spans (`...`, ``...``) — no nested parsing inside
    if (ch === '`') {
      let runEnd = i + 1;
      while (runEnd < end && line[runEnd] === '`') runEnd++;
      const tickLen = runEnd - i;
      const closeStart = findCodeSpanClose(line, runEnd, tickLen, end, memo);
      if (closeStart !== -1) {
        out.push(
          { lineNumber, from: i, to: runEnd, kind: 'replace', className: 'cm-lp-hidden' },
          { lineNumber, from: runEnd, to: closeStart, kind: 'mark', className: 'cm-lp-code' },
          {
            lineNumber,
            from: closeStart,
            to: closeStart + tickLen,
            kind: 'replace',
            className: 'cm-lp-hidden',
          }
        );
        i = closeStart + tickLen;
        continue;
      }
      i = runEnd;
      continue;
    }

    // Ignore image syntax ![alt](url) completely
    if (ch === '!' && i + 1 < end && line[i + 1] === '[') {
      const img = matchLinkAt(line, i + 1, end, memo);
      if (img) {
        i = img.urlClose + 1;
        continue;
      }
      i += 2;
      continue;
    }

    // Links [label](url) (do not parse [[wikilink]])
    if (ch === '[') {
      if (i + 1 < end && line[i + 1] === '[') {
        i += 2;
        continue;
      }
      const link = matchLinkAt(line, i, end, memo);
      if (link && link.closeBracket > i + 1) {
        const rawUrl = line.slice(link.urlOpen + 1, link.urlClose);
        const href = resolveSafeLinkHref(extractLinkUrl(rawUrl), activeFilePath);
        const markDeco: LivePreviewDecoration = {
          lineNumber,
          from: i + 1,
          to: link.closeBracket,
          kind: 'mark',
          className: 'cm-lp-link',
        };
        if (href !== undefined) {
          markDeco.href = href;
        }
        out.push(
          { lineNumber, from: i, to: i + 1, kind: 'replace', className: 'cm-lp-hidden' },
          markDeco
        );
        parseInlineRange(line, lineNumber, i + 1, link.closeBracket, activeFilePath, memo, out);
        out.push({
          lineNumber,
          from: link.closeBracket,
          to: link.urlClose + 1,
          kind: 'replace',
          className: 'cm-lp-hidden',
        });
        i = link.urlClose + 1;
        continue;
      }
      i++;
      continue;
    }

    // ***bold italic***, **bold**, __bold__, ~~strike~~, *italic*, _italic_
    if (ch === '*' || ch === '_' || ch === '~') {
      let runEnd = i + 1;
      while (runEnd < end && line[runEnd] === ch) runEnd++;
      const runLen = runEnd - i;
      const prevChar = i > start ? line[i - 1] : undefined;

      // ***bold italic***
      if (ch === '*' && runLen === 3 && runEnd < end && !isWhitespace(line[runEnd])) {
        const closeStart = findClosingDelimiter(line, runEnd, end, '***', memo);
        if (closeStart !== -1) {
          out.push(
            { lineNumber, from: i, to: runEnd, kind: 'replace', className: 'cm-lp-hidden' },
            { lineNumber, from: runEnd, to: closeStart, kind: 'mark', className: 'cm-lp-strong' },
            { lineNumber, from: runEnd, to: closeStart, kind: 'mark', className: 'cm-lp-em' }
          );
          parseInlineRange(line, lineNumber, runEnd, closeStart, activeFilePath, memo, out);
          out.push({
            lineNumber,
            from: closeStart,
            to: closeStart + 3,
            kind: 'replace',
            className: 'cm-lp-hidden',
          });
          i = closeStart + 3;
          continue;
        }
      }

      // **bold**, __bold__, ~~strike~~
      if (runLen >= 2) {
        const delim = (ch + ch) as '**' | '__' | '~~';
        const canOpen =
          i + 2 < end &&
          !isWhitespace(line[i + 2]) &&
          (ch !== '_' || !isWordChar(prevChar));
        if (canOpen) {
          const closeStart = findClosingDelimiter(line, i + 2, end, delim, memo);
          if (closeStart !== -1) {
            const className = ch === '~' ? 'cm-lp-strike' : 'cm-lp-strong';
            out.push(
              { lineNumber, from: i, to: i + 2, kind: 'replace', className: 'cm-lp-hidden' },
              { lineNumber, from: i + 2, to: closeStart, kind: 'mark', className }
            );
            parseInlineRange(line, lineNumber, i + 2, closeStart, activeFilePath, memo, out);
            out.push({
              lineNumber,
              from: closeStart,
              to: closeStart + 2,
              kind: 'replace',
              className: 'cm-lp-hidden',
            });
            i = closeStart + 2;
            continue;
          }
        }
        i = runEnd;
        continue;
      }

      // *italic*, _italic_
      if (ch !== '~') {
        const canOpen =
          i + 1 < end &&
          !isWhitespace(line[i + 1]) &&
          (ch !== '_' || !isWordChar(prevChar));
        if (canOpen) {
          const closeStart = findClosingDelimiter(line, i + 1, end, ch, memo);
          if (closeStart !== -1) {
            out.push(
              { lineNumber, from: i, to: i + 1, kind: 'replace', className: 'cm-lp-hidden' },
              { lineNumber, from: i + 1, to: closeStart, kind: 'mark', className: 'cm-lp-em' }
            );
            parseInlineRange(line, lineNumber, i + 1, closeStart, activeFilePath, memo, out);
            out.push({
              lineNumber,
              from: closeStart,
              to: closeStart + 1,
              kind: 'replace',
              className: 'cm-lp-hidden',
            });
            i = closeStart + 1;
            continue;
          }
        }
      }

      i = runEnd;
      continue;
    }

    i++;
  }
}

function parseLineRangeContent(
  line: string,
  lineNumber: number,
  start: number,
  end: number,
  activeFilePath: string | undefined,
  memo: LineParseMemo,
  out: LivePreviewDecoration[]
): void {
  if (start >= end) return;
  const slice = line.slice(start, end);
  if (!slice.trim() || THEMATIC_BREAK_RE.test(slice)) return;

  // ATX heading: # .. ######
  const headingMatch = slice.match(/^( {0,3})(#{1,6})([ \t]+)(.*)$/);
  if (headingMatch && headingMatch[4].length > 0) {
    const level = headingMatch[2].length;
    const prefixLen = headingMatch[1].length + level + headingMatch[3].length;
    const contentStart = start + prefixLen;
    out.push(
      { lineNumber, from: start, to: contentStart, kind: 'replace', className: 'cm-lp-hidden' },
      {
        lineNumber,
        from: contentStart,
        to: end,
        kind: 'mark',
        className: `cm-lp-heading cm-lp-h${level}`,
      }
    );
    parseInlineRange(line, lineNumber, contentStart, end, activeFilePath, memo, out);
    return;
  }

  // Task checkbox: - [ ] / * [x] / + [X]
  const taskMatch = slice.match(/^([ \t]*[-*+][ \t]+)(\[([ xX])\])(.*)$/);
  if (taskMatch && (taskMatch[4] === '' || /^[ \t]/.test(taskMatch[4]))) {
    const boxStart = start + taskMatch[1].length;
    const boxEnd = boxStart + 3;
    const checked = taskMatch[3] === 'x' || taskMatch[3] === 'X';
    out.push({
      lineNumber,
      from: boxStart,
      to: boxEnd,
      kind: 'replace',
      className: 'cm-lp-checkbox',
      checked,
    });
    const trailingSpaces = taskMatch[4].match(/^[ \t]+/)?.[0].length ?? 0;
    const textStart = boxEnd + trailingSpaces;
    if (textStart < end) {
      parseInlineRange(line, lineNumber, textStart, end, activeFilePath, memo, out);
    }
    return;
  }

  parseInlineRange(line, lineNumber, start, end, activeFilePath, memo, out);
}

function parseProseLine(
  line: string,
  lineNumber: number,
  activeFilePath: string | undefined,
  out: LivePreviewDecoration[]
): void {
  if (!line.trim()) return;
  const memo = createLineParseMemo(line);

  // Blockquote prefix (> )
  const quoteMatch = line.match(/^( {0,3})((?:>[ \t]?)+)(.*)$/);
  if (quoteMatch) {
    const markerStart = quoteMatch[1].length;
    const contentStart = markerStart + quoteMatch[2].length;
    out.push({
      lineNumber,
      from: markerStart,
      to: contentStart,
      kind: 'mark',
      className: 'cm-lp-quote-marker',
    });
    if (contentStart < line.length) {
      out.push({
        lineNumber,
        from: contentStart,
        to: line.length,
        kind: 'mark',
        className: 'cm-lp-blockquote',
      });
      parseLineRangeContent(line, lineNumber, contentStart, line.length, activeFilePath, memo, out);
    }
    return;
  }

  parseLineRangeContent(line, lineNumber, 0, line.length, activeFilePath, memo, out);
}

/**
 * Computes pure CodeMirror-agnostic Live Preview decorations for the given document lines.
 * Scans upstream block state (frontmatter, fenced code blocks, display math) up to `endLine`,
 * skips active cursor/selection lines and returns `[]` during IME composition.
 */
export function computeLivePreviewDecorations(
  lines: string[],
  activeLines: ReadonlySet<number>,
  isComposing: boolean,
  options?: LivePreviewOptions
): LivePreviewDecoration[] {
  if (isComposing || lines.length === 0) return [];

  const minLine = Math.max(1, options?.startLine ?? 1);
  const maxLine = Math.min(lines.length, options?.endLine ?? lines.length);
  if (minLine > maxLine) return [];

  const fmEndLine = getFrontmatterEndLine(lines);
  if (fmEndLine >= maxLine) return [];

  const activeFilePath = options?.activeFilePath;
  const out: LivePreviewDecoration[] = [];

  let inCodeBlock = false;
  let activeFenceChar = '';
  let activeFenceLen = 0;
  let inMathBlock = false;

  for (let idx = fmEndLine; idx < maxLine; idx++) {
    const lineNumber = idx + 1;
    const line = stripCr(lines[idx]);
    const trimmed = line.trim();

    if (inCodeBlock) {
      const closeFence = line.match(FENCE_RE);
      if (
        closeFence &&
        closeFence[1][0] === activeFenceChar &&
        closeFence[1].length >= activeFenceLen &&
        closeFence[2].trim() === ''
      ) {
        inCodeBlock = false;
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      continue;
    }

    if (inMathBlock) {
      if (trimmed === '$$' || trimmed.endsWith('$$')) {
        inMathBlock = false;
      }
      continue;
    }

    const openFence = line.match(FENCE_RE);
    if (openFence) {
      const fence = openFence[1];
      const fenceChar = fence[0];
      if (fenceChar === '`' && openFence[2].includes('`')) {
        // CommonMark: backtick fence info string cannot contain backticks (single-line snippet)
        continue;
      }
      inCodeBlock = true;
      activeFenceChar = fenceChar;
      activeFenceLen = fence.length;
      continue;
    }

    if (trimmed.startsWith('$$')) {
      if (!trimmed.slice(2).includes('$$')) {
        inMathBlock = true;
      }
      continue;
    }

    if (lineNumber < minLine || activeLines.has(lineNumber)) {
      continue;
    }

    parseProseLine(line, lineNumber, activeFilePath, out);
  }

  out.sort(
    (a, b) =>
      a.lineNumber - b.lineNumber ||
      a.from - b.from ||
      a.to - b.to ||
      (a.kind === 'replace' ? 0 : 1) - (b.kind === 'replace' ? 0 : 1)
  );

  return out;
}
