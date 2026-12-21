import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const DEFAULT_BUDGET_BYTES = 220 * 1024;
const FORBIDDEN_HOSTS = ['fonts.googleapis.com', 'cdn.jsdelivr.net'];
const CHUNK_NAMES = ['mermaid', 'katex', 'codemirror', 'highlight'];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function measureFile(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    file: path.basename(filePath),
    rawBytes: buf.length,
    gzipBytes: gzipSync(buf).length,
    buffer: buf,
  };
}

function getAttr(tag, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = tag.match(re);
  return match ? (match[1] ?? match[2] ?? '') : null;
}

function findEntryScriptSrc(html) {
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    const tag = match[0];
    const type = getAttr(tag, 'type');
    const src = getAttr(tag, 'src');
    if (type && type.toLowerCase() === 'module' && src) {
      return src;
    }
  }
  return null;
}

function findModulePreloads(html) {
  const hrefs = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    const rel = getAttr(tag, 'rel');
    const href = getAttr(tag, 'href');
    if (rel && rel.toLowerCase().split(/\s+/).includes('modulepreload') && href) {
      hrefs.push(href);
    }
  }
  return hrefs;
}

function findStaticImports(jsSource) {
  const specifiers = new Set();
  const reFrom =
    /\bimport\s*(?:[\w*$]+(?:\s*,\s*(?:\*\s*as\s+[\w$]+|\{[^}]*\}))?|\*\s*as\s+[\w$]+|\{[^}]*\})\s*from\s*["']([^"']+)["']/g;
  const reSideEffect = /\bimport\s*["']([^"']+)["']/g;

  for (const m of jsSource.matchAll(reFrom)) {
    specifiers.add(m[1]);
  }
  for (const m of jsSource.matchAll(reSideEffect)) {
    specifiers.add(m[1]);
  }
  return [...specifiers];
}

function isChunkForPrefix(filename, prefix) {
  return new RegExp(`^${prefix}(?:[.-][^/]+)?\\.js$`, 'i').test(filename);
}

/**
 * Verifies the built Vite bundle in `distDir` against offline asset,
 * lazy-chunking, and entry-size budget requirements.
 */
