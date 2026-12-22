import { createSlugger } from './markdownUtils.ts';

export interface MarkdownBlock {
  key: string;
  startLine: number;
  endLine: number;
  markdown: string;
  headingSlugs: string[];
}

export interface SplitBlocksResult {
  blocks: MarkdownBlock[];
  sharedDefs: string;
}

interface CollectedDef {
  kind: 'ref' | 'footnote';
  label: string;
  raw: string;
}

interface RawBlock {
  rawMarkdown: string;
  startLine: number;
  endLine: number;
  headingSlugs: string[];
  isProse: boolean;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX_HEADING_RE = /^ {0,3}(#{1,6})(?:\s+(.*)|)$/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(=+|-+)\s*$/;
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}>/;
const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const ANY_INDENTED_LIST_ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const INDENTED_CONT_RE = /^(?: {2,}|\t)\S/;
const TABLE_SEP_RE = /^ {0,3}\|?(?:\s*:?-{1,}:?\s*\|)+\s*(?::?-{1,}:?\s*\|?)?\s*$/;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]]+)\]:(.*)$/;
const REF_DEF_RE = /^ {0,3}\[([^\]]+)\]:\s+(\S.*)$/;
const REF_TITLE_LINE_RE = /^\s*(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/;

const IMPORT_START_RE = /^import(?:\s+|\{|\*|['"])/;
const EXPORT_START_RE =
  /^export(?:\s+(?:default|const|let|var|function|async\s+function|class|type|interface|enum)\b|\s*[\{*])/;
const PASCAL_OPEN_RE = /^ {0,3}<([A-Z][A-Za-z0-9_.]*)(?=[\s/>]|$)/;

const MAX_MULTILINE_STMT_LINES = 16;
const MAX_MULTILINE_TAG_LINES = 32;

const INLINE_IMAGE_RE = /!\[([^\]]*)\]\([^)]*\)/g;
const INLINE_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const INLINE_REF_LINK_RE = /\[([^\]]+)\]\[[^\]]*\]/g;
const INLINE_CODE_RE = /`+([^`]+)`+/g;
const INLINE_EMPHASIS_RE = /(\*\*|__|~~)(.*?)\1/g;
const INLINE_SINGLE_STAR_RE = /\*([^*]+)\*/g;
const INLINE_HTML_TAG_RE = /<\/?[A-Za-z][^>]*>/g;

const FOOTNOTE_USE_RE = /\[\^([^\]]+)\]/g;
const REF_USE_RE = /!?\[([^\[\]\n]+)\](?:\[([^\[\]\n]*)\])?(?!\()/g;

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function stripInlineMarkdownForSlug(text: string): string {
  return text
    .replace(INLINE_IMAGE_RE, '$1')
    .replace(INLINE_LINK_RE, '$1')
    .replace(INLINE_REF_LINK_RE, '$1')
    .replace(INLINE_CODE_RE, '$1')
    .replace(INLINE_EMPHASIS_RE, '$2')
    .replace(INLINE_SINGLE_STAR_RE, '$1')
    .replace(INLINE_HTML_TAG_RE, '')
    .trim();
}

function hashBlockKey(raw: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 = ((h2 << 5) + h2) ^ c;
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function updateDelimDepth(
  line: string,
  state: { brace: number; paren: number; bracket: number }
): void {
  let quote: '"' | "'" | '`' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && i + 1 < line.length) {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') {
      break;
    }
    if (ch === '{') state.brace++;
    else if (ch === '}') state.brace = Math.max(0, state.brace - 1);
    else if (ch === '(') state.paren++;
    else if (ch === ')') state.paren = Math.max(0, state.paren - 1);
    else if (ch === '[') state.bracket++;
    else if (ch === ']') state.bracket = Math.max(0, state.bracket - 1);
  }
}

function isImportComplete(chunk: string): boolean {
  const trimmed = chunk.trim();
  if (/^import\s+['"][^'"]+['"]\s*;?$/.test(trimmed)) {
    return true;
  }
  const depth = { brace: 0, paren: 0, bracket: 0 };
  updateDelimDepth(trimmed, depth);
  if (depth.brace > 0 || depth.paren > 0 || depth.bracket > 0) {
    return false;
  }
  if (/\bfrom\s+['"][^'"]+['"]\s*;?$/.test(trimmed)) {
    return true;
  }
  return trimmed.endsWith(';');
}

