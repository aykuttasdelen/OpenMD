export interface MdxPreviewSummary {
  imports: string[];
  exports: string[];
  components: string[];
}

export interface MdxPreprocessResult {
  markdown: string;
  summary: MdxPreviewSummary | null;
}

const IMPORT_START_RE = /^import(?:\s+|\{|\*|['"])/;
const EXPORT_START_RE =
  /^export(?:\s+(?:default|const|let|var|function|async\s+function|class|type|interface|enum)\b|\s*[\{*])/;
const PASCAL_OPEN_RE = /^<([A-Z][A-Za-z0-9_.]*)(?=[\s/>]|$)/;
const PASCAL_CLOSE_RE = /^<\/([A-Z][A-Za-z0-9_.]*)\s*>/;
const FENCE_RE = /^(`{3,}|~{3,})/;
const MAX_MULTILINE_STMT_LINES = 16;
const MAX_MULTILINE_TAG_LINES = 32;

interface DelimState {
  brace: number;
  paren: number;
  bracket: number;
}

interface TagScanState {
  quote: '"' | "'" | null;
  braceDepth: number;
  inBraceQuote: '"' | "'" | '`' | null;
  escaped: boolean;
}

function createTagScanState(): TagScanState {
  return {
    quote: null,
    braceDepth: 0,
    inBraceQuote: null,
    escaped: false,
  };
}

function updateDelimDepth(line: string, state: DelimState): void {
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
  const depth: DelimState = { brace: 0, paren: 0, bracket: 0 };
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
  const depth: DelimState = { brace: 0, paren: 0, bracket: 0 };
  updateDelimDepth(chunk, depth);
  return depth.brace === 0 && depth.paren === 0 && depth.bracket === 0;
}

function tryConsumeMultilineStatement(
  lines: string[],
  startIdx: number,
  firstTrimmed: string,
  isCompleteFn: (chunk: string) => boolean
): { statement: string; endIdx: number } | null {
  const stmtLines = [firstTrimmed];
  const depth: DelimState = { brace: 0, paren: 0, bracket: 0 };
  updateDelimDepth(firstTrimmed, depth);

  let endIdx = startIdx;
  while (!isCompleteFn(stmtLines.join('\n'))) {
    if (stmtLines.length >= MAX_MULTILINE_STMT_LINES || endIdx + 1 >= lines.length) {
      return null;
    }
    const nextTrimmed = lines[endIdx + 1].trim();
    if (FENCE_RE.test(nextTrimmed)) {
      return null;
    }
    const balanced = depth.brace === 0 && depth.paren === 0 && depth.bracket === 0;
    if (nextTrimmed === '' && balanced) {
      return null;
    }
    endIdx++;
    stmtLines.push(nextTrimmed);
    updateDelimDepth(nextTrimmed, depth);
  }

  return {
    statement: stmtLines.join(' ').replace(/\s+/g, ' ').trim(),
    endIdx,
  };
}

/**
 * Incrementally scans a line slice for a JSX tag terminator (`>` or `/>`),
 * mutating `state` so multi-line tags are scanned in O(N) total time.
 */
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

function processInlineText(
  line: string,
  componentSet: Set<string>,
  state: { inJsxComment: boolean }
): { text: string; strippedSomething: boolean } {
  let out = '';
  let i = 0;
  let strippedSomething = false;

  while (i < line.length) {
    if (state.inJsxComment) {
      const endIdx = line.indexOf('*/}', i);
      strippedSomething = true;
      if (endIdx === -1) {
        return { text: out, strippedSomething };
      }
      state.inJsxComment = false;
      i = endIdx + 3;
      continue;
    }

    // Preserve inline code spans verbatim
    if (line[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < line.length && line[i + tickLen] === '`') {
        tickLen++;
      }
      const closer = '`'.repeat(tickLen);
      const closeIdx = line.indexOf(closer, i + tickLen);
      if (closeIdx !== -1) {
        out += line.slice(i, closeIdx + tickLen);
        i = closeIdx + tickLen;
        continue;
      }
      out += line.slice(i);
      break;
    }

    // Strip MDX JSX comments {/* ... */}
    if (line.startsWith('{/*', i)) {
      strippedSomething = true;
      const endIdx = line.indexOf('*/}', i + 3);
      if (endIdx === -1) {
        state.inJsxComment = true;
        return { text: out, strippedSomething };
      }
      i = endIdx + 3;
      continue;
    }

    // Detect and strip PascalCase JSX closing or opening/self-closing tags
    if (line[i] === '<') {
      const slice = line.slice(i);
      const closeMatch = slice.match(PASCAL_CLOSE_RE);
      if (closeMatch) {
        componentSet.add(closeMatch[1]);
        strippedSomething = true;
        i += closeMatch[0].length;
        continue;
      }

      const openMatch = slice.match(PASCAL_OPEN_RE);
      if (openMatch) {
        const tagEnd = scanTagSlice(
          line,
          i + 1 + openMatch[1].length,
          createTagScanState()
        );
        if (tagEnd !== -1) {
          componentSet.add(openMatch[1]);
          strippedSomething = true;
          i = tagEnd;
          continue;
        }
      }
    }

    out += line[i];
    i++;
  }

  return { text: out, strippedSomething };
}

function emitProcessedLine(
  line: string,
  rawFallback: string,
  outputLines: string[],
  componentSet: Set<string>,
  commentState: { inJsxComment: boolean }
): void {
  const hadContent = line.trim().length > 0;
  const processed = processInlineText(line, componentSet, commentState);
  if (processed.strippedSomething && hadContent && processed.text.trim() === '') {
    return;
  }
  outputLines.push(processed.strippedSomething ? processed.text : rawFallback);
}

/**
 * Safely preprocesses MDX content for read-only Preview and HTML/PDF Export.
 * Never executes JS/JSX; preserves fenced code blocks and inline code verbatim.
 */
export function preprocessMdxForPreview(
  markdown: string,
  isMdx: boolean
): MdxPreprocessResult {
  if (!isMdx) {
    return { markdown, summary: null };
  }

  const lines = markdown.split('\n');
  const imports: string[] = [];
  const exports: string[] = [];
  const componentSet = new Set<string>();
  const outputLines: string[] = [];

  let inCodeBlock = false;
  let activeFenceChar = '';
  let activeFenceLen = 0;
  const commentState = { inJsxComment: false };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineNoCr = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const trimmed = lineNoCr.trim();

    if (!inCodeBlock) {
      const matchFence = trimmed.match(FENCE_RE);
      if (matchFence) {
        const fence = matchFence[1];
        const rest = trimmed.slice(fence.length);
        if (!rest.includes(fence)) {
          inCodeBlock = true;
          activeFenceChar = fence[0];
          activeFenceLen = fence.length;
        }
        outputLines.push(rawLine);
        continue;
      }
    } else {
      const matchClose = trimmed.match(FENCE_RE);
      if (
        matchClose &&
        matchClose[1][0] === activeFenceChar &&
        matchClose[1].length >= activeFenceLen &&
        trimmed.slice(matchClose[1].length).trim() === ''
      ) {
        inCodeBlock = false;
        activeFenceChar = '';
        activeFenceLen = 0;
      }
      outputLines.push(rawLine);
      continue;
    }

    if (!commentState.inJsxComment) {
      // Top-level import statement (fall back to regular markdown if incomplete)
      if (IMPORT_START_RE.test(trimmed)) {
        const consumed = tryConsumeMultilineStatement(lines, i, trimmed, isImportComplete);
        if (consumed) {
          imports.push(consumed.statement);
          i = consumed.endIdx;
          continue;
        }
      }

      // Top-level export statement (fall back to regular markdown if incomplete)
      if (EXPORT_START_RE.test(trimmed)) {
        const consumed = tryConsumeMultilineStatement(lines, i, trimmed, isExportComplete);
        if (consumed) {
          exports.push(consumed.statement);
          i = consumed.endIdx;
          continue;
        }
      }
    }

    // Handle multi-line JSX opening tag incrementally in O(N) time
    const startTrimmed = lineNoCr.trimStart();
    if (!commentState.inJsxComment && startTrimmed.startsWith('<')) {
      const openMatch = startTrimmed.match(PASCAL_OPEN_RE);
      if (openMatch) {
        const leadingLen = lineNoCr.length - startTrimmed.length;
        const tagState = createTagScanState();
        const inlineTagEnd = scanTagSlice(
          lineNoCr,
          leadingLen + 1 + openMatch[1].length,
          tagState
        );
        if (inlineTagEnd === -1) {
          let j = i + 1;
          let foundEndOnLine = -1;
          while (j < lines.length && j - i < MAX_MULTILINE_TAG_LINES) {
            const nextLine = lines[j].endsWith('\r') ? lines[j].slice(0, -1) : lines[j];
            const nextTrimmed = nextLine.trim();
            if (FENCE_RE.test(nextTrimmed)) {
              break;
            }
            if (
              nextTrimmed === '' &&
              tagState.braceDepth === 0 &&
              tagState.quote === null &&
              tagState.inBraceQuote === null
            ) {
              break;
            }
            foundEndOnLine = scanTagSlice(nextLine, 0, tagState);
            if (foundEndOnLine !== -1) {
              break;
            }
            j++;
          }

          if (foundEndOnLine !== -1) {
            componentSet.add(openMatch[1]);
            const closingLine = lines[j].endsWith('\r') ? lines[j].slice(0, -1) : lines[j];
            const remainder = closingLine.slice(foundEndOnLine);
            if (remainder.trim().length > 0) {
              for (const remLine of remainder.split('\n')) {
                emitProcessedLine(remLine, remLine, outputLines, componentSet, commentState);
              }
            }
            i = j;
            continue;
          }
        }
      }
    }

    emitProcessedLine(lineNoCr, rawLine, outputLines, componentSet, commentState);
  }

  // Collapse runs of 3+ blank lines outside code blocks to at most 2 newlines (1 blank line)
  const collapsedLines: string[] = [];
  let outInCode = false;
  let outFenceChar = '';
  let outFenceLen = 0;
  let consecutiveEmpty = 0;

  for (const line of outputLines) {
    const trimmed = line.trim();
    if (!outInCode) {
      const matchFence = trimmed.match(FENCE_RE);
      if (matchFence) {
        const fence = matchFence[1];
        if (!trimmed.slice(fence.length).includes(fence)) {
          outInCode = true;
          outFenceChar = fence[0];
          outFenceLen = fence.length;
        }
        consecutiveEmpty = 0;
        collapsedLines.push(line);
        continue;
      }
      if (trimmed === '') {
        if (collapsedLines.length === 0) {
          continue;
        }
        consecutiveEmpty++;
        if (consecutiveEmpty > 1) {
          continue;
        }
      } else {
        consecutiveEmpty = 0;
      }
      collapsedLines.push(line);
    } else {
      const matchClose = trimmed.match(FENCE_RE);
      if (
        matchClose &&
        matchClose[1][0] === outFenceChar &&
        matchClose[1].length >= outFenceLen &&
        trimmed.slice(matchClose[1].length).trim() === ''
      ) {
        outInCode = false;
        outFenceChar = '';
        outFenceLen = 0;
      }
      consecutiveEmpty = 0;
      collapsedLines.push(line);
    }
  }

  const cleanedMarkdown = collapsedLines.join('\n');
  const components = Array.from(componentSet);

  if (imports.length === 0 && exports.length === 0 && components.length === 0) {
    return { markdown: cleanedMarkdown, summary: null };
  }

  return {
    markdown: cleanedMarkdown,
    summary: {
      imports,
      exports,
      components,
    },
  };
}