export function checkBundleBudget({
  distDir = path.resolve('dist'),
  budgetBytes = DEFAULT_BUDGET_BYTES,
  silent = false,
  log = console.log,
} = {}) {
  const errors = [];
  const indexHtmlPath = path.join(distDir, 'index.html');
  const assetsDir = path.join(distDir, 'assets');

  if (!fs.existsSync(indexHtmlPath)) {
    errors.push(`Missing build output: ${indexHtmlPath} (run "npm run build" first)`);
    return { ok: false, errors, entry: null, chunks: {} };
  }

  const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');

  for (const host of FORBIDDEN_HOSTS) {
    if (indexHtml.includes(host)) {
      errors.push(`Forbidden external reference "${host}" found in dist/index.html`);
    }
  }

  const entrySrc = findEntryScriptSrc(indexHtml);
  let entry = null;
  if (!entrySrc) {
    errors.push('Could not locate <script type="module" src="/assets/..."> in dist/index.html');
  } else {
    const normalizedSrc = entrySrc.replace(/^(?:\.\/|\/)+/, '');
    if (!normalizedSrc.startsWith('assets/') || !normalizedSrc.endsWith('.js')) {
      errors.push(`Unexpected entry script path "${entrySrc}" in dist/index.html (expected /assets/*.js)`);
    } else {
      const entryPath = path.join(distDir, normalizedSrc);
      if (!fs.existsSync(entryPath)) {
        errors.push(`Entry JS chunk referenced in dist/index.html does not exist: ${entryPath}`);
      } else {
        const measured = measureFile(entryPath);
        const entryText = measured.buffer.toString('utf8');
        entry = {
          file: measured.file,
          rawBytes: measured.rawBytes,
          gzipBytes: measured.gzipBytes,
        };

        for (const host of FORBIDDEN_HOSTS) {
          if (entryText.includes(host)) {
            errors.push(`Forbidden external reference "${host}" found in entry chunk ${measured.file}`);
          }
        }

        if (measured.gzipBytes > budgetBytes) {
          errors.push(
            `Entry chunk ${measured.file} gzip size ${formatKb(measured.gzipBytes)} (${measured.gzipBytes} B) exceeds budget ${formatKb(budgetBytes)} (${budgetBytes} B)`
          );
        }

        const staticImports = findStaticImports(entryText);
        for (const spec of staticImports) {
          const importedFile = path.posix.basename(spec);
          for (const lazyName of ['mermaid', 'katex']) {
            if (isChunkForPrefix(importedFile, lazyName)) {
              errors.push(
                `Entry chunk ${measured.file} statically imports lazy chunk "${importedFile}" (specifier: "${spec}")`
              );
            }
          }
        }
      }
    }
  }

  const preloads = findModulePreloads(indexHtml);
  for (const href of preloads) {
    const preloadedFile = path.posix.basename(href);
    for (const lazyName of ['mermaid', 'katex']) {
      if (isChunkForPrefix(preloadedFile, lazyName)) {
        errors.push(
          `dist/index.html <link rel="modulepreload"> preloads lazy chunk "${preloadedFile}" (href: "${href}")`
        );
      }
    }
  }

  const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
  const chunks = {};

  for (const chunkName of CHUNK_NAMES) {
    const primaryMatch = assetFiles.find(
      (f) => new RegExp(`^${chunkName}-[^/]+\\.js$`, 'i').test(f) && f !== entry?.file
    );
    const fallbackMatch =
      primaryMatch ??
      assetFiles.find((f) => isChunkForPrefix(f, chunkName) && f !== entry?.file);

    if (fallbackMatch) {
      const measured = measureFile(path.join(assetsDir, fallbackMatch));
      chunks[chunkName] = {
        file: measured.file,
        rawBytes: measured.rawBytes,
        gzipBytes: measured.gzipBytes,
      };
    } else {
      chunks[chunkName] = null;
      if (chunkName === 'mermaid' || chunkName === 'katex') {
        errors.push(`Missing separate non-entry .js chunk for "${chunkName}" in dist/assets`);
      }
    }
  }

  if (!silent) {
    const rows = [];
    if (entry) {
      rows.push({
        role: 'entry',
        file: entry.file,
        raw: formatKb(entry.rawBytes),
        gzip: formatKb(entry.gzipBytes),
        budget: `<= ${formatKb(budgetBytes)} (${entry.gzipBytes <= budgetBytes ? 'PASS' : 'FAIL'})`,
      });
    }
    for (const chunkName of CHUNK_NAMES) {
      const info = chunks[chunkName];
      rows.push({
        role: chunkName,
        file: info ? info.file : '(missing)',
        raw: info ? formatKb(info.rawBytes) : '-',
        gzip: info ? formatKb(info.gzipBytes) : '-',
        budget: chunkName === 'mermaid' || chunkName === 'katex' ? 'lazy (no preload/static import)' : 'split chunk',
      });
    }

    log('\nBundle Budget Report:');
    const headers = ['Role', 'Chunk File', 'Raw Size', 'Gzip Size', 'Policy'];
    const widths = [
      Math.max(headers[0].length, ...rows.map((r) => r.role.length)),
      Math.max(headers[1].length, ...rows.map((r) => r.file.length)),
      Math.max(headers[2].length, ...rows.map((r) => r.raw.length)),
      Math.max(headers[3].length, ...rows.map((r) => r.gzip.length)),
      Math.max(headers[4].length, ...rows.map((r) => r.budget.length)),
    ];
    const fmtRow = (cols) => cols.map((c, i) => String(c).padEnd(widths[i])).join('  ');
    log(fmtRow(headers));
    log(widths.map((w) => '-'.repeat(w)).join('  '));
    for (const r of rows) {
      log(fmtRow([r.role, r.file, r.raw, r.gzip, r.budget]));
    }
    log('');
  }

  return {
    ok: errors.length === 0,
    errors,
    entry,
    chunks,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const result = checkBundleBudget();
  if (!result.ok) {
    console.error('Bundle budget check FAILED:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log('Bundle budget & offline asset verification PASSED.');
}
