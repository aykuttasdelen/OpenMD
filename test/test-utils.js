import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { 
  extractOutline, 
  calculateStats, 
  generateStandaloneHTML, 
  escapeHtml,
  toggleTaskInMarkdown,
  getBasename,
  getDirname,
  getImageExtension,
  resolveRelativeImagePath,
  buildOpenmdAssetUrl,
  resolvePreviewImageSrc,
  sanitizeMarkdownUrl,
  getExternalLinkHref,
  getNextUntitledTitle,
  hasMathSyntax,
  mergeHydratedTabs,
  slugifyHeading,
  createSlugger,
  parseRelativeMarkdownLink,
  isPathInsideDir
} from '../src/utils/markdownUtils.ts';
import {
  buildRichTextPayload,
  copyRichTextToClipboard
} from '../src/utils/richTextCopy.ts';
import { renderMarkdownForExport } from '../src/utils/exportRenderer.ts';
import { parseFrontmatter } from '../src/utils/frontmatterUtils.ts';
import { preprocessMdxForPreview } from '../src/utils/mdxUtils.ts';
import { splitMarkdownBlocks } from '../src/utils/previewBlocks.ts';
import {
  collectPreviewScrollAnchors,
  mapLineToPreviewScrollTop,
  mapPreviewScrollTopToLine,
  createScrollSyncGuard
} from '../src/utils/scrollSync.ts';
import {
  computeSmartEnter,
  computeListIndent
} from '../src/utils/editorCommands.ts';
import {
  findMarkdownTableRange,
  parseGfmTable,
  formatGfmTable
} from '../src/utils/tableFormatter.ts';
import {
  computeLivePreviewDecorations
} from '../src/utils/livePreviewUtils.ts';
import {
  DEFAULT_WELCOME_MARKDOWN
} from '../src/utils/defaultDocument.ts';

console.log('--- Testing Markdown Utilities ---');

// Test 1: extractOutline
const sampleMarkdown = `
# Başlık 1
Giriş paragrafı

## Alt Başlık 1.1 ##
Detaylar...

### Üçüncü Seviye
Daha fazla detay

## Alt Başlık 1.2
Sonuç
`;

const outline = extractOutline(sampleMarkdown);
assert.strictEqual(outline.length, 4, 'Should extract 4 headings');
assert.strictEqual(outline[0].text, 'Başlık 1');
assert.strictEqual(outline[0].level, 1);
assert.strictEqual(outline[1].text, 'Alt Başlık 1.1', 'Trailing hashes should be stripped');
assert.strictEqual(outline[1].level, 2);
assert.strictEqual(outline[2].text, 'Üçüncü Seviye');
assert.strictEqual(outline[2].level, 3);
assert.strictEqual(outline[3].text, 'Alt Başlık 1.2');
assert.strictEqual(outline[3].level, 2);
console.log('✓ extractOutline test passed');

// Test 2: calculateStats
const text = 'Bu bir test metnidir. Toplam kelime ve karakter sayıları hesaplanır.';
const stats = calculateStats(text);
assert.strictEqual(stats.words, 10, 'Should count 10 words');
assert(stats.chars > 50, 'Chars count should be greater than 50');
assert.strictEqual(stats.lines, 1, 'Should be 1 line');
assert.strictEqual(stats.readingTime, 1, 'Reading time should be at least 1 min');
console.log('✓ calculateStats test passed');

// Test 3: generateStandaloneHTML
const html = generateStandaloneHTML('Test Belgesi', '<p>Merhaba Dünya</p>', {
  katexCss: '.katex{display:inline}',
  lang: 'tr'
});
assert(html.includes('<!DOCTYPE html>'), 'HTML must include DOCTYPE');
assert(html.includes('<title>Test Belgesi</title>'), 'HTML must include title');
assert(html.includes('Merhaba Dünya'), 'HTML must include body content');
assert(html.includes('.katex{display:inline}'), 'HTML must inline provided KaTeX CSS');
assert(!html.includes('fonts.googleapis.com'), 'HTML must not reference fonts.googleapis.com');
assert(!html.includes('cdn.jsdelivr.net'), 'HTML must not reference cdn.jsdelivr.net');
assert(html.includes('.callout-note'), 'HTML must include callout styles');
assert(html.includes('.copy-code-btn'), 'HTML must include copy button print rules');
assert.strictEqual(
  escapeHtml('<script>"alert"&\'1\'</script>'),
  '&lt;script&gt;&quot;alert&quot;&amp;&#39;1&#39;&lt;/script&gt;',
  'escapeHtml must escape HTML meta-characters'
);
const xssHtml = generateStandaloneHTML('</title><script>alert(1)</script>', '<p>Safe</p>');
assert(!xssHtml.includes('</title><script>alert(1)</script>'), 'generateStandaloneHTML must escape title');
const enHtml = generateStandaloneHTML('Doc', '<p>Hi</p>', {
  katexCss: '.katex{display:inline}',
  lang: 'en'
});
assert(enHtml.includes('<html lang="en">'), 'HTML must respect lang option');
assert(enHtml.includes('.katex{display:inline}'), 'English HTML must inline provided KaTeX CSS');
assert(!enHtml.includes('fonts.googleapis.com'), 'English HTML must not reference fonts.googleapis.com');
assert(!enHtml.includes('cdn.jsdelivr.net'), 'English HTML must not reference cdn.jsdelivr.net');
console.log('✓ generateStandaloneHTML test passed');

// Test 1b: extractOutline with nested code fences
const codeFenceMarkdown = `
# Gerçek Başlık 1

\`\`\`bash
# Bu bir bash yorumudur, başlık değildir!
## Bu da kod içindedir
\`\`\`

## Gerçek Başlık 2

\`\`\`\`markdown
\`\`\`
# Bu da 4-backtick içinde bir başlıktır, outline olmamalı!
\`\`\`
\`\`\`\`

~~~python
# Python yorumu
print("test")
~~~

### Gerçek Başlık 3
`;

const outlineCode = extractOutline(codeFenceMarkdown);
assert.strictEqual(outlineCode.length, 3, 'Should ignore headings inside 3-backtick, 4-backtick, and tilde blocks');
assert.strictEqual(outlineCode[0].text, 'Gerçek Başlık 1');
assert.strictEqual(outlineCode[1].text, 'Gerçek Başlık 2');
assert.strictEqual(outlineCode[2].text, 'Gerçek Başlık 3');
console.log('✓ extractOutline with nested code fences test passed');

// Test 2b: calculateStats empty / whitespace
const emptyStats = calculateStats('');
assert.strictEqual(emptyStats.words, 0);
assert.strictEqual(emptyStats.chars, 0);
const whitespaceStats = calculateStats('   \n\t  \n  ');
assert.strictEqual(whitespaceStats.words, 0);
console.log('✓ calculateStats empty/whitespace test passed');

// Test 4: toggleTaskInMarkdown
const taskMarkdown = `\`\`\`bash
- [ ] code example
\`\`\`
- [ ] First task
  - [ ] Subtask
> - [ ] Task in quote
>> 1. [ ] Numbered task in quote
* [x] Star task
`;

// Toggle subtask (index 1) to checked
let toggled = toggleTaskInMarkdown(taskMarkdown, 1, true);
assert(toggled.includes('  - [x] Subtask'), 'Should check subtask at index 1');
assert(toggled.includes('- [ ] code example'), 'Should NOT toggle code example');

// Toggle quote task (index 2) to checked
toggled = toggleTaskInMarkdown(toggled, 2, true);
assert(toggled.includes('> - [x] Task in quote'), 'Should check quote task at index 2');

// Toggle star task (index 4) to unchecked
toggled = toggleTaskInMarkdown(toggled, 4, false);
assert(toggled.includes('* [ ] Star task'), 'Should uncheck star task at index 4');

console.log('✓ toggleTaskInMarkdown test passed');

// Test 5: Path helpers
assert.strictEqual(getBasename('/Users/test/doc.md'), 'doc.md');
assert.strictEqual(getBasename('C:\\Users\\test\\notes.markdown'), 'notes.markdown');
assert.strictEqual(getBasename('doc.md'), 'doc.md');
assert.strictEqual(getDirname('/Users/test/doc.md'), '/Users/test');
assert.strictEqual(getDirname('C:\\Users\\test\\notes.markdown'), 'C:\\Users\\test');
assert.strictEqual(getDirname('doc.md'), '');
console.log('✓ Path helpers test passed');

// Test 6: getImageExtension
assert.strictEqual(getImageExtension('image/png'), 'png');
assert.strictEqual(getImageExtension('image/jpeg'), 'jpg');
assert.strictEqual(getImageExtension('image/jpg'), 'jpg');
assert.strictEqual(getImageExtension('image/webp'), 'webp');
assert.strictEqual(getImageExtension('image/gif'), 'gif');
assert.strictEqual(getImageExtension('image/svg+xml'), 'svg');
assert.strictEqual(getImageExtension(''), 'png');
assert.strictEqual(getImageExtension(undefined), 'png');
console.log('✓ getImageExtension test passed');

// Test 7: Smart image paste assets workflow simulation
async function testSaveImageWorkflow() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-test-'));
  try {
    const assetsDir = path.join(tmpDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    const mimeType = 'image/png';
    const ext = getImageExtension(mimeType);
    const fakeBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const timestamp = Date.now();
    const fileName = `paste-${timestamp}.${ext}`;
    const filePath = path.join(assetsDir, fileName);

    const buffer = Buffer.from(fakeBase64, 'base64');
    await fs.writeFile(filePath, buffer);

    const relativePath = `assets/${fileName}`;
    assert(relativePath.startsWith('assets/paste-'));
    assert(relativePath.endsWith('.png'));

    const readBack = await fs.readFile(filePath);
    assert.strictEqual(readBack.length, buffer.length);
    console.log('✓ Smart image paste assets workflow test passed');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

await testSaveImageWorkflow();

// Test 8: resolveRelativeImagePath
assert.strictEqual(
  resolveRelativeImagePath('assets/paste-1.png', '/Users/test/workspace'),
  'file:///Users/test/workspace/assets/paste-1.png'
);
assert.strictEqual(
  resolveRelativeImagePath('./assets/paste-2.png', '/Users/test/workspace/'),
  'file:///Users/test/workspace/assets/paste-2.png'
);
assert.strictEqual(
  resolveRelativeImagePath('assets/paste-win.png', 'C:\\Users\\test\\docs'),
  'file:///C:/Users/test/docs/assets/paste-win.png'
);
assert.strictEqual(
  resolveRelativeImagePath('https://example.com/image.png', '/Users/test'),
  'https://example.com/image.png'
);
assert.strictEqual(
  resolveRelativeImagePath('data:image/png;base64,abc123==', '/Users/test'),
  'data:image/png;base64,abc123=='
);
assert.strictEqual(
  resolveRelativeImagePath('blob:http://localhost:5173/uuid', '/Users/test'),
  'blob:http://localhost:5173/uuid'
);
assert.strictEqual(
  resolveRelativeImagePath('file:///Users/test/already-file.png', '/Users/test'),
  'file:///Users/test/already-file.png'
);
assert.strictEqual(
  resolveRelativeImagePath('asset://localhost/Users/test/img.png', '/Users/test'),
  'asset://localhost/Users/test/img.png'
);
assert.strictEqual(
  resolveRelativeImagePath('assets/paste-no-base.png', undefined),
  'assets/paste-no-base.png'
);
assert.strictEqual(
  resolveRelativeImagePath('assets/T%C3%BCrk%C3%A7e_Belge/img.png', '/Users/test/workspace'),
  'file:///Users/test/workspace/assets/T%C3%BCrk%C3%A7e_Belge/img.png',
  'Already percent-encoded src must not be double-encoded to %25'
);
assert.strictEqual(resolveRelativeImagePath(''), '');
console.log('✓ resolveRelativeImagePath test passed');

// Test 9: isMarkdownFileName (Task 1: only .md and .mdx files)
import { 
  isMarkdownFileName, 
  getDefaultSaveFilePath, 
  hasUnsavedChanges, 
  getUnsavedTabs 
} from '../src/utils/markdownUtils.ts';
import {
  getTranslation,
  translations
} from '../src/i18n/translations.ts';
import {
  formatByteSize,
  formatRelativeTimestamp,
  buildCopyTabTitle,
  clampHistorySettings
} from '../src/utils/historyUtils.ts';
import {
  fuzzyScore,
  rankFuzzyItems
} from '../src/utils/fuzzySearch.ts';

assert.strictEqual(isMarkdownFileName('note.md'), true, 'Should accept .md');
assert.strictEqual(isMarkdownFileName('component.mdx'), true, 'Should accept .mdx');
assert.strictEqual(isMarkdownFileName('README.MD'), true, 'Should accept uppercase .MD');
assert.strictEqual(isMarkdownFileName('DOCS.MDX'), true, 'Should accept uppercase .MDX');
assert.strictEqual(isMarkdownFileName('script.js'), false, 'Should reject .js');
assert.strictEqual(isMarkdownFileName('image.png'), false, 'Should reject .png');
assert.strictEqual(isMarkdownFileName('data.json'), false, 'Should reject .json');
assert.strictEqual(isMarkdownFileName('document.pdf'), false, 'Should reject .pdf');
assert.strictEqual(isMarkdownFileName('notes.txt'), false, 'Should reject .txt');
assert.strictEqual(isMarkdownFileName(''), false, 'Should reject empty string');
console.log('✓ isMarkdownFileName test passed');

// Test 10: getDefaultSaveFilePath (Task 3: default save location)
assert.strictEqual(
  getDefaultSaveFilePath('/Users/test/Documents/Notes', 'Untitled.md'),
  '/Users/test/Documents/Notes/Untitled.md'
);
assert.strictEqual(
  getDefaultSaveFilePath('/Users/test/Documents/Notes/', 'Yeni Belge.md'),
  '/Users/test/Documents/Notes/Yeni Belge.md'
);
assert.strictEqual(
  getDefaultSaveFilePath('C:\\Users\\test\\Documents\\Notes', 'Untitled.md'),
  'C:\\Users\\test\\Documents\\Notes\\Untitled.md'
);
console.log('✓ getDefaultSaveFilePath test passed');

// Test 11: hasUnsavedChanges and getUnsavedTabs (Task 2: unsaved workspace warning)
const sampleTabs = [
  { id: '1', title: 'Doc 1.md', isModified: false, content: 'a', savedContent: 'a' },
  { id: '2', title: 'Doc 2.md', isModified: true, content: 'b', savedContent: '' },
  { id: '3', title: 'Doc 3.md', isModified: false, content: 'c', savedContent: 'c' }
];
assert.strictEqual(hasUnsavedChanges(sampleTabs), true);
assert.strictEqual(getUnsavedTabs(sampleTabs).length, 1);
assert.strictEqual(getUnsavedTabs(sampleTabs)[0].id, '2');

const cleanTabs = [
  { id: '1', title: 'Doc 1.md', isModified: false, content: 'a', savedContent: 'a' }
];
assert.strictEqual(hasUnsavedChanges(cleanTabs), false);
assert.strictEqual(getUnsavedTabs(cleanTabs).length, 0);
console.log('✓ hasUnsavedChanges and getUnsavedTabs tests passed');

// Test 12: i18n Translation System & Dictionary Parity (Task 4)
assert.strictEqual(getTranslation('tr', 'app.untitled'), 'İsimsiz');
assert.strictEqual(getTranslation('en', 'app.untitled'), 'Untitled');
assert.strictEqual(
  getTranslation('tr', 'app.unsavedWorkspaceMsg', { count: 3 }).includes('3'),
  true,
  'Turkish count parameter should be interpolated'
);
assert.strictEqual(
  getTranslation('en', 'app.unsavedWorkspaceMsg', { count: 3 }).includes('3'),
  true,
  'English count parameter should be interpolated'
);

const trKeys = Object.keys(translations.tr);
const enKeys = Object.keys(translations.en);

assert.strictEqual(trKeys.length, enKeys.length, `Key counts must match (TR: ${trKeys.length}, EN: ${enKeys.length})`);
for (const key of trKeys) {
  assert(key in translations.en, `Key "${key}" in Turkish must also exist in English dictionary`);
  assert(translations.en[key].length > 0, `English translation for "${key}" must not be empty`);
  assert(translations.tr[key].length > 0, `Turkish translation for "${key}" must not be empty`);
}

const requiredHistoryKeys = [
  'titlebar.history',
  'command.versionHistory',
  'command.recoverDeleted',
  'settings.historyTitle',
  'settings.historyEnabled',
  'settings.historyEnabledDesc',
  'settings.historyMaxVersions',
  'settings.historyMaxVersionsDesc',
  'settings.historyAutosaveInterval',
  'settings.historyAutosaveIntervalDesc',
  'settings.historyMinutes',
  'settings.historyStorageStats',
  'settings.historyClearAll',
  'settings.historyClearAllConfirm',
  'settings.historyCleared',
  'history.title',
  'history.tabCurrentFile',
  'history.tabDeletedFiles',
  'history.triggerInitial',
  'history.triggerManual',
  'history.triggerAutosave',
  'history.triggerPreRestore',
  'history.viewDiff',
  'history.viewContent',
  'history.diffDirection',
  'history.diffStats',
  'history.diffTruncated',
  'history.openCopyBtn',
  'history.restoreBtn',
  'history.recoverOriginal',
  'history.recoverToFolder',
  'history.removeDeletedHistory'
];
for (const key of requiredHistoryKeys) {
  assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist and be non-empty`);
  assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist and be non-empty`);
}
console.log(`✓ i18n translation system passed with ${trKeys.length} matching keys`);

// Test 13: Simulated Directory Scan with .md / .mdx filter
async function testScanDirectoryFilter() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-filter-test-'));
  try {
    await fs.writeFile(path.join(tmpDir, 'document.md'), '# Markdown');
    await fs.writeFile(path.join(tmpDir, 'guide.mdx'), '# MDX component');
    await fs.writeFile(path.join(tmpDir, 'styles.css'), 'body {}');
    await fs.writeFile(path.join(tmpDir, 'package.json'), '{}');
    await fs.writeFile(path.join(tmpDir, 'photo.png'), '');

    const subDir = path.join(tmpDir, 'subfolder');
    await fs.mkdir(subDir);
    await fs.writeFile(path.join(subDir, 'subdoc.md'), '# Sub Markdown');
    await fs.writeFile(path.join(subDir, 'script.js'), 'console.log()');

    // Add an empty folder (newly created)
    const emptySubDir = path.join(tmpDir, 'empty-notes');
    await fs.mkdir(emptySubDir);

    // Add a folder with ONLY non-markdown files (e.g. assets)
    const assetsDir = path.join(tmpDir, 'assets');
    await fs.mkdir(assetsDir);
    await fs.writeFile(path.join(assetsDir, 'logo.png'), '');
    await fs.writeFile(path.join(assetsDir, 'script.js'), '');

    // Simulate improved scanDirectory logic with directory pruning
    async function scan(dir, markdownOnly = true) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const items = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const children = await scan(full, markdownOnly);
          if (markdownOnly) {
            if (children.length === 0) {
              const rawSubEntries = await fs.readdir(full).catch(() => []);
              const validRaw = rawSubEntries.filter(name => !name.startsWith('.') && name !== 'node_modules');
              if (validRaw.length > 0) {
                // Folder only has non-markdown files, prune it!
                continue;
              }
            }
          }
          items.push({ name: entry.name, isDirectory: true, children });
        } else {
          if (markdownOnly && !isMarkdownFileName(entry.name)) {
            continue;
          }
          items.push({ name: entry.name, isDirectory: false });
        }
      }
      return items;
    }

    const filtered = await scan(tmpDir, true);
    const topLevelFiles = filtered.filter(i => !i.isDirectory).map(i => i.name);
    assert.deepStrictEqual(topLevelFiles.sort(), ['document.md', 'guide.mdx'].sort());

    const dirNames = filtered.filter(i => i.isDirectory).map(i => i.name);
    assert(dirNames.includes('subfolder'), 'Subfolder containing subdoc.md must be kept');
    assert(dirNames.includes('empty-notes'), 'Genuinely empty folder must be kept so users can create files in it');
    assert(!dirNames.includes('assets'), 'Folder containing only non-markdown files must be pruned from markdown view');

    const subFolder = filtered.find(i => i.name === 'subfolder');
    assert(subFolder, 'Subfolder should exist');
    const subFiles = subFolder.children.filter(i => !i.isDirectory).map(i => i.name);
    assert.deepStrictEqual(subFiles, ['subdoc.md'], 'Only subdoc.md should be in subfolder');

    console.log('✓ Directory scan filtering simulation with asset pruning test passed');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

await testScanDirectoryFilter();

