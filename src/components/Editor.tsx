import React, { useEffect, useRef, useImperativeHandle, forwardRef, useCallback } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { 
  EditorView, 
  lineNumbers, 
  highlightActiveLine, 
  highlightActiveLineGutter, 
  keymap, 
  drawSelection 
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting, defaultHighlightStyle, bracketMatching, foldGutter, foldKeymap } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap, completionStatus } from '@codemirror/autocomplete';
import { oneDark } from '@codemirror/theme-one-dark';
import { openSearchPanel, searchKeymap } from '@codemirror/search';
import { useTranslation } from '../i18n/LanguageContext';
import { computeSmartEnter, computeListIndent } from '../utils/editorCommands';
import { findMarkdownTableRange, formatGfmTable } from '../utils/tableFormatter';
import { getOpenMDAPI } from '../api/tauriBridge';
import { createLivePreviewExtension } from './livePreviewExtension';

export interface EditorHandle {
  insertText: (prefix: string, suffix?: string, defaultText?: string) => void;
  replaceSelection: (text: string) => void;
  scrollToLine: (lineNumber: number) => void;
  getTopVisibleLine: () => number;
  scrollToLineTop: (line: number) => void;
  openFind: () => void;
  focus: () => void;
  dropTabState: (docId: string) => void;
  formatTableAtCursor: () => boolean;
}

interface EditorProps {
  docId: string;
  value: string;
  theme: 'dark' | 'light' | 'auto';
  fontSize?: number;
  typewriterMode?: boolean;
  livePreview?: boolean;
  activeFilePath?: string;
  baseDir?: string;
  onPasteImage?: (file: File) => Promise<string | null>;
  onImageSaved?: (savedPath: string) => void;
  onNavigateRelativeLink?: (targetPath: string, hash: string | null) => void;
  onChange: (value: string, docId?: string) => void;
  onScroll?: (scrollPercentage: number) => void;
  onScrollLine?: (line: number) => void;
  onCursorChange?: (line: number, col: number) => void;
}

function computeTopVisibleLine(view: EditorView): number {
  const scrollTop = view.scrollDOM.scrollTop;
  if (scrollTop <= 0) return 1;
  const block = view.lineBlockAtHeight(scrollTop);
  const startLine = view.state.doc.lineAt(block.from);
  const endLine = view.state.doc.lineAt(block.to);
  const lineSpan = Math.max(1, endLine.number - startLine.number + 1);
  if (block.height <= 0) return startLine.number;
  const fraction = Math.max(0, Math.min(1, (scrollTop - block.top) / block.height));
  return startLine.number + fraction * lineSpan;
}

function runSmartEnter(view: EditorView): boolean {
  const sel = view.state.selection;
  if (sel.ranges.length !== 1 || !sel.main.empty) return false;
  if (completionStatus(view.state) !== null) return false;

  const pos = sel.main.head;
  const line = view.state.doc.lineAt(pos);
  const res = computeSmartEnter(line.text, pos - line.from);
  if (!res) return false;

  const from = res.replaceFromCol !== undefined ? line.from + res.replaceFromCol : pos;
  const to = res.replaceToCol !== undefined ? line.from + res.replaceToCol : pos;
  view.dispatch({
    changes: { from, to, insert: res.insertText },
    selection: { anchor: from + res.cursorOffset },
    scrollIntoView: true,
  });
  return true;
}

function runSmartListIndent(view: EditorView, direction: 'indent' | 'outdent'): boolean {
  const sel = view.state.selection;
  if (sel.ranges.length !== 1 || !sel.main.empty) return false;
  if (completionStatus(view.state) !== null) return false;

  const pos = sel.main.head;
  const line = view.state.doc.lineAt(pos);
  const res = computeListIndent(line.text, direction);
  if (!res) return false;

  if (res.fromCol === res.toCol && res.insertText.length === 0) {
    return true;
  }

  const oldCol = pos - line.from;
  const delta = res.insertText.length - (res.toCol - res.fromCol);
  const newCol =
    oldCol >= res.toCol
      ? Math.max(res.fromCol, oldCol + delta)
      : oldCol >= res.fromCol
        ? res.fromCol
        : oldCol;

  view.dispatch({
    changes: {
      from: line.from + res.fromCol,
      to: line.from + res.toCol,
      insert: res.insertText,
    },
    selection: { anchor: line.from + newCol },
  });
  return true;
}

