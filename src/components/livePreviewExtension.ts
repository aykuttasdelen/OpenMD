import { Extension, Range, StateEffect } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view';
import { computeLivePreviewDecorations } from '../utils/livePreviewUtils';
import { getExternalLinkHref, parseRelativeMarkdownLink } from '../utils/markdownUtils';

export interface LivePreviewExtensionOptions {
  activeFilePath?: string;
  getActiveFilePath?: () => string | undefined;
  onOpenExternalUrl?: (url: string) => void;
  onNavigateRelativeLink?: (targetPath: string, hash: string | null) => void;
}

const compositionSyncEffect = StateEffect.define<boolean>();

function buildDecorations(
  view: EditorView,
  isDomComposing: boolean,
  opts: LivePreviewExtensionOptions
): DecorationSet {
  if (view.composing || isDomComposing) {
    return Decoration.none;
  }

  const visibleRanges = view.visibleRanges;
  if (visibleRanges.length === 0) {
    return Decoration.none;
  }

  const doc = view.state.doc;
  let startLine = doc.lines;
  let endLine = 1;

  for (const { from, to } of visibleRanges) {
    const s = doc.lineAt(from).number;
    const e = doc.lineAt(to).number;
    if (s < startLine) startLine = s;
    if (e > endLine) endLine = e;
  }

  if (startLine > endLine) {
    return Decoration.none;
  }

  const activeLines = new Set<number>();
  for (const range of view.state.selection.ranges) {
    const s = Math.max(startLine, doc.lineAt(range.from).number);
    const e = Math.min(endLine, doc.lineAt(range.to).number);
    for (let lineNo = s; lineNo <= e; lineNo++) {
      activeLines.add(lineNo);
    }
  }

  const lines: string[] = [];
  for (let i = 1; i <= endLine; i++) {
    lines.push(doc.line(i).text);
  }

  const activeFilePath = opts.getActiveFilePath?.() ?? opts.activeFilePath;
  const rawDecos = computeLivePreviewDecorations(lines, activeLines, false, {
    activeFilePath,
    startLine,
    endLine,
  });

  if (rawDecos.length === 0) {
    return Decoration.none;
  }

  const ranges: Range<Decoration>[] = [];
  for (const d of rawDecos) {
    if (d.lineNumber < 1 || d.lineNumber > endLine) continue;
    const lineObj = doc.line(d.lineNumber);
    const from = lineObj.from + d.from;
    const to = lineObj.from + d.to;
    if (from < lineObj.from || to > lineObj.to || from >= to) continue;

    if (d.className === 'cm-lp-checkbox') {
      ranges.push(
        Decoration.mark({
          class: d.checked ? 'cm-lp-checkbox cm-lp-checkbox-checked' : 'cm-lp-checkbox',
        }).range(from, to)
      );
    } else if (d.kind === 'replace') {
      ranges.push(Decoration.replace({}).range(from, to));
    } else {
      const attrs = d.href ? { 'data-lp-href': d.href, title: d.href } : undefined;
      ranges.push(
        Decoration.mark({
          class: d.className,
          attributes: attrs,
        }).range(from, to)
      );
    }
  }

  return Decoration.set(ranges, true);
}

/**
 * CodeMirror 6 Live Preview ViewPlugin: hides syntax markers on inactive visible lines,
 * suspends all decorations during IME composition, and validates Cmd/Ctrl-clicked links.
 */
export function createLivePreviewExtension(opts: LivePreviewExtensionOptions = {}): Extension {
  const livePreviewPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private isDomComposing = false;
      private destroyed = false;
      private readonly view: EditorView;
      private readonly handleCompositionStart: () => void;
      private readonly handleCompositionEnd: () => void;

      constructor(view: EditorView) {
        this.view = view;
        this.decorations = buildDecorations(view, false, opts);

        this.handleCompositionStart = () => {
          this.isDomComposing = true;
          this.decorations = Decoration.none;
          if (!this.destroyed) {
            queueMicrotask(() => {
              if (!this.destroyed) {
                this.view.dispatch({ effects: compositionSyncEffect.of(true) });
              }
            });
          }
        };

        this.handleCompositionEnd = () => {
          this.isDomComposing = false;
          if (!this.destroyed) {
            queueMicrotask(() => {
              if (!this.destroyed) {
                this.view.dispatch({ effects: compositionSyncEffect.of(false) });
              }
            });
          }
        };

        view.contentDOM.addEventListener('compositionstart', this.handleCompositionStart);
        view.contentDOM.addEventListener('compositionend', this.handleCompositionEnd);
      }

      update(update: ViewUpdate) {
        const hasCompSync = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(compositionSyncEffect))
        );
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.geometryChanged ||
          hasCompSync
        ) {
          this.decorations = buildDecorations(update.view, this.isDomComposing, opts);
        }
      }

      destroy() {
        this.destroyed = true;
        this.view.contentDOM.removeEventListener('compositionstart', this.handleCompositionStart);
        this.view.contentDOM.removeEventListener('compositionend', this.handleCompositionEnd);
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );

  const linkClickHandler = EditorView.domEventHandlers({
    mousedown(event) {
      if (!(event.metaKey || event.ctrlKey) || event.button !== 0) {
        return false;
      }
      const anchor =
        event.target instanceof Element ? event.target.closest<HTMLElement>('[data-lp-href]') : null;
      if (!anchor) return false;

      const rawHref = anchor.getAttribute('data-lp-href');
      if (!rawHref) return false;

      const externalHref = getExternalLinkHref(rawHref);
      if (externalHref) {
        event.preventDefault();
        opts.onOpenExternalUrl?.(externalHref);
        return true;
      }

      const activeFilePath = opts.getActiveFilePath?.() ?? opts.activeFilePath;
      const relativeTarget = parseRelativeMarkdownLink(rawHref, activeFilePath);
      if (relativeTarget) {
        event.preventDefault();
        opts.onNavigateRelativeLink?.(relativeTarget.targetPath, relativeTarget.hash);
        return true;
      }

      return false;
    },
  });

  return [livePreviewPlugin, linkClickHandler];
}