// Test 14: Collision-Free Path Generation for Auto-Save
async function testCollisionFreePathGeneration() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-collision-test-'));
  try {
    async function getAvailablePath(dirPath, fileName) {
      let candidate = fileName;
      const ext = path.extname(fileName) || '.md';
      const base = path.basename(fileName, ext);
      let counter = 1;
      let fullPath = path.join(dirPath, candidate);

      while (await fs.stat(fullPath).then(() => true).catch(() => false)) {
        counter++;
        candidate = `${base} ${counter}${ext}`;
        fullPath = path.join(dirPath, candidate);
      }
      return fullPath;
    }

    // Step 1: Initial available path should be the requested filename
    const path1 = await getAvailablePath(tmpDir, 'Untitled.md');
    assert.strictEqual(path.basename(path1), 'Untitled.md');
    await fs.writeFile(path1, '# Existing Note 1');

    // Step 2: Next available path must NOT overwrite existing file
    const path2 = await getAvailablePath(tmpDir, 'Untitled.md');
    assert.strictEqual(path.basename(path2), 'Untitled 2.md');
    await fs.writeFile(path2, '# Existing Note 2');

    // Step 3: Next available path should increment to 3
    const path3 = await getAvailablePath(tmpDir, 'Untitled.md');
    assert.strictEqual(path.basename(path3), 'Untitled 3.md');

    // Verify existing files were preserved intact
    const note1 = await fs.readFile(path1, 'utf-8');
    assert.strictEqual(note1, '# Existing Note 1');

    console.log('✓ Collision-free path generation test passed');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

await testCollisionFreePathGeneration();

// Test 15: Unsaved Save-All Abort Safety
function simulateSaveAll(tabs, saveDialogResults) {
  let dialogCallCount = 0;
  const savedTabs = [...tabs];

  for (let i = 0; i < savedTabs.length; i++) {
    const tab = savedTabs[i];
    if (!tab.isModified) continue;

    let targetPath = tab.filePath;
    if (!targetPath) {
      const result = saveDialogResults[dialogCallCount++];
      if (!result) {
        // User canceled dialog! Abort!
        return { aborted: true, tabs: savedTabs };
      }
      targetPath = result;
    }
    savedTabs[i] = { ...tab, filePath: targetPath, isModified: false };
  }

  return { aborted: false, tabs: savedTabs };
}

const mockTabs = [
  { id: '1', title: 'Doc 1.md', isModified: true, filePath: undefined },
  { id: '2', title: 'Doc 2.md', isModified: true, filePath: undefined }
];

// If user cancels first dialog (null)
const resultCanceled = simulateSaveAll(mockTabs, [null]);
assert.strictEqual(resultCanceled.aborted, true, 'Save all must abort when dialog canceled');
assert.strictEqual(resultCanceled.tabs[0].isModified, true, 'Tab 1 must still be marked modified');

// If user saves both files
const resultSuccess = simulateSaveAll(mockTabs, ['/path/Doc 1.md', '/path/Doc 2.md']);
assert.strictEqual(resultSuccess.aborted, false, 'Save all should succeed');
assert.strictEqual(resultSuccess.tabs[0].isModified, false);
assert.strictEqual(resultSuccess.tabs[1].isModified, false);
console.log('✓ Unsaved save-all abort safety test passed');

// Test 16: getNextUntitledTitle collision-free numbering
assert.strictEqual(getNextUntitledTitle([], 'İsimsiz'), 'İsimsiz.md');
assert.strictEqual(getNextUntitledTitle(['İsimsiz.md'], 'İsimsiz'), 'İsimsiz 2.md');
assert.strictEqual(getNextUntitledTitle(['İsimsiz.md', 'İsimsiz 2.md'], 'İsimsiz'), 'İsimsiz 3.md');
assert.strictEqual(getNextUntitledTitle(['İsimsiz.md', 'İsimsiz2.md'], 'İsimsiz'), 'İsimsiz 3.md');
assert.strictEqual(getNextUntitledTitle(['/Users/aykut/Documents/İsimsiz.md', 'İsimsiz 2.md'], 'İsimsiz'), 'İsimsiz 3.md');
assert.strictEqual(getNextUntitledTitle(['Untitled.md'], 'Untitled'), 'Untitled 2.md');
console.log('✓ getNextUntitledTitle collision-free numbering test passed');

// Test 17: OCR PDF Image Extraction & Assets Resolution Workflow
async function testOCRImageExtractionWorkflow() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-ocr-test-'));
  try {
    const assetsDir = path.join(tmpDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    // Simulate extracted assets written to disk
    const asset1Name = 'document_ocr-p1-1.png';
    const asset2Name = 'document_ocr-p2-1.jpg';
    await fs.writeFile(path.join(assetsDir, asset1Name), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await fs.writeFile(path.join(assetsDir, asset2Name), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));

    // Simulate OCR generated Markdown output
    const ocrMarkdown = `# Rapor Başlığı

Giriş paragrafı ve belge içeriği.

![Görsel](assets/${asset1Name})

İkinci sayfa içeriği ve ek grafik.

![Görsel](assets/${asset2Name})
`;

    // 1. Verify Outline extraction works correctly with images present
    const outline = extractOutline(ocrMarkdown);
    assert.strictEqual(outline.length, 1);
    assert.strictEqual(outline[0].text, 'Rapor Başlığı');

    // 2. Verify Stats calculation handles image tags properly
    const stats = calculateStats(ocrMarkdown);
    assert.strictEqual(stats.lines, 10);
    assert(stats.words > 10);

    // 3. Verify Relative Image Path resolution relative to document destination dir
    const docFilePath = path.join(tmpDir, 'document_ocr (OCR).md');
    const docDir = path.dirname(docFilePath);

    const resolvedSrc1 = resolveRelativeImagePath(`assets/${asset1Name}`, docDir);
    const resolvedSrc2 = resolveRelativeImagePath(`assets/${asset2Name}`, docDir);

    assert(resolvedSrc1.startsWith('file://'), 'Resolved path must use file:// protocol');
    assert(resolvedSrc1.includes(asset1Name), 'Resolved path must contain asset name');
    assert(resolvedSrc2.includes(asset2Name), 'Resolved path must contain asset name');

    // 4. Verify i18n keys for OCR Image Extraction and Placement exist in both TR and EN
    assert(getTranslation('tr', 'ocr.extractImages').length > 0);
    assert(getTranslation('tr', 'ocr.extractImagesDesc').length > 0);
    assert(getTranslation('en', 'ocr.extractImages').length > 0);
    assert(getTranslation('en', 'ocr.extractImagesDesc').length > 0);
    assert(getTranslation('tr', 'ocr.placement').length > 0);
    assert(getTranslation('tr', 'ocr.placementFolderOnly').length > 0);
    assert(getTranslation('tr', 'ocr.placementPageEnd').length > 0);
    assert(getTranslation('tr', 'ocr.placementDocEnd').length > 0);
    assert(getTranslation('tr', 'ocr.placementInline').length > 0);
    assert(getTranslation('en', 'ocr.placement').length > 0);
    assert(getTranslation('en', 'ocr.placementFolderOnly').length > 0);
    assert(getTranslation('en', 'ocr.placementPageEnd').length > 0);
    assert(getTranslation('en', 'ocr.placementDocEnd').length > 0);
    assert(getTranslation('en', 'ocr.placementInline').length > 0);

    console.log('✓ OCR PDF Image Extraction & Assets Resolution test passed');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

await testOCRImageExtractionWorkflow();

// Test 18: Native OCR Engine End-to-End Image Extraction Test (macOS)
async function testNativeOCREngineE2E() {
  if (process.platform !== 'darwin') return;
  const ocrSwift = path.resolve('src-tauri/native/ocr_engine.swift');
  const cachedOcrBin = path.join(os.tmpdir(), 'openmd_ocr_engine');
  try {
    await fs.access(ocrSwift);
    const swiftStat = await fs.stat(ocrSwift);
    const binStat = await fs.stat(cachedOcrBin).catch(() => null);
    if (!binStat || swiftStat.mtimeMs > binStat.mtimeMs) {
      execFileSync('swiftc', ['-O', ocrSwift, '-o', cachedOcrBin], { encoding: 'utf8' });
    }
  } catch (err) {
    console.log('ℹ swiftc or ocr_engine.swift not available; skipping native E2E test:', err.message);
    return;
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-native-ocr-'));
  const pdfPath = path.join(tmpDir, 'Türkçe Belge (Örnek).pdf');
  const outDir = path.join(tmpDir, 'output');

  try {
    // Generate sample PDF via swift
    const genScript = `
import Foundation
import CoreGraphics
var mediaBox = CGRect(x: 0, y: 0, width: 400, height: 400)
let consumer = CGDataConsumer(url: URL(fileURLWithPath: "${pdfPath}") as CFURL)!
let ctx = CGContext(consumer: consumer, mediaBox: &mediaBox, nil)!
ctx.beginPDFPage(nil)
let cs = CGColorSpaceCreateDeviceRGB()
let imgCtx = CGContext(data: nil, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 256, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
imgCtx.setFillColor(red: 1, green: 0, blue: 0, alpha: 1)
imgCtx.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
let img = imgCtx.makeImage()!
ctx.draw(img, in: CGRect(x: 50, y: 50, width: 100, height: 100))
ctx.endPDFPage()
ctx.closePDF()
`;
    execFileSync('swift', ['-e', genScript], { encoding: 'utf8' });

    // 1. Run with extractImages: true (default placement: folderOnly - Option B)
    const stdout = execFileSync(cachedOcrBin, [
      '--input', pdfPath,
      '--output-dir', outDir,
      '--extract-images', 'true'
    ], { encoding: 'utf8' });

    const lines = stdout.trim().split('\n');
    const resultLine = lines.find(l => l.includes('"type":"result"'));
    assert(resultLine, 'ocr_engine must output a result payload');
    const parsed = JSON.parse(resultLine);
    assert.strictEqual(parsed.success, true);
    assert(parsed.extractedImages && parsed.extractedImages.length > 0, 'Extracted images must not be empty');
    assert.strictEqual(
      parsed.extractedImages[0],
      'assets/Turkce_Belge_Ornek/Turkce_Belge_Ornek-p1-1.png',
      'Extracted image path must be sanitized to clean ASCII subfolder and filename'
    );
    // Option B: Folder only, does not pollute or break the markdown text flow
    assert(
      !parsed.markdown.includes('![Görsel]('),
      'In default folderOnly mode, markdown must remain clean without inline image links'
    );

    const assetOnDisk = path.join(outDir, parsed.extractedImages[0]);
    const stat = await fs.stat(assetOnDisk);
    assert(stat.size > 0, 'Extracted asset file must exist and be non-empty');

    // 2. Run with --placement inline
    const inlineOutDir = path.join(tmpDir, 'inline_output');
    const stdoutInline = execFileSync(cachedOcrBin, [
      '--input', pdfPath,
      '--output-dir', inlineOutDir,
      '--extract-images', 'true',
      '--placement', 'inline'
    ], { encoding: 'utf8' });
    const parsedInline = JSON.parse(stdoutInline.trim().split('\n').find(l => l.includes('"type":"result"')));
    assert.strictEqual(parsedInline.success, true);
    assert(
      parsedInline.markdown.includes('![Görsel](assets/Turkce_Belge_Ornek/Turkce_Belge_Ornek-p1-1.png)'),
      'In inline mode, markdown must embed image links directly'
    );

    // 3. Run with --placement docEnd
    const docEndOutDir = path.join(tmpDir, 'docend_output');
    const stdoutDocEnd = execFileSync(cachedOcrBin, [
      '--input', pdfPath,
      '--output-dir', docEndOutDir,
      '--extract-images', 'true',
      '--placement', 'docEnd'
    ], { encoding: 'utf8' });
    const parsedDocEnd = JSON.parse(stdoutDocEnd.trim().split('\n').find(l => l.includes('"type":"result"')));
    assert.strictEqual(parsedDocEnd.success, true);
    assert(
      parsedDocEnd.markdown.includes('## Belge Görselleri') && parsedDocEnd.markdown.includes('assets/Turkce_Belge_Ornek/Turkce_Belge_Ornek-p1-1.png'),
      'In docEnd mode, markdown must collect images at document end'
    );

    // 4. Run with extractImages: false
    const stdoutNoImg = execFileSync(cachedOcrBin, [
      '--input', pdfPath,
      '--output-dir', path.join(tmpDir, 'no_img_out'),
      '--extract-images', 'false'
    ], { encoding: 'utf8' });
    const parsedNoImg = JSON.parse(stdoutNoImg.trim().split('\n').find(l => l.includes('"type":"result"')));
    assert.strictEqual(parsedNoImg.success, true);
    assert.strictEqual(parsedNoImg.extractedImages.length, 0);

    console.log('✓ Native OCR Engine End-to-End Image Extraction test passed');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

await testNativeOCREngineE2E();

// Test 19: Version History Pure Utilities (historyUtils)
assert.strictEqual(formatByteSize(0), '0 B');
assert.strictEqual(formatByteSize(512), '512 B');
assert.strictEqual(formatByteSize(1536), '1.5 KB');
assert.strictEqual(formatByteSize(2 * 1024 * 1024), '2.0 MB');

assert.strictEqual(formatRelativeTimestamp(10_000, 'tr', 40_000), 'Az önce');
assert.strictEqual(formatRelativeTimestamp(10_000, 'en', 40_000), 'Just now');
assert.strictEqual(formatRelativeTimestamp(0, 'tr', 5 * 60_000), '5 dk önce');
assert.strictEqual(formatRelativeTimestamp(0, 'en', 5 * 60_000), '5 min ago');
assert.strictEqual(formatRelativeTimestamp(0, 'tr', 2 * 3600_000), '2 sa önce');
assert.strictEqual(formatRelativeTimestamp(0, 'en', 2 * 3600_000), '2h ago');
const oldDateLabel = formatRelativeTimestamp(new Date(2026, 10, 1, 9, 15).getTime(), 'en', new Date(2026, 10, 21, 14, 0).getTime());
assert(oldDateLabel.length > 0 && !oldDateLabel.includes('ago'), 'Older timestamps should format as localized date/time');

const sampleTime = new Date(2026, 10, 21, 14, 32).getTime();
assert.strictEqual(buildCopyTabTitle('notes.md', sampleTime, 'tr'), 'notes (14-32 kopya).md');
assert.strictEqual(buildCopyTabTitle('notes.md', sampleTime, 'en'), 'notes (14-32 copy).md');
assert(buildCopyTabTitle('notes.md', sampleTime, 'en').endsWith('(14-32 copy).md'));
assert.strictEqual(buildCopyTabTitle('guide.mdx', sampleTime, 'tr'), 'guide (14-32 kopya).mdx');
assert.strictEqual(buildCopyTabTitle('guide.mdx', sampleTime, 'en'), 'guide (14-32 copy).mdx');

assert.deepStrictEqual(
  clampHistorySettings({ enabled: true, maxVersionsPerFile: 1, autosaveIntervalMinutes: 99 }),
  { enabled: true, maxVersionsPerFile: 5, autosaveIntervalMinutes: 60 }
);
assert.deepStrictEqual(
  clampHistorySettings({ enabled: false, maxVersionsPerFile: 250.4, autosaveIntervalMinutes: 0.2 }),
  { enabled: false, maxVersionsPerFile: 200, autosaveIntervalMinutes: 1 }
);
assert.deepStrictEqual(
  clampHistorySettings({ enabled: true, maxVersionsPerFile: 49.6, autosaveIntervalMinutes: 4.6 }),
  { enabled: true, maxVersionsPerFile: 50, autosaveIntervalMinutes: 5 }
);
console.log('✓ Version history utilities (historyUtils) test passed');

// Test 20: buildOpenmdAssetUrl and resolvePreviewImageSrc
const trAssetUrl = buildOpenmdAssetUrl('assets/türkçe görsel.png', '/Users/test');
assert.strictEqual(
  trAssetUrl,
  `openmd-asset://localhost/image?src=${encodeURIComponent('assets/türkçe görsel.png')}&dirs=${encodeURIComponent('/Users/test')}`,
  'buildOpenmdAssetUrl must produce percent-encoded openmd-asset://localhost/image URL'
);
assert(trAssetUrl.includes('%20'), 'Spaces must be percent-encoded as %20, not +');
assert.strictEqual(
  buildOpenmdAssetUrl('assets/a+b c.png', '/Users/test'),
  `openmd-asset://localhost/image?src=${encodeURIComponent('assets/a+b c.png')}&dirs=${encodeURIComponent('/Users/test')}`,
  'Literal + must be encoded as %2B and spaces as %20'
);
assert.strictEqual(
  buildOpenmdAssetUrl('assets/ok.png'),
  `openmd-asset://localhost/image?src=${encodeURIComponent('assets/ok.png')}`,
  'dirs param must be omitted when searchDirs is not provided'
);
assert.strictEqual(
  resolvePreviewImageSrc('https://example.com/pic.png', '/Users/test', '/Users/root', true),
  'https://example.com/pic.png',
  'https:// URLs must be preserved untouched'
);
assert.strictEqual(
  resolvePreviewImageSrc('http://example.com/pic.png', '/Users/test', '/Users/root', true),
  'http://example.com/pic.png',
  'http:// URLs must be preserved untouched'
);
assert.strictEqual(
  resolvePreviewImageSrc('data:image/png;base64,abc123==', '/Users/test', '/Users/root', true),
  'data:image/png;base64,abc123==',
  'data: URLs must be preserved untouched'
);
assert.strictEqual(
  resolvePreviewImageSrc('blob:http://localhost:5173/id', '/Users/test', '/Users/root', true),
  'blob:http://localhost:5173/id',
  'blob: URLs must be preserved untouched'
);
assert.strictEqual(
  resolvePreviewImageSrc('openmd-asset://localhost/image?src=/Users/victim/secret.png', '/Users/test', '/Users/root', true),
  '',
  'Untrusted raw openmd-asset:// URLs in Markdown must be blocked'
);
assert.strictEqual(
  resolvePreviewImageSrc('  OPENMD-ASSET://localhost/image?src=ok.png', '/Users/test', '/Users/root', true),
  '',
  'Case/whitespace variants of openmd-asset:// URLs must be blocked'
);
assert.strictEqual(
  resolvePreviewImageSrc('http://openmd-asset.localhost/image?src=ok.png', '/Users/test', '/Users/root', true),
  '',
  'http://openmd-asset.localhost URLs in Markdown must be blocked'
);
assert.strictEqual(
  resolvePreviewImageSrc('https://openmd-asset.localhost/image?src=ok.png', '/Users/test', '/Users/root', false),
  '',
  'https://openmd-asset.localhost URLs in Markdown must be blocked in all modes'
);
assert.strictEqual(
  resolvePreviewImageSrc('assets/türkçe görsel.png', '/Users/test', '/Users/root', true),
  buildOpenmdAssetUrl('assets/türkçe görsel.png', '/Users/root'),
  'In Tauri mode, relative paths must use buildOpenmdAssetUrl with searchDirs'
);
assert.strictEqual(
  resolvePreviewImageSrc('assets/paste-1.png', '/Users/test/workspace', undefined, false),
  'file:///Users/test/workspace/assets/paste-1.png',
  'In web mode, relative paths must fall back to resolveRelativeImagePath'
);
console.log('✓ buildOpenmdAssetUrl and resolvePreviewImageSrc test passed');

// Test 21: sanitizeMarkdownUrl and getExternalLinkHref
const blockedUrls = [
  'javascript:alert(1)',
  '  JaVaScRiPt:alert(1)',
  '\tjava\nscript:alert(1)',
  '\u0000javascript:alert(1)',
  'ht\ttps://example.com',
  'vbscript:msgbox(1)',
  'data:text/html,<script>alert(1)</script>',
  'data:image/svg+xml;base64,PHN2Zz4='
];
for (const url of blockedUrls) {
  assert.strictEqual(
    sanitizeMarkdownUrl(url),
    '',
    `sanitizeMarkdownUrl must block ${JSON.stringify(url)}`
  );
}

const allowedUrls = [
  'https://example.com',
  'http://localhost:3000/a',
  'mailto:test@example.com',
  '#section-1',
  './assets/img.png',
  '../doc.md',
  'openmd-asset://localhost/image?src=a.png',
  'data:image/png;base64,abc123=='
];
for (const url of allowedUrls) {
  assert.strictEqual(
    sanitizeMarkdownUrl(url),
    url,
    `sanitizeMarkdownUrl must allow ${JSON.stringify(url)}`
  );
}

assert.strictEqual(getExternalLinkHref('https://example.com'), 'https://example.com');
assert.strictEqual(getExternalLinkHref('http://localhost:3000/a'), 'http://localhost:3000/a');
assert.strictEqual(getExternalLinkHref('mailto:test@example.com'), 'mailto:test@example.com');
assert.strictEqual(getExternalLinkHref('#section-1'), null);
assert.strictEqual(getExternalLinkHref('./assets/img.png'), null);
assert.strictEqual(getExternalLinkHref('../doc.md'), null);
assert.strictEqual(getExternalLinkHref('javascript:alert(1)'), null);
assert.strictEqual(getExternalLinkHref('vbscript:msgbox(1)'), null);
assert.strictEqual(getExternalLinkHref('data:text/html,<script>alert(1)</script>'), null);
assert.strictEqual(getExternalLinkHref('data:image/png;base64,abc123=='), null);
assert.strictEqual(getExternalLinkHref('openmd-asset://localhost/image?src=a.png'), null);
assert.strictEqual(getExternalLinkHref('mailto:a@b.com\r\nbcc=evil@example.com'), null);
assert.strictEqual(getExternalLinkHref('https://example.com\t/path'), null);
assert.strictEqual(getExternalLinkHref(undefined), null);
assert.strictEqual(getExternalLinkHref(''), null);
console.log('✓ sanitizeMarkdownUrl and getExternalLinkHref test passed');

// Test 22: hasMathSyntax detection for lazy KaTeX loading
assert.strictEqual(hasMathSyntax(''), false, 'Empty content must not trigger math loading');
assert.strictEqual(
  hasMathSyntax('# Heading\n\nPlain text with **bold**, [link](https://example.com), and `code`.'),
  false,
  'Plain markdown without math delimiters must not trigger math loading'
);
assert.strictEqual(hasMathSyntax('Inline math $x^2 + y^2 = z^2$ here'), true, 'Inline $...$ must be detected');
assert.strictEqual(hasMathSyntax('Block math\n$$\n\\int_0^1 x\\,dx\n$$'), true, 'Block $$...$$ must be detected');
assert.strictEqual(hasMathSyntax('LaTeX inline \\(a + b\\)'), true, 'LaTeX \\(...\\) must be detected');
assert.strictEqual(hasMathSyntax('LaTeX display \\[a + b\\]'), true, 'LaTeX \\[...\\] must be detected');
console.log('✓ hasMathSyntax test passed');

// Test 23: Offline font cleanup & lazy Mermaid/KaTeX imports
const indexHtmlContent = await fs.readFile(path.resolve('index.html'), 'utf-8');
assert(!/fonts\.googleapis\.com/i.test(indexHtmlContent), 'index.html must not reference fonts.googleapis.com');
assert(!/fonts\.gstatic\.com/i.test(indexHtmlContent), 'index.html must not reference fonts.gstatic.com');

const indexCssContent = await fs.readFile(path.resolve('src/index.css'), 'utf-8');
assert(!/katex\/dist\/katex\.min\.css/.test(indexCssContent), 'src/index.css must not statically import katex.min.css');
assert(/highlight\.js\/styles\/github-dark\.css/.test(indexCssContent), 'src/index.css must keep highlight.js theme');

const previewSource = await fs.readFile(path.resolve('src/components/Preview.tsx'), 'utf-8');
assert(!/^\s*import\s+mermaid\s+from\s+['"]mermaid['"]/m.test(previewSource), 'Preview.tsx must not statically import mermaid');
assert(!/^\s*import\s+remarkMath\s+from\s+['"]remark-math['"]/m.test(previewSource), 'Preview.tsx must not statically import remark-math');
assert(!/^\s*import\s+rehypeKatex\s+from\s+['"]rehype-katex['"]/m.test(previewSource), 'Preview.tsx must not statically import rehype-katex');
assert(/import\(\s*['"]mermaid['"]\s*\)/.test(previewSource), 'Preview.tsx must dynamically import mermaid');
assert(/import\(\s*['"]remark-math['"]\s*\)/.test(previewSource), 'Preview.tsx must dynamically import remark-math');
assert(/import\(\s*['"]rehype-katex['"]\s*\)/.test(previewSource), 'Preview.tsx must dynamically import rehype-katex');
assert(/import\(\s*['"]katex\/dist\/katex\.min\.css['"]\s*\)/.test(previewSource), 'Preview.tsx must dynamically import katex CSS');
console.log('✓ Offline fonts & lazy Mermaid/KaTeX source guards test passed');

// Test 24: Mode-independent offline export renderer (Node, no DOM)
const exportedHtml = await renderMarkdownForExport(
  '# Title\n\n> [!NOTE]\n> Hello\n\nInline $E = mc^2$\n\n[Bad](javascript:alert(1))\n\n![x](openmd-asset://localhost/image?src=secret.png)\n\n![x](https://openmd-asset.localhost/image?src=secret.png)'
);
assert(exportedHtml.includes('<h1 id="title">Title</h1>'), 'Export renderer must render h1 heading with slug id');
assert(exportedHtml.includes('callout-note'), 'Export renderer must render callout-note div');
assert(exportedHtml.includes('class="katex"'), 'Export renderer must render KaTeX markup');
assert(!exportedHtml.includes('<pre># Title'), 'Export renderer must not fall back to escaped <pre> markdown');
assert(!/javascript:/i.test(exportedHtml), 'Export renderer must strip javascript: URLs');
assert(!/openmd-asset:/i.test(exportedHtml), 'Export renderer must strip raw openmd-asset: image URLs');
assert(!/openmd-asset\.localhost/i.test(exportedHtml), 'Export renderer must strip openmd-asset.localhost image URLs');

const exportedWithExtras = await renderMarkdownForExport(
  '![Local](assets/pic.png)\n\n```mermaid\ngraph TD;\nA-->B;\n```',
  {
    baseDir: '/docs',
    inlineLocalImages: true,
    readImageBase64: async (src, baseDir) => {
      assert.strictEqual(src, 'assets/pic.png');
      assert.strictEqual(baseDir, '/docs');
      return 'data:image/png;base64,iVBORw0KGgo=';
    },
    renderMermaid: async (code) => {
      assert(code.includes('A-->B;'));
      return '<svg class="mock-mermaid"><text>A-&gt;B</text></svg>';
    },
  }
);
assert(
  exportedWithExtras.includes('src="data:image/png;base64,iVBORw0KGgo="'),
  'Export renderer must inline local images via readImageBase64'
);
assert(
  exportedWithExtras.includes('<svg class="mock-mermaid">'),
  'Export renderer must replace mermaid blocks using renderMermaid'
);

const tauriBridgeSource = await fs.readFile(path.resolve('src/api/tauriBridge.ts'), 'utf-8');
assert(!tauriBridgeSource.includes('setTimeout(cleanup, 2000)'), 'tauriBridge exportPDF must not clean up iframe after 2000ms');
assert(tauriBridgeSource.includes('120_000'), 'tauriBridge exportPDF must use 120_000ms safety timeout');
assert(tauriBridgeSource.includes('afterprint'), 'tauriBridge exportPDF must listen for afterprint');
assert(tauriBridgeSource.includes("'focus'"), 'tauriBridge exportPDF must listen for window focus after print');
console.log('✓ Mode-independent offline export renderer & print lifecycle test passed');

// Test 25: Task 7 ErrorBoundary, StatusBar cursor isolation, Editor dropTabState, and App.tsx listener/draft hardening
const requiredTask7Keys = [
  'errorBoundary.title',
  'errorBoundary.desc',
  'errorBoundary.reload',
  'errorBoundary.copyDetails',
  'errorBoundary.copied',
  'status.historyUnavailable',
  'status.autoSaveError'
];
for (const key of requiredTask7Keys) {
  assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist and be non-empty`);
  assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist and be non-empty`);
}

const errorBoundarySource = await fs.readFile(path.resolve('src/components/ErrorBoundary.tsx'), 'utf-8');
assert(/getDerivedStateFromError/.test(errorBoundarySource), 'ErrorBoundary must implement getDerivedStateFromError');
assert(/componentDidCatch/.test(errorBoundarySource), 'ErrorBoundary must implement componentDidCatch');
assert(/window\.location\.reload/.test(errorBoundarySource), 'ErrorBoundary must provide reload action');
assert(/navigator\.clipboard\.writeText/.test(errorBoundarySource), 'ErrorBoundary must copy error details to clipboard');
assert(/getTranslation/.test(errorBoundarySource), 'ErrorBoundary must localize strings via translations');

const mainSource = await fs.readFile(path.resolve('src/main.tsx'), 'utf-8');
assert(
  /<LanguageProvider>[\s\S]*<ErrorBoundary>[\s\S]*<App\s*\/>[\s\S]*<\/ErrorBoundary>[\s\S]*<\/LanguageProvider>/.test(mainSource),
  'main.tsx must wrap <App /> with <ErrorBoundary> inside <LanguageProvider>'
);

const editorSource = await fs.readFile(path.resolve('src/components/Editor.tsx'), 'utf-8');
assert(/dropTabState:\s*\(docId:\s*string\)\s*=>\s*void/.test(editorSource), 'EditorHandle must declare dropTabState');
assert(/tabStatesRef\.current\.delete\(docId\)/.test(editorSource), 'Editor dropTabState must delete from tabStatesRef');
assert(
  /if\s*\(currentDocIdRef\.current\s*===\s*docId\)\s*\{\s*currentDocIdRef\.current\s*=\s*''/.test(editorSource),
  'Editor dropTabState must clear currentDocIdRef when dropping the active tab'
);

const statusBarSource = await fs.readFile(path.resolve('src/components/StatusBar.tsx'), 'utf-8');
assert(/export interface StatusBarHandle/.test(statusBarSource), 'StatusBar must export StatusBarHandle');
assert(/forwardRef<StatusBarHandle,\s*StatusBarProps>/.test(statusBarSource), 'StatusBar must use forwardRef<StatusBarHandle, StatusBarProps>');
assert(/setCursorPos:\s*\(line:\s*number,\s*col:\s*number\)\s*=>\s*void/.test(statusBarSource), 'StatusBarHandle must expose setCursorPos');
assert(/useState\(\{\s*line:\s*1,\s*col:\s*1\s*\}\)/.test(statusBarSource), 'StatusBar must own cursorPos state internally');
assert(!/cursorPos\??\s*:\s*\{/.test(statusBarSource), 'StatusBarProps must no longer take cursorPos prop');
assert(/historyUnavailable/.test(statusBarSource), 'StatusBar must support historyUnavailable warning badge');
assert(/autoSaveError/.test(statusBarSource), 'StatusBar must support autoSaveError warning badge');

const appSource = await fs.readFile(path.resolve('src/App.tsx'), 'utf-8');
const useAppCommandsSource = await fs.readFile(path.resolve('src/hooks/useAppCommands.tsx'), 'utf-8');
const useTabsSource = await fs.readFile(path.resolve('src/hooks/useTabs.ts'), 'utf-8');
const useWorkspaceSource = await fs.readFile(path.resolve('src/hooks/useWorkspace.ts'), 'utf-8');
const useHistorySource = await fs.readFile(path.resolve('src/hooks/useHistory.ts'), 'utf-8');
const useDiagnosticsSource = await fs.readFile(path.resolve('src/hooks/useDiagnostics.ts'), 'utf-8');

assert(!/useState\(\{\s*line:\s*1,\s*col:\s*1\s*\}\)/.test(appSource), 'App.tsx must not hold cursorPos in React state');
assert(/statusBarRef\.current\?\.setCursorPos\(line,\s*col\)/.test(appSource), 'App.tsx must forward cursor updates via statusBarRef');
assert(/editorRef\.current\?\.dropTabState\(id\)/.test(useTabsSource), 'useTabs.ts handleCloseTab must call editorRef.current?.dropTabState(id)');
assert(/getAppDiagnostics/.test(useDiagnosticsSource), 'useDiagnostics.ts must fetch app diagnostics on mount');
assert(/sessionLoadDrafts/.test(useTabsSource), 'useTabs.ts must load session drafts from SQLite on Tauri startup');
assert(/sessionSaveDrafts/.test(useTabsSource), 'useTabs.ts must persist session drafts via SQLite in Tauri mode');
assert(/sessionGetPrefs/.test(useTabsSource), 'useTabs.ts must read session prefs to guard one-time migration');
assert(/sessionSetPref/.test(useTabsSource), 'useTabs.ts must persist migration flag via sessionSetPref');
assert(/migrated_local_storage_v1/.test(useTabsSource), 'useTabs.ts must guard localStorage migration with migrated_local_storage_v1');
assert(/sessionHydratedRef/.test(useTabsSource), 'useTabs.ts must guard against clobbering session_drafts before hydration');

// Verify handleNewFile is draft-only (zero disk pre-creation calls)
const handleNewFileMatch = useTabsSource.match(/const handleNewFile = useCallback\(([\s\S]*?)\n  \}, \[[^\]]*\]\);/);
assert(handleNewFileMatch, 'Could not locate handleNewFile in useTabs.ts');
const handleNewFileBody = handleNewFileMatch[1];
assert(!/getDefaultDocumentsDir|getDocumentsDir|getAvailablePath|writeFile/.test(handleNewFileBody), 'handleNewFile must be draft-only without disk pre-creation');
assert(/filePath:\s*undefined/.test(handleNewFileBody), 'handleNewFile must create draft tab with filePath: undefined');
assert(/savedContent:\s*''/.test(handleNewFileBody), 'handleNewFile must set savedContent to empty string');
assert(/isModified:\s*false/.test(handleNewFileBody), 'handleNewFile must initialize untouched drafts as isModified: false');

// Verify single-registration IPC listener effects ([] deps)
const appIpcEffectPatterns = [
  { name: 'onWindowClosing', regex: /onWindowClosing\([\s\S]*?\n  \}, \[\]\);/ },
  { name: 'onFileDrop', regex: /onFileDrop\([\s\S]*?\n  \}, \[\]\);/ }
];
for (const { name, regex } of appIpcEffectPatterns) {
  assert(regex.test(appSource), `App.tsx ${name} effect must register once with [] deps`);
}
assert(
  /onMenuCommand\([\s\S]*?\n  \}, \[\]\);/.test(useAppCommandsSource),
  'useAppCommands.tsx onMenuCommand effect must register once with [] deps'
);
console.log('✓ Task 7 ErrorBoundary, StatusBar isolation, Editor dropTabState, and App.tsx hardening test passed');

// Test 26: Pre-hydration tab merging & safe migration persistence (Task 7 Fix Round 1)
const welcomeUntouched = {
  id: 'tab-welcome',
  title: 'Hoş Geldiniz.md',
  content: '# Welcome',
  savedContent: '# Welcome',
  isModified: false
};
const restoredA = {
  id: 'tab-a',
  title: 'Alpha.md',
  filePath: '/docs/Alpha.md',
  content: 'old alpha',
  savedContent: 'old alpha',
  isModified: false
};
const restoredB = {
  id: 'tab-b',
  title: 'Beta.md',
  content: 'draft beta',
  savedContent: '',
  isModified: true
};

// (a) Untouched default tab-welcome is dropped when restoredTabs is non-empty
const mergedDropWelcome = mergeHydratedTabs([restoredA, restoredB], [welcomeUntouched]);
assert.deepStrictEqual(
  mergedDropWelcome.map(tab => tab.id),
  ['tab-a', 'tab-b'],
  'Untouched default tab-welcome must be dropped when restoredTabs is non-empty'
);

// (b) Pre-hydration Cmd+N draft is appended without wiping restoredTabs
const newDraftC = {
  id: 'tab-c',
  title: 'İsimsiz.md',
  content: '# İsimsiz\n\nhello',
  savedContent: '',
  isModified: true
};
const mergedAppendDraft = mergeHydratedTabs([restoredA, restoredB], [welcomeUntouched, newDraftC]);
assert.deepStrictEqual(
  mergedAppendDraft.map(tab => tab.id),
  ['tab-a', 'tab-b', 'tab-c'],
  'Pre-hydration Cmd+N draft must be appended while preserving restoredTabs'
);

// (c) Pre-hydration edit to a restored tab (matching by id or filePath) wins over stale restoredTabs
const editedAById = { ...restoredA, content: 'new alpha by id', isModified: true };
const mergedEditById = mergeHydratedTabs([restoredA, restoredB], [welcomeUntouched, editedAById]);
assert.strictEqual(mergedEditById.length, 2);
assert.strictEqual(mergedEditById[0].content, 'new alpha by id', 'Pre-hydration edit matching by id must win');
assert.strictEqual(mergedEditById[1].id, 'tab-b');

const editedAByPath = { ...restoredA, id: 'tab-a-new', content: 'new alpha by path', isModified: true };
const mergedEditByPath = mergeHydratedTabs([restoredA, restoredB], [editedAByPath]);
assert.strictEqual(mergedEditByPath.length, 2);
assert.strictEqual(mergedEditByPath[0].content, 'new alpha by path', 'Pre-hydration edit matching by filePath must win');

// (d) Empty restoredTabs preserves currentTabs as-is
const mergedEmptyRestored = mergeHydratedTabs([], [welcomeUntouched, newDraftC]);
assert.deepStrictEqual(
  mergedEmptyRestored.map(tab => tab.id),
  ['tab-welcome', 'tab-c'],
  'Empty restoredTabs must keep currentTabs intact'
);

// Verify useTabs.ts uses mergeHydratedTabs across all 3 hydration paths and awaits migration save before setting flag
assert(
  (useTabsSource.match(/mergeHydratedTabs\(/g) || []).length >= 3,
  'useTabs.ts must use mergeHydratedTabs across SQLite hydration, migration, and catch fallback paths'
);
assert(
  /const saved = await persistDraftsNow\(merged\);[\s\S]*if \(saved\) \{[\s\S]*sessionSetPref\(PREF_MIGRATED_LOCAL_STORAGE, 'true'\)/.test(useTabsSource),
  'useTabs.ts migration path must await persistDraftsNow(merged) and set migration pref only after save succeeds'
);
assert(
  !/persistDraftsNow\(latestHandlersRef\.current\.tabs\);\s*api\.sessionSetPref/.test(useTabsSource),
  'useTabs.ts must not set migration pref without awaiting persistDraftsNow'
);
console.log('✓ Task 7 Fix Round 1 mergeHydratedTabs and migration safety test passed');

// Test 27: Task 8 Shortcut Consistency & Hardcoded Turkish i18n Cleanup
const requiredTask8Keys = [
  'preview.clickToZoom',
  'preview.close',
  'preview.calloutNote',
  'preview.calloutTip',
  'preview.calloutImportant',
  'preview.calloutWarning',
  'preview.calloutCaution',
  'editor.imageAlt',
  'settings.aboutArch',
  'settings.aboutPlatform',
  'settings.aboutAuthor',
  'settings.aboutSource',
  'status.historyUnavailable',
  'status.autoSaveError',
  'errorBoundary.title',
  'errorBoundary.reload',
  'errorBoundary.copyDetails'
];
for (const key of requiredTask8Keys) {
  assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist and be non-empty`);
  assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist and be non-empty`);
}

assert(translations.tr['titlebar.commandPalette'].includes('Cmd+P'), 'TR titlebar.commandPalette must reference Cmd+P');
assert(translations.en['titlebar.commandPalette'].includes('Cmd+P'), 'EN titlebar.commandPalette must reference Cmd+P');
assert(translations.tr['titlebar.export'].includes('(Cmd+E)'), 'TR titlebar.export must include (Cmd+E)');
assert(translations.en['titlebar.export'].includes('(Cmd+E)'), 'EN titlebar.export must include (Cmd+E)');
assert(translations.tr['format.link'].includes('Cmd+K'), 'TR format.link must reference Cmd+K');
assert(translations.en['format.link'].includes('Cmd+K'), 'EN format.link must reference Cmd+K');

const menuRsSource = await fs.readFile(path.resolve('src-tauri/src/menu.rs'), 'utf-8');
assert(/"command-palette"[\s\S]*?Some\("CmdOrCtrl\+P"\)/.test(menuRsSource), 'menu.rs must bind command-palette to CmdOrCtrl+P');
assert(/"format-link"[\s\S]*?Some\("CmdOrCtrl\+K"\)/.test(menuRsSource), 'menu.rs must bind format-link to CmdOrCtrl+K');
assert(/"export-html"[\s\S]*?Some\("CmdOrCtrl\+E"\)/.test(menuRsSource), 'menu.rs must bind export-html to CmdOrCtrl+E');

const keyDownMatch = useAppCommandsSource.match(/const handleKeyDown = \(e: KeyboardEvent\) => \{([\s\S]*?)\n    \};/);
assert(keyDownMatch, 'Could not locate handleKeyDown in useAppCommands.tsx');
const keyDownBody = keyDownMatch[1];
const electronGuardIdx = keyDownBody.indexOf('if (isElectron) return;');
const settingsShortcutIdx = keyDownBody.indexOf("e.key === ','");
assert(electronGuardIdx !== -1 && settingsShortcutIdx !== -1 && electronGuardIdx < settingsShortcutIdx, 'useAppCommands.tsx must guard if (isElectron) return; before Cmd+,');
assert(/e\.key\.toLowerCase\(\)\s*===\s*'p'[\s\S]*?setCommandPaletteOpen/.test(keyDownBody), 'useAppCommands.tsx web fallback must map Cmd+P/Cmd+Shift+P to Command Palette');
assert(/e\.key\.toLowerCase\(\)\s*===\s*'k'[\s\S]*?handleInsertFormat\('\[',\s*'\]\(https:\/\/example\.com\)',\s*'link'\)/.test(keyDownBody), 'useAppCommands.tsx web fallback must map Cmd+K to Insert Link');
assert(/e\.key\.toLowerCase\(\)\s*===\s*'e'[\s\S]*?setExportModalOpen/.test(keyDownBody), 'useAppCommands.tsx web fallback must map Cmd+E to Export Modal');

for (const forbidden of ['"Büyütmek için tıklayın"', '"Kapat"', '<span>Not</span>', '<span>İpucu</span>', '<span>Önemli</span>', '<span>Uyarı</span>', '<span>Dikkat</span>']) {
  assert(!previewSource.includes(forbidden), `Preview.tsx must not contain hardcoded Turkish string: ${forbidden}`);
}
assert(previewSource.includes("t('preview.clickToZoom')"), 'Preview.tsx must localize clickToZoom');
assert(previewSource.includes("t('preview.close')"), 'Preview.tsx must localize lightbox close button');
assert(previewSource.includes("t('preview.calloutNote')"), 'Preview.tsx must localize calloutNote');

assert(!editorSource.includes('![Görsel]('), 'Editor.tsx must not hardcode Turkish image alt text');
assert(editorSource.includes("t('editor.imageAlt')"), 'Editor.tsx must use editor.imageAlt translation');

const settingsSource = await fs.readFile(path.resolve('src/components/SettingsModal.tsx'), 'utf-8');
for (const forbidden of ['Mimari:', 'Geliştirici:', 'Kaynak Kod:', 'Varsayılan olarak Belgeler klasörünü ayarla']) {
  assert(!settingsSource.includes(forbidden), `SettingsModal.tsx must not contain hardcoded Turkish string: ${forbidden}`);
}
for (const key of ['settings.aboutArch', 'settings.aboutPlatform', 'settings.aboutAuthor', 'settings.aboutSource']) {
  assert(settingsSource.includes(`t('${key}')`), `SettingsModal.tsx must use ${key}`);
}

const readmeSource = await fs.readFile(path.resolve('README.md'), 'utf-8');
assert(readmeSource.includes('| `Cmd + P` | Command Palette |'), 'README.md must document Cmd + P for Command Palette');
assert(readmeSource.includes('| `Cmd + K` | Insert Hyperlink |'), 'README.md must document Cmd + K for Insert Hyperlink');
assert(readmeSource.includes('| `Cmd + E` | Export Document (HTML / PDF) |'), 'README.md must document Cmd + E for Export Document');
assert(readmeSource.includes('`Cmd + Shift + H`'), 'README.md must document Cmd + Shift + H for Version History');

const defaultDocSource = await fs.readFile(path.resolve('src/utils/defaultDocument.ts'), 'utf-8');
assert(defaultDocSource.includes('Cmd+P') && defaultDocSource.includes('Cmd + P'), 'defaultDocument.ts must document Cmd+P / Cmd + P for Command Palette');
assert(!/Cmd\s*\+\s*K/i.test(defaultDocSource), 'defaultDocument.ts must not mention Cmd+K for Command Palette');
console.log('✓ Task 8 shortcut consistency and i18n cleanup test passed');

// Test 28: Task 9 Bundle Budget & Offline Asset Verification Script
{
  const pkgJson = JSON.parse(await fs.readFile(path.resolve('package.json'), 'utf-8'));
  assert.strictEqual(
    pkgJson.scripts?.['check:bundle'],
    'node scripts/check-bundle-budget.mjs',
    'package.json must define "check:bundle": "node scripts/check-bundle-budget.mjs"'
  );

  const { checkBundleBudget } = await import('../scripts/check-bundle-budget.mjs');
  const crypto = await import('node:crypto');

  const makeDistFixture = async (opts = {}) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openmd-bundle-test-'));
    const assetsDir = path.join(tmpDir, 'assets');
    await fs.mkdir(assetsDir, { recursive: true });

    const entryName = opts.entryName ?? 'index-ABC123.js';
    const mermaidName = opts.mermaidName ?? 'mermaid-DEF456.js';
    const katexName = opts.katexName ?? 'katex-GHI789.js';
    const codemirrorName = opts.codemirrorName ?? 'codemirror-JKL012.js';
    const highlightName = opts.highlightName ?? 'highlight-MNO345.js';

    const extraPreloads = opts.extraPreloads ?? '';
    const htmlExtra = opts.htmlExtra ?? '';
    const indexHtml = `<!DOCTYPE html>
<html>
  <head>
    ${htmlExtra}
    <script type="module" crossorigin src="/assets/${entryName}"></script>
    <link rel="modulepreload" crossorigin href="/assets/${highlightName}">
    <link rel="modulepreload" crossorigin href="/assets/${codemirrorName}">
    ${extraPreloads}
  </head>
  <body><div id="root"></div></body>
</html>`;

    const entryJs =
      opts.entryJs ??
      `import{a}from"./${highlightName}";import{b}from"./${codemirrorName}";const m=()=>import("./${mermaidName}");const k=()=>import("./${katexName}");console.log(a,b,m,k);`;

    await fs.writeFile(path.join(tmpDir, 'index.html'), indexHtml, 'utf-8');
    await fs.writeFile(path.join(assetsDir, entryName), entryJs, opts.entryEncoding ?? 'utf-8');
    if (opts.includeMermaid !== false) {
      await fs.writeFile(path.join(assetsDir, mermaidName), 'export const mermaid = 1;', 'utf-8');
    }
    if (opts.includeKatex !== false) {
      await fs.writeFile(path.join(assetsDir, katexName), 'export const katex = 1;', 'utf-8');
    }
    await fs.writeFile(path.join(assetsDir, codemirrorName), 'export const b = 2;', 'utf-8');
    await fs.writeFile(path.join(assetsDir, highlightName), 'export const a = 1;', 'utf-8');

    return tmpDir;
  };

  // 1. Valid fixture passes
  const validDir = await makeDistFixture();
  try {
    const res = checkBundleBudget({ distDir: validDir, silent: true });
    assert.strictEqual(res.ok, true, `Valid bundle fixture should pass, got errors: ${res.errors.join('; ')}`);
    assert.strictEqual(res.entry.file, 'index-ABC123.js');
    assert.strictEqual(res.chunks.mermaid.file, 'mermaid-DEF456.js');
    assert.strictEqual(res.chunks.katex.file, 'katex-GHI789.js');
  } finally {
    await fs.rm(validDir, { recursive: true, force: true });
  }

  // 2. Forbidden CDN reference in index.html fails
  const cdnHtmlDir = await makeDistFixture({
    htmlExtra: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">'
  });
  try {
    const res = checkBundleBudget({ distDir: cdnHtmlDir, silent: true });
    assert.strictEqual(res.ok, false, 'fonts.googleapis.com in index.html must fail');
    assert(res.errors.some((e) => e.includes('fonts.googleapis.com')));
  } finally {
    await fs.rm(cdnHtmlDir, { recursive: true, force: true });
  }

  // 3. Forbidden CDN reference in entry JS fails
  const cdnJsDir = await makeDistFixture({
    entryJs: 'const url="https://cdn.jsdelivr.net/npm/katex/dist/katex.min.css";console.log(url);'
  });
  try {
    const res = checkBundleBudget({ distDir: cdnJsDir, silent: true });
    assert.strictEqual(res.ok, false, 'cdn.jsdelivr.net in entry JS must fail');
    assert(res.errors.some((e) => e.includes('cdn.jsdelivr.net')));
  } finally {
    await fs.rm(cdnJsDir, { recursive: true, force: true });
  }

  // 4. Missing mermaid or katex chunk fails
  const missingMermaidDir = await makeDistFixture({ includeMermaid: false });
  try {
    const res = checkBundleBudget({ distDir: missingMermaidDir, silent: true });
    assert.strictEqual(res.ok, false, 'Missing mermaid chunk must fail');
    assert(res.errors.some((e) => e.toLowerCase().includes('mermaid')));
  } finally {
    await fs.rm(missingMermaidDir, { recursive: true, force: true });
  }

  const missingKatexDir = await makeDistFixture({ includeKatex: false });
  try {
    const res = checkBundleBudget({ distDir: missingKatexDir, silent: true });
    assert.strictEqual(res.ok, false, 'Missing katex chunk must fail');
    assert(res.errors.some((e) => e.toLowerCase().includes('katex')));
  } finally {
    await fs.rm(missingKatexDir, { recursive: true, force: true });
  }

  // 5. Static import of mermaid or katex in entry JS fails
  const staticImportDir = await makeDistFixture({
    entryJs: 'import{mermaid as m}from"./mermaid-DEF456.js";console.log(m);'
  });
  try {
    const res = checkBundleBudget({ distDir: staticImportDir, silent: true });
    assert.strictEqual(res.ok, false, 'Static import of mermaid chunk in entry JS must fail');
    assert(res.errors.some((e) => e.includes('mermaid-DEF456.js')));
  } finally {
    await fs.rm(staticImportDir, { recursive: true, force: true });
  }

  // 6. modulepreload of katex or mermaid in index.html fails
  const preloadDir = await makeDistFixture({
    extraPreloads: '<link rel="modulepreload" crossorigin href="/assets/katex-GHI789.js">'
  });
  try {
    const res = checkBundleBudget({ distDir: preloadDir, silent: true });
    assert.strictEqual(res.ok, false, 'modulepreload of katex chunk in index.html must fail');
    assert(res.errors.some((e) => e.includes('modulepreload') && e.includes('katex')));
  } finally {
    await fs.rm(preloadDir, { recursive: true, force: true });
  }

  // 7. Entry JS gzip size exceeding 220 KB fails
  const oversizedDir = await makeDistFixture({
    entryJs: crypto.randomBytes(240 * 1024)
  });
  try {
    const res = checkBundleBudget({ distDir: oversizedDir, silent: true });
    assert.strictEqual(res.ok, false, 'Entry JS > 220 KB gzip must fail');
    assert(res.errors.some((e) => e.includes('220')));
  } finally {
    await fs.rm(oversizedDir, { recursive: true, force: true });
  }

  console.log('✓ Task 9 bundle budget and offline asset verification test passed');
}

// Test 29: Non-blocking ToastContainer, ConfirmModal, window.openmdAPI alias, and zero alert/confirm calls
{
  const requiredUxKeys = [
    'common.confirm',
    'common.cancel',
    'common.close',
    'toast.dismiss',
  ];
  for (const key of requiredUxKeys) {
    assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist and be non-empty`);
    assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist and be non-empty`);
  }

  async function collectTsFiles(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...await collectTsFiles(fullPath));
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        files.push(fullPath);
      }
    }
    return files;
  }

  const srcFiles = await collectTsFiles(path.resolve('src'));
  const forbiddenDialogRegex = /(?<!\w)(?:window\.)?(?:alert|confirm)\s*\(/g;
  const blockingDialogMatches = [];
  for (const filePath of srcFiles) {
    const source = await fs.readFile(filePath, 'utf-8');
    const matches = source.match(forbiddenDialogRegex);
    if (matches) {
      blockingDialogMatches.push(`${path.relative(process.cwd(), filePath)}: ${matches.join(', ')}`);
    }
  }
  assert.strictEqual(
    blockingDialogMatches.length,
    0,
    `src/ must have zero blocking alert/confirm calls, found: ${blockingDialogMatches.join('; ')}`
  );

  assert(/export\s+function\s+getOpenMDAPI\b/.test(tauriBridgeSource), 'tauriBridge.ts must export getOpenMDAPI');
  assert(/\.openmdAPI\s*=\s*tauriAPI/.test(tauriBridgeSource), 'tauriBridge.ts must bind window.openmdAPI');

  const electronDtsSource = await fs.readFile(path.resolve('src/types/electron.d.ts'), 'utf-8');
  assert(/openmdAPI\?:\s*ElectronAPI;/.test(electronDtsSource), 'electron.d.ts must declare Window.openmdAPI');

  const handleCloseTabMatch = useTabsSource.match(/const handleCloseTab = useCallback\(async \(id: string\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/);
  assert(handleCloseTabMatch, 'Could not locate async handleCloseTab in useTabs.ts');
  const handleCloseTabBody = handleCloseTabMatch[1];
  const awaitConfirmIdx = handleCloseTabBody.indexOf('await requestConfirm(');
  assert(awaitConfirmIdx !== -1, 'handleCloseTab must await requestConfirm(...)');
  const afterConfirmBody = handleCloseTabBody.slice(awaitConfirmIdx);
  assert(
    /latestHandlersRef\.current\.tabs/.test(afterConfirmBody) && /latestHandlersRef\.current\.activeTabId/.test(afterConfirmBody),
    'handleCloseTab must read fresh tabs and activeTabId from latestHandlersRef.current after await requestConfirm(...)'
  );
  assert(
    /if\s*\(!latestTabs\.some\(t\s*=>\s*t\.id\s*===\s*id\)\)\s*return;[\s\S]*editorRef\.current\?\.dropTabState\(id\)/.test(afterConfirmBody),
    'handleCloseTab must guard that target tab still exists before dropTabState(id)'
  );
  assert(
    !/\btabs\.length\b|\btabs\.filter\(|\btabs\.findIndex\(/m.test(afterConfirmBody),
    'handleCloseTab must not read stale tabs snapshot after await requestConfirm(...)'
  );

  console.log('✓ Task 1 non-blocking UX and window.openmdAPI contract test passed');
}

// Test 30: Auto-Save pauses while an external conflict exists on the active tab
{
  const autoSaveMatch = useTabsSource.match(
    /\/\/ Auto-Save effect[\s\S]*?useEffect\(\(\) => \{([\s\S]*?)\}, \[([\s\S]*?)\]\);/
  );
  assert(autoSaveMatch, 'Could not locate Auto-Save useEffect in useTabs.ts');
  const [, autoSaveBody, autoSaveDeps] = autoSaveMatch;

  assert(
    /externalConflicts\[activeTab\.id\]/.test(autoSaveBody.split('setTimeout(')[0]),
    'Auto-Save useEffect must bail out before scheduling timer when externalConflicts[activeTab.id] is set'
  );
  assert(
    /\bexternalConflicts\b/.test(autoSaveDeps),
    'Auto-Save useEffect dependency array must include externalConflicts'
  );

  const timeoutIdx = autoSaveBody.indexOf('setTimeout(');
  const writeFileIdx = autoSaveBody.indexOf("writeFile(finalPath, contentToWrite, 'autosave')");
  assert(timeoutIdx !== -1 && writeFileIdx !== -1, 'Could not locate setTimeout and writeFile autosave call');
  const beforeWriteInTimeout = autoSaveBody.slice(timeoutIdx, writeFileIdx);
  assert(
    /latestHandlersRef\.current\.externalConflicts\[targetTabId\]/.test(beforeWriteInTimeout),
    'Auto-Save setTimeout callback must re-check latestHandlersRef.current.externalConflicts[targetTabId] before calling writeFile'
  );
  assert(
    /latestHandlersRef\.current\s*=\s*\{[\s\S]*?\bexternalConflicts\b[\s\S]*?\};/.test(useTabsSource),
    'latestHandlersRef must track externalConflicts'
  );

  console.log('✓ Task 3 Auto-Save external conflict pause contract test passed');
}

// Test 31: Fuzzy search scoring & ranking (fuzzySearch.ts)
{
  const prefixScore = fuzzyScore('note', 'notebook-guide.md');
  const substrScore = fuzzyScore('note', 'daily-notes.md');
  const subseqScore = fuzzyScore('note', 'n_o_t_e_pad.md');
  const nonMatchScore = fuzzyScore('note', 'readme.md');

  assert(prefixScore > substrScore, `Expected prefix (${prefixScore}) > contiguous substring (${substrScore})`);
  assert(substrScore > subseqScore, `Expected contiguous substring (${substrScore}) > subsequence (${subseqScore})`);
  assert(subseqScore > 0, `Expected subsequence (${subseqScore}) > 0`);
  assert.strictEqual(nonMatchScore, 0, 'Non-matching candidate must score 0');

  const ranked = rankFuzzyItems(
    [
      { id: 'miss', name: 'readme.md' },
      { id: 'subseq', name: 'n-o-t-e-pad.md' },
      { id: 'substr', name: 'my-notes.md' },
      { id: 'prefix', name: 'notes-app.md' },
      { id: 'exact', name: 'note' },
    ],
    'note',
    (item) => item.name
  );
  assert.deepStrictEqual(
    ranked.map((item) => item.id),
    ['exact', 'prefix', 'substr', 'subseq'],
    'rankFuzzyItems must order exact > prefix > contiguous substring > subsequence and filter out non-matches'
  );

  const emptyQueryRanked = rankFuzzyItems(['b.md', 'a.md'], '   ', (x) => x);
  assert.deepStrictEqual(emptyQueryRanked, ['b.md', 'a.md'], 'Empty/whitespace query must preserve original item order');

  assert(/"search-workspace"[\s\S]*?Some\("CmdOrCtrl\+Shift\+F"\)/.test(menuRsSource), 'menu.rs must bind search-workspace to CmdOrCtrl+Shift+F');
  assert(/"command-palette-commands"[\s\S]*?Some\("CmdOrCtrl\+Shift\+P"\)/.test(menuRsSource), 'menu.rs must bind command-palette-commands to CmdOrCtrl+Shift+P');
  assert(readmeSource.includes('| `Cmd + Shift + F` | Search in Workspace |'), 'README.md must document Cmd + Shift + F');
  assert(readmeSource.includes('| `Cmd + Shift + P` | Command Palette (Commands Mode) |'), 'README.md must document Cmd + Shift + P');
  assert(/React\.lazy\(\(\) => import\('\.\/components\/WorkspaceSearchModal'\)\)/.test(appSource), 'App.tsx must lazy-load WorkspaceSearchModal');

  console.log('✓ Task 5 fuzzySearch scoring & ranking test passed');
}

// Test 32: Task 6 Heading Slug IDs & Relative Markdown Link Navigation
{
  assert.strictEqual(slugifyHeading('Türkçe Başlık 1!'), 'türkçe-başlık-1');
  assert.strictEqual(slugifyHeading('Hello   World'), 'hello-world');
  assert.strictEqual(slugifyHeading('  API & SDK: v2.0  '), 'api-sdk-v20');

  const slugger = createSlugger();
  assert.strictEqual(slugger('Setup'), 'setup');
  assert.strictEqual(slugger('Setup'), 'setup-1');
  assert.strictEqual(slugger('Setup'), 'setup-2');
  assert.strictEqual(slugger('Türkçe Başlık 1!'), 'türkçe-başlık-1');
  assert.strictEqual(slugger('Türkçe Başlık 1!'), 'türkçe-başlık-1-1');

  assert.deepStrictEqual(
    parseRelativeMarkdownLink('./notes/guide.md#install', '/Users/a/docs/index.md'),
    { targetPath: '/Users/a/docs/notes/guide.md', hash: 'install' }
  );
  assert.deepStrictEqual(
    parseRelativeMarkdownLink('../README.MD', '/Users/a/docs/sub/page.md'),
    { targetPath: '/Users/a/docs/README.MD', hash: null }
  );
  assert.deepStrictEqual(
    parseRelativeMarkdownLink('sub/my%20note.mdx#t%C3%BCrk%C3%A7e', '/Users/a/docs/index.md'),
    { targetPath: '/Users/a/docs/sub/my note.mdx', hash: 'türkçe' }
  );
  assert.deepStrictEqual(
    parseRelativeMarkdownLink('./sub/%2e%2e/guide.markdown#section', '/Users/a/docs/index.md'),
    { targetPath: '/Users/a/docs/guide.markdown', hash: 'section' }
  );

  const rejectedLinks = [
    'javascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'openmd-asset://localhost/image?src=a.png',
    'http://example.com/a.md',
    'https://example.com/a.md',
    'mailto:test@example.com',
    './secret.txt',
    './bad\u0000.md',
    './bad%00.md',
    './a%2Fb.md',
    '#only-hash',
    ''
  ];
  for (const href of rejectedLinks) {
    assert.strictEqual(
      parseRelativeMarkdownLink(href, '/Users/a/docs/index.md'),
      null,
      `parseRelativeMarkdownLink must reject ${JSON.stringify(href)}`
    );
  }
  assert.strictEqual(
    parseRelativeMarkdownLink('./notes/guide.md', undefined),
    null,
    'parseRelativeMarkdownLink must return null when activeFilePath is undefined'
  );

  const duplicateHeadingsHtml = await renderMarkdownForExport('# Intro\n\n# Intro\n');
  assert(
    duplicateHeadingsHtml.includes('<h1 id="intro">Intro</h1>'),
    `Expected first heading to have id="intro", got: ${duplicateHeadingsHtml}`
  );
  assert(
    duplicateHeadingsHtml.includes('<h1 id="intro-1">Intro</h1>'),
    `Expected second heading to have id="intro-1", got: ${duplicateHeadingsHtml}`
  );

  assert(translations.tr['preview.linkTargetNotFound']?.length > 0, 'TR preview.linkTargetNotFound must exist');
  assert(translations.en['preview.linkTargetNotFound']?.length > 0, 'EN preview.linkTargetNotFound must exist');
  assert(/sluggerRef\.current\s*=\s*createSlugger\(\)/.test(previewSource), 'Preview.tsx must reset sluggerRef before render');
  assert(/onNavigateRelativeLink/.test(previewSource), 'Preview.tsx must accept and call onNavigateRelativeLink');
  assert(/onNavigateRelativeLink=\{handleNavigateRelativeLink\}/.test(appSource), 'App.tsx must pass handleNavigateRelativeLink to Preview');
  assert(/pushToast\('warning',\s*t\('preview\.linkTargetNotFound'/.test(useTabsSource), 'useTabs.ts must report missing relative link targets via warning toast');

  console.log('✓ Task 6 heading slug IDs & relative Markdown link navigation test passed');
}

// Test 33: Task 7 Zero-Dependency YAML Frontmatter & Read-Only MDX Summary Cards
{
  // 1. parseFrontmatter: valid frontmatter with strings, quoted values, booleans, numbers, inline array, multiline list
  const validFmDoc = `---
# Leading YAML comment should be ignored and not appear in outline
title: My Document
subtitle: "Quoted: true"
numericString: '42'
draft: false
published: true
order: 3
rating: 4.5
offset: -2
tags: [react, "mdx preview", 'ts']
categories:
  - engineering
  - notes
---

# Heading After Frontmatter

Body text here.
`;
  const parsedFm = parseFrontmatter(validFmDoc);
  assert(parsedFm !== null, 'Valid YAML frontmatter must parse cleanly');
  assert.deepStrictEqual(parsedFm.fields, [
    { key: 'title', value: 'My Document' },
    { key: 'subtitle', value: 'Quoted: true' },
    { key: 'numericString', value: '42' },
    { key: 'draft', value: false },
    { key: 'published', value: true },
    { key: 'order', value: 3 },
    { key: 'rating', value: 4.5 },
    { key: 'offset', value: -2 },
    { key: 'tags', value: ['react', 'mdx preview', 'ts'] },
    { key: 'categories', value: ['engineering', 'notes'] }
  ]);
  assert(parsedFm.body.startsWith('# Heading After Frontmatter'), 'Frontmatter body must start cleanly at body content');
  assert(!parsedFm.body.includes('title: My Document'), 'Frontmatter body must not include YAML fields');

  // Ruling 6: extractOutline skips leading valid YAML frontmatter while preserving exact 1-based editor line numbers
  const outlineWithFm = extractOutline(validFmDoc);
  assert.strictEqual(outlineWithFm.length, 1, 'YAML # comments in frontmatter must NOT be listed as headings in outline');
  assert.strictEqual(outlineWithFm[0].text, 'Heading After Frontmatter');
  assert.strictEqual(outlineWithFm[0].line, 17, 'extractOutline must preserve exact 1-based editor line numbers after frontmatter');

  // 2. parseFrontmatter: horizontal rule after body text returns null
  const hrDoc = `# Body First\n\nSome paragraph.\n\n---\n\nAnother section.\n`;
  assert.strictEqual(parseFrontmatter(hrDoc), null, 'Document starting with body text and later --- must return null');

  // 3. parseFrontmatter: unclosed --- or malformed YAML returns null (never truncates body)
  const unclosedFm = `---\ntitle: Unclosed\n\n# Real Body\n`;
  assert.strictEqual(parseFrontmatter(unclosedFm), null, 'Unclosed frontmatter must return null');

  const malformedFm = `---\ntitle: Valid\nthis is not valid yaml syntax\n---\n# Real Body\n`;
  assert.strictEqual(parseFrontmatter(malformedFm), null, 'Malformed YAML line must return null');

  const orphanListFm = `---\n- orphan item\n---\n# Real Body\n`;
  assert.strictEqual(parseFrontmatter(orphanListFm), null, 'Orphan list item without key must return null');

  // 4. parseFrontmatter: code-fenced ---\ntitle: fake\n--- returns null
  const codeFencedFm = "```yaml\n---\ntitle: fake\n---\n```\n\n# Heading\n";
  assert.strictEqual(parseFrontmatter(codeFencedFm), null, 'Code-fenced frontmatter must return null');

  // 5. preprocessMdxForPreview: isMdx === false returns untouched
  const rawMdxSample = `import { Chart } from './Chart'\nexport const meta = { a: 1 }\n\n# Title\n\n<Chart data={[1, 2]} />\n`;
  const nonMdxRes = preprocessMdxForPreview(rawMdxSample, false);
  assert.strictEqual(nonMdxRes.markdown, rawMdxSample, 'When isMdx === false, markdown must be untouched');
  assert.strictEqual(nonMdxRes.summary, null, 'When isMdx === false, summary must be null');

  // 6. preprocessMdxForPreview: isMdx === true extracts top-level imports/exports/JSX outside fenced code blocks, preserves code-fenced examples
  const mdxDoc = `import { Chart } from './Chart'
import Callout from './Callout'

export const meta = { author: 'Ada' }

# MDX Guide

<Callout type="note">
Read this **important** section.
</Callout>

<Chart data={[1, 2, 3]} />

Use \`<InlineExample />\` inline without adding it to summary.

\`\`\`tsx
import { Chart } from './Chart'
export const example = true
<Tag />
<Chart />
\`\`\`
`;
  const mdxRes = preprocessMdxForPreview(mdxDoc, true);
  assert(mdxRes.summary !== null, 'MDX summary must be returned when MDX constructs exist');
  assert.deepStrictEqual(mdxRes.summary.imports, [
    "import { Chart } from './Chart'",
    "import Callout from './Callout'"
  ]);
  assert.deepStrictEqual(mdxRes.summary.exports, [
    "export const meta = { author: 'Ada' }"
  ]);
  assert.deepStrictEqual(mdxRes.summary.components, ['Callout', 'Chart']);
  assert(mdxRes.markdown.includes('Read this **important** section.'), 'Inner markdown prose inside Callout must remain');
  assert(
    mdxRes.markdown.includes("```tsx\nimport { Chart } from './Chart'\nexport const example = true\n<Tag />\n<Chart />\n```"),
    'Fenced tsx code block examples must be preserved verbatim'
  );
  assert(!mdxRes.summary.components.includes('Tag'), 'JSX tags inside fenced code blocks must not enter summary.components');
  assert(!mdxRes.summary.components.includes('InlineExample'), 'JSX tags inside inline code must not enter summary.components');

  // 6b. Live-editing incomplete import/export does not swallow remainder of document
  const incompleteImportRes = preprocessMdxForPreview(
    'import { Chart\n\n# Real Heading\n\nBody text\n',
    true
  );
  assert(
    incompleteImportRes.markdown.includes('# Real Heading') && incompleteImportRes.markdown.includes('Body text'),
    'Incomplete import must NOT swallow subsequent headings or body text'
  );
  assert.strictEqual(
    incompleteImportRes.summary,
    null,
    'Incomplete import must not be recorded in summary.imports'
  );

  // 6c. Multi-line JSX opening tag with trailing JSX/comment on closing line
  const multilineJsxRes = preprocessMdxForPreview(
    '<Callout\n  type="note"\n>Hello <Badge /> {/* note */}</Callout>\n',
    true
  );
  assert(multilineJsxRes.summary !== null, 'Multi-line JSX must produce summary');
  assert.deepStrictEqual(
    multilineJsxRes.summary.components,
    ['Callout', 'Badge'],
    'Multi-line JSX closing line must record both Callout and trailing Badge'
  );
  assert(
    multilineJsxRes.markdown.includes('Hello') &&
      !multilineJsxRes.markdown.includes('<Callout') &&
      !multilineJsxRes.markdown.includes('type="note"') &&
      !multilineJsxRes.markdown.includes('<Badge') &&
      !multilineJsxRes.markdown.includes('{/* note */}') &&
      !multilineJsxRes.markdown.includes('</Callout>'),
    'Multi-line JSX closing line remainder must be processed to strip tags and JSX comments'
  );

  // 6d. Unclosed multi-line JSX tag does not swallow subsequent headings and runs linearly
  const unclosedJsxRes = preprocessMdxForPreview(
    '<BrokenComponent\n  foo="bar"\n\n# Still Visible\n',
    true
  );
  assert(
    unclosedJsxRes.markdown.includes('# Still Visible'),
    'Unclosed multi-line JSX tag must not swallow subsequent heading'
  );
  assert.strictEqual(
    unclosedJsxRes.summary,
    null,
    'Unclosed multi-line JSX tag must not record BrokenComponent in summary'
  );

  // 7. renderMarkdownForExport: frontmatter renders .frontmatter-card and excludes raw title: ... from body flow
  const exportedFmHtml = await renderMarkdownForExport(
    `---\ntitle: Release Notes\ndraft: false\ntags: [v1, macOS]\n---\n\n# Overview\n\nAll good.\n`
  );
  assert(exportedFmHtml.includes('frontmatter-card'), 'Exported HTML must include .frontmatter-card');
  assert(exportedFmHtml.includes('Release Notes'), 'Exported HTML frontmatter card must render field value');
  assert(!exportedFmHtml.includes('<p>title: Release Notes'), 'Exported body must exclude raw YAML title line');

  // 7b. renderMarkdownForExport: empty frontmatter array matches Preview.tsx (<span class="frontmatter-empty">[]</span>)
  const exportedEmptyArrayFm = await renderMarkdownForExport(
    `---\ntags: []\n---\n\n# Empty Tags\n`
  );
  assert(
    exportedEmptyArrayFm.includes('<span class="frontmatter-empty">[]</span>'),
    'Exported HTML frontmatter card must render empty array with .frontmatter-empty'
  );

  // 8. renderMarkdownForExport: isMdx renders .mdx-summary-card
  const exportedMdxHtml = await renderMarkdownForExport(mdxDoc, { isMdx: true });
  assert(exportedMdxHtml.includes('mdx-summary-card'), 'Exported MDX HTML must include .mdx-summary-card');
  assert(exportedMdxHtml.includes('./Chart'), 'Exported MDX summary card must include import info');
  assert(!exportedMdxHtml.includes('<p>import { Chart }'), 'Exported MDX body must exclude raw top-level import paragraph');

  // 9. i18n keys & Preview/ExportModal wiring
  const requiredTask7PreviewKeys = [
    'preview.frontmatterTitle',
    'preview.mdxSummaryTitle',
    'preview.mdxImports',
    'preview.mdxExports',
    'preview.mdxComponents'
  ];
  for (const key of requiredTask7PreviewKeys) {
    assert(translations.tr[key]?.length > 0, `TR ${key} must exist and be non-empty`);
    assert(translations.en[key]?.length > 0, `EN ${key} must exist and be non-empty`);
  }

  const exportModalSource = await fs.readFile(path.resolve('src/components/ExportModal.tsx'), 'utf-8');
  assert(/activeFilePath\?\.toLowerCase\(\)\.endsWith\('\.mdx'\)/.test(previewSource), 'Preview.tsx must derive isMdx from activeFilePath');
  assert(/\.toLowerCase\(\)\.endsWith\('\.mdx'\)/.test(exportModalSource), 'ExportModal.tsx must derive isMdx for renderMarkdownForExport');

  console.log('✓ Task 7 YAML frontmatter & read-only MDX summary cards test passed');
}

// Test 34: Task 8 App.tsx modularization (< 700 lines), hook imports, and dropTabState cleanup paths
{
  const appLines = appSource.split(/\r?\n/);
  assert(
    appLines.length < 700,
    `src/App.tsx must be < 700 lines after hook extraction, found ${appLines.length} lines`
  );

  for (const hookName of ['useTabs', 'useWorkspace', 'useHistory', 'useDiagnostics']) {
    const importRegex = new RegExp(`import\\s*\\{[^}]*\\b${hookName}\\b[^}]*\\}\\s*from\\s*['"]\\.\\/hooks\\/${hookName}['"]`);
    assert(importRegex.test(appSource), `src/App.tsx must import ${hookName} from ./hooks/${hookName}`);
  }

  assert(/export function useTabs\b/.test(useTabsSource), 'src/hooks/useTabs.ts must export useTabs');
  assert(/export function useWorkspace\b/.test(useWorkspaceSource), 'src/hooks/useWorkspace.ts must export useWorkspace');
  assert(/export function useHistory\b/.test(useHistorySource), 'src/hooks/useHistory.ts must export useHistory');
  assert(/export function useDiagnostics\b/.test(useDiagnosticsSource), 'src/hooks/useDiagnostics.ts must export useDiagnostics');

  const closeTabMatch = useTabsSource.match(/const handleCloseTab = useCallback\(async \(id: string\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/);
  assert(closeTabMatch && /editorRef\.current\?\.dropTabState\(/.test(closeTabMatch[1]), 'handleCloseTab in useTabs.ts must call editorRef.current?.dropTabState(...)');

  const closeWorkspaceMatch = useWorkspaceSource.match(/const performCloseWorkspace = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/);
  assert(closeWorkspaceMatch && /editorRef\.current\?\.dropTabState\(/.test(closeWorkspaceMatch[1]), 'performCloseWorkspace in useWorkspace.ts must call editorRef.current?.dropTabState(...)');

  const deleteFileMatch = useWorkspaceSource.match(/const handleDeleteFileFromTree = useCallback\(async \(filePath: string\) => \{([\s\S]*?)\n  \}, \[[^\]]*\]\);/);
  assert(deleteFileMatch && /editorRef\.current\?\.dropTabState\(/.test(deleteFileMatch[1]), 'handleDeleteFileFromTree in useWorkspace.ts must call editorRef.current?.dropTabState(...)');

  console.log('✓ Task 8 App.tsx modularization and dropTabState cleanup paths test passed');
}

// Test 35: isPathInsideDir helper (exact, nested, prefix trap, trailing slash, root, Windows backslashes)
{
  assert.strictEqual(isPathInsideDir('/ws/docs', '/ws/docs'), true, 'Exact match should be inside');
  assert.strictEqual(isPathInsideDir('/ws/docs/note.md', '/ws/docs'), true, 'Nested child should be inside');
  assert.strictEqual(isPathInsideDir('/ws/docs/a/b/c.md', '/ws/docs'), true, 'Deeply nested child should be inside');
  assert.strictEqual(isPathInsideDir('/ws/docs2', '/ws/docs'), false, 'Prefix trap /ws/docs2 must not match /ws/docs');
  assert.strictEqual(isPathInsideDir('/ws/docs2/note.md', '/ws/docs'), false, 'Prefix trap /ws/docs2/note.md must not match /ws/docs');
  assert.strictEqual(isPathInsideDir('/ws/docs/note.md', '/ws/docs/'), true, 'Trailing slash on basePath must work');
  assert.strictEqual(isPathInsideDir('/ws/docs/', '/ws/docs'), true, 'Trailing slash on candidatePath must work');
  assert.strictEqual(isPathInsideDir('/any/file.md', '/'), true, 'Root / must contain absolute paths');
  assert.strictEqual(isPathInsideDir('/', '/'), true, 'Root / must match itself');
  assert.strictEqual(isPathInsideDir('C:\\ws\\docs\\note.md', 'C:\\ws\\docs\\'), true, 'Windows backslashes must work');
  assert.strictEqual(isPathInsideDir('C:\\ws\\docs2\\note.md', 'C:\\ws\\docs'), false, 'Windows backslash prefix trap must fail');
  assert.strictEqual(isPathInsideDir('', '/ws/docs'), false, 'Empty candidate must return false');
  assert.strictEqual(isPathInsideDir('/ws/docs/a.md', ''), false, 'Empty base must return false');

  console.log('✓ isPathInsideDir helper test passed');
}

// Test 36: Phase 2 Task 1 - splitMarkdownBlocks (previewBlocks.ts)
{
  // 1. Empty / whitespace-only
  const emptyRes = splitMarkdownBlocks('   \n\n  ');
  assert.deepStrictEqual(emptyRes.blocks, [], 'Whitespace-only input must yield empty blocks');
  assert.strictEqual(emptyRes.sharedDefs, '', 'Whitespace-only input must yield empty sharedDefs');

  // 2. Fenced code blocks (``` and ~~~, nested fences, blank lines inside, fake headings/math/defs inside)
  const fenceDoc = [
    '```ts',
    '# Not a heading',
    '',
    '$$notMath$$',
    '[notref]: https://ignored.example',
    '```',
    '',
    '````markdown',
    '```',
    'nested fence',
    '```',
    '````',
    '',
    '~~~python',
    '# python comment',
    '',
    'print(1)',
    '~~~'
  ].join('\n');
  const fenceRes = splitMarkdownBlocks(fenceDoc);
  assert.strictEqual(fenceRes.blocks.length, 3, 'Three fenced code blocks should produce 3 intact blocks');
  assert.strictEqual(fenceRes.sharedDefs, '', 'Fake ref def inside fence must NOT enter sharedDefs');
  assert.deepStrictEqual(
    fenceRes.blocks.map((b) => b.headingSlugs),
    [[], [], []],
    'Fake # headings inside fences must NOT produce headingSlugs'
  );
  assert(fenceRes.blocks[0].markdown.includes('\n\n$$notMath$$'), 'Blank lines inside ``` fence must stay in same block');
  assert(fenceRes.blocks[1].markdown.includes('nested fence'), '4-backtick nested fence must stay in one block');
  assert(fenceRes.blocks[2].markdown.includes('print(1)'), '~~~ fence with blank line must stay in one block');

  // 3. Display math blocks (multi-line with blank lines + single-line)
  const mathDoc = [
    '$$',
    'a = b + c',
    '',
    'd = e + f',
    '$$',
    '',
    '$$x^2 + y^2 = z^2$$'
  ].join('\n');
  const mathRes = splitMarkdownBlocks(mathDoc);
  assert.strictEqual(mathRes.blocks.length, 2, 'Multi-line math and single-line math should be 2 blocks');
  assert(mathRes.blocks[0].markdown.includes('a = b + c\n\nd = e + f'), 'Multi-line math block must keep blank lines intact');
  assert.strictEqual(mathRes.blocks[1].markdown, '$$x^2 + y^2 = z^2$$');

  // 4. GFM table, loose/nested list, and blockquote
  const compositeDoc = [
    '| Name | Role |',
    '| :--- | ---: |',
    '| Ada | Dev |',
    '| Grace | Arch |',
    '',
    '1. First item',
    '   continuation line',
    '',
    '   - Nested bullet',
    '   - [x] Nested task',
    '',
    '2. Second item',
    '',
    '> Quote line 1',
    '> Quote line 2'
  ].join('\n');
  const compRes = splitMarkdownBlocks(compositeDoc);
  assert.strictEqual(compRes.blocks.length, 3, 'Table, loose/nested list, and blockquote should be 3 blocks');
  assert(compRes.blocks[0].markdown.includes('| Grace | Arch |'), 'GFM table must stay in one block');
  assert(compRes.blocks[1].markdown.includes('2. Second item') && compRes.blocks[1].markdown.includes('- [x] Nested task'), 'Loose nested list must stay in one block');
  assert(compRes.blocks[2].markdown.includes('> Quote line 1\n> Quote line 2'), 'Blockquote must stay in one block');

  // 5. Multi-line MDX import/export & JSX tags + malformed fallback
  const mdxBlocksDoc = [
    "import {\n  Chart,\n  Badge\n} from './ui';",
    '',
    'export const meta = {\n  title: "MDX"\n};',
    '',
    '<Callout\n  type="info"\n  title="Hi"\n>',
    'Body inside callout',
    '</Callout>',
    '',
    '<BrokenTag\n  prop="unclosed"',
    '',
    '# After Broken Tag'
  ].join('\n');
  const mdxBlocksRes = splitMarkdownBlocks(mdxBlocksDoc);
  assert(mdxBlocksRes.blocks[0].markdown.includes("from './ui';"), 'Multi-line import must stay in one block');
  assert(mdxBlocksRes.blocks[1].markdown.includes('title: "MDX"'), 'Multi-line export must stay in one block');
  assert(mdxBlocksRes.blocks[2].markdown.includes('type="info"') && mdxBlocksRes.blocks[2].markdown.includes('title="Hi"'), 'Multi-line JSX opening tag must stay together');
  const lastBlock = mdxBlocksRes.blocks[mdxBlocksRes.blocks.length - 1];
  assert.strictEqual(lastBlock.markdown, '# After Broken Tag', 'Malformed unclosed JSX tag must not swallow subsequent heading');

  // 6. Exact 1-based startLine/endLine with lineOffset and CRLF
  const offsetDoc = 'Line A\r\nLine B\r\n\r\n# Heading 1\r\n';
  const offsetRes = splitMarkdownBlocks(offsetDoc, 5);
  assert.strictEqual(offsetRes.blocks.length, 2);
  assert.strictEqual(offsetRes.blocks[0].startLine, 6);
  assert.strictEqual(offsetRes.blocks[0].endLine, 7);
  assert.strictEqual(offsetRes.blocks[1].startLine, 9);
  assert.strictEqual(offsetRes.blocks[1].endLine, 9);

  // 7. Unique cross-block headingSlugs
  const headingDoc = '# Intro\n\nText one\n\n## Intro\n\n### Intro';
  const headingRes = splitMarkdownBlocks(headingDoc);
  assert.deepStrictEqual(headingRes.blocks[0].headingSlugs, ['intro']);
  assert.deepStrictEqual(headingRes.blocks[2].headingSlugs, ['intro-1']);
  assert.deepStrictEqual(headingRes.blocks[3].headingSlugs, ['intro-2']);

  // 8. Reference link definitions & footnote definitions: sharedDefs + selective block propagation
  const refDoc = [
    'Unrelated paragraph with no refs.',
    '',
    'Paragraph using [OpenMD][omd] and a footnote[^fn1].',
    '',
    'Shortcut [omd] link here.',
    '',
    '[omd]: https://openmd.example "OpenMD"',
    '[unused]: https://unused.example',
    '[^fn1]: Footnote detail line 1',
    '    Footnote continuation line 2'
  ].join('\n');
  const refRes = splitMarkdownBlocks(refDoc);
  assert(refRes.sharedDefs.includes('[omd]: https://openmd.example'), 'sharedDefs must include ref-link definition');
  assert(refRes.sharedDefs.includes('[unused]: https://unused.example'), 'sharedDefs must include unused ref-link definition');
  assert(refRes.sharedDefs.includes('[^fn1]: Footnote detail line 1'), 'sharedDefs must include footnote definition');
  assert.strictEqual(
    refRes.blocks[0].markdown,
    'Unrelated paragraph with no refs.',
    'Non-referencing block must NOT have unrelated definitions appended'
  );
  assert(
    refRes.blocks[1].markdown.includes('[omd]: https://openmd.example') &&
      refRes.blocks[1].markdown.includes('[^fn1]: Footnote detail line 1') &&
      refRes.blocks[1].markdown.includes('Footnote continuation line 2') &&
      !refRes.blocks[1].markdown.includes('[unused]:'),
    'Referencing block must append only matching ref-link and footnote definitions'
  );
  assert(
    refRes.blocks[2].markdown.includes('[omd]: https://openmd.example') &&
      !refRes.blocks[2].markdown.includes('[^fn1]:'),
    'Shortcut ref-link block must append only [omd] definition'
  );

  // 9. Distinct keys for identical repeated blocks
  const dupDoc = 'Same block\n\nDifferent block\n\nSame block';
  const dupRes = splitMarkdownBlocks(dupDoc);
  assert.strictEqual(dupRes.blocks.length, 3);
  assert.notStrictEqual(dupRes.blocks[0].key, dupRes.blocks[2].key, 'Identical repeated blocks must receive distinct non-colliding keys');

  // 10. 500 KB synthetic Markdown benchmark (< 50 ms)
  const chunk = [
    '## Section Heading',
    '',
    'This is a realistic paragraph with **bold**, *italic*, `inline code`, and [a link](https://example.com).',
    '',
    '```ts',
    'export function add(a: number, b: number): number {',
    '  return a + b;',
    '}',
    '```',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '- Item one',
    '- Item two',
    ''
  ].join('\n');
  const repeatCount = Math.ceil((500 * 1024) / Buffer.byteLength(chunk, 'utf-8'));
  const largeDoc = Array.from({ length: repeatCount }, (_, idx) => chunk.replace('## Section Heading', `## Section Heading ${idx}`)).join('\n');
  assert(Buffer.byteLength(largeDoc, 'utf-8') >= 500 * 1024, 'Benchmark doc must be at least 500 KB');

  // Warmup once, then measure full split + simulated single-block edit
  splitMarkdownBlocks(largeDoc);
  const fullStart = performance.now();
  const largeRes = splitMarkdownBlocks(largeDoc);
  const fullMs = performance.now() - fullStart;

  const editedSingleSlice = largeRes.blocks[Math.floor(largeRes.blocks.length / 2)].markdown + ' updated';
  const singleStart = performance.now();
  const singleRes = splitMarkdownBlocks(editedSingleSlice, 100);
  const singleMs = performance.now() - singleStart;

  console.log(`Benchmark 500 KB full split: ${fullMs.toFixed(2)} ms (${largeRes.blocks.length} blocks), single-block update: ${singleMs.toFixed(2)} ms`);
  assert(fullMs < 50, `500 KB full split must complete in < 50 ms, took ${fullMs.toFixed(2)} ms`);
  assert(singleMs < 16, `Single-block update must complete in < 16 ms, took ${singleMs.toFixed(2)} ms`);
  assert.strictEqual(singleRes.blocks.length, 1);

  console.log('✓ previewBlocks splitMarkdownBlocks tests passed');
}

// Test 37: Phase 2 Task 1 - scrollSync.ts
{
  const emptyTop = mapLineToPreviewScrollTop(10, [], 600, 1200);
  assert.strictEqual(emptyTop, 0, 'Empty anchors must map to 0');
  assert.strictEqual(mapPreviewScrollTopToLine(300, []), 1, 'Empty anchors must map scrollTop to line 1');

  const anchors = [
    { startLine: 5, endLine: 10, offsetTop: 100, height: 200 },
    { startLine: 15, endLine: 25, offsetTop: 400, height: 300 },
    { startLine: 30, endLine: 40, offsetTop: 800, height: 400 }
  ];

  // Before first anchor (lines 1..5 -> offsetTop 0..100)
  assert.strictEqual(mapLineToPreviewScrollTop(1, anchors, 500, 900), 0);
  assert.strictEqual(mapLineToPreviewScrollTop(3, anchors, 500, 900), 50);

  // Inside block 1 (line 5..10 -> 100..300)
  assert.strictEqual(mapLineToPreviewScrollTop(5, anchors, 500, 900), 100);
  assert.strictEqual(mapLineToPreviewScrollTop(7.5, anchors, 500, 900), 200);
  assert.strictEqual(mapLineToPreviewScrollTop(10, anchors, 500, 900), 300);

  // Across gap (line 10..15 -> 300..400)
  assert.strictEqual(mapLineToPreviewScrollTop(12.5, anchors, 500, 900), 350);

  // Clamped to [0, maxScrollTop]
  assert.strictEqual(mapLineToPreviewScrollTop(40, anchors, 500, 900), 900);
  assert.strictEqual(mapLineToPreviewScrollTop(10, anchors, 500, 0), 0);

  // Reverse mapping: scrollTop -> fractional 1-based line (>= 1)
  assert.strictEqual(mapPreviewScrollTopToLine(0, anchors), 1);
  assert.strictEqual(mapPreviewScrollTopToLine(50, anchors), 3);
  assert.strictEqual(mapPreviewScrollTopToLine(200, anchors), 7.5);
  assert.strictEqual(mapPreviewScrollTopToLine(350, anchors), 12.5);
  assert.strictEqual(mapPreviewScrollTopToLine(1500, anchors), 40);

  // ScrollSyncGuard cooldown behavior
  const guard = createScrollSyncGuard(150);
  assert.strictEqual(guard.claim('editor', 1000), true, 'Initial editor claim should succeed');
  assert.strictEqual(guard.claim('editor', 1050), true, 'Same-source editor claim during cooldown should succeed');
  assert.strictEqual(guard.claim('preview', 1100), false, 'Opposite source during cooldown must be blocked');
  assert.strictEqual(guard.claim('preview', 1199), false, 'Opposite source 1ms before cooldown end must be blocked');
  assert.strictEqual(guard.claim('preview', 1200), true, 'Opposite source at cooldown expiry must succeed');
  assert.strictEqual(guard.claim('editor', 1250), false, 'Original source must now be blocked by preview cooldown');
  guard.reset();
  assert.strictEqual(guard.claim('editor', 1260), true, 'After reset, opposite source must immediately succeed');

  // collectPreviewScrollAnchors (fast path & fallback path)
  const mockContainer = {
    scrollTop: 50,
    getBoundingClientRect: () => ({ top: 100 }),
    querySelectorAll: () => [
      {
        getAttribute: (name) => (name === 'data-line-start' ? '1' : name === 'data-line-end' ? '4' : null),
        offsetParent: null, // filled below
        offsetTop: 36,
        offsetHeight: 80,
        getBoundingClientRect: () => ({ top: 0, height: 0 }),
      },
      {
        getAttribute: (name) => (name === 'data-line-start' ? '6' : null),
        offsetParent: {},
        offsetTop: 999,
        offsetHeight: 999,
        getBoundingClientRect: () => ({ top: 200, height: 120 }),
      },
      {
        getAttribute: () => 'invalid',
        offsetParent: null,
        offsetTop: 0,
        offsetHeight: 0,
        getBoundingClientRect: () => ({ top: 0, height: 0 }),
      },
    ],
  };
  const firstEl = mockContainer.querySelectorAll();
  const mockElements = firstEl;
  mockElements[0].offsetParent = mockContainer;
  mockContainer.querySelectorAll = () => mockElements;
  const collected = collectPreviewScrollAnchors(mockContainer);
  assert.deepStrictEqual(collected, [
    { startLine: 1, endLine: 4, offsetTop: 36, height: 80 },
    { startLine: 6, endLine: 6, offsetTop: 150, height: 120 },
  ]);

  console.log('✓ scrollSync tests passed');
}

// Test 38: Phase 2 Task 2 - Incremental PreviewBlock & Bidirectional data-line Scroll Sync Contracts
{
  assert(
    /splitMarkdownBlocks/.test(previewSource),
    'Preview.tsx must import and use splitMarkdownBlocks'
  );
  assert(
    /React\.memo/.test(previewSource) && /PreviewBlock/.test(previewSource),
    'Preview.tsx must wrap PreviewBlock in React.memo'
  );
  assert(
    /data-line-start/.test(previewSource) && /data-line-end/.test(previewSource),
    'Preview.tsx must render data-line-start and data-line-end attributes'
  );
  assert(
    /headingSlugs/.test(previewSource),
    'Preview.tsx must pass and consume precomputed headingSlugs'
  );
  assert(
    /onPreviewScroll\?:\s*\(topLine:\s*number\)\s*=>\s*void/.test(previewSource),
    'PreviewProps must declare onPreviewScroll?: (topLine: number) => void'
  );
  assert(
    /mapPreviewScrollTopToLine/.test(previewSource) && /requestAnimationFrame/.test(previewSource),
    'Preview.tsx must throttle scroll handling with requestAnimationFrame and call mapPreviewScrollTopToLine'
  );

  assert(
    /getTopVisibleLine:\s*\(\)\s*=>\s*number/.test(editorSource),
    'EditorHandle must declare getTopVisibleLine: () => number'
  );
  assert(
    /scrollToLineTop:\s*\(line:\s*number\)\s*=>\s*void/.test(editorSource),
    'EditorHandle must declare scrollToLineTop: (line: number) => void'
  );
  assert(
    /onScrollLine\?:\s*\(line:\s*number\)\s*=>\s*void/.test(editorSource),
    'EditorProps must declare onScrollLine?: (line: number) => void'
  );
  assert(
    /lineBlockAtHeight/.test(editorSource) && /lineBlockAt\(/.test(editorSource),
    'Editor.tsx must implement getTopVisibleLine/scrollToLineTop via lineBlockAtHeight and lineBlockAt'
  );
  assert(
    /onScrollLineRef/.test(editorSource) && /requestAnimationFrame/.test(editorSource),
    'Editor.tsx must throttle onScrollLine with requestAnimationFrame'
  );

  assert(
    /createScrollSyncGuard/.test(appSource) && /mapLineToPreviewScrollTop/.test(appSource),
    'App.tsx must use createScrollSyncGuard and mapLineToPreviewScrollTop for bidirectional scroll sync'
  );
  assert(
    /onScrollLine=\{/.test(appSource) && /onPreviewScroll=\{/.test(appSource),
    'App.tsx must wire onScrollLine on Editor and onPreviewScroll on Preview'
  );
  assert(
    appSource.split(/\r?\n/).length < 700,
    `App.tsx must remain strictly < 700 lines, found ${appSource.split(/\r?\n/).length}`
  );

  assert(
    /const\s+onToggleTaskRef\s*=\s*useRef\(onToggleTask\)/.test(previewSource) &&
      /const\s+onNavigateRelativeLinkRef\s*=\s*useRef\(onNavigateRelativeLink\)/.test(previewSource),
    'Preview.tsx must store onToggleTask and onNavigateRelativeLink in refs'
  );
  const componentsMemoDepsMatch = previewSource.match(
    /const\s+components\s*=\s*useMemo\([\s\S]*?\n\s*\},\s*\[([^\]]*)\]\s*\);/
  );
  assert(componentsMemoDepsMatch, 'Preview.tsx must define components via useMemo');
  const componentsMemoDeps = componentsMemoDepsMatch[1];
  assert(
    !/\bonToggleTask\b/.test(componentsMemoDeps) && !/\bonNavigateRelativeLink\b/.test(componentsMemoDeps),
    `components useMemo deps must NOT include raw onToggleTask or onNavigateRelativeLink, got: [${componentsMemoDeps}]`
  );
  assert(
    /\bhasToggleTask\b/.test(componentsMemoDeps) && /\bhasNavigateRelativeLink\b/.test(componentsMemoDeps),
    `components useMemo deps must include hasToggleTask and hasNavigateRelativeLink, got: [${componentsMemoDeps}]`
  );
  assert(
    /prevHeadingSlugsRef\.current\s*!==\s*headingSlugs/.test(previewSource) &&
      /cacheRef\.current\s*=\s*new\s+WeakMap/.test(previewSource),
    'PreviewBlockMarkdown must reset cacheRef WeakMap when headingSlugs changes'
  );
  const indexCssSource = await fs.readFile(path.resolve('src/index.css'), 'utf-8');
  assert(
    /<div\s+className="preview-table-wrapper"><table>\{children\}<\/table><\/div>/.test(previewSource) &&
      /\.preview-table-wrapper\s*\{[^}]*overflow-x:\s*auto;[^}]*margin:\s*1\.4em\s+0;/s.test(indexCssSource),
    'Preview.tsx and index.css must style table wrapper via .preview-table-wrapper class'
  );

  console.log('✓ Phase 2 Task 2 source-contract tests passed');
}

// Test 39: Phase 2 Task 3 - Smart List/Task Continuation & Indent (editorCommands.ts)
{
  // Bullet lists
  assert.deepStrictEqual(computeSmartEnter('- item', 6), {
    insertText: '\n- ',
    cursorOffset: 3
  });
  assert.deepStrictEqual(computeSmartEnter('* item', 6), {
    insertText: '\n* ',
    cursorOffset: 3
  });
  assert.deepStrictEqual(computeSmartEnter('  + nested', 10), {
    insertText: '\n  + ',
    cursorOffset: 5
  });

  // Ordered lists
  assert.deepStrictEqual(computeSmartEnter('3. third', 8), {
    insertText: '\n4. ',
    cursorOffset: 4
  });
  assert.deepStrictEqual(computeSmartEnter('9. ninth', 8), {
    insertText: '\n10. ',
    cursorOffset: 5
  });
  assert.deepStrictEqual(computeSmartEnter('  2) paren', 10), {
    insertText: '\n  3) ',
    cursorOffset: 6
  });

  // Task lists (checked resets to unchecked)
  assert.deepStrictEqual(computeSmartEnter('- [ ] todo', 10), {
    insertText: '\n- [ ] ',
    cursorOffset: 7
  });
  assert.deepStrictEqual(computeSmartEnter('- [x] done', 10), {
    insertText: '\n- [ ] ',
    cursorOffset: 7
  });
  assert.deepStrictEqual(computeSmartEnter('  * [X] done', 12), {
    insertText: '\n  * [ ] ',
    cursorOffset: 9
  });

  // Blockquote lists
  assert.deepStrictEqual(computeSmartEnter('> - quote item', 14), {
    insertText: '\n> - ',
    cursorOffset: 5
  });
  assert.deepStrictEqual(computeSmartEnter('> > 1. deep', 11), {
    insertText: '\n> > 2. ',
    cursorOffset: 8
  });
  assert.deepStrictEqual(computeSmartEnter('> - [x] quoted task', 19), {
    insertText: '\n> - [ ] ',
    cursorOffset: 9
  });

  // Mid-line Enter splits item cleanly
  assert.deepStrictEqual(computeSmartEnter('- hello world', 7), {
    insertText: '\n- ',
    cursorOffset: 3
  });

  // Empty item exits list cleanly
  assert.deepStrictEqual(computeSmartEnter('- ', 2), {
    insertText: '',
    replaceFromCol: 0,
    replaceToCol: 2,
    cursorOffset: 0
  });
  assert.deepStrictEqual(computeSmartEnter('  - [ ] ', 8), {
    insertText: '',
    replaceFromCol: 0,
    replaceToCol: 8,
    cursorOffset: 0
  });
  assert.deepStrictEqual(computeSmartEnter('3. ', 3), {
    insertText: '',
    replaceFromCol: 0,
    replaceToCol: 3,
    cursorOffset: 0
  });
  assert.deepStrictEqual(computeSmartEnter('> - ', 4), {
    insertText: '',
    replaceFromCol: 2,
    replaceToCol: 4,
    cursorOffset: 0
  });

  // Cursor inside/before prefix or non-list lines returns null
  assert.strictEqual(computeSmartEnter('- item', 0), null);
  assert.strictEqual(computeSmartEnter('- item', 1), null);
  assert.strictEqual(computeSmartEnter('- [ ] task', 4), null);
  assert.strictEqual(computeSmartEnter('plain paragraph', 15), null);
  assert.strictEqual(computeSmartEnter('---', 3), null);
  assert.strictEqual(computeSmartEnter('> plain quote', 13), null);

  // computeListIndent
  assert.deepStrictEqual(computeListIndent('- item', 'indent'), {
    fromCol: 0,
    toCol: 0,
    insertText: '  '
  });
  assert.deepStrictEqual(computeListIndent('> - [ ] task', 'indent'), {
    fromCol: 2,
    toCol: 2,
    insertText: '  '
  });
  assert.deepStrictEqual(computeListIndent('  1. item', 'indent', 4), {
    fromCol: 0,
    toCol: 0,
    insertText: '    '
  });
  assert.deepStrictEqual(computeListIndent('    - item', 'outdent'), {
    fromCol: 0,
    toCol: 2,
    insertText: ''
  });
  assert.deepStrictEqual(computeListIndent(' - item', 'outdent'), {
    fromCol: 0,
    toCol: 1,
    insertText: ''
  });
  assert.deepStrictEqual(computeListIndent('- item', 'outdent'), {
    fromCol: 0,
    toCol: 0,
    insertText: ''
  });
  assert.deepStrictEqual(computeListIndent('>   - [x] task', 'outdent'), {
    fromCol: 2,
    toCol: 4,
    insertText: ''
  });
  assert.strictEqual(computeListIndent('normal text', 'indent'), null);
  assert.strictEqual(computeListIndent('# Heading', 'outdent'), null);
  assert.strictEqual(computeListIndent('> plain quote', 'indent'), null);

  console.log('✓ editorCommands tests passed');
}

// Test 40: Phase 2 Task 3 - GFM Table Formatter (tableFormatter.ts)
{
  // Alignments, escaped pipe, double backslash before pipe, inline code pipe, ragged rows
  const rawTable = [
    '| Name | Code | Escaped | AlignR |',
    '|:---|:---:|---:|---|',
    '| Ada | `a|b` | x\\|y | 1 |',
    '| Bob\\\\| 2 |',
    '| C | ``c|d`` | z | 300 | extra |'
  ];
  const parsed = parseGfmTable(rawTable);
  assert(parsed !== null, 'Valid GFM table must parse');
  assert.deepStrictEqual(parsed.alignments, ['left', 'center', 'right', 'none', 'none']);
  assert.strictEqual(parsed.rows[0].length, 4);
  assert.strictEqual(parsed.rows[1][0], 'Ada');
  assert.strictEqual(parsed.rows[1][1], '`a|b`');
  assert.strictEqual(parsed.rows[1][2], 'x\\|y');
  assert.strictEqual(parsed.rows[2][0], 'Bob\\\\');
  assert.strictEqual(parsed.rows[2][1], '2');

  const formatted = formatGfmTable(rawTable);
  assert(formatted !== null, 'Valid GFM table must format');
  assert.strictEqual(formatted.length, 5);
  assert(/\| :-{3,} \|/.test(formatted[1]), 'Left alignment preserved');
  assert(/\| :-{3,}: \|/.test(formatted[1]), 'Center alignment preserved');
  assert(/\| -{3,}: \|/.test(formatted[1]), 'Right alignment preserved');
  assert(formatted[2].includes('`a|b`') && formatted[2].includes('x\\|y'), 'Inline code and escaped pipes preserved');
  assert(formatted[3].includes('Bob\\\\'), 'Double backslash before pipe preserved');
  assert(formatted[4].includes('``c|d``'), 'Double-backtick inline code pipe preserved');
  // Every formatted line must have identical visual width
  for (let r = 1; r < formatted.length; r++) {
    assert.strictEqual(
      Array.from(formatted[r]).length,
      Array.from(formatted[0]).length,
      `Row ${r} visual length must match header`
    );
  }
  const simpleFormatted = formatGfmTable([
    '| ColA | ColB |',
    '|:---|---:|',
    '| x | 1234 |'
  ]);
  assert(simpleFormatted !== null);
  const simplePipes = simpleFormatted.map((line) =>
    [...line].reduce((acc, ch, i) => (ch === '|' ? [...acc, i] : acc), [])
  );
  for (let r = 1; r < simplePipes.length; r++) {
    assert.deepStrictEqual(simplePipes[r], simplePipes[0], `Simple row ${r} pipe positions must match header`);
  }

  // Indented table + Turkish & emoji UTF-16 display width
  const unicodeTable = [
    '  | Şehir | Durum |',
    '  | --- | :---: |',
    '  | İstanbul | 🎉 |',
    '  | Ağrı | OK |'
  ];
  const formattedUnicode = formatGfmTable(unicodeTable);
  assert(formattedUnicode !== null);
  assert(formattedUnicode.every((l) => l.startsWith('  | ')), 'Leading indentation must be preserved');
  assert.strictEqual(Array.from('İstanbul').length, 8);
  assert.strictEqual(Array.from('🎉').length, 1);
  assert.strictEqual(
    Array.from(formattedUnicode[0]).length,
    Array.from(formattedUnicode[2]).length,
    'Emoji row code-point width must match header code-point width'
  );

  // Invalid non-tables return null
  assert.strictEqual(parseGfmTable(['| only one row |']), null);
  assert.strictEqual(parseGfmTable(['| a | b |', '| c | d |']), null);
  assert.strictEqual(formatGfmTable(['Not a table', 'Just text']), null);

  // findMarkdownTableRange
  const docLines = [
    'Intro | pipe in prose',
    '| Col 1 | Col 2 |',
    '| --- | ---: |',
    '| a | b |',
    '',
    'After table'
  ];
  assert.deepStrictEqual(findMarkdownTableRange(docLines, 2), { start: 1, end: 3 });
  assert.deepStrictEqual(findMarkdownTableRange(docLines, 3), { start: 1, end: 3 });
  assert.strictEqual(findMarkdownTableRange(docLines, 0), null);
  assert.strictEqual(findMarkdownTableRange(docLines, 5), null);

  // Lone "|" trailing row should not be treated as a table row
  const lonePipeLines = ['| a | b |', '| --- | --- |', '|'];
  assert.strictEqual(findMarkdownTableRange(lonePipeLines, 2), null);
  assert.deepStrictEqual(findMarkdownTableRange(lonePipeLines, 0), { start: 0, end: 1 });
  assert.strictEqual(findMarkdownTableRange(['  |  ', '| --- |'], 0), null);
  assert.strictEqual(formatGfmTable(['|', '| --- |']), null);
  const lonePipeFormatted = formatGfmTable(lonePipeLines);
  assert(lonePipeFormatted !== null && lonePipeFormatted.length === 2, 'formatGfmTable must safely ignore lone "|" row');

  // Pipe table inside a fenced code block must not be matched
  const fencedTableLines = [
    '```markdown',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
    '```'
  ];
  assert.strictEqual(findMarkdownTableRange(fencedTableLines, 1), null);
  assert.strictEqual(findMarkdownTableRange(fencedTableLines, 2), null);
  assert.strictEqual(findMarkdownTableRange(fencedTableLines, 3), null);

  console.log('✓ tableFormatter tests passed');
}

// Test 41: Phase 2 Task 3 - Editor CM6 Ergonomics, FormattingBar, CommandPalette & i18n Contracts
{
  const requiredTableKeys = [
    'format.formatTable',
    'command.formatTable',
    'command.formatTableDesc'
  ];
  for (const key of requiredTableKeys) {
    assert(translations.tr[key]?.length > 0, `Turkish key "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English key "${key}" must exist`);
  }

  for (const token of [
    'closeBrackets',
    'closeBracketsKeymap',
    'bracketMatching',
    'foldGutter',
    'foldKeymap',
    'computeSmartEnter',
    'computeListIndent',
    'formatTableAtCursor',
    'Mod-Alt-t'
  ]) {
    assert(editorSource.includes(token), `Editor.tsx must include ${token}`);
  }

  const formattingBarSource = await fs.readFile(path.resolve('src/components/FormattingBar.tsx'), 'utf-8');
  assert(
    formattingBarSource.includes('onFormatTable') && formattingBarSource.includes("t('format.formatTable')"),
    'FormattingBar.tsx must wire onFormatTable and format.formatTable'
  );

  const commandPaletteSource = await fs.readFile(path.resolve('src/components/CommandPalette.tsx'), 'utf-8');
  assert(
    /subtitle\?:\s*string/.test(commandPaletteSource),
    'CommandPalette.tsx CommandItem must support optional subtitle'
  );

  assert(appSource.includes('formatTableAtCursor'), 'App.tsx must wire formatTableAtCursor');
  assert(
    appSource.split(/\r?\n/).length < 700,
    `App.tsx must remain strictly < 700 lines, found ${appSource.split(/\r?\n/).length}`
  );

  const indexCssSource = await fs.readFile(path.resolve('src/index.css'), 'utf-8');
  assert(indexCssSource.includes('.cm-foldGutter'), 'src/index.css must include .cm-foldGutter styling');

  console.log('✓ Phase 2 Task 3 source-contract tests passed');
}

// Test 42: Phase 2 Task 4 - useEditorPreferences, Live Auto Theme, Typography, Zen & Typewriter Modes
{
  const prefsPath = path.resolve('src/hooks/useEditorPreferences.ts');
  const prefsSource = await fs.readFile(prefsPath, 'utf-8');

  for (const token of [
    'export type ReadingWidth',
    'export type PreviewFontFamily',
    'export const READING_WIDTH_MAP',
    'export const FONT_FAMILY_MAP',
    'export function useEditorPreferences',
    'openmd-theme',
    'openmd-font-size',
    'openmd-reading-width',
    'openmd-font-family',
    'openmd-line-height',
    'openmd-scroll-sync',
    'openmd-typewriter-mode',
    'prefers-color-scheme: dark',
    "addEventListener('change'",
    "removeEventListener('change'",
    "setAttribute('data-theme', resolvedTheme)",
    'setWindowTheme?.(theme)',
    '--reading-max-width',
    '--font-preview-active',
    '--editor-line-height',
    'toggleZenMode',
    'toggleScrollSync',
    'toggleTypewriterMode'
  ]) {
    assert(prefsSource.includes(token), `useEditorPreferences.ts must include ${token}`);
  }
  assert(
    !/fonts\.googleapis\.com|cdn\.jsdelivr\.net/i.test(prefsSource),
    'useEditorPreferences.ts must use local/system font stacks only (zero external CDNs)'
  );

  // App.tsx contracts
  const appLines = appSource.split(/\r?\n/);
  assert(
    appLines.length < 700,
    `src/App.tsx must remain strictly < 700 lines, found ${appLines.length}`
  );
  assert(
    /import\s*\{[^}]*\buseEditorPreferences\b[^}]*\}\s*from\s*['"]\.\/hooks\/useEditorPreferences['"]/.test(appSource),
    'App.tsx must import useEditorPreferences'
  );
  assert(
    !/setAttribute\(['"]data-theme['"]/.test(appSource),
    'App.tsx must delegate data-theme updates to useEditorPreferences'
  );
  assert(
    /theme=\{resolvedTheme\}/.test(appSource),
    'App.tsx must pass resolvedTheme to child components'
  );
  assert(
    useAppCommandsSource.includes("e.altKey && e.key.toLowerCase() === 'z'"),
    'useAppCommands.tsx must bind Zen/Focus mode web fallback to CmdOrCtrl+Alt+Z'
  );
  assert(
    !/e\.shiftKey\s*&&\s*(?:e\.key\.toLowerCase\(\)|lower)\s*===\s*['"]z['"]/.test(useAppCommandsSource),
    'useAppCommands.tsx must NEVER bind Cmd+Shift+Z (Redo) to Zen Mode'
  );
  for (const menuId of [
    'toggle-zen-mode',
    'toggle-typewriter-mode',
    'toggle-scroll-sync',
    'format-table'
  ]) {
    assert(useAppCommandsSource.includes(`'${menuId}'`), `useAppCommands.tsx onMenuCommand must handle ${menuId}`);
  }
  assert(appSource.includes('zen-mode') && appSource.includes('zen-exit-pill'), 'App.tsx must render zen-mode class and exit pill');

  // Editor.tsx contracts
  assert(editorSource.includes('typewriterMode?: boolean'), 'Editor.tsx must accept typewriterMode prop');
  assert(editorSource.includes('typewriterCompartment'), 'Editor.tsx must define typewriterCompartment');
  assert(editorSource.includes("paddingBottom: '45vh'"), 'Editor.tsx typewriter mode must configure 45vh bottom padding');
  assert(editorSource.includes('var(--editor-line-height'), 'Editor.tsx must use --editor-line-height');
  assert(editorSource.includes('lineBlockAt('), 'Editor.tsx must center active cursor line using lineBlockAt');

  // SettingsModal.tsx contracts
  assert(settingsSource.includes('Monitor'), 'SettingsModal.tsx must use Monitor icon for System (auto) theme');
  assert(settingsSource.includes("onThemeChange('auto')"), "SettingsModal.tsx must support 'auto' theme selection");
  for (const token of ['readingWidth', 'fontFamily', 'lineHeight', 'scrollSyncEnabled', 'typewriterMode']) {
    assert(settingsSource.includes(token), `SettingsModal.tsx must expose ${token} control`);
  }

  // TitleBar.tsx contracts
  const titleBarSource = await fs.readFile(path.resolve('src/components/TitleBar.tsx'), 'utf-8');
  assert(
    titleBarSource.includes('onToggleZenMode') && titleBarSource.includes('Maximize2') && titleBarSource.includes('Minimize2'),
    'TitleBar.tsx must include Zen mode toggle button'
  );

  // index.css contracts
  const indexCssSource = await fs.readFile(path.resolve('src/index.css'), 'utf-8');
  for (const token of [
    'var(--reading-max-width',
    'var(--font-preview-active',
    'var(--editor-line-height',
    '.app-container.zen-mode',
    '.zen-exit-pill'
  ]) {
    assert(indexCssSource.includes(token), `src/index.css must include ${token}`);
  }
  const zenPillMatch = indexCssSource.match(/\.zen-exit-pill\s*\{([^}]+)\}/);
  assert(zenPillMatch, 'src/index.css must define .zen-exit-pill rule');
  const zenTopMatch = zenPillMatch[1].match(/\btop:\s*(\d+)px\s*;/);
  assert(
    zenTopMatch && Number(zenTopMatch[1]) >= 48,
    `.zen-exit-pill top must be >= 48px (below --titlebar-height), found ${zenTopMatch ? zenTopMatch[0] : 'none'}`
  );
  assert(
    prefsSource.includes('function readSplitRatio') &&
      prefsSource.includes('function readSidebarWidth') &&
      /readSplitRatio[\s\S]*?Number\.isFinite[\s\S]*?Math\.max\(20,\s*Math\.min\(80/.test(prefsSource) &&
      /readSidebarWidth[\s\S]*?Number\.isFinite[\s\S]*?Math\.max\(180,\s*Math\.min\(500/.test(prefsSource) &&
      /setFontSize[\s\S]*?Number\.isFinite\(raw\)/.test(prefsSource),
    'useEditorPreferences.ts must validate and clamp splitRatio (20..80), sidebarWidth (180..500), and setFontSize with Number.isFinite'
  );

  // menu.rs contracts
  assert(/"toggle-zen-mode"[\s\S]*?Some\("CmdOrCtrl\+Alt\+Z"\)/.test(menuRsSource), 'menu.rs must bind toggle-zen-mode to CmdOrCtrl+Alt+Z');
  assert(/"format-table"[\s\S]*?Some\("CmdOrCtrl\+Alt\+T"\)/.test(menuRsSource), 'menu.rs must bind format-table to CmdOrCtrl+Alt+T');
  assert(/"copy-rich-text"[\s\S]*?Some\("CmdOrCtrl\+Alt\+C"\)/.test(menuRsSource), 'menu.rs must bind copy-rich-text to CmdOrCtrl+Alt+C');
  assert(menuRsSource.includes('"toggle-typewriter-mode"'), 'menu.rs must define toggle-typewriter-mode');
  assert(menuRsSource.includes('"toggle-scroll-sync"'), 'menu.rs must define toggle-scroll-sync');

  // i18n keys parity
  const requiredTask4Keys = [
    'titlebar.zenMode',
    'zen.exit',
    'zen.exitTooltip',
    'settings.themeAuto',
    'settings.readingWidth',
    'settings.readingWidthDesc',
    'settings.widthNarrow',
    'settings.widthMedium',
    'settings.widthWide',
    'settings.widthFull',
    'settings.fontFamily',
    'settings.fontFamilyDesc',
    'settings.fontSans',
    'settings.fontSerif',
    'settings.fontMono',
    'settings.lineHeight',
    'settings.lineHeightDesc',
    'settings.scrollSync',
    'settings.scrollSyncDesc',
    'settings.typewriterMode',
    'settings.typewriterModeDesc',
    'command.zenMode',
    'command.typewriterMode',
    'command.scrollSync'
  ];
  for (const key of requiredTask4Keys) {
    assert(translations.tr[key]?.length > 0, `Turkish key "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English key "${key}" must exist`);
  }

  console.log('✓ Phase 2 Task 4 source-contract tests passed');
}

// Test 43: Phase 2 Task 5 - Templated HTML Pagination & Rich Text Copy
{
  const defaultDoc = generateStandaloneHTML('Default Doc', '<h1>Title</h1><p>Body</p>');
  const cleanDoc = generateStandaloneHTML('Clean Doc', '<h1>Title</h1><p>Body</p>', {
    exportTemplate: 'clean',
    paperSize: 'A4',
    orientation: 'portrait',
    margins: 'normal',
  });
  const academicDoc = generateStandaloneHTML('Academic Doc', '<h1>Title</h1><p>Body</p>', {
    exportTemplate: 'academic',
    paperSize: 'Letter',
    orientation: 'landscape',
    margins: 'narrow',
  });
  const modernDoc = generateStandaloneHTML('Modern Doc', '<h1>Title</h1><p>Body</p>', {
    exportTemplate: 'modern',
    paperSize: 'A4',
    orientation: 'portrait',
    margins: 'wide',
  });

  // Default @page & break rules
  assert(defaultDoc.includes('@page { size: A4 portrait; margin: 18mm; }'), 'Default @page must be A4 portrait 18mm');
  assert(academicDoc.includes('@page { size: Letter landscape; margin: 12mm; }'), 'Academic custom @page must emit Letter landscape 12mm');
  assert(modernDoc.includes('@page { size: A4 portrait; margin: 26mm; }'), 'Wide margin must emit 26mm');
  assert(defaultDoc.includes('break-after: avoid;'), 'Must include break-after: avoid for headings');
  assert(defaultDoc.includes('break-inside: avoid;'), 'Must include break-inside: avoid for blocks');

  // Distinct template CSS & offline guard
  assert.notStrictEqual(cleanDoc, academicDoc, 'Clean and Academic templates must emit distinct HTML/CSS');
  assert.notStrictEqual(academicDoc, modernDoc, 'Academic and Modern templates must emit distinct HTML/CSS');
  assert.notStrictEqual(cleanDoc, modernDoc, 'Clean and Modern templates must emit distinct HTML/CSS');
  assert(academicDoc.includes('Georgia') && academicDoc.includes('text-align: center') && academicDoc.includes('text-align: justify'), 'Academic template must use Georgia serif, centered h1, and justified paragraphs');
  assert(modernDoc.includes('linear-gradient') || modernDoc.includes('box-shadow'), 'Modern template must include elevated/accent styling');
  for (const doc of [defaultDoc, cleanDoc, academicDoc, modernDoc]) {
    assert(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(doc), 'Standalone HTML must contain zero external CDN hosts');
  }

  // buildRichTextPayload XSS stripping & preservation
  const dirtyHtml = `
    <h1>Hello</h1>
    <p>Text with <strong>bold</strong> and <code>onclick=safeText</code></p>
    <script>alert(1)</script>
    <SCRIPT src="evil.js"></SCRIPT>
    <scr<script>ipt>alert(2)</script>
    <style>body { display: none; }</style>
    <iframe src="https://evil.test"></iframe>
    <object data="evil.swf"></object>
    <embed src="evil.swf">
    <p onclick="alert(1)" ONMOUSEOVER='alert(2)' onload=alert(3)>Click</p>
    <a href="https://example.com" onclick="evil()">Good Link</a>
    <a href="  \tJaVaScRiPt:alert(1)">Bad Link 1</a>
    <a href="java&#x09;script:alert(2)">Bad Link 2</a>
    <a href="&#106;avascript:alert(3)">Bad Link 3</a>
    <a href="vbscript:msgbox(1)">Bad Link 4</a>
    <a href="data:text/html,<script>alert(1)</script>">Bad Link 5</a>
    <img src="data:image/png;base64,AAA" onerror="alert(1)" alt="safe">
    <img src="javascript:alert(1)" alt="bad-img">
    <svg viewBox="0 0 10 10" onload="alert(1)"><rect width="10" height="10"/></svg>
    <script>unclosed_tail()
  `;
  const mdSource = '# Hello\n\nText with **bold**';
  const payload = buildRichTextPayload(dirtyHtml, mdSource);

  assert.strictEqual(payload.text, mdSource, 'RichTextPayload.text must preserve source markdown');
  assert(payload.html.includes('<h1>Hello</h1>'), 'Safe heading must be preserved');
  assert(payload.html.includes('<strong>bold</strong>'), 'Safe inline tags must be preserved');
  assert(payload.html.includes('<code>onclick=safeText</code>'), 'Plain text inside tags must not be corrupted');
  assert(payload.html.includes('href="https://example.com"'), 'Safe https href must be preserved');
  assert(payload.html.includes('src="data:image/png;base64,AAA"'), 'Safe data:image src must be preserved');
  assert(payload.html.includes('<svg viewBox="0 0 10 10"'), 'Safe SVG must be preserved');
  assert(!/<script\b/i.test(payload.html) && !payload.html.includes('unclosed_tail'), 'All script tags including unclosed/nested must be stripped');
  assert(!/<style\b|<iframe\b|<object\b|<embed\b/i.test(payload.html), 'style/iframe/object/embed tags must be stripped');
  assert(!/\bon(?:click|mouseover|load|error)\s*=/i.test((payload.html.match(/<[^>]+>/g) || []).join(' ')), 'Inline event handler attributes must be stripped from HTML tags');
  assert(!payload.html.includes('alert('), 'Event handler payloads must be stripped');
  assert(!/javascript:|vbscript:|data:text\/html/i.test(payload.html), 'Dangerous URL schemes must be stripped');

  // Regression tests for unbalanced quotes & &sol; entity bypasses
  const unbalancedImgPayload = buildRichTextPayload('<img src=x" onerror=alert(1)>', 'img');
  assert(!/\bonerror\s*=/i.test(unbalancedImgPayload.html), 'Unbalanced quote in tag must still strip onerror=');
  assert(!unbalancedImgPayload.html.includes('alert('), 'Unbalanced quote in img tag must strip alert(1) payload');

  const unbalancedLinkPayload = buildRichTextPayload('<a href=javascript:alert(1) title=x">link</a>', 'link');
  assert(!/javascript:/i.test(unbalancedLinkPayload.html), 'Unbalanced quote in anchor tag must still strip href=javascript:...');
  assert(!unbalancedLinkPayload.html.includes('alert('), 'Unbalanced quote in anchor tag must strip alert(1) payload');

  const solEntityPayload = buildRichTextPayload('<a href="data:text&sol;html,<script>alert(1)</script>">x</a>', 'x');
  assert(!/data:text(?:\/|&sol;)html/i.test(solEntityPayload.html), '&sol; entity in data:text&sol;html must be normalized and stripped');
  assert(!/<script\b/i.test(solEntityPayload.html), 'Nested script inside data:text&sol;html must be stripped');

  // Regression tests for quote-aware O(N) tag scanner (mixed quoted '>' + unbalanced quotes)
  const quotedGtUnbalancedTitlePayload = buildRichTextPayload('<img alt="a>b" src="x" onerror="alert(1)" title="y>', 'img');
  assert(!/\bonerror\s*=/i.test(quotedGtUnbalancedTitlePayload.html), 'Tag with quoted > and unbalanced trailing quote must strip onerror=');
  assert(!quotedGtUnbalancedTitlePayload.html.includes('alert('), 'Tag with quoted > and unbalanced trailing quote must strip alert(1)');

  const quotedGtUnbalancedSrcPayload = buildRichTextPayload('<img title="a>b" src=x" onerror=alert(1)>', 'img');
  assert(!/\bonerror\s*=/i.test(quotedGtUnbalancedSrcPayload.html), 'Tag with quoted > and unbalanced src quote must strip onerror=');
  assert(!quotedGtUnbalancedSrcPayload.html.includes('alert('), 'Tag with quoted > and unbalanced src quote must strip alert(1)');

  const quotedGtValidLinkPayload = buildRichTextPayload('<a href="https://example.com" title="a>b">ok</a>', 'ok');
  assert.strictEqual(
    quotedGtValidLinkPayload.html,
    '<a href="https://example.com" title="a>b">ok</a>',
    'Valid tag containing > inside quoted attribute must be preserved'
  );

  // copyRichTextToClipboard rich + fallback behavior
  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    let writtenItems = null;
    let writtenText = null;
    class MockClipboardItem {
      constructor(data) {
        this.data = data;
      }
    }
    globalThis.ClipboardItem = MockClipboardItem;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async (items) => { writtenItems = items; },
          writeText: async (txt) => { writtenText = txt; },
        },
      },
    });
    const modeRich = await copyRichTextToClipboard({ html: '<p>Hi</p>', text: 'Hi' });
    assert.strictEqual(modeRich, 'rich', 'Should return rich when ClipboardItem & clipboard.write succeed');
    assert(Array.isArray(writtenItems) && writtenItems.length === 1, 'Should pass ClipboardItem array to clipboard.write');
    assert(writtenItems[0].data['text/html'] && writtenItems[0].data['text/plain'], 'ClipboardItem must include text/html and text/plain blobs');

    // Fallback when ClipboardItem is unavailable
    globalThis.ClipboardItem = undefined;
    const modePlain = await copyRichTextToClipboard({ html: '<p>Hi</p>', text: 'Hi' });
    assert.strictEqual(modePlain, 'plain', 'Should fall back to plain when ClipboardItem is unavailable');
    assert.strictEqual(writtenText, 'Hi', 'Fallback must write plain text via writeText');

    // Fallback when clipboard.write rejects
    globalThis.ClipboardItem = MockClipboardItem;
    writtenText = null;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async () => { throw new Error('NotSupportedError'); },
          writeText: async (txt) => { writtenText = txt; },
        },
      },
    });
    const modeFallbackOnError = await copyRichTextToClipboard({ html: '<p>Hi</p>', text: 'Hi' });
    assert.strictEqual(modeFallbackOnError, 'plain', 'Should fall back to plain when clipboard.write throws');
    assert.strictEqual(writtenText, 'Hi', 'Fallback on error must write plain text');
  } finally {
    globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    }
  }

  // TR/EN i18n parity for Task 5 keys
  const requiredTask5Keys = [
    'export.templateLabel',
    'export.templateClean',
    'export.templateAcademic',
    'export.templateModern',
    'export.paperSizeLabel',
    'export.paperA4',
    'export.paperLetter',
    'export.orientationLabel',
    'export.orientationPortrait',
    'export.orientationLandscape',
    'export.marginsLabel',
    'export.marginsNarrow',
    'export.marginsNormal',
    'export.marginsWide',
    'export.copyRichText',
    'export.richTextSuccess',
    'export.richTextPlainFallback',
    'command.copyRichText',
  ];
  for (const key of requiredTask5Keys) {
    assert(translations.tr[key]?.length > 0, `Turkish key "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English key "${key}" must exist`);
  }

  // Source contracts
  const markdownUtilsSource = await fs.readFile(path.resolve('src/utils/markdownUtils.ts'), 'utf-8');
  const richTextCopySource = await fs.readFile(path.resolve('src/utils/richTextCopy.ts'), 'utf-8');
  const exportModalSource = await fs.readFile(path.resolve('src/components/ExportModal.tsx'), 'utf-8');
  assert(!markdownUtilsSource.includes('exportRenderer') && !markdownUtilsSource.includes('?raw'), 'markdownUtils.ts must remain pure');
  assert(!richTextCopySource.includes('exportRenderer') && !richTextCopySource.includes('?raw'), 'richTextCopy.ts must remain pure');
  assert(!/import\s+[^'"]*exportRenderer/.test(exportModalSource), 'ExportModal.tsx must not statically import exportRenderer');
  assert(!/import\s+[^'"]*exportRenderer/.test(appSource), 'App.tsx must not statically import exportRenderer');
  assert(useAppCommandsSource.includes("'copy-rich-text'"), 'useAppCommands.tsx must handle copy-rich-text menu command');
  assert(useAppCommandsSource.includes("e.code === 'KeyC'") && useAppCommandsSource.includes('e.altKey'), 'useAppCommands.tsx must bind Cmd+Alt+C web fallback with e.code === KeyC for macOS');
  assert(appSource.split(/\r?\n/).length < 700, `App.tsx must remain < 700 lines, found ${appSource.split(/\r?\n/).length}`);

  console.log('✓ Phase 2 Task 5 HTML pagination templates & Rich Text Copy tests passed');

  // Task 6 i18n & source contracts (Native PDF export + graceful fallback)
  const requiredTask6Keys = [
    'export.pdfDesc',
    'export.pdfSuccess',
    'export.pdfCanceled',
    'export.pdfFallback',
    'export.showInFinder',
  ];
  for (const key of requiredTask6Keys) {
    assert(translations.tr[key]?.length > 0, `Turkish key "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English key "${key}" must exist`);
  }
  assert(!translations.tr['export.pdfDesc'].includes('A4'), 'Turkish export.pdfDesc must not hardcode A4');
  assert(!translations.en['export.pdfDesc'].includes('A4'), 'English export.pdfDesc must not hardcode A4');
  assert(exportModalSource.includes('exportPdfNative'), 'ExportModal.tsx must prefer exportPdfNative');
  assert(exportModalSource.includes('exportPDF'), 'ExportModal.tsx must retain exportPDF fallback');
  console.log('✓ Phase 2 Task 6 native PDF exporter i18n & source contract tests passed');
}

// Test 44: Phase 2 Gate - Zero-Bloat Dependencies, Structural Guards & README Documentation
{
  const pkgJson = JSON.parse(await fs.readFile(path.resolve('package.json'), 'utf-8'));
  const allDepNames = [
    ...Object.keys(pkgJson.dependencies || {}),
    ...Object.keys(pkgJson.devDependencies || {})
  ];
  const forbiddenPhase2Deps = ['js-yaml', '@mdx-js/mdx', 'fuse.js', 'prosemirror', 'tip-tap', '@tiptap/core'];
  for (const dep of forbiddenPhase2Deps) {
    assert(!allDepNames.includes(dep), `package.json must NOT add forbidden dependency "${dep}"`);
  }

  const expectedPhase1Deps = [
    '@codemirror/autocomplete',
    '@codemirror/commands',
    '@codemirror/lang-markdown',
    '@codemirror/language',
    '@codemirror/language-data',
    '@codemirror/search',
    '@codemirror/state',
    '@codemirror/theme-one-dark',
    '@codemirror/view',
    '@tauri-apps/api',
    '@tauri-apps/plugin-opener',
    'highlight.js',
    'katex',
    'lucide-react',
    'mermaid',
    'react',
    'react-dom',
    'react-markdown',
    'rehype-highlight',
    'rehype-katex',
    'remark-gfm',
    'remark-math'
  ].sort();
  assert.deepStrictEqual(
    Object.keys(pkgJson.dependencies || {}).sort(),
    expectedPhase1Deps,
    'package.json dependencies must remain identical to Phase 1 (zero new npm dependencies)'
  );

  const expectedPhase1DevDeps = [
    '@tauri-apps/cli',
    '@types/katex',
    '@types/node',
    '@types/react',
    '@types/react-dom',
    '@vitejs/plugin-react',
    'typescript',
    'vite'
  ].sort();
  assert.deepStrictEqual(
    Object.keys(pkgJson.devDependencies || {}).sort(),
    expectedPhase1DevDeps,
    'package.json devDependencies must remain identical to Phase 1 (zero new npm devDependencies)'
  );

  const cargoTomlSource = await fs.readFile(path.resolve('src-tauri/Cargo.toml'), 'utf-8');
  const parseCargoSectionCrates = (toml, sectionHeader) => {
    const lines = toml.split(/\r?\n/);
    const crates = [];
    let inSection = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('[')) {
        inSection = line === sectionHeader;
        continue;
      }
      if (inSection) {
        const match = line.match(/^([a-zA-Z0-9_-]+)\s*=/);
        if (match) crates.push(match[1]);
      }
    }
    return crates.sort();
  };

  assert.deepStrictEqual(
    parseCargoSectionCrates(cargoTomlSource, '[dependencies]'),
    [
      'base64',
      'flate2',
      'ignore',
      'notify',
      'percent-encoding',
      'regex',
      'rfd',
      'rusqlite',
      'serde',
      'serde_json',
      'similar',
      'sha2',
      'tauri',
      'tauri-plugin-opener',
      'tokio',
      'trash'
    ].sort(),
    'src-tauri/Cargo.toml [dependencies] must remain identical to Phase 1'
  );
  assert.deepStrictEqual(
    parseCargoSectionCrates(cargoTomlSource, "[target.'cfg(target_os = \"macos\")'.dependencies]"),
    ['objc2', 'objc2-app-kit'],
    'src-tauri/Cargo.toml macOS target dependencies must remain identical to Phase 1'
  );

  assert(
    appSource.split(/\r?\n/).length < 700,
    `src/App.tsx must remain strictly < 700 lines, found ${appSource.split(/\r?\n/).length}`
  );

  assert(readmeSource.includes('| `Cmd + Alt + T` |'), 'README.md must document Cmd + Alt + T');
  assert(readmeSource.includes('| `Cmd + Alt + Z` |'), 'README.md must document Cmd + Alt + Z');
  assert(readmeSource.includes('| `Cmd + Alt + C` |'), 'README.md must document Cmd + Alt + C');
  assert(readmeSource.includes('data-line'), 'README.md must mention bidirectional data-line scroll sync');
  assert(readmeSource.includes('Typewriter'), 'README.md must mention Typewriter mode');
  assert(
    readmeSource.includes('Clean') && readmeSource.includes('Academic') && readmeSource.includes('Modern'),
    'README.md must document Clean / Academic / Modern PDF templates'
  );

  console.log('✓ Phase 2 Task 7 gate (zero-bloat deps, structural guards, README docs) passed');
}

// Test 45: Phase 2 Final Fix Wave (Zen banners, lightbox Escape, block chunking, resizer reset persistence)
{
  // 1. Zen mode banner CSS hit-testing & hiding
  assert(
    /\.app-container\.zen-mode\s+\.default-save-banner\s*\{[^}]*display:\s*none\s*!important;/.test(indexCssContent),
    'src/index.css must hide .default-save-banner in Zen Mode'
  );
  assert(
    /\.app-container\.zen-mode\s+\.external-change-banner\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*65;/s.test(indexCssContent),
    'src/index.css must keep .external-change-banner clickable above .titlebar (z-index: 65) in Zen Mode'
  );

  // 2. Preview lightbox Escape capture-phase handler
  assert(
    /if\s*\(!lightboxImg\)\s*return;[\s\S]*e\.key\s*===\s*['"]Escape['"][\s\S]*e\.preventDefault\(\);[\s\S]*e\.stopPropagation\(\);[\s\S]*setLightboxImg\(null\);[\s\S]*window\.addEventListener\(\s*['"]keydown['"]\s*,\s*\w+\s*,\s*true\s*\)/.test(previewSource),
    'Preview.tsx must handle Escape in capture phase while lightboxImg is open'
  );

  // 3. Non-prose blocks (fenced code / display math) must NOT receive appended defs
  const nonProseDefsDoc = [
    '```md',
    'Example [omd] and footnote[^fn1].',
    '```',
    '',
    '$$',
    '[omd] + [^fn1]',
    '$$',
    '',
    'Prose using [omd] and [^fn1].',
    '',
    '[omd]: https://openmd.example',
    '[^fn1]: Footnote detail'
  ].join('\n');
  const nonProseDefsRes = splitMarkdownBlocks(nonProseDefsDoc);
  assert.strictEqual(nonProseDefsRes.blocks.length, 3, 'Expected fence, math, and prose blocks');
  assert(
    !nonProseDefsRes.blocks[0].markdown.includes('[omd]:') && !nonProseDefsRes.blocks[0].markdown.includes('[^fn1]:'),
    'Fenced code block must NOT receive appended ref-link or footnote definitions'
  );
  assert(
    !nonProseDefsRes.blocks[1].markdown.includes('[omd]:') && !nonProseDefsRes.blocks[1].markdown.includes('[^fn1]:'),
    'Display math block must NOT receive appended ref-link or footnote definitions'
  );
  assert(
    nonProseDefsRes.blocks[2].markdown.includes('[omd]: https://openmd.example') &&
      nonProseDefsRes.blocks[2].markdown.includes('[^fn1]: Footnote detail'),
    'Prose paragraph must still receive matched ref-link and footnote definitions'
  );

  // 4. Single-line $$x$$ with trailing text must NOT swallow subsequent blocks
  const trailingMathDoc = [
    '$$x$$ trailing text',
    '',
    'Next paragraph',
    '',
    '$$a$$ + $$b$$',
    'Following line',
    '',
    '$$',
    'a + b',
    '$$',
    '',
    'After multiline math'
  ].join('\n');
  const trailingMathRes = splitMarkdownBlocks(trailingMathDoc);
  assert.strictEqual(trailingMathRes.blocks.length, 6, 'Single-line $$ with trailing text must not swallow next blocks');
  assert.strictEqual(trailingMathRes.blocks[0].markdown, '$$x$$ trailing text');
  assert.strictEqual(trailingMathRes.blocks[1].markdown, 'Next paragraph');
  assert.strictEqual(trailingMathRes.blocks[2].markdown, '$$a$$ + $$b$$');
  assert.strictEqual(trailingMathRes.blocks[3].markdown, 'Following line');
  assert.strictEqual(trailingMathRes.blocks[4].markdown, '$$\na + b\n$$');
  assert.strictEqual(trailingMathRes.blocks[5].markdown, 'After multiline math');

  // 5. Resizer double-click reset persistence
  const prefsSource = await fs.readFile(path.resolve('src/hooks/useEditorPreferences.ts'), 'utf-8');
  assert(
    /const\s+resetSplitRatio\s*=\s*useCallback\([\s\S]*setSplitRatio\(50\);[\s\S]*writeStorage\(STORAGE_KEYS\.SPLIT_RATIO,\s*'50'\)/.test(prefsSource),
    'useEditorPreferences.ts must define resetSplitRatio persisting 50 to localStorage'
  );
  assert(
    /const\s+resetSidebarWidth\s*=\s*useCallback\([\s\S]*setSidebarWidth\(260\);[\s\S]*writeStorage\(STORAGE_KEYS\.SIDEBAR_WIDTH,\s*'260'\)/.test(prefsSource),
    'useEditorPreferences.ts must define resetSidebarWidth persisting 260 to localStorage'
  );
  assert(
    appSource.includes('onDoubleClick={resetSidebarWidth}') && appSource.includes('onDoubleClick={resetSplitRatio}'),
    'App.tsx must wire resetSidebarWidth and resetSplitRatio to resizer onDoubleClick'
  );

  console.log('✓ Phase 2 Final Fix Wave regression tests passed');
}

// Phase 3 Task 1: Pure-TS Live Preview Inline Parser tests
{
  const assertSortedAndNonOverlappingReplaces = (decos, label) => {
    const kindOrder = (k) => (k === 'replace' ? 0 : 1);
    for (let i = 1; i < decos.length; i++) {
      const prev = decos[i - 1];
      const curr = decos[i];
      const cmp =
        prev.lineNumber - curr.lineNumber ||
        prev.from - curr.from ||
        prev.to - curr.to ||
        kindOrder(prev.kind) - kindOrder(curr.kind);
      assert(cmp <= 0, `${label}: decorations out of order at index ${i}`);
    }
    const replacesByLine = new Map();
    for (const d of decos) {
      if (d.kind !== 'replace') continue;
      const list = replacesByLine.get(d.lineNumber) ?? [];
      if (list.length > 0) {
        const last = list[list.length - 1];
        assert(
          last.to <= d.from,
          `${label}: overlapping replace spans on line ${d.lineNumber}: [${last.from},${last.to}) vs [${d.from},${d.to})`
        );
      }
      list.push(d);
      replacesByLine.set(d.lineNumber, list);
    }
  };

  // 1. isComposing === true returns []
  const composingRes = computeLivePreviewDecorations(
    ['# Heading', '**bold** [link](https://example.com)'],
    new Set(),
    true
  );
  assert.deepStrictEqual(composingRes, [], 'isComposing === true must return []');

  // 2. activeLines skips cursor/selection lines while decorating surrounding lines
  const activeRes = computeLivePreviewDecorations(
    ['# One', '**Two**', '*Three*', '~~Four~~', '`Five`'],
    new Set([2, 4]),
    false
  );
  assert(activeRes.some((d) => d.lineNumber === 1), 'Line 1 should be decorated');
  assert(!activeRes.some((d) => d.lineNumber === 2), 'Active line 2 must be skipped');
  assert(activeRes.some((d) => d.lineNumber === 3), 'Line 3 should be decorated');
  assert(!activeRes.some((d) => d.lineNumber === 4), 'Active line 4 must be skipped');
  assert(activeRes.some((d) => d.lineNumber === 5), 'Line 5 should be decorated');
  assertSortedAndNonOverlappingReplaces(activeRes, 'activeLines');

  // 3. Frontmatter (including CRLF), fenced code blocks (``` / ~~~), and math blocks ($$)
  const blockSkipLines = [
    '---\r',
    'title: "Test **Bold**"\r',
    'tags: [a, b]\r',
    '---\r',
    '# Real Heading\r',
    '```markdown',
    '# Not a heading **not bold**',
    '```',
    '~~~txt',
    '**Not bold inside tilde**',
    '~~~',
    '````md',
    '```',
    '*Not italic inside 4-backtick*',
    '```',
    '````',
    '$$',
    '**not bold in multiline math**',
    '$$',
    '$$x_1 + y_2$$',
    '```js **inline fence**```',
    '> **Quoted** text'
  ];
  const blockSkipRes = computeLivePreviewDecorations(blockSkipLines, new Set(), false);
  const decoratedLines = new Set(blockSkipRes.map((d) => d.lineNumber));
  assert.deepStrictEqual(
    Array.from(decoratedLines).sort((a, b) => a - b),
    [5, 22],
    'Only prose outside frontmatter, fences, and math blocks should be decorated'
  );
  assertSortedAndNonOverlappingReplaces(blockSkipRes, 'blockSkip');

  // 4. Headings (#..######), blockquotes (> ), and task checkboxes (- [ ] / - [x] / - [X] / * / +)
  const blockLines = [
    '# H1',
    '###### H6 **Bold**',
    '> Quote _here_',
    '- [ ] Unchecked item',
    '* [x] Checked **item**',
    '+ [X] Upper checked'
  ];
  const blockRes = computeLivePreviewDecorations(blockLines, new Set(), false);
  assertSortedAndNonOverlappingReplaces(blockRes, 'blocks');

  const h1Prefix = blockRes.find((d) => d.lineNumber === 1 && d.kind === 'replace');
  const h1Text = blockRes.find((d) => d.lineNumber === 1 && d.kind === 'mark');
  assert.deepStrictEqual(h1Prefix, {
    lineNumber: 1,
    from: 0,
    to: 2,
    kind: 'replace',
    className: 'cm-lp-hidden'
  });
  assert.deepStrictEqual(h1Text, {
    lineNumber: 1,
    from: 2,
    to: 4,
    kind: 'mark',
    className: 'cm-lp-heading cm-lp-h1'
  });

  const h6Text = blockRes.find(
    (d) => d.lineNumber === 2 && d.kind === 'mark' && d.className.includes('cm-lp-h6')
  );
  assert(h6Text && h6Text.from === 7 && h6Text.to === 18, 'H6 heading mark should cover heading text');
  assert(
    blockRes.some((d) => d.lineNumber === 2 && d.kind === 'mark' && d.className === 'cm-lp-strong'),
    'Inline bold inside heading should be decorated'
  );

  const qMarker = blockRes.find((d) => d.lineNumber === 3 && d.className === 'cm-lp-quote-marker');
  const qContent = blockRes.find((d) => d.lineNumber === 3 && d.className === 'cm-lp-blockquote');
  const qEm = blockRes.find((d) => d.lineNumber === 3 && d.className === 'cm-lp-em');
  assert(qMarker && qMarker.from === 0 && qMarker.to === 2 && qMarker.kind === 'mark');
  assert(qContent && qContent.from === 2 && qContent.to === 14 && qContent.kind === 'mark');
  assert(qEm && blockLines[2].slice(qEm.from, qEm.to) === 'here');

  const cb1 = blockRes.find((d) => d.lineNumber === 4 && d.className === 'cm-lp-checkbox');
  const cb2 = blockRes.find((d) => d.lineNumber === 5 && d.className === 'cm-lp-checkbox');
  const cb3 = blockRes.find((d) => d.lineNumber === 6 && d.className === 'cm-lp-checkbox');
  assert.deepStrictEqual(cb1, {
    lineNumber: 4,
    from: 2,
    to: 5,
    kind: 'replace',
    className: 'cm-lp-checkbox',
    checked: false
  });
  assert.deepStrictEqual(cb2, {
    lineNumber: 5,
    from: 2,
    to: 5,
    kind: 'replace',
    className: 'cm-lp-checkbox',
    checked: true
  });
  assert.deepStrictEqual(cb3, {
    lineNumber: 6,
    from: 2,
    to: 5,
    kind: 'replace',
    className: 'cm-lp-checkbox',
    checked: true
  });

  // 5. Inline formatting, word-boundary underscores, code isolation, escapes, wikilinks
  const inlineLines = [
    '**bold** __also__ *em* _em2_ ~~del~~',
    'foo_bar_baz foo__bar__baz ağaç_dalı_yaprağı (_ok_)',
    '`code **not bold** *not em* [x](https://a.com)` and ``a ` b``',
    '\\*esc\\* \\_esc\\_ \\`esc\\` \\[not\\](https://a.com) \\~\\~no\\~\\~ [[wikilink]]'
  ];
  const inlineRes = computeLivePreviewDecorations(inlineLines, new Set(), false);
  assertSortedAndNonOverlappingReplaces(inlineRes, 'inline');

  const l1Marks = inlineRes.filter((d) => d.lineNumber === 1 && d.kind === 'mark');
  assert.deepStrictEqual(
    l1Marks.map((d) => [d.className, inlineLines[0].slice(d.from, d.to)]),
    [
      ['cm-lp-strong', 'bold'],
      ['cm-lp-strong', 'also'],
      ['cm-lp-em', 'em'],
      ['cm-lp-em', 'em2'],
      ['cm-lp-strike', 'del']
    ]
  );

  const l2Marks = inlineRes.filter((d) => d.lineNumber === 2 && d.kind === 'mark');
  assert.deepStrictEqual(
    l2Marks.map((d) => [d.className, inlineLines[1].slice(d.from, d.to)]),
    [['cm-lp-em', 'ok']],
    'Intraword underscores (ASCII & Turkish) must NOT be treated as emphasis'
  );

  const l3Marks = inlineRes.filter((d) => d.lineNumber === 3 && d.kind === 'mark');
  assert.deepStrictEqual(
    l3Marks.map((d) => [d.className, inlineLines[2].slice(d.from, d.to)]),
    [
      ['cm-lp-code', 'code **not bold** *not em* [x](https://a.com)'],
      ['cm-lp-code', 'a ` b']
    ],
    'Code span interior must NOT be parsed for nested formatting or links'
  );

  const l4Decorated = inlineRes.filter((d) => d.lineNumber === 4);
  assert.strictEqual(l4Decorated.length, 0, 'Escaped delimiters and [[wikilink]] must produce 0 decorations');

  // 6. Turkish characters exact UTF-16 offsets
  const turkishLine = 'ğşıİöüç **kalın** ve _eğik_ ile `kod_ğ`';
  const turkishRes = computeLivePreviewDecorations([turkishLine], new Set(), false);
  assertSortedAndNonOverlappingReplaces(turkishRes, 'turkish');
  const turkishMarks = turkishRes.filter((d) => d.kind === 'mark');
  assert.deepStrictEqual(
    turkishMarks.map((d) => [d.className, turkishLine.slice(d.from, d.to)]),
    [
      ['cm-lp-strong', 'kalın'],
      ['cm-lp-em', 'eğik'],
      ['cm-lp-code', 'kod_ğ']
    ]
  );

  // 7. Links & URL safety + image exclusion
  const linkLines = [
    '![alt_img](img_path.png) [OpenMD](https://openmd.example/a_(b)) [Mail](mailto:hi@openmd.example)',
    '[Guide](./docs/guide.md#sec) [JS](javascript:alert(1)) [VB](vbscript:1) [Data](data:text/html,hi) [File](file:///etc/passwd) [Asset](openmd-asset://localhost/image?src=a.png)'
  ];
  const linkRes = computeLivePreviewDecorations(linkLines, new Set(), false, {
    activeFilePath: '/Users/dev/notes/readme.md'
  });
  assertSortedAndNonOverlappingReplaces(linkRes, 'links');
  const linkMarks = linkRes.filter((d) => d.className === 'cm-lp-link');
  assert.deepStrictEqual(
    linkMarks.map((d) => [linkLines[d.lineNumber - 1].slice(d.from, d.to), d.href]),
    [
      ['OpenMD', 'https://openmd.example/a_(b)'],
      ['Mail', 'mailto:hi@openmd.example'],
      ['Guide', './docs/guide.md#sec'],
      ['JS', undefined],
      ['VB', undefined],
      ['Data', undefined],
      ['File', undefined],
      ['Asset', undefined]
    ]
  );
  assert(
    !linkRes.some((d) => d.lineNumber === 1 && d.from < linkLines[0].indexOf('[OpenMD]')),
    'Image syntax ![alt](url) must be ignored'
  );

  // Relative link without activeFilePath omits href
  const relNoFile = computeLivePreviewDecorations(['[Guide](./docs/guide.md)'], new Set(), false);
  const relNoFileMark = relNoFile.find((d) => d.className === 'cm-lp-link');
  assert(relNoFileMark && relNoFileMark.href === undefined, 'Relative link without activeFilePath must omit href');

  // 8. startLine / endLine viewport slicing with upstream frontmatter, fence, and math
  const viewportLines = [
    '---',
    'title: Viewport',
    '---',
    '# Before Viewport',
    '```js',
    '**in fence inside slice**',
    '```',
    '**Visible line 8**',
    '$$',
    '*in math inside slice*',
    '$$',
    '## Visible line 12',
    '**After Viewport**'
  ];
  const sliceRes = computeLivePreviewDecorations(viewportLines, new Set(), false, {
    startLine: 6,
    endLine: 12
  });
  assertSortedAndNonOverlappingReplaces(sliceRes, 'viewportSlice');
  assert.deepStrictEqual(
    Array.from(new Set(sliceRes.map((d) => d.lineNumber))).sort((a, b) => a - b),
    [8, 12],
    'Viewport slice [6, 12] must skip upstream fence/math and emit exact 1-based lineNumbers 8 and 12'
  );

  // 9. Nested inline/block edge cases & unclosed --- not treated as frontmatter
  const edgeLines = [
    '---',
    '# Heading after thematic break',
    '***bold italic*** and [**bold** `code`](https://example.com/a**b)',
    '> - [x] Quoted task **done**'
  ];
  const edgeRes = computeLivePreviewDecorations(edgeLines, new Set(), false);
  assertSortedAndNonOverlappingReplaces(edgeRes, 'edgeCases');
  assert(
    edgeRes.some((d) => d.lineNumber === 2 && d.className === 'cm-lp-heading cm-lp-h1'),
    'Unclosed --- on line 1 must NOT swallow line 2 as frontmatter'
  );
  assert(
    edgeRes.some((d) => d.lineNumber === 3 && d.className === 'cm-lp-strong' && edgeLines[2].slice(d.from, d.to) === 'bold italic') &&
      edgeRes.some((d) => d.lineNumber === 3 && d.className === 'cm-lp-em' && edgeLines[2].slice(d.from, d.to) === 'bold italic') &&
      edgeRes.some((d) => d.lineNumber === 3 && d.className === 'cm-lp-link' && d.href === 'https://example.com/a**b') &&
      edgeRes.some((d) => d.lineNumber === 3 && d.className === 'cm-lp-code' && edgeLines[2].slice(d.from, d.to) === 'code'),
    'Nested ***bold italic*** and formatted link labels must produce non-overlapping spans'
  );
  assert(
    edgeRes.some((d) => d.lineNumber === 4 && d.className === 'cm-lp-quote-marker') &&
      edgeRes.some((d) => d.lineNumber === 4 && d.className === 'cm-lp-checkbox' && d.checked === true) &&
      edgeRes.some((d) => d.lineNumber === 4 && d.className === 'cm-lp-strong' && edgeLines[3].slice(d.from, d.to) === 'done'),
    'Blockquote with task checkbox and inline bold must all be decorated'
  );

  // 10. Adversarial O(N) performance stress test & nested unclosed bracket accuracy
  const adversarialLines = [
    '[a '.repeat(2500),
    '*a '.repeat(2500),
    '**a '.repeat(2500),
    '_a '.repeat(2500),
    '~~a '.repeat(2500),
    '*a '.repeat(500) + '[b '.repeat(500),
    '[a](b '.repeat(2500),
    '*a '.repeat(2500) + '[[b](u)](v)',
    '[ [a](https://example.com) and [ ]',
    '*a [](*b*)',
    '**a [](*b*)'
  ];
  const stressStart = performance.now();
  const stressRes = computeLivePreviewDecorations(adversarialLines, new Set(), false);
  const stressElapsedMs = performance.now() - stressStart;
  assertSortedAndNonOverlappingReplaces(stressRes, 'adversarialStress');
  assert(
    stressRes.some(
      (d) =>
        d.lineNumber === 9 &&
        d.className === 'cm-lp-link' &&
        adversarialLines[8].slice(d.from, d.to) === 'a' &&
        d.href === 'https://example.com'
    ),
    'Inner [a](https://example.com) inside unclosed outer [ must still parse accurately'
  );
  assert(
    stressRes.some(
      (d) =>
        d.lineNumber === 10 &&
        d.className === 'cm-lp-em' &&
        adversarialLines[9].slice(d.from, d.to) === 'a []('
    ),
    'Unclosed *a before empty-label [](*b*) must not suppress italic match on *'
  );
  assert(
    stressRes.some(
      (d) =>
        d.lineNumber === 11 &&
        d.className === 'cm-lp-em' &&
        adversarialLines[10].slice(d.from, d.to) === 'b'
    ),
    'Unclosed **a before empty-label [](*b*) must decorate *b* as italic'
  );
  assert(
    stressElapsedMs < 200,
    `Adversarial live-preview stress test took ${stressElapsedMs.toFixed(2)} ms (expected < 200 ms)`
  );

  // 11. NFD combining mark intraword underscore & backtick fence info-string guard
  const nfdFenceLines = [
    'a\u0308_b_c\u0308',
    '```js `inline`',
    '**still prose after invalid backtick fence**'
  ];
  const nfdFenceRes = computeLivePreviewDecorations(nfdFenceLines, new Set(), false);
  assert(
    !nfdFenceRes.some((d) => d.lineNumber === 1),
    'Intraword underscore with NFD combining marks must NOT be decorated as emphasis'
  );
  assert(
    nfdFenceRes.some((d) => d.lineNumber === 3 && d.className === 'cm-lp-strong'),
    'Fence with backtick in info string must not enter multi-line code block'
  );

  console.log(`✓ Phase 3 Task 1 Live Preview inline parser tests passed (stress: ${stressElapsedMs.toFixed(2)} ms)`);
}

// Phase 3 Task 2: CM6 livePreviewExtension, live ViewMode (Cmd+4), and useAppCommands source-contract tests
{
  const livePreviewExtSource = await fs.readFile(path.resolve('src/components/livePreviewExtension.ts'), 'utf-8');
  assert(
    /export function createLivePreviewExtension\b/.test(livePreviewExtSource),
    'livePreviewExtension.ts must export createLivePreviewExtension'
  );
  assert(
    livePreviewExtSource.includes('view.visibleRanges') &&
      livePreviewExtSource.includes('Math.max(startLine') &&
      livePreviewExtSource.includes('Math.min(endLine'),
    'livePreviewExtension.ts must scope decoration rebuilds and activeLines clamping to view.visibleRanges'
  );
  assert(
    livePreviewExtSource.includes('event.target instanceof Element'),
    'livePreviewExtension.ts must guard event.target instanceof Element before calling .closest()'
  );
  assert(
    livePreviewExtSource.includes('view.composing') &&
      livePreviewExtSource.includes('compositionstart') &&
      livePreviewExtSource.includes('compositionend'),
    'livePreviewExtension.ts must guard IME composition with view.composing, compositionstart, and compositionend'
  );
  assert(
    !/\.dispatch\s*\(\s*\{[\s\S]*?\bchanges\b/.test(livePreviewExtSource),
    'livePreviewExtension.ts must NEVER dispatch document edits (changes)'
  );
  assert(
    livePreviewExtSource.includes('Decoration.mark') && livePreviewExtSource.includes('Decoration.replace'),
    'livePreviewExtension.ts must apply visual Decoration.mark and Decoration.replace'
  );
  assert(
    livePreviewExtSource.includes('getExternalLinkHref') && livePreviewExtSource.includes('parseRelativeMarkdownLink'),
    'livePreviewExtension.ts must validate clicked links via getExternalLinkHref and parseRelativeMarkdownLink'
  );

  assert(
    /export function useAppCommands\b/.test(useAppCommandsSource),
    'src/hooks/useAppCommands.tsx must export useAppCommands'
  );
  assert(
    useAppCommandsSource.includes("'view-live'") &&
      useAppCommandsSource.includes("'4'") &&
      useAppCommandsSource.includes("'cmd-live-view'"),
    'useAppCommands.tsx must wire view-live menu command, Cmd+4 fallback, and cmd-live-view command item'
  );

  const electronDtsSource = await fs.readFile(path.resolve('src/types/electron.d.ts'), 'utf-8');
  assert(
    /export type ViewMode = 'editor' \| 'split' \| 'preview' \| 'live';/.test(electronDtsSource),
    "src/types/electron.d.ts ViewMode must include 'live'"
  );

  assert(
    editorSource.includes('livePreviewCompartment') &&
      editorSource.includes('livePreview?: boolean') &&
      editorSource.includes('createLivePreviewExtension'),
    'Editor.tsx must define livePreviewCompartment, accept livePreview prop, and use createLivePreviewExtension'
  );

  const titleBarSource = await fs.readFile(path.resolve('src/components/TitleBar.tsx'), 'utf-8');
  assert(
    titleBarSource.includes("onViewModeChange('live')") && titleBarSource.includes("t('titlebar.live')"),
    'TitleBar.tsx must render the 4th Live view mode button'
  );

  assert(
    /import\s*\{[^}]*\buseAppCommands\b[^}]*\}\s*from\s*['"]\.\/hooks\/useAppCommands['"]/.test(appSource),
    'App.tsx must import useAppCommands from ./hooks/useAppCommands'
  );
  assert(
    appSource.includes("viewMode === 'live'") && appSource.includes('livePreview={'),
    'App.tsx must handle viewMode === live and pass livePreview to Editor'
  );
  const appLineCount = appSource.split(/\r?\n/).length;
  assert(appLineCount < 650, `src/App.tsx must be < 650 lines after useAppCommands extraction, found ${appLineCount}`);

  assert(
    /"view-live"[\s\S]*?Some\("CmdOrCtrl\+4"\)/.test(menuRsSource),
    'src-tauri/src/menu.rs must define view-live bound to CmdOrCtrl+4'
  );

  for (const key of ['titlebar.live', 'titlebar.liveMode', 'command.liveMode']) {
    assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist`);
  }

  for (const cls of [
    '.cm-lp-hidden',
    '.cm-lp-heading',
    '.cm-lp-strong',
    '.cm-lp-em',
    '.cm-lp-strike',
    '.cm-lp-code',
    '.cm-lp-link',
    '.cm-lp-blockquote',
    '.cm-lp-checkbox'
  ]) {
    assert(indexCssContent.includes(cls), `src/index.css must style ${cls}`);
  }

  console.log('✓ Phase 3 Task 2 Live Preview CM6 extension & useAppCommands source-contract tests passed');
}

// Phase 3 Task 4: Image & Clipboard OCR hook, shortcuts (Cmd+Alt+V / Cmd+Alt+I), menu, and i18n source-contract tests
{
  const useImageOcrSource = await fs.readFile(path.resolve('src/hooks/useImageOcr.ts'), 'utf-8');
  assert(
    /export function useImageOcr\b/.test(useImageOcrSource),
    'src/hooks/useImageOcr.ts must export useImageOcr'
  );
  assert(
    /replaceSelection:\s*\(text:\s*string\)\s*=>\s*void/.test(editorSource),
    'EditorHandle must declare replaceSelection'
  );
  assert(
    useImageOcrSource.includes('ocrBusyRef') &&
      useImageOcrSource.includes('CLIPBOARD_NO_IMAGE') &&
      useImageOcrSource.includes('editorRef.current.replaceSelection(result.markdown)'),
    'useImageOcr.ts must guard concurrent runs (ocrBusyRef), handle CLIPBOARD_NO_IMAGE, and insert OCR text via editorRef.current.replaceSelection(result.markdown)'
  );
  assert(
    useImageOcrSource.includes('en-US,tr-TR') && useImageOcrSource.includes('tr-TR,en-US'),
    'useImageOcr.ts must map UI language to OCR language pairs'
  );
  assert(
    useImageOcrSource.includes("t('ocr.desktopOnly')") &&
      useImageOcrSource.includes("t('ocr.alreadyRunning')") &&
      useImageOcrSource.includes("t('ocr.noTextFound')") &&
      useImageOcrSource.includes("t('ocr.noActiveEditor')"),
    'useImageOcr.ts must handle web-only, busy, empty-text, and inactive-editor states cleanly'
  );

  const tauriBridgeSource = await fs.readFile(path.resolve('src/api/tauriBridge.ts'), 'utf-8');
  assert(
    tauriBridgeSource.includes("invoke<string | null>('open_image_dialog')") &&
      tauriBridgeSource.includes("invoke<OCRResult>('ocr_image_file'") &&
      tauriBridgeSource.includes("invoke<OCRResult>('ocr_clipboard_image'"),
    'tauriBridge.ts must expose openImageDialog, ocrImageFile, and ocrClipboardImage'
  );

  const electronDtsSource = await fs.readFile(path.resolve('src/types/electron.d.ts'), 'utf-8');
  assert(
    electronDtsSource.includes('openImageDialog?:') &&
      electronDtsSource.includes('ocrImageFile?:') &&
      electronDtsSource.includes('ocrClipboardImage?:'),
    'electron.d.ts must declare openImageDialog, ocrImageFile, and ocrClipboardImage'
  );

  assert(
    useAppCommandsSource.includes("'ocr-clipboard-image'") &&
      useAppCommandsSource.includes("'ocr-image-file'") &&
      useAppCommandsSource.includes("'cmd-ocr-clipboard'") &&
      useAppCommandsSource.includes("'cmd-ocr-image'"),
    'useAppCommands.tsx must wire ocr-clipboard-image and ocr-image-file menu and command palette actions'
  );

  const keyDownMatch = useAppCommandsSource.match(/const handleKeyDown = \(e: KeyboardEvent\) => \{([\s\S]*?)\n    \};/);
  assert(keyDownMatch, 'Could not locate handleKeyDown in useAppCommands.tsx');
  const keyDownBody = keyDownMatch[1];
  assert(
    /!e\.shiftKey\s*&&\s*e\.altKey\s*&&\s*\(e\.key\.toLowerCase\(\)\s*===\s*'v'\s*\|\|\s*e\.code\s*===\s*'KeyV'\)/.test(keyDownBody) &&
      /!e\.shiftKey\s*&&\s*e\.altKey\s*&&\s*\(e\.key\.toLowerCase\(\)\s*===\s*'i'\s*\|\|\s*e\.code\s*===\s*'KeyI'\)/.test(keyDownBody),
    'useAppCommands.tsx must match Cmd+Alt+V (KeyV) and Cmd+Alt+I (KeyI) with !e.shiftKey'
  );
  assert(
    !/e\.shiftKey[\s\S]{0,60}(?:'v'|KeyV)|(?:'v'|KeyV)[\s\S]{0,60}e\.shiftKey(?!\s*\))/.test(
      keyDownBody.replace(/!e\.shiftKey/g, '')
    ),
    'useAppCommands.tsx must NEVER intercept Cmd+Shift+V'
  );

  assert(
    /"ocr-clipboard-image"[\s\S]*?Some\("CmdOrCtrl\+Alt\+V"\)/.test(menuRsSource) &&
      /"ocr-image-file"[\s\S]*?Some\("CmdOrCtrl\+Alt\+I"\)/.test(menuRsSource),
    'src-tauri/src/menu.rs must define ocr-clipboard-image (CmdOrCtrl+Alt+V) and ocr-image-file (CmdOrCtrl+Alt+I)'
  );

  assert(
    /import\s*\{[^}]*\buseImageOcr\b[^}]*\}\s*from\s*['"]\.\/hooks\/useImageOcr['"]/.test(appSource) &&
      appSource.includes('handleOcrClipboardImage') &&
      appSource.includes('handleOcrImageFile'),
    'App.tsx must import useImageOcr and wire handleOcrClipboardImage/handleOcrImageFile'
  );
  const appLineCount = appSource.split(/\r?\n/).length;
  assert(appLineCount < 700, `src/App.tsx must remain < 700 lines, found ${appLineCount}`);

  for (const key of [
    'command.ocrClipboard',
    'command.ocrImage',
    'ocr.alreadyRunning',
    'ocr.desktopOnly',
    'ocr.clipboardNoImage',
    'ocr.noTextFound',
    'ocr.imageSuccess',
    'ocr.imageError',
    'ocr.noActiveEditor'
  ]) {
    assert(translations.tr[key]?.length > 0, `Turkish translation for "${key}" must exist`);
    assert(translations.en[key]?.length > 0, `English translation for "${key}" must exist`);
  }

  console.log('✓ Phase 3 Task 4 Image & Clipboard OCR source-contract tests passed');
}

// Phase 3 Task 5 Gate: Zero-Bloat Dependencies, Structural Guards & Phase 3 README Documentation
{
  const pkgJson = JSON.parse(await fs.readFile(path.resolve('package.json'), 'utf-8'));
  assert.deepStrictEqual(
    Object.keys(pkgJson.dependencies || {}).sort(),
    [
      '@codemirror/autocomplete',
      '@codemirror/commands',
      '@codemirror/lang-markdown',
      '@codemirror/language',
      '@codemirror/language-data',
      '@codemirror/search',
      '@codemirror/state',
      '@codemirror/theme-one-dark',
      '@codemirror/view',
      '@tauri-apps/api',
      '@tauri-apps/plugin-opener',
      'highlight.js',
      'katex',
      'lucide-react',
      'mermaid',
      'react',
      'react-dom',
      'react-markdown',
      'rehype-highlight',
      'rehype-katex',
      'remark-gfm',
      'remark-math'
    ].sort(),
    'package.json dependencies must remain free of new Phase 3 dependencies'
  );
  assert.deepStrictEqual(
    Object.keys(pkgJson.devDependencies || {}).sort(),
    [
      '@tauri-apps/cli',
      '@types/katex',
      '@types/node',
      '@types/react',
      '@types/react-dom',
      '@vitejs/plugin-react',
      'typescript',
      'vite'
    ].sort(),
    'package.json devDependencies must remain free of new Phase 3 devDependencies'
  );

  const cargoTomlSource = await fs.readFile(path.resolve('src-tauri/Cargo.toml'), 'utf-8');
  const parseCargoSectionCrates = (toml, sectionHeader) => {
    const lines = toml.split(/\r?\n/);
    const crates = [];
    let inSection = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('[')) {
        inSection = line === sectionHeader;
        continue;
      }
      if (inSection) {
        const match = line.match(/^([a-zA-Z0-9_-]+)\s*=/);
        if (match) crates.push(match[1]);
      }
    }
    return crates.sort();
  };

  assert.deepStrictEqual(
    parseCargoSectionCrates(cargoTomlSource, '[dependencies]'),
    [
      'base64',
      'flate2',
      'ignore',
      'notify',
      'percent-encoding',
      'regex',
      'rfd',
      'rusqlite',
      'serde',
      'serde_json',
      'similar',
      'sha2',
      'tauri',
      'tauri-plugin-opener',
      'tokio',
      'trash'
    ].sort(),
    'src-tauri/Cargo.toml [dependencies] must remain free of new Phase 3 crates'
  );
  assert.deepStrictEqual(
    parseCargoSectionCrates(cargoTomlSource, "[target.'cfg(target_os = \"macos\")'.dependencies]"),
    ['objc2', 'objc2-app-kit'],
    'src-tauri/Cargo.toml macOS dependencies must remain free of new Phase 3 crates'
  );

  const appLineCount = appSource.split(/\r?\n/).length;
  assert(appLineCount < 650, `src/App.tsx must remain < 650 lines (and < 700), found ${appLineCount}`);

  assert(readmeSource.includes('| `Cmd + 4` |'), 'README.md must document Cmd + 4 in shortcuts table');
  assert(readmeSource.includes('Live Preview'), 'README.md must document Live Preview');
  assert(readmeSource.includes('| `Cmd + Alt + V` |'), 'README.md must document Cmd + Alt + V in shortcuts table');
  assert(
    readmeSource.includes('Clipboard') && readmeSource.includes('NSPasteboard'),
    'README.md must document Clipboard OCR via NSPasteboard'
  );
  assert(readmeSource.includes('| `Cmd + Alt + I` |'), 'README.md must document Cmd + Alt + I in shortcuts table');
  assert(
    readmeSource.includes('.heic') && readmeSource.includes('25 MiB') && readmeSource.includes('EXIF'),
    'README.md must document Image OCR supported formats (.heic), 25 MiB limit, and EXIF orientation support'
  );

  console.log('✓ Phase 3 Task 5 gate (zero-bloat deps, structural guards, README docs) passed');
}

// Track 1 Acceptance & Regression Tests: R1 (TitleBar drag), R2 (Startup Hydration & Welcome Guide), Track 1 R5 Cleanup
{
  const titleBarSource = await fs.readFile(path.resolve('src/components/TitleBar.tsx'), 'utf-8');

  // 1. R1 (TitleBar.tsx): native data-tauri-drag-region without React onDoubleClick maximize bounce
  const headerTagMatch = titleBarSource.match(/<header\b[^>]*>/);
  assert(headerTagMatch, 'TitleBar.tsx must render a <header> element');
  const headerTag = headerTagMatch[0];
  assert(headerTag.includes('className="titlebar"'), 'TitleBar.tsx <header> must have className="titlebar"');
  assert(headerTag.includes('data-tauri-drag-region'), 'TitleBar.tsx <header> must keep data-tauri-drag-region');
  assert(!/\bonDoubleClick\b/.test(headerTag), 'TitleBar.tsx <header> must NOT attach onDoubleClick');
  assert(!/\bhandleDoubleClick\b/.test(titleBarSource), 'TitleBar.tsx must NOT define or reference handleDoubleClick');
  assert(!/\btoggleMaximize\b/.test(titleBarSource), 'TitleBar.tsx must NOT invoke toggleMaximize');

  // 2. R2 (useTabs.ts): empty initial state in Tauri, synchronous dirtyBeforeHydrationRef guards, handleOpenWelcomeGuide
  assert(
    /useState<Tab\[\]>\(\(\)\s*=>\s*\{[\s\S]*?if\s*\(!isTauri\(\)\)\s*\{[\s\S]*?return\s*\[createWelcomeTab\(\)\];[\s\S]*?\}\s*return\s*\[\];\s*\}\);/.test(useTabsSource),
    'useTabs.ts must initialize tabs as [] when isTauri() is true'
  );
  assert(
    /useState<string>\(\(\)\s*=>\s*\{[\s\S]*?if\s*\(!isTauri\(\)\)\s*\{[\s\S]*?return\s+tabs\[0\]\?\.id\s*\|\|\s*'tab-welcome';[\s\S]*?\}\s*return\s*'';\s*\}\);/.test(useTabsSource),
    'useTabs.ts must initialize activeTabId as empty string when isTauri() is true'
  );
  assert(
    /sessionHydratedRef\s*=\s*useRef<boolean>\(!isTauri\(\)\)/.test(useTabsSource) &&
      /\[sessionHydrated,\s*setSessionHydrated\]\s*=\s*useState<boolean>\(\(\)\s*=>\s*!isTauri\(\)\)/.test(useTabsSource),
    'useTabs.ts must initialize sessionHydrated and sessionHydratedRef as false when isTauri() is true'
  );

  for (const fnName of [
    'handleContentChange',
    'handleNewFile',
    'handleOpenWelcomeGuide',
    'openFileInTab',
    'handleOCRComplete',
  ]) {
    const fnRegex = new RegExp(
      `const ${fnName} = useCallback\\([\\s\\S]{0,300}?if\\s*\\(!sessionHydratedRef\\.current\\)\\s*dirtyBeforeHydrationRef\\.current\\s*=\\s*true;`
    );
    assert(
      fnRegex.test(useTabsSource),
      `useTabs.ts ${fnName} must set dirtyBeforeHydrationRef.current = true synchronously when unhydrated`
    );
  }
  assert(
    /interface UseTabsReturn[\s\S]*?\bhandleOpenWelcomeGuide:\s*\(\)\s*=>\s*void;/.test(useTabsSource) &&
      /return\s*\{[\s\S]*?\bhandleOpenWelcomeGuide\b[\s\S]*?\};/.test(useTabsSource),
    'useTabs.ts must export handleOpenWelcomeGuide in UseTabsReturn and hook return object'
  );

  // 3. R2 (App.tsx + index.css): .session-hydrating-placeholder while !tabState.sessionHydrated before mounting Editor/Preview
  const splitMatch = appSource.match(/<div\s+ref=\{splitPaneRef\}[\s\S]*?<\/div>\s*\n\s*<StatusBar/);
  assert(splitMatch, 'Could not locate splitPaneRef container before StatusBar in App.tsx');
  const splitBlock = splitMatch[0];
  assert(
    /\{!tabState\.sessionHydrated\s*\?\s*\(\s*<div\s+className="session-hydrating-placeholder"[\s\S]*?\)\s*:\s*\([\s\S]*?<Editor\b[\s\S]*?<Preview\b/.test(splitBlock),
    'App.tsx must render .session-hydrating-placeholder when !tabState.sessionHydrated before mounting <Editor> / <Preview>'
  );
  assert(
    indexCssContent.includes('.session-hydrating-placeholder'),
    'src/index.css must define .session-hydrating-placeholder'
  );

  // 4. R2 (defaultDocument.ts): updated Welcome Guide features
  const requiredWelcomeFeatures = [
    { label: 'Welcome heading', pattern: /^# Hoş Geldiniz!/m },
    { label: 'Cmd + 4 Live Preview', pattern: /Cmd\s*\+\s*4[\s\S]*Canlı Önizleme/i },
    { label: 'Zen Mode / Odak Modu', pattern: /Odak Modu[\s\S]*Cmd\s*\+\s*Alt\s*\+\s*Z|Zen[\s\S]*Cmd\s*\+\s*Alt\s*\+\s*Z/i },
    { label: 'Table Formatting / Tablo', pattern: /Tablo[\s\S]*Cmd\s*\+\s*Alt\s*\+\s*T/i },
    { label: 'OCR (Clipboard / Image / PDF)', pattern: /OCR[\s\S]*Cmd\s*\+\s*Alt\s*\+\s*V[\s\S]*Cmd\s*\+\s*Alt\s*\+\s*I/i },
    { label: 'Version History / Sürüm Geçmişi', pattern: /Sürüm Geçmişi[\s\S]*Cmd\s*\+\s*Shift\s*\+\s*H/i },
  ];
  for (const { label, pattern } of requiredWelcomeFeatures) {
    assert(pattern.test(DEFAULT_WELCOME_MARKDOWN), `defaultDocument.ts must document ${label}`);
  }

  // 5. R2 (useAppCommands.tsx + translations.ts + App.tsx): cmd-open-welcome & i18n keys
  assert(
    /id:\s*'cmd-open-welcome'[\s\S]*?title:\s*t\('command\.openWelcomeGuide'\)[\s\S]*?action:\s*handleOpenWelcomeGuide/.test(useAppCommandsSource),
    'useAppCommands.tsx must register cmd-open-welcome wired to t(\'command.openWelcomeGuide\') and handleOpenWelcomeGuide'
  );
  assert(
    appSource.includes('handleOpenWelcomeGuide: tabState.handleOpenWelcomeGuide'),
    'App.tsx must pass tabState.handleOpenWelcomeGuide to useAppCommands'
  );
  assert.strictEqual(
    translations.tr['command.openWelcomeGuide'],
    'Hoş Geldiniz Kılavuzunu Aç',
    'translations.tr["command.openWelcomeGuide"] must be "Hoş Geldiniz Kılavuzunu Aç"'
  );
  assert(
    translations.en['command.openWelcomeGuide']?.length > 0,
    'translations.en["command.openWelcomeGuide"] must be non-empty'
  );
  assert.strictEqual(
    translations.tr['settings.aboutOpenWelcome'],
    'Hoş Geldiniz Kılavuzunu Aç',
    'translations.tr["settings.aboutOpenWelcome"] must be "Hoş Geldiniz Kılavuzunu Aç"'
  );
  assert(
    translations.en['settings.aboutOpenWelcome']?.length > 0,
    'translations.en["settings.aboutOpenWelcome"] must be non-empty'
  );

  // 6. Track 1 R5 Cleanup (TitleBar.tsx, useTabs.ts, App.tsx): zero inline styles & typed catch (err: unknown)
  const track1R5Targets = [
    { name: 'src/components/TitleBar.tsx', source: titleBarSource },
    { name: 'src/hooks/useTabs.ts', source: useTabsSource },
    { name: 'src/App.tsx', source: appSource },
  ];
  for (const { name, source } of track1R5Targets) {
    assert(
      !/\bstyle\s*=/.test(source),
      `${name} must contain zero inline style= / style={{ attributes`
    );

    const tryCatchMatches = Array.from(source.matchAll(/(?<!\.)\bcatch\b\s*(?:\(([^)]*)\))?\s*\{/g));
    for (const m of tryCatchMatches) {
      const param = (m[1] ?? '').trim();
      assert(
        /^[A-Za-z_$][\w$]*\s*:\s*unknown$/.test(param),
        `${name} has untyped or non-unknown catch clause: "${m[0].trim()}"`
      );
    }

    const promiseCatchMatches = Array.from(source.matchAll(/\.catch\s*\(/g));
    for (const m of promiseCatchMatches) {
      const snippet = source.slice(m.index, m.index + 80);
      assert(
        /^\.catch\s*\(\s*\(\s*[A-Za-z_$][\w$]*\s*:\s*unknown\s*\)\s*=>/.test(snippet),
        `${name} has untyped .catch() handler near: "${snippet.replace(/\s+/g, ' ')}"`
      );
    }
  }

  console.log('✓ Track 1 acceptance & regression tests (R1, R2, Track 1 R5) passed');
}

// Track 3 Acceptance & Regression Tests: R3 (DESIGN.md & Settings UI), R2-Settings, R4 (App Icons), R5 (All 4 Target Files)
{
  const titleBarSource = await fs.readFile(path.resolve('src/components/TitleBar.tsx'), 'utf-8');
  const designMdPath = path.resolve('DESIGN.md');
  const designMdSource = await fs.readFile(designMdPath, 'utf-8');

  // 1. R3 (DESIGN.md, SettingsModal.tsx, src/index.css)
  for (const heading of [
    '## Overview',
    '## Colors',
    '## Typography',
    '## Layout & Spacing',
    '## Components',
    "## Do's and Don'ts",
  ]) {
    assert(designMdSource.includes(heading), `DESIGN.md must contain "${heading}" section`);
  }

  for (const cls of ['settings-sidebar', 'settings-nav-item', 'settings-card', 'settings-row']) {
    assert(settingsSource.includes(cls), `SettingsModal.tsx must use "${cls}" class`);
    assert(indexCssContent.includes(`.${cls}`), `src/index.css must style ".${cls}"`);
  }

  for (const tabCheck of [
    "activeTab === 'general'",
    "activeTab === 'files'",
    "activeTab === 'editor'",
    "activeTab === 'about'",
    "t('settings.tabGeneral')",
    "t('settings.tabFiles')",
    "t('settings.tabEditor')",
    "t('settings.tabAbout')",
  ]) {
    assert(settingsSource.includes(tabCheck), `SettingsModal.tsx must preserve ${tabCheck}`);
  }
  assert(
    settingsSource.includes('Monitor') && settingsSource.includes("onThemeChange('auto')"),
    'SettingsModal.tsx must preserve Monitor icon and auto theme option'
  );
  assert(
    indexCssContent.includes('.settings-tab-btn') && indexCssContent.includes('.settings-tab-btn.active'),
    'src/index.css must preserve .settings-tab-btn rules used by HistoryModal.tsx'
  );

  // 2. R2-Settings (SettingsModal.tsx & App.tsx): Open Welcome Guide action
  assert(
    /\bonOpenWelcomeGuide\?:\s*\(\)\s*=>\s*void;/.test(settingsSource) &&
      /onOpenWelcomeGuide\(\);\s*onClose\(\);/.test(settingsSource) &&
      settingsSource.includes("t('settings.aboutOpenWelcome')"),
    'SettingsModal.tsx must accept onOpenWelcomeGuide and render settings.aboutOpenWelcome button'
  );
  assert(
    /<SettingsModal[\s\S]*?onOpenWelcomeGuide=\{tabState\.handleOpenWelcomeGuide\}/.test(appSource),
    'App.tsx must pass onOpenWelcomeGuide={tabState.handleOpenWelcomeGuide} to <SettingsModal>'
  );

  // 3. R4 (src-tauri/icons/ & SettingsModal.tsx): generated app icons & About logo
  const requiredIconFiles = [
    'icon.png',
    '32x32.png',
    '128x128.png',
    '128x128@2x.png',
    'icon.icns',
    'icon.ico',
  ];
  for (const iconFile of requiredIconFiles) {
    const iconStat = await fs.stat(path.resolve('src-tauri/icons', iconFile));
    assert(iconStat.size > 0, `src-tauri/icons/${iconFile} must exist and be non-empty`);
    if (iconFile === '128x128@2x.png') {
      assert(
        iconStat.size > 4096,
        `src-tauri/icons/128x128@2x.png must be > 4096 bytes for external asset emission (got ${iconStat.size})`
      );
    }
  }
  assert(
    /import\s+openmdLogoUrl\s+from\s+['"]\.\.\/\.\.\/src-tauri\/icons\/128x128@2x\.png['"]/.test(settingsSource) &&
      /<img[^>]*\bsrc=\{openmdLogoUrl\}/.test(settingsSource),
    'SettingsModal.tsx must import src-tauri/icons/128x128@2x.png and render it in the About section'
  );

  // 4. R5 (All 4 target files): zero inline styles & typed catch (err: unknown)
  const r5Targets = [
    { name: 'src/components/SettingsModal.tsx', source: settingsSource },
    { name: 'src/components/TitleBar.tsx', source: titleBarSource },
    { name: 'src/hooks/useTabs.ts', source: useTabsSource },
    { name: 'src/App.tsx', source: appSource },
  ];
  for (const { name, source } of r5Targets) {
    assert(
      !/\bstyle\s*=/.test(source),
      `${name} must contain zero inline style= / style={{ attributes`
    );

    const tryCatchMatches = Array.from(source.matchAll(/(?<!\.)\bcatch\b\s*(?:\(([^)]*)\))?\s*\{/g));
    for (const m of tryCatchMatches) {
      const param = (m[1] ?? '').trim();
      assert(
        /^[A-Za-z_$][\w$]*\s*:\s*unknown$/.test(param),
        `${name} has untyped or non-unknown catch clause: "${m[0].trim()}"`
      );
    }

    const promiseCatchMatches = Array.from(source.matchAll(/\.catch\s*\(/g));
    for (const m of promiseCatchMatches) {
      const snippet = source.slice(m.index, m.index + 80);
      assert(
        /^\.catch\s*\(\s*\(\s*[A-Za-z_$][\w$]*\s*:\s*unknown\s*\)\s*=>/.test(snippet),
        `${name} has untyped .catch() handler near: "${snippet.replace(/\s+/g, ' ')}"`
      );
    }
  }

  console.log('✓ Track 3 acceptance & regression tests (R3, R2-Settings, R4, R5) passed');
}

// First-launch Welcome File & one-time flag contract tests
{
  const useTabsSource = await fs.readFile(path.resolve('src/hooks/useTabs.ts'), 'utf-8');
  assert(
    useTabsSource.includes("const PREF_WELCOME_GUIDE_SHOWN = 'welcome_guide_shown_v1';"),
    'useTabs.ts must define PREF_WELCOME_GUIDE_SHOWN = welcome_guide_shown_v1'
  );
  assert(
    useTabsSource.includes("WELCOME_SHOWN: 'openmd-welcome-guide-shown-v1'"),
    'useTabs.ts must define STORAGE_KEYS.WELCOME_SHOWN = openmd-welcome-guide-shown-v1'
  );
  assert(
    /createDirectory\s*\(\s*docsDir\s*,\s*'OpenMD'\s*\)/.test(useTabsSource),
    'useTabs.ts must create Documents/OpenMD folder for the first-launch welcome guide'
  );
  const helperIdx = useTabsSource.indexOf('async function createFirstLaunchWelcomeTab');
  assert(helperIdx !== -1, 'useTabs.ts must define createFirstLaunchWelcomeTab helper');
  const helperEndIdx = useTabsSource.indexOf('\nfunction parseStoredTabs', helperIdx);
  const helperSlice = useTabsSource.slice(helperIdx, helperEndIdx !== -1 ? helperEndIdx : helperIdx + 2400);
  const readIdx = helperSlice.indexOf('api.readFile(welcomePath)');
  const writeIdx = helperSlice.indexOf('api.writeFile(welcomePath');
  assert(
    readIdx !== -1 && writeIdx !== -1 && readIdx < writeIdx,
    'createFirstLaunchWelcomeTab must check api.readFile(welcomePath) before api.writeFile to avoid overwriting user edits'
  );
  assert(
    /return\s+createWelcomeTab\(\);/.test(helperSlice),
    'createFirstLaunchWelcomeTab must fall back to in-memory createWelcomeTab() on disk/permission errors'
  );
  assert(
    /const welcomeAlreadyShown\s*=\s*prefs\[PREF_WELCOME_GUIDE_SHOWN\]\s*===\s*'true'\s*\|\|\s*wasWelcomeShownLocally\(\);/.test(useTabsSource) &&
      /openFirstLaunchOrBlankTab[\s\S]*?createFirstLaunchWelcomeTab[\s\S]*?createEmptyFallbackTab\(\)/.test(useTabsSource),
    'useTabs.ts must open first-launch file only when welcomeAlreadyShown is false and open blank untitled tab afterwards'
  );
  console.log('✓ First-launch welcome file & one-time flag contract tests passed');
}

console.log('\nAll automated tests passed successfully! 🎉');