function centerActiveLine(view: EditorView, smooth: boolean): void {
  const head = view.state.selection.main.head;
  const scrollEl = view.scrollDOM;
  const block = view.lineBlockAt(head);
  const targetTop = Math.max(0, block.top + block.height / 2 - scrollEl.clientHeight * 0.45);
  if (smooth && typeof scrollEl.scrollTo === 'function') {
    scrollEl.scrollTo({ top: targetTop, behavior: 'smooth' });
  } else {
    scrollEl.scrollTop = targetTop;
  }
}

function formatTableAtCursorInView(view: EditorView | null): boolean {
  if (!view) return false;
  const doc = view.state.doc;
  const pos = view.state.selection.main.head;
  const cursorLine = doc.lineAt(pos);
  const cursorLineIndex = cursorLine.number - 1;

  const lines: string[] = [];
  for (let i = 1; i <= doc.lines; i++) {
    lines.push(doc.line(i).text);
  }

  const range = findMarkdownTableRange(lines, cursorLineIndex);
  if (!range) return false;

  const formatted = formatGfmTable(lines.slice(range.start, range.end + 1));
  if (!formatted || formatted.length === 0) return false;

  const fromLine = doc.line(range.start + 1);
  const toLine = doc.line(range.end + 1);
  const insert = formatted.join('\n');

  if (insert !== doc.sliceString(fromLine.from, toLine.to)) {
    const relLine = cursorLineIndex - range.start;
    const safeRelLine = Math.max(0, Math.min(relLine, formatted.length - 1));
    let lineStartOffset = fromLine.from;
    for (let i = 0; i < safeRelLine; i++) {
      lineStartOffset += formatted[i].length + 1;
    }
    const newCol = Math.min(pos - cursorLine.from, formatted[safeRelLine].length);

    view.dispatch({
      changes: { from: fromLine.from, to: toLine.to, insert },
      selection: { anchor: lineStartOffset + newCol },
      scrollIntoView: true,
    });
  }
  view.focus();
  return true;
}