function isExportComplete(chunk: string): boolean {
  const depth = { brace: 0, paren: 0, bracket: 0 };
  updateDelimDepth(chunk, depth);
  return depth.brace === 0 && depth.paren === 0 && depth.bracket === 0;
}

function tryConsumeMultilineStatement(
  lines: string[],
  startIdx: number,
  firstTrimmed: string,
  isCompleteFn: (chunk: string) => boolean
): number {
  const stmtLines = [firstTrimmed];
  const depth = { brace: 0, paren: 0, bracket: 0 };
  updateDelimDepth(firstTrimmed, depth);

  let endIdx = startIdx;
  while (!isCompleteFn(stmtLines.join('\n'))) {
    if (stmtLines.length >= MAX_MULTILINE_STMT_LINES || endIdx + 1 >= lines.length) {
      return -1;
    }
    const nextTrimmed = stripCr(lines[endIdx + 1]).trim();
    if (FENCE_RE.test(nextTrimmed)) {
      return -1;
    }
    const balanced = depth.brace === 0 && depth.paren === 0 && depth.bracket === 0;
    if (nextTrimmed === '' && balanced) {
      return -1;
    }
    endIdx++;
    stmtLines.push(nextTrimmed);
    updateDelimDepth(nextTrimmed, depth);
  }

  return endIdx;
}

interface TagScanState {
  quote: '"' | "'" | null;
  braceDepth: number;
  inBraceQuote: '"' | "'" | '`' | null;
  escaped: boolean;
}

function scanTagSlice(text: string, startIdx: number, state: TagScanState): number {
  let i = startIdx;
  while (i < text.length) {
    const ch = text[i];
    if (state.quote) {
      if (state.escaped) {
        state.escaped = false;
      } else if (ch === '\\') {
        state.escaped = true;
      } else if (ch === state.quote) {
        state.quote = null;
      }
      i++;
      continue;
    }
    if (state.braceDepth > 0) {
      if (state.inBraceQuote) {
        if (state.escaped) {
          state.escaped = false;
        } else if (ch === '\\') {
          state.escaped = true;
        } else if (ch === state.inBraceQuote) {
          state.inBraceQuote = null;
        }
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        state.inBraceQuote = ch;
        i++;
        continue;
      }
      if (ch === '{') state.braceDepth++;
      else if (ch === '}') state.braceDepth--;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      state.quote = ch;
      i++;
      continue;
    }
    if (ch === '{') {
      state.braceDepth++;
      i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '>') {
      return i + 2;
    }
    if (ch === '>') {
      return i + 1;
    }
    i++;
  }
  return -1;
}

function tryConsumeMultilineJsxTag(lines: string[], startIdx: number, firstLine: string): number {
  const openMatch = firstLine.match(PASCAL_OPEN_RE);
  if (!openMatch) return -1;

  const leadingLen = firstLine.indexOf('<');
  const tagState: TagScanState = {
    quote: null,
    braceDepth: 0,
    inBraceQuote: null,
    escaped: false,
  };
  const inlineEnd = scanTagSlice(firstLine, leadingLen + 1 + openMatch[1].length, tagState);
  if (inlineEnd !== -1) {
    return startIdx;
  }

  let j = startIdx + 1;
  while (j < lines.length && j - startIdx < MAX_MULTILINE_TAG_LINES) {
    const nextLine = stripCr(lines[j]);
    const nextTrimmed = nextLine.trim();
    if (FENCE_RE.test(nextTrimmed)) {
      return -1;
    }
    if (
      nextTrimmed === '' &&
      tagState.braceDepth === 0 &&
      tagState.quote === null &&
      tagState.inBraceQuote === null
    ) {
      return -1;
    }
    if (scanTagSlice(nextLine, 0, tagState) !== -1) {
      return j;
    }
    j++;
  }
  return -1;
}

function isTableStart(lines: string[], idx: number, line: string): boolean {
  if (!line.includes('|') || idx + 1 >= lines.length) return false;
  const nextLine = stripCr(lines[idx + 1]);
  return nextLine.includes('|') && TABLE_SEP_RE.test(nextLine);
}

