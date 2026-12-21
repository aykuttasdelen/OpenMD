export interface FrontmatterField {
  key: string;
  value: string | string[] | boolean | number;
}

export interface ParsedFrontmatter {
  fields: FrontmatterField[];
  raw: string;
  body: string;
}

interface LineSpan {
  text: string;
  start: number;
  end: number; // index before \r?\n or EOF
  nextLineStart: number;
}

function splitLineSpans(markdown: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;

  while (start <= markdown.length) {
    const nlIdx = markdown.indexOf('\n', start);
    if (nlIdx === -1) {
      const end = markdown.endsWith('\r') && start < markdown.length
        ? markdown.length - 1
        : markdown.length;
      spans.push({
        text: markdown.slice(start, end),
        start,
        end,
        nextLineStart: markdown.length,
      });
      break;
    }

    const end = nlIdx > start && markdown[nlIdx - 1] === '\r' ? nlIdx - 1 : nlIdx;
    spans.push({
      text: markdown.slice(start, end),
      start,
      end,
      nextLineStart: nlIdx + 1,
    });
    start = nlIdx + 1;
    if (start === markdown.length) {
      break;
    }
  }

  return spans;
}

function parseQuotedString(
  input: string
): { value: string; rest: string } | null {
  const quote = input[0];
  if (quote !== '"' && quote !== "'") return null;

  let out = '';
  let i = 1;
  while (i < input.length) {
    const ch = input[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        return { value: out, rest: input.slice(i + 1) };
      }
      out += ch;
      i++;
    } else {
      if (ch === "'" && i + 1 < input.length && input[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      if (ch === "'") {
        return { value: out, rest: input.slice(i + 1) };
      }
      out += ch;
      i++;
    }
  }

  return null;
}

function isEmptyOrComment(rest: string): boolean {
  const trimmed = rest.trim();
  return trimmed === '' || trimmed.startsWith('#');
}

function stripTrailingComment(raw: string): string {
  const match = raw.match(/^(.*?)\s+#.*$/);
  return (match ? match[1] : raw).trim();
}

function parseListItemScalar(rawItem: string): string | null {
  const trimmed = rawItem.trim();
  if (!trimmed) return null;

  if (trimmed[0] === '"' || trimmed[0] === "'") {
    const quoted = parseQuotedString(trimmed);
    if (!quoted || !isEmptyOrComment(quoted.rest)) {
      return null;
    }
    return quoted.value;
  }

  return stripTrailingComment(trimmed);
}

function parseInlineArray(rawArray: string): string[] | null {
  let i = 1; // skip '['
  let inQuote: '"' | "'" | null = null;
  let closeIdx = -1;

  while (i < rawArray.length) {
    const ch = rawArray[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < rawArray.length) {
        i += 2;
        continue;
      }
      if (inQuote === "'" && ch === "'" && i + 1 < rawArray.length && rawArray[i + 1] === "'") {
        i += 2;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      i++;
      continue;
    }
    if (ch === ']') {
      closeIdx = i;
      break;
    }
    i++;
  }

  if (closeIdx === -1) return null;
  if (!isEmptyOrComment(rawArray.slice(closeIdx + 1))) return null;

  const inner = rawArray.slice(1, closeIdx).trim();
  if (inner === '') return [];

  const parts: string[] = [];
  let current = '';
  inQuote = null;

  for (let idx = 0; idx < inner.length; idx++) {
    const ch = inner[idx];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && idx + 1 < inner.length) {
        current += ch + inner[idx + 1];
        idx++;
        continue;
      }
      if (inQuote === "'" && ch === "'" && idx + 1 < inner.length && inner[idx + 1] === "'") {
        current += "''";
        idx++;
        continue;
      }
      current += ch;
      if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      current += ch;
    } else if (ch === ',') {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());

  const items: string[] = [];
  for (const part of parts) {
    if (!part) return null;
    if (part[0] === '"' || part[0] === "'") {
      const quoted = parseQuotedString(part);
      if (!quoted || quoted.rest.trim() !== '') return null;
      items.push(quoted.value);
    } else {
      items.push(part);
    }
  }

  return items;
}

function parseFieldValue(
  rawVal: string
): { ok: true; value: string | string[] | boolean | number } | { ok: false } {
  const trimmed = rawVal.trim();

  if (trimmed.startsWith('[')) {
    const arr = parseInlineArray(trimmed);
    return arr === null ? { ok: false } : { ok: true, value: arr };
  }

  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const quoted = parseQuotedString(trimmed);
    if (!quoted || !isEmptyOrComment(quoted.rest)) {
      return { ok: false };
    }
    return { ok: true, value: quoted.value };
  }

  const scalar = stripTrailingComment(trimmed);
  if (scalar === 'true') return { ok: true, value: true };
  if (scalar === 'false') return { ok: true, value: false };
  if (/^-?\d+(?:\.\d+)?$/.test(scalar)) {
    const num = Number(scalar);
    if (Number.isFinite(num)) {
      return { ok: true, value: num };
    }
  }

  return { ok: true, value: scalar };
}

/**
 * Parses a leading YAML frontmatter block delimited by `---` on line 0.
 * Returns null on missing, unclosed, empty, code-fenced, or malformed YAML blocks.
 */
export function parseFrontmatter(markdown: string): ParsedFrontmatter | null {
  if (!markdown || !/^---[ \t]*(?:\r?\n|$)/.test(markdown)) {
    return null;
  }

  const spans = splitLineSpans(markdown);
  if (spans.length < 2 || !/^---[ \t]*$/.test(spans[0].text)) {
    return null;
  }

  let closeIdx = -1;
  for (let i = 1; i < spans.length; i++) {
    if (/^---[ \t]*$/.test(spans[i].text)) {
      closeIdx = i;
      break;
    }
  }

  if (closeIdx === -1) {
    return null;
  }

  const fields: FrontmatterField[] = [];
  let pendingListField: FrontmatterField | null = null;

  for (let i = 1; i < closeIdx; i++) {
    const line = spans[i].text;
    const trimmed = line.trim();

    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    const listMatch = line.match(/^[ \t]*-[ \t]+(.*)$/);
    if (listMatch) {
      if (!pendingListField) {
        return null;
      }
      const itemValue = parseListItemScalar(listMatch[1]);
      if (itemValue === null) {
        return null;
      }
      if (!Array.isArray(pendingListField.value)) {
        pendingListField.value = [itemValue];
      } else {
        pendingListField.value.push(itemValue);
      }
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/);
    if (!kvMatch) {
      return null;
    }

    const key = kvMatch[1];
    const rawVal = kvMatch[2];

    if (rawVal === '' || rawVal.trim().startsWith('#')) {
      const field: FrontmatterField = { key, value: '' };
      fields.push(field);
      pendingListField = field;
      continue;
    }

    pendingListField = null;
    const parsed = parseFieldValue(rawVal);
    if (!parsed.ok) {
      return null;
    }
    fields.push({ key, value: parsed.value });
  }

  if (fields.length === 0) {
    return null;
  }

  const rawStart = spans[0].nextLineStart;
  const rawEnd = spans[closeIdx].start;
  const raw = markdown.slice(rawStart, rawEnd).replace(/\r?\n$/, '');

  let bodyStartOffset = spans[closeIdx].nextLineStart;
  for (let i = closeIdx + 1; i < spans.length; i++) {
    if (spans[i].text.trim() === '') {
      bodyStartOffset = spans[i].nextLineStart;
    } else {
      bodyStartOffset = spans[i].start;
      break;
    }
  }

  const body = markdown.slice(bodyStartOffset);
  return { fields, raw, body };
}
