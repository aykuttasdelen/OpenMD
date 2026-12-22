export interface SmartEnterResult {
  insertText: string;
  replaceFromCol?: number;
  replaceToCol?: number;
  cursorOffset: number;
}

export interface ListIndentResult {
  fromCol: number;
  toCol: number;
  insertText: string;
}

const BLOCKQUOTE_PREFIX_RE = /^((?:\s*>\s?)+)/;
const TASK_MARKER_RE = /^(\s*)([-*+])\s+\[[ xX]\](?:\s+|$)/;
const UNORDERED_MARKER_RE = /^(\s*)([-*+])\s+/;
const ORDERED_MARKER_RE = /^(\s*)(\d+)([.)])\s+(?:\[[ xX]\](?:\s+|$))?/;
const LIST_LINE_RE = /^([ \t]*)(?:[-*+]|\d+[.)])(?:\s+|$)/;

/**
 * Computes smart Enter continuation or empty-item exit for Markdown lists and tasks.
 * Returns null when cursor is inside/before the marker prefix or on non-list lines.
 */
export function computeSmartEnter(
  lineText: string,
  cursorCol: number
): SmartEnterResult | null {
  if (cursorCol < 0 || cursorCol > lineText.length) {
    return null;
  }

  const bqMatch = lineText.match(BLOCKQUOTE_PREFIX_RE);
  const bqPrefix = bqMatch ? bqMatch[1] : '';
  const afterBq = lineText.slice(bqPrefix.length);

  if (cursorCol < bqPrefix.length) {
    return null;
  }

  let matchedLen = 0;
  let nextMarker = '';

  const taskMatch = afterBq.match(TASK_MARKER_RE);
  if (taskMatch) {
    matchedLen = taskMatch[0].length;
    nextMarker = `${taskMatch[1]}${taskMatch[2]} [ ] `;
  } else {
    const olMatch = afterBq.match(ORDERED_MARKER_RE);
    if (olMatch) {
      matchedLen = olMatch[0].length;
      const nextNum = parseInt(olMatch[2], 10) + 1;
      const isTask = /\[\s*[xX ]\s*\]/.test(olMatch[0]);
      nextMarker = isTask
        ? `${olMatch[1]}${nextNum}${olMatch[3]} [ ] `
        : `${olMatch[1]}${nextNum}${olMatch[3]} `;
    } else {
      const ulMatch = afterBq.match(UNORDERED_MARKER_RE);
      if (ulMatch) {
        matchedLen = ulMatch[0].length;
        nextMarker = `${ulMatch[1]}${ulMatch[2]} `;
      }
    }
  }

  if (matchedLen === 0) {
    return null;
  }

  const prefixEndCol = bqPrefix.length + matchedLen;
  if (cursorCol < prefixEndCol) {
    return null;
  }

  const contentAfterPrefix = lineText.slice(prefixEndCol);
  if (contentAfterPrefix.trim().length === 0) {
    return {
      insertText: '',
      replaceFromCol: bqPrefix.length,
      replaceToCol: lineText.length,
      cursorOffset: 0,
    };
  }

  const insertText = `\n${bqPrefix}${nextMarker}`;
  return {
    insertText,
    cursorOffset: insertText.length,
  };
}

/**
 * Computes Tab / Shift-Tab indentation edits for Markdown list/task lines.
 * Returns null on non-list lines; clamps outdent cleanly at column 0 (after blockquote prefix).
 */
export function computeListIndent(
  lineText: string,
  direction: 'indent' | 'outdent',
  tabSize = 2
): ListIndentResult | null {
  const bqMatch = lineText.match(BLOCKQUOTE_PREFIX_RE);
  const bqPrefix = bqMatch ? bqMatch[1] : '';
  const bqEnd = bqPrefix.length;
  const afterBq = lineText.slice(bqEnd);

  const listMatch = afterBq.match(LIST_LINE_RE);
  if (!listMatch) {
    return null;
  }

  if (direction === 'indent') {
    return {
      fromCol: bqEnd,
      toCol: bqEnd,
      insertText: ' '.repeat(tabSize),
    };
  }

  const leadingWs = listMatch[1];
  if (leadingWs.startsWith('\t')) {
    return {
      fromCol: bqEnd,
      toCol: bqEnd + 1,
      insertText: '',
    };
  }

  let spaceCount = 0;
  while (spaceCount < leadingWs.length && leadingWs[spaceCount] === ' ') {
    spaceCount++;
  }
  const removeCount = Math.min(tabSize, spaceCount);

  return {
    fromCol: bqEnd,
    toCol: bqEnd + removeCount,
    insertText: '',
  };
}
