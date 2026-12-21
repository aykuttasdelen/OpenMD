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
const EXPORT_START_RE = /^export(?:\s+|\{|\*)/;
const PASCAL_OPEN_RE = /^<([A-Z][A-Za-z0-9_.]*)(?=[\s/>])/;
const PASCAL_CLOSE_RE = /^<\/([A-Z][A-Za-z0-9_.]*)\s*>/;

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

function findTagEnd(text: string, startIdx: number): number {
  let i = startIdx;
  let quote: '"' | "'" | null = null;
  let braceDepth = 0;

  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i++;
      continue;
    }
    if (braceDepth > 0) {
      if (ch === '"' || ch === "'" || ch === '`') {
        const innerQuote = ch;
        i++;
        while (i < text.length && text[i] !== innerQuote) {
          if (text[i] === '\\' && i + 1 < text.length) i++;
          i++;
        }
        i++;
        continue;
      }
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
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
        const tagEnd = findTagEnd(line, i + 1 + openMatch[1].length);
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
      const matchFence = trimmed.match(/^(`{3,}|~{3,})/);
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
      const matchClose = trimmed.match(/^(`{3,}|~{3,})/);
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
      // Top-level import statement
      if (IMPORT_START_RE.test(trimmed)) {
        const stmtLines = [trimmed];
        while (!isImportComplete(stmtLines.join('\n')) && i + 1 < lines.length) {
          const nextTrimmed = lines[i + 1].trim();
          if (/^(`{3,}|~{3,})/.test(nextTrimmed)) break;
          i++;
          stmtLines.push(nextTrimmed);
        }
        imports.push(stmtLines.join(' ').replace(/\s+/g, ' ').trim());
        continue;
      }

      // Top-level export statement
      if (EXPORT_START_RE.test(trimmed)) {
        const stmtLines = [trimmed];
        while (!isExportComplete(stmtLines.join('\n')) && i + 1 < lines.length) {
          const nextTrimmed = lines[i + 1].trim();
          if (/^(`{3,}|~{3,})/.test(nextTrimmed)) break;
          i++;
          stmtLines.push(nextTrimmed);
        }
        exports.push(stmtLines.join(' ').replace(/\s+/g, ' ').trim());
        continue;
      }
    }

    // Handle multi-line JSX opening tag like:
    // <Chart
    //   data={[1, 2]}
    // />
    const startTrimmed = lineNoCr.trimStart();
    if (!commentState.inJsxComment && startTrimmed.startsWith('<')) {
      const openMatch = startTrimmed.match(PASCAL_OPEN_RE);
      if (openMatch) {
        const leadingLen = lineNoCr.length - startTrimmed.length;
        const inlineTagEnd = findTagEnd(lineNoCr, leadingLen + 1 + openMatch[1].length);
        if (inlineTagEnd === -1) {
          let j = i + 1;
          let combined = lineNoCr;
          let foundEnd = -1;
          while (j < lines.length) {
            const nextLine = lines[j].endsWith('\r') ? lines[j].slice(0, -1) : lines[j];
            if (/^(`{3,}|~{3,})/.test(nextLine.trim())) break;
            combined += '\n' + nextLine;
            foundEnd = findTagEnd(combined, leadingLen + 1 + openMatch[1].length);
            if (foundEnd !== -1) break;
            j++;
          }
          if (foundEnd !== -1) {
            componentSet.add(openMatch[1]);
            const remainder = combined.slice(foundEnd).trim();
            if (remainder) {
              outputLines.push(remainder);
            }
            i = j;
            continue;
          }
        }
      }
    }

    const hadContent = trimmed.length > 0;
    const processed = processInlineText(lineNoCr, componentSet, commentState);
    if (processed.strippedSomething && hadContent && processed.text.trim() === '') {
      continue;
    }

    outputLines.push(processed.strippedSomething ? processed.text : rawLine);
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
      const matchFence = trimmed.match(/^(`{3,}|~{3,})/);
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
      const matchClose = trimmed.match(/^(`{3,}|~{3,})/);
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