function isBlockInterrupt(lines: string[], idx: number, line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '') return true;
  if (FENCE_RE.test(line)) return true;
  if (trimmed.startsWith('$$')) return true;
  if (ATX_HEADING_RE.test(line)) return true;
  if (THEMATIC_BREAK_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (LIST_ITEM_RE.test(line)) return true;
  if (FOOTNOTE_DEF_RE.test(line)) return true;
  if (isTableStart(lines, idx, line)) return true;
  return false;
}

function matchClosingFence(line: string, fenceChar: string, fenceLen: number): boolean {
  const match = line.match(FENCE_RE);
  if (!match) return false;
  return (
    match[1][0] === fenceChar &&
    match[1].length >= fenceLen &&
    match[2].trim() === ''
  );
}

function appendMatchedDefs(
  rawMarkdown: string,
  definitions: CollectedDef[],
  refIndexMap: Map<string, number>,
  footnoteIndexMap: Map<string, number>
): string {
  const matchedIndices = new Set<number>();

  if (footnoteIndexMap.size > 0) {
    FOOTNOTE_USE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FOOTNOTE_USE_RE.exec(rawMarkdown)) !== null) {
      const idx = footnoteIndexMap.get(normalizeLabel(m[1]));
      if (idx !== undefined) {
        matchedIndices.add(idx);
      }
    }
  }

  if (refIndexMap.size > 0) {
    REF_USE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REF_USE_RE.exec(rawMarkdown)) !== null) {
      const first = m[1];
      if (first.startsWith('^')) continue;
      const second = m[2];
      const candidate = second && second.length > 0 ? second : first;
      const idx = refIndexMap.get(normalizeLabel(candidate));
      if (idx !== undefined) {
        matchedIndices.add(idx);
      }
    }
  }

  if (matchedIndices.size === 0) {
    return rawMarkdown;
  }

  const ordered = Array.from(matchedIndices).sort((a, b) => a - b);
  const appended = ordered.map((idx) => definitions[idx].raw).join('\n\n');
  return `${rawMarkdown}\n\n${appended}`;
}

/**
 * Splits Markdown/MDX body content (excluding frontmatter) into self-contained blocks
 * in a single O(N) pass, preserving 1-based editor line numbers, document-order heading slugs,
 * and selective reference-link / footnote definitions.
 */
