export type TableAlignment = 'left' | 'center' | 'right' | 'none';

export interface ParsedGfmTable {
  rows: string[][];
  alignments: TableAlignment[];
}

const SEPARATOR_CELL_RE = /^:?-+:?$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;

/**
 * Splits a Markdown table row into trimmed cells on unescaped pipes outside
 * inline code spans. Returns null if the line contains no unescaped pipe or yields no cells.
 */
function splitTableRow(line: string): string[] | null {
  const cells: string[] = [];
  let current = '';
  let hasPipe = false;
  let i = 0;

  while (i < line.length) {
    if (line[i] === '\\' && i + 1 < line.length) {
      // Consume both characters so \| stays literal and \\| leaves the pipe unescaped.
      current += line[i] + line[i + 1];
      i += 2;
      continue;
    }

    if (line[i] === '`') {
      let tickLen = 0;
      const tickStart = i;
      while (i < line.length && line[i] === '`') {
        tickLen++;
        i++;
      }

      // Scan ahead for a matching closing backtick run (no backslash escapes inside code spans).
      let scan = i;
      let closeEnd = -1;
      while (scan < line.length) {
        if (line[scan] === '`') {
          let closeLen = 0;
          while (scan < line.length && line[scan] === '`') {
            closeLen++;
            scan++;
          }
          if (closeLen === tickLen) {
            closeEnd = scan;
            break;
          }
        } else {
          scan++;
        }
      }

      if (closeEnd !== -1) {
        current += line.slice(tickStart, closeEnd);
        i = closeEnd;
      } else {
        // Unclosed backtick run: treat as literal text so pipes after it still split.
        current += line.slice(tickStart, i);
      }
      continue;
    }

    if (line[i] === '|') {
      hasPipe = true;
      cells.push(current.trim());
      current = '';
      i++;
      continue;
    }

    current += line[i];
    i++;
  }

  if (!hasPipe) {
    return null;
  }

  cells.push(current.trim());

  if (cells.length > 0 && cells[0] === '') {
    cells.shift();
  }
  if (cells.length > 0 && cells[cells.length - 1] === '') {
    cells.pop();
  }

  return cells.length === 0 ? null : cells;
}

function isValidSeparatorLine(line: string): boolean {
  const cells = splitTableRow(line);
  if (!cells || cells.length === 0) {
    return false;
  }
  return cells.every((cell) => SEPARATOR_CELL_RE.test(cell));
}

function isTableBlockLine(line: string): boolean {
  if (line.trim().length === 0) return false;
  if (FENCE_RE.test(line)) return false;
  return splitTableRow(line) !== null;
}

function isInsideCodeFence(lines: string[], targetLineIndex: number): boolean {
  let openChar: '`' | '~' | null = null;
  let openLen = 0;

  for (let i = 0; i <= targetLineIndex; i++) {
    const match = lines[i].match(FENCE_RE);
    if (!match) continue;
    const marker = match[1];
    const info = match[2];
    const ch = marker[0] as '`' | '~';

    if (openChar === null) {
      if (ch === '`' && info.includes('`')) continue;
      openChar = ch;
      openLen = marker.length;
    } else if (ch === openChar && marker.length >= openLen && info.trim() === '') {
      openChar = null;
      openLen = 0;
    }
  }

  return openChar !== null;
}

/**
 * Finds the 0-based line range [start, end] of the GFM table at cursorLineIndex.
 */
export function findMarkdownTableRange(
  lines: string[],
  cursorLineIndex: number
): { start: number; end: number } | null {
  if (cursorLineIndex < 0 || cursorLineIndex >= lines.length) {
    return null;
  }
  if (!isTableBlockLine(lines[cursorLineIndex])) {
    return null;
  }
  if (isInsideCodeFence(lines, cursorLineIndex)) {
    return null;
  }

  let start = cursorLineIndex;
  while (start > 0 && isTableBlockLine(lines[start - 1])) {
    start--;
  }

  let end = cursorLineIndex;
  while (end + 1 < lines.length && isTableBlockLine(lines[end + 1])) {
    end++;
  }

  let separatorIdx = -1;
  for (let i = start + 1; i <= end; i++) {
    if (isValidSeparatorLine(lines[i])) {
      separatorIdx = i;
      break;
    }
  }

  if (separatorIdx === -1) {
    return null;
  }

  const adjustedStart = Math.max(start, separatorIdx - 1);
  if (cursorLineIndex < adjustedStart) {
    return null;
  }

  return { start: adjustedStart, end };
}