export const Editor = forwardRef<EditorHandle, EditorProps>(({
  docId,
  value,
  theme,
  fontSize = 14,
  typewriterMode = false,
  livePreview = false,
  activeFilePath,
  baseDir,
  onPasteImage,
  onImageSaved,
  onNavigateRelativeLink,
  onChange,
  onScroll,
  onScrollLine,
  onCursorChange
}, ref) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartment = useRef(new Compartment());
  const fontSizeCompartment = useRef(new Compartment());
  const typewriterCompartment = useRef(new Compartment());
  const livePreviewCompartment = useRef(new Compartment());
  const isUpdatingFromProp = useRef(false);
  const imageAltRef = useRef(t('editor.imageAlt'));

  // Stale closure guards
  const onChangeRef = useRef(onChange);
  const onScrollRef = useRef(onScroll);
  const onScrollLineRef = useRef(onScrollLine);
  const onCursorChangeRef = useRef(onCursorChange);
  const scrollRafRef = useRef<number | null>(null);
  const currentDocIdRef = useRef(docId);
  const themeRef = useRef(theme);
  const fontSizeRef = useRef(fontSize);
  const typewriterModeRef = useRef(Boolean(typewriterMode));
  const livePreviewRef = useRef(Boolean(livePreview));
  const activeFilePathRef = useRef(activeFilePath);
  const baseDirRef = useRef(baseDir);
  const onPasteImageRef = useRef(onPasteImage);
  const onImageSavedRef = useRef(onImageSaved);
  const onNavigateRelativeLinkRef = useRef(onNavigateRelativeLink);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onScrollRef.current = onScroll;
  }, [onScroll]);

  useEffect(() => {
    onScrollLineRef.current = onScrollLine;
  }, [onScrollLine]);

  useEffect(() => {
    onCursorChangeRef.current = onCursorChange;
  }, [onCursorChange]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    fontSizeRef.current = fontSize;
  }, [fontSize]);

  useEffect(() => {
    typewriterModeRef.current = Boolean(typewriterMode);
  }, [typewriterMode]);

  useEffect(() => {
    livePreviewRef.current = Boolean(livePreview);
  }, [livePreview]);

  useEffect(() => {
    activeFilePathRef.current = activeFilePath;
  }, [activeFilePath]);

  useEffect(() => {
    baseDirRef.current = baseDir;
  }, [baseDir]);

  useEffect(() => {
    onPasteImageRef.current = onPasteImage;
  }, [onPasteImage]);

  useEffect(() => {
    onImageSavedRef.current = onImageSaved;
  }, [onImageSaved]);

  useEffect(() => {
    onNavigateRelativeLinkRef.current = onNavigateRelativeLink;
  }, [onNavigateRelativeLink]);

  useEffect(() => {
    imageAltRef.current = t('editor.imageAlt');
  }, [t]);

  // Tab State Isolation: Map of docId -> EditorState
  const tabStatesRef = useRef<Map<string, EditorState>>(new Map());

  // Expose imperative methods to parent
  useImperativeHandle(ref, () => ({
    insertText: (prefix: string, suffix = '', defaultText = '') => {
      const view = viewRef.current;
      if (!view) return;

      const state = view.state;
      const range = state.selection.main;
      const selected = state.sliceDoc(range.from, range.to) || defaultText;
      const replacement = `${prefix}${selected}${suffix}`;

      view.dispatch({
        changes: {
          from: range.from,
          to: range.to,
          insert: replacement
        },
        selection: {
          anchor: range.from + prefix.length,
          head: range.from + prefix.length + selected.length
        }
      });
      view.focus();
    },

    replaceSelection: (text: string) => {
      const view = viewRef.current;
      if (!view) return;
      const range = view.state.selection.main;
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: { anchor: range.from + text.length }
      });
      view.focus();
    },

    scrollToLine: (lineNumber: number) => {
      const view = viewRef.current;
      if (!view) return;
      try {
        const line = view.state.doc.line(Math.min(lineNumber, view.state.doc.lines));
        view.dispatch({
          selection: { anchor: line.from },
          scrollIntoView: true
        });
        view.focus();
      } catch (err) {
        console.error('Failed to scroll to line:', err);
      }
    },

    getTopVisibleLine: () => {
      const view = viewRef.current;
      return view ? computeTopVisibleLine(view) : 1;
    },

    scrollToLineTop: (line: number) => {
      const view = viewRef.current;
      if (!view) return;
      const totalLines = view.state.doc.lines;
      const clamped = Math.max(1, Math.min(totalLines, Number.isFinite(line) ? line : 1));
      const intLine = Math.floor(clamped);
      const frac = clamped - intLine;
      const lineObj = view.state.doc.line(intLine);
      const block = view.lineBlockAt(lineObj.from);
      view.scrollDOM.scrollTop = Math.max(0, block.top + frac * block.height);
    },

    openFind: () => {
      const view = viewRef.current;
      if (!view) return;
      openSearchPanel(view);
    },

    focus: () => {
      viewRef.current?.focus();
    },

    dropTabState: (docId: string) => {
      tabStatesRef.current.delete(docId);
      if (currentDocIdRef.current === docId) {
        currentDocIdRef.current = '';
      }
    },

    formatTableAtCursor: () => formatTableAtCursorInView(viewRef.current)
  }));

  const baseTheme = EditorView.theme({
    '&': {
      height: '100%'
    },
    '.cm-content': {
      padding: '16px 20px',
      caretColor: '#3b82f6'
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-editor)',
      lineHeight: 'var(--editor-line-height, 1.65)'
    },
    '.cm-line': {
      padding: '0 4px'
    }
  });

  const getFontSizeTheme = (size: number) => {
    return EditorView.theme({
      '&': {
        fontSize: `${size}px`
      }
    });
  };

  const getTypewriterTheme = (enabled: boolean) => {
    return EditorView.theme(
      enabled
        ? {
            '.cm-content': {
              paddingBottom: '45vh'
            }
          }
        : {}
    );
  };

  const getLivePreviewExtension = (enabled: boolean) => {
    if (!enabled) return [];
    return [
      EditorView.editorAttributes.of({ class: 'cm-live-preview' }),
      createLivePreviewExtension({
        getActiveFilePath: () => activeFilePathRef.current,
        onOpenExternalUrl: (url) => {
          const api = getOpenMDAPI();
          if (api?.openExternalUrl) {
            void api.openExternalUrl(url).catch((err) => {
              console.warn('Failed to open external URL:', err);
            });
          } else {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        },
        onNavigateRelativeLink: (targetPath, hash) => {
          onNavigateRelativeLinkRef.current?.(targetPath, hash);
        },
      }),
    ];
  };

  const createExtensions = (
    currentTheme: 'dark' | 'light' | 'auto',
    currentSize: number,
    currentTypewriter: boolean,
    currentLivePreview: boolean
  ) => {
    const isDarkMode = currentTheme === 'dark' || (currentTheme === 'auto' && (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches));

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged && !isUpdatingFromProp.current) {
        onChangeRef.current(update.state.doc.toString(), currentDocIdRef.current);
      }

      if (update.selectionSet && onCursorChangeRef.current) {
        const pos = update.state.selection.main.head;
        const line = update.state.doc.lineAt(pos);
        onCursorChangeRef.current(line.number, pos - line.from + 1);
      }

      if (typewriterModeRef.current && (update.selectionSet || update.docChanged) && !isUpdatingFromProp.current) {
        const view = update.view;
        const smooth = !update.docChanged;
        requestAnimationFrame(() => {
          if (!viewRef.current || viewRef.current !== view) return;
          centerActiveLine(view, smooth);
        });
      }
    });

    const domHandlers = EditorView.domEventHandlers({
      scroll: (event) => {
        if (onScrollRef.current) {
          const target = event.target as HTMLElement;
          const maxScroll = target.scrollHeight - target.clientHeight;
          if (maxScroll > 0) {
            const percentage = target.scrollTop / maxScroll;
            onScrollRef.current(percentage);
          }
        }
        if (onScrollLineRef.current && scrollRafRef.current === null) {
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const view = viewRef.current;
            if (!view) return;
            onScrollLineRef.current?.(computeTopVisibleLine(view));
          });
        }
      },
      paste: (event, view) => {
        // Smart Paste: 1) URL paste over selection
        const clipboardText = event.clipboardData?.getData('text/plain');
        if (clipboardText) {
          const trimmedUrl = clipboardText.trim();
          const urlPattern = /^https?:\/\/[^\s]+$/i;
          if (urlPattern.test(trimmedUrl)) {
            const range = view.state.selection.main;
            if (!range.empty) {
              const selectedText = view.state.sliceDoc(range.from, range.to);
              // Avoid double-wrapping if already a markdown link
              if (!/^\[.*\]\(.*\)$/.test(selectedText)) {
                event.preventDefault();
                const replacement = `[${selectedText}](${trimmedUrl})`;
                view.dispatch({
                  changes: {
                    from: range.from,
                    to: range.to,
                    insert: replacement
                  },
                  selection: { anchor: range.from + replacement.length }
                });
                return true;
              }
            }
          }
        }

        // Smart Paste: 2) Image paste
        const items = event.clipboardData?.items;
        const files = event.clipboardData?.files;
        let imageFile: File | null = null;

        if (items) {
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type.startsWith('image/')) {
              const f = item.getAsFile();
              if (f) {
                imageFile = f;
                break;
              }
            }
          }
        }

        if (!imageFile && files && files.length > 0) {
          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name)) {
              imageFile = f;
              break;
            }
          }
        }

        if (imageFile) {
          event.preventDefault();
          const file = imageFile;
          const mimeType = file.type || 'image/png';
          const reader = new FileReader();
          reader.onload = async () => {
            const currentView = viewRef.current;
            if (!currentView || currentView !== view) return;
            const dataUrl = reader.result as string;
            let imagePath = dataUrl;

            if (onPasteImageRef.current) {
              try {
                const customPath = await onPasteImageRef.current(file);
                if (customPath) {
                  imagePath = customPath;
                  onImageSavedRef.current?.(customPath);
                }
              } catch (err) {
                console.error('Custom onPasteImage error:', err);
              }
            } else if (window.electronAPI?.saveImage && baseDirRef.current) {
              try {
                const savedPath = await window.electronAPI.saveImage(
                  baseDirRef.current,
                  dataUrl,
                  mimeType
                );
                if (savedPath) {
                  imagePath = savedPath;
                  onImageSavedRef.current?.(savedPath);
                }
              } catch (err) {
                console.error('Failed to save image in Electron:', err);
              }
            }

            if (!viewRef.current || viewRef.current !== view) return;
            const range = currentView.state.selection.main;
            const replacement = `![${imageAltRef.current}](${imagePath})`;
            currentView.dispatch({
              changes: {
                from: range.from,
                to: range.to,
                insert: replacement
              },
              selection: { anchor: range.from + replacement.length }
            });
            currentView.focus();
          };
          reader.readAsDataURL(file);
          return true;
        }

        return false;
      }
    });

    return [
      lineNumbers(),
      highlightActiveLineGutter(),
      foldGutter(),
      highlightActiveLine(),
      drawSelection(),
      history(),
      bracketMatching(),
      closeBrackets(),
      markdown({ codeLanguages: languages }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      keymap.of([
        ...closeBracketsKeymap,
        { key: 'Enter', run: runSmartEnter },
        { key: 'Tab', run: (view) => runSmartListIndent(view, 'indent') },
        { key: 'Shift-Tab', run: (view) => runSmartListIndent(view, 'outdent') },
        { key: 'Mod-Alt-t', run: (view) => formatTableAtCursorInView(view) },
        ...foldKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        indentWithTab
      ]),
      themeCompartment.current.of(isDarkMode ? oneDark : []),
      fontSizeCompartment.current.of(getFontSizeTheme(currentSize)),
      typewriterCompartment.current.of(getTypewriterTheme(currentTypewriter)),
      livePreviewCompartment.current.of(getLivePreviewExtension(currentLivePreview)),
      baseTheme,
      updateListener,
      domHandlers,
      EditorView.lineWrapping
    ];
  };

  // Initialize CodeMirror 6 View
  useEffect(() => {
    if (!containerRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: createExtensions(theme, fontSize, Boolean(typewriterMode), Boolean(livePreview))
    });

    tabStatesRef.current.set(docId, state);
    currentDocIdRef.current = docId;

    const view = new EditorView({
      state,
      parent: containerRef.current
    });

    viewRef.current = view;

    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Handle Tab Switch (docId change) with isolated EditorState & compartment syncing
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    if (currentDocIdRef.current === docId) {
      // Same tab: check if value was updated externally
      const currentDoc = view.state.doc.toString();
      if (value !== currentDoc) {
        isUpdatingFromProp.current = true;
        view.dispatch({
          changes: {
            from: 0,
            to: currentDoc.length,
            insert: value
          }
        });
        isUpdatingFromProp.current = false;
      }
      return;
    }

    // Save previous tab state
    if (currentDocIdRef.current) {
      tabStatesRef.current.set(currentDocIdRef.current, view.state);
    }

    // Switch to new tab state
    currentDocIdRef.current = docId;
    isUpdatingFromProp.current = true;

    const isDarkMode = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const reconfigureEffects = [
      themeCompartment.current.reconfigure(isDarkMode ? oneDark : []),
      fontSizeCompartment.current.reconfigure(getFontSizeTheme(fontSize)),
      typewriterCompartment.current.reconfigure(getTypewriterTheme(Boolean(typewriterMode))),
      livePreviewCompartment.current.reconfigure(getLivePreviewExtension(Boolean(livePreview)))
    ];

    const existingState = tabStatesRef.current.get(docId);
    if (existingState) {
      view.setState(existingState);
      // Ensure theme, font size, and latest content are applied
      if (existingState.doc.toString() !== value) {
        view.dispatch({
          changes: {
            from: 0,
            to: existingState.doc.length,
            insert: value
          },
          effects: reconfigureEffects
        });
      } else {
        view.dispatch({ effects: reconfigureEffects });
      }
    } else {
      const newState = EditorState.create({
        doc: value,
        extensions: createExtensions(theme, fontSize, Boolean(typewriterMode), Boolean(livePreview))
      });
      tabStatesRef.current.set(docId, newState);
      view.setState(newState);
    }

    // Prune tab cache if it grows too large
    if (tabStatesRef.current.size > 80) {
      const keysToKeep = [docId];
      for (const key of tabStatesRef.current.keys()) {
        if (!keysToKeep.includes(key)) {
          tabStatesRef.current.delete(key);
          if (tabStatesRef.current.size <= 40) break;
        }
      }
    }

    isUpdatingFromProp.current = false;
  }, [docId, value, theme, fontSize, typewriterMode, livePreview]);

  // Update theme when changed
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const isDarkMode = theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    view.dispatch({
      effects: themeCompartment.current.reconfigure(isDarkMode ? oneDark : [])
    });
  }, [theme]);

  // Update font size when changed
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    view.dispatch({
      effects: fontSizeCompartment.current.reconfigure(getFontSizeTheme(fontSize))
    });
  }, [fontSize]);

  // Update typewriter mode when changed
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    view.dispatch({
      effects: typewriterCompartment.current.reconfigure(getTypewriterTheme(Boolean(typewriterMode)))
    });
    if (typewriterMode) {
      requestAnimationFrame(() => {
        if (!viewRef.current || viewRef.current !== view) return;
        centerActiveLine(view, false);
      });
    }
  }, [typewriterMode]);

  // Update live preview mode when changed
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    view.dispatch({
      effects: livePreviewCompartment.current.reconfigure(getLivePreviewExtension(Boolean(livePreview)))
    });
  }, [livePreview, activeFilePath]);

  return <div ref={containerRef} style={{ height: '100%', width: '100%', overflow: 'hidden' }} />;
});