export function splitMarkdownBlocks(content: string, lineOffset = 0): SplitBlocksResult {
  if (!content || !content.trim()) {
    return { blocks: [], sharedDefs: '' };
  }

  const lines = content.split('\n');
  const slugger = createSlugger();
  const rawBlocks: RawBlock[] = [];
  const definitions: CollectedDef[] = [];
  const refIndexMap = new Map<string, number>();
  const footnoteIndexMap = new Map<string, number>();

  const pushBlock = (
    startIdx: number,
    endIdx: number,
    headingSlugs: string[] = [],
    isProse = true
  ): void => {
    const slice: string[] = [];
    for (let k = startIdx; k <= endIdx; k++) {
      slice.push(stripCr(lines[k]));
    }
    rawBlocks.push({
      rawMarkdown: slice.join('\n'),
      startLine: lineOffset + startIdx + 1,
      endLine: lineOffset + endIdx + 1,
      headingSlugs,
      isProse,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const line = stripCr(lines[i]);
    const trimmed = line.trim();

    if (trimmed === '') {
      i++;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceChar = fence[0];
      const fenceLen = fence.length;
      const rest = fenceMatch[2];
      // Inline single-line fence like ```js code``` stays single-line
      if (fenceChar === '`' && rest.includes(fence)) {
        pushBlock(i, i, [], false);
        i++;
        continue;
      }
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        endIdx++;
        if (matchClosingFence(stripCr(lines[endIdx]), fenceChar, fenceLen)) {
          break;
        }
      }
      pushBlock(i, endIdx, [], false);
      i = endIdx + 1;
      continue;
    }

    // 2. Display math block ($$ ... $$)
    if (trimmed.startsWith('$$')) {
      if (trimmed.slice(2).includes('$$')) {
        pushBlock(i, i, [], false);
        i++;
        continue;
      }
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        endIdx++;
        const nextTrimmed = stripCr(lines[endIdx]).trim();
        if (nextTrimmed === '$$' || nextTrimmed.endsWith('$$')) {
          break;
        }
      }
      pushBlock(i, endIdx, [], false);
      i = endIdx + 1;
      continue;
    }

    // 3. Footnote definition ([^id]: ...)
    const fnMatch = line.match(FOOTNOTE_DEF_RE);
    if (fnMatch) {
      const defLines = [line];
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        const nextLine = stripCr(lines[endIdx + 1]);
        const nextTrimmed = nextLine.trim();
        if (INDENTED_CONT_RE.test(nextLine)) {
          endIdx++;
          defLines.push(nextLine);
          continue;
        }
        if (nextTrimmed === '') {
          let look = endIdx + 2;
          while (look < lines.length && stripCr(lines[look]).trim() === '') {
            look++;
          }
          if (look < lines.length && INDENTED_CONT_RE.test(stripCr(lines[look]))) {
            while (endIdx + 1 < look) {
              endIdx++;
              defLines.push(stripCr(lines[endIdx]));
            }
            endIdx++;
            defLines.push(stripCr(lines[endIdx]));
            continue;
          }
        }
        break;
      }
      const key = normalizeLabel(fnMatch[1]);
      if (!footnoteIndexMap.has(key)) {
        footnoteIndexMap.set(key, definitions.length);
        definitions.push({ kind: 'footnote', label: key, raw: defLines.join('\n') });
      }
      i = endIdx + 1;
      continue;
    }

    // 4. Reference link definition ([id]: url "title")
    const refMatch = line.match(REF_DEF_RE);
    if (refMatch && !refMatch[1].startsWith('^')) {
      const defLines = [line];
      let endIdx = i;
      if (endIdx + 1 < lines.length) {
        const nextLine = stripCr(lines[endIdx + 1]);
        if (REF_TITLE_LINE_RE.test(nextLine)) {
          endIdx++;
          defLines.push(nextLine);
        }
      }
      const key = normalizeLabel(refMatch[1]);
      if (!refIndexMap.has(key)) {
        refIndexMap.set(key, definitions.length);
        definitions.push({ kind: 'ref', label: key, raw: defLines.join('\n') });
      }
      i = endIdx + 1;
      continue;
    }

    // 5. ATX Heading
    const atxMatch = line.match(ATX_HEADING_RE);
    if (atxMatch) {
      const rawHeading = (atxMatch[2] ?? '').replace(/\s+#+\s*$/, '').trim();
      const slug = slugger(stripInlineMarkdownForSlug(rawHeading));
      pushBlock(i, i, [slug]);
      i++;
      continue;
    }

    // 6. Thematic break (must precede list check so `- - -` / `* * *` are not parsed as lists)
    if (THEMATIC_BREAK_RE.test(line)) {
      pushBlock(i, i);
      i++;
      continue;
    }

    // 7. Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const slugs: string[] = [];
      const firstAfterQuote = line.replace(/^ {0,3}>\s?/, '');
      const firstAtx = firstAfterQuote.match(ATX_HEADING_RE);
      if (firstAtx) {
        const rawHeading = (firstAtx[2] ?? '').replace(/\s+#+\s*$/, '').trim();
        slugs.push(slugger(stripInlineMarkdownForSlug(rawHeading)));
      }
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        const nextLine = stripCr(lines[endIdx + 1]);
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed === '') break;
        if (BLOCKQUOTE_RE.test(nextLine)) {
          endIdx++;
          const quotedAtx = nextLine.replace(/^ {0,3}>\s?/, '').match(ATX_HEADING_RE);
          if (quotedAtx) {
            const rawHeading = (quotedAtx[2] ?? '').replace(/\s+#+\s*$/, '').trim();
            slugs.push(slugger(stripInlineMarkdownForSlug(rawHeading)));
          }
          continue;
        }
        if (isBlockInterrupt(lines, endIdx + 1, nextLine)) {
          break;
        }
        endIdx++;
      }
      pushBlock(i, endIdx, slugs);
      i = endIdx + 1;
      continue;
    }

    // 8. Lists (tight & loose, nested & task items)
    if (LIST_ITEM_RE.test(line)) {
      let endIdx = i;
      while (endIdx + 1 < lines.length) {
        const nextLine = stripCr(lines[endIdx + 1]);
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed === '') {
          // Loose list lookahead: keep blank lines only if followed by another list item or indented continuation
          let look = endIdx + 2;
          while (look < lines.length && stripCr(lines[look]).trim() === '') {
            look++;
          }
          if (look < lines.length) {
            const afterBlank = stripCr(lines[look]);
            if (ANY_INDENTED_LIST_ITEM_RE.test(afterBlank) || INDENTED_CONT_RE.test(afterBlank)) {
              endIdx = look;
              continue;
            }
          }
          break;
        }
        if (
          ANY_INDENTED_LIST_ITEM_RE.test(nextLine) ||
          INDENTED_CONT_RE.test(nextLine)
        ) {
          endIdx++;
          continue;
        }
        if (isBlockInterrupt(lines, endIdx + 1, nextLine)) {
          break;
        }
        // Lazy continuation inside list item
        endIdx++;
      }
      pushBlock(i, endIdx);
      i = endIdx + 1;
      continue;
    }

    // 9. GFM Table
    if (isTableStart(lines, i, line)) {
      let endIdx = i + 1;
      while (endIdx + 1 < lines.length) {
        const nextLine = stripCr(lines[endIdx + 1]);
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed === '' || !nextLine.includes('|')) break;
        if (
          FENCE_RE.test(nextLine) ||
          nextTrimmed.startsWith('$$') ||
          ATX_HEADING_RE.test(nextLine) ||
          BLOCKQUOTE_RE.test(nextLine)
        ) {
          break;
        }
        endIdx++;
      }
      pushBlock(i, endIdx);
      i = endIdx + 1;
      continue;
    }

    // 10. MDX import / export statement
    if (IMPORT_START_RE.test(trimmed)) {
      const stmtEnd = tryConsumeMultilineStatement(lines, i, trimmed, isImportComplete);
      if (stmtEnd !== -1) {
        pushBlock(i, stmtEnd, [], false);
        i = stmtEnd + 1;
        continue;
      }
    }
    if (EXPORT_START_RE.test(trimmed)) {
      const stmtEnd = tryConsumeMultilineStatement(lines, i, trimmed, isExportComplete);
      if (stmtEnd !== -1) {
        pushBlock(i, stmtEnd, [], false);
        i = stmtEnd + 1;
        continue;
      }
    }

    // 11. Multi-line JSX tag (<Component ...> ... </Component>)
    if (PASCAL_OPEN_RE.test(line)) {
      const tagEnd = tryConsumeMultilineJsxTag(lines, i, line);
      if (tagEnd !== -1) {
        let endIdx = tagEnd;
        while (endIdx + 1 < lines.length) {
          const nextLine = stripCr(lines[endIdx + 1]);
          if (isBlockInterrupt(lines, endIdx + 1, nextLine)) {
            break;
          }
          endIdx++;
        }
        pushBlock(i, endIdx);
        i = endIdx + 1;
        continue;
      }
    }

    // 12. Paragraph (or Setext heading)
    let endIdx = i;
    let setextSlug: string[] = [];
    while (endIdx + 1 < lines.length) {
      const nextLine = stripCr(lines[endIdx + 1]);
      if (SETEXT_UNDERLINE_RE.test(nextLine)) {
        const headingText = stripCr(lines[endIdx]).trim();
        if (headingText) {
          setextSlug = [slugger(stripInlineMarkdownForSlug(headingText))];
        }
        endIdx++;
        break;
      }
      if (isBlockInterrupt(lines, endIdx + 1, nextLine)) {
        break;
      }
      endIdx++;
    }
    pushBlock(i, endIdx, setextSlug);
    i = endIdx + 1;
  }

  const sharedDefs = definitions.map((d) => d.raw).join('\n\n');
  const seenKeys = new Map<string, number>();
  const hasDefs = definitions.length > 0;

  const blocks: MarkdownBlock[] = rawBlocks.map((raw) => {
    const baseHash = hashBlockKey(raw.rawMarkdown);
    const occ = seenKeys.get(baseHash) ?? 0;
    seenKeys.set(baseHash, occ + 1);
    const markdown = hasDefs && raw.isProse
      ? appendMatchedDefs(raw.rawMarkdown, definitions, refIndexMap, footnoteIndexMap)
      : raw.rawMarkdown;

    return {
      key: `${baseHash}-${occ}`,
      startLine: raw.startLine,
      endLine: raw.endLine,
      markdown,
      headingSlugs: raw.headingSlugs,
    };
  });

  return { blocks, sharedDefs };
}