/**
 * Parses GFM table lines into header/body rows and per-column alignments.
 */
export function parseGfmTable(tableLines: string[]): ParsedGfmTable | null {
  if (!tableLines || tableLines.length < 2) {
    return null;
  }

  const headerCells = splitTableRow(tableLines[0]);
  const sepCells = splitTableRow(tableLines[1]);
  if (!headerCells || headerCells.length === 0 || !sepCells || sepCells.length === 0) {
    return null;
  }
  if (!sepCells.every((cell) => SEPARATOR_CELL_RE.test(cell))) {
    return null;
  }

  const rows: string[][] = [headerCells];
  for (let i = 2; i < tableLines.length; i++) {
    const trimmed = tableLines[i].trim();
    if (trimmed.length === 0 || FENCE_RE.test(tableLines[i])) {
      continue;
    }
    const cells = splitTableRow(tableLines[i]);
    if (cells && cells.length > 0) {
      rows.push(cells);
    }
  }

  const alignments: TableAlignment[] = sepCells.map((cell): TableAlignment => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (left) return 'left';
    if (right) return 'right';
    return 'none';
  });

  const maxCols = rows.reduce((max, row) => Math.max(max, row.length), alignments.length);
  while (alignments.length < maxCols) {
    alignments.push('none');
  }

  return { rows, alignments };
}

function getDisplayWidth(text: string): number {
  return Array.from(text).length;
}

function formatSeparatorCell(alignment: TableAlignment, width: number): string {
  switch (alignment) {
    case 'left':
      return ':' + '-'.repeat(Math.max(3, width - 1));
    case 'right':
      return '-'.repeat(Math.max(3, width - 1)) + ':';
    case 'center':
      return ':' + '-'.repeat(Math.max(3, width - 2)) + ':';
    default:
      return '-'.repeat(Math.max(3, width));
  }
}

/**
 * Formats GFM table lines with uniform column widths, alignment markers,
 * ragged-row padding, and preserved header indentation.
 */
export function formatGfmTable(tableLines: string[]): string[] | null {
  const parsed = parseGfmTable(tableLines);
  if (!parsed || parsed.rows.length === 0) {
    return null;
  }

  const { rows, alignments } = parsed;
  const colCount = Math.max(
    alignments.length,
    rows.reduce((max, row) => Math.max(max, row.length), 0)
  );
  if (colCount === 0) {
    return null;
  }

  const paddedRows = rows.map((row) => {
    const copy = row.slice();
    while (copy.length < colCount) {
      copy.push('');
    }
    return copy;
  });

  const colWidths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    const align = alignments[c] ?? 'none';
    const minWidth = align === 'center' ? 5 : align === 'left' || align === 'right' ? 4 : 3;
    let maxW = minWidth;
    for (const row of paddedRows) {
      const w = getDisplayWidth(row[c]);
      if (w > maxW) maxW = w;
    }
    colWidths.push(maxW);
  }

  const indentMatch = tableLines[0].match(/^([ \t]*)/);
  const indent = indentMatch ? indentMatch[1] : '';

  const formatRow = (cells: string[]): string => {
    const parts = cells.map((cell, idx) => {
      const pad = Math.max(0, colWidths[idx] - getDisplayWidth(cell));
      return ` ${cell}${' '.repeat(pad)} `;
    });
    return `${indent}|${parts.join('|')}|`;
  };

  const separatorParts = colWidths.map((w, idx) => ` ${formatSeparatorCell(alignments[idx] ?? 'none', w)} `);
  const separatorLine = `${indent}|${separatorParts.join('|')}|`;

  return [
    formatRow(paddedRows[0]),
    separatorLine,
    ...paddedRows.slice(1).map(formatRow),
  ];
}
