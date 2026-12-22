export interface ScrollAnchor {
  startLine: number;
  endLine: number;
  offsetTop: number;
  height: number;
}

export type ScrollSyncSource = 'editor' | 'preview';

export interface ScrollSyncGuard {
  claim(source: ScrollSyncSource, now?: number): boolean;
  reset(): void;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Maps a 1-based editor line number to a preview scrollTop using measured block anchors.
 * Uses binary search for O(log N) lookup and interpolates continuously inside blocks and gaps.
 */
export function mapLineToPreviewScrollTop(
  line: number,
  anchors: ScrollAnchor[],
  _viewportHeight: number,
  maxScrollTop: number
): number {
  if (anchors.length === 0 || !Number.isFinite(maxScrollTop) || maxScrollTop <= 0) {
    return 0;
  }
  if (!Number.isFinite(line) || line <= 1) {
    if (anchors[0].startLine > 1) {
      return 0;
    }
    return clamp(anchors[0].offsetTop, 0, maxScrollTop);
  }

  const first = anchors[0];
  if (line <= first.startLine) {
    if (first.startLine <= 1) {
      return clamp(first.offsetTop, 0, maxScrollTop);
    }
    const t = clamp((line - 1) / (first.startLine - 1), 0, 1);
    return clamp(t * first.offsetTop, 0, maxScrollTop);
  }

  const last = anchors[anchors.length - 1];
  const lastBottom = last.offsetTop + Math.max(0, last.height);
  if (line >= last.endLine) {
    return clamp(lastBottom, 0, maxScrollTop);
  }

  // Binary search for the last anchor whose startLine <= line
  let lo = 0;
  let hi = anchors.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (anchors[mid].startLine <= line) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const current = anchors[lo];
  const currentHeight = Math.max(0, current.height);
  if (line <= current.endLine) {
    const span = current.endLine - current.startLine;
    if (span <= 0) {
      return clamp(current.offsetTop, 0, maxScrollTop);
    }
    const t = clamp((line - current.startLine) / span, 0, 1);
    return clamp(current.offsetTop + t * currentHeight, 0, maxScrollTop);
  }

  // Line falls in the gap between `current` and `anchors[lo + 1]`
  const next = anchors[lo + 1];
  if (!next) {
    return clamp(current.offsetTop + currentHeight, 0, maxScrollTop);
  }
  const currentBottom = current.offsetTop + currentHeight;
  const lineGap = next.startLine - current.endLine;
  if (lineGap <= 0) {
    return clamp(next.offsetTop, 0, maxScrollTop);
  }
  const t = clamp((line - current.endLine) / lineGap, 0, 1);
  return clamp(currentBottom + t * (next.offsetTop - currentBottom), 0, maxScrollTop);
}

/**
 * Maps a preview scrollTop back to a fractional 1-based editor line (>= 1).
 * Exact inverse of `mapLineToPreviewScrollTop` across blocks and inter-block gaps.
 */
export function mapPreviewScrollTopToLine(scrollTop: number, anchors: ScrollAnchor[]): number {
  if (anchors.length === 0 || !Number.isFinite(scrollTop) || scrollTop <= 0) {
    return 1;
  }

  const first = anchors[0];
  if (scrollTop < first.offsetTop) {
    if (first.startLine > 1 && first.offsetTop > 0) {
      const t = clamp(scrollTop / first.offsetTop, 0, 1);
      return Math.max(1, 1 + t * (first.startLine - 1));
    }
    return Math.max(1, first.startLine);
  }

  const last = anchors[anchors.length - 1];
  const lastBottom = last.offsetTop + Math.max(0, last.height);
  if (scrollTop >= lastBottom) {
    return Math.max(1, last.endLine);
  }

  // Binary search for the last anchor whose offsetTop <= scrollTop
  let lo = 0;
  let hi = anchors.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (anchors[mid].offsetTop <= scrollTop) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const current = anchors[lo];
  const currentHeight = Math.max(0, current.height);
  const currentBottom = current.offsetTop + currentHeight;

  if (scrollTop <= currentBottom) {
    if (currentHeight <= 0) {
      return Math.max(1, current.startLine);
    }
    const t = clamp((scrollTop - current.offsetTop) / currentHeight, 0, 1);
    const span = Math.max(0, current.endLine - current.startLine);
    return Math.max(1, current.startLine + t * span);
  }

  // scrollTop falls in the gap between `current` and `anchors[lo + 1]`
  const next = anchors[lo + 1];
  if (!next) {
    return Math.max(1, current.endLine);
  }
  const gapHeight = next.offsetTop - currentBottom;
  if (gapHeight <= 0) {
    return Math.max(1, next.startLine);
  }
  const t = clamp((scrollTop - currentBottom) / gapHeight, 0, 1);
  const lineGap = Math.max(0, next.startLine - current.endLine);
  return Math.max(1, current.endLine + t * lineGap);
}

/**
 * Prevents bidirectional scroll feedback loops by suppressing opposite-source
 * sync events during a short cooldown window after a source claims sync ownership.
 */
export function createScrollSyncGuard(cooldownMs = 150): ScrollSyncGuard {
  const effectiveCooldown = Math.max(0, cooldownMs);
  let activeSource: ScrollSyncSource | null = null;
  let lastTimestamp = -Infinity;

  return {
    claim(source: ScrollSyncSource, now: number = Date.now()): boolean {
      if (
        activeSource === null ||
        activeSource === source ||
        now - lastTimestamp >= effectiveCooldown
      ) {
        activeSource = source;
        lastTimestamp = now;
        return true;
      }
      return false;
    },
    reset(): void {
      activeSource = null;
      lastTimestamp = -Infinity;
    },
  };
}

/**
 * Collects measured block scroll anchors from `[data-line-start]` elements inside
 * the preview scroll container. Uses direct `offsetTop`/`offsetHeight` when the
 * element's `offsetParent` is the container, falling back to bounding-rect math otherwise.
 */
export function collectPreviewScrollAnchors(container: HTMLElement): ScrollAnchor[] {
  const elements = container.querySelectorAll<HTMLElement>('[data-line-start]');
  if (elements.length === 0) return [];

  const anchors: ScrollAnchor[] = [];
  let containerRect: DOMRect | null = null;
  const scrollTop = container.scrollTop;

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const startRaw = el.getAttribute('data-line-start');
    if (startRaw === null) continue;
    const startLine = Number.parseInt(startRaw, 10);
    if (!Number.isFinite(startLine) || startLine < 1) continue;

    let endLine = startLine;
    const endRaw = el.getAttribute('data-line-end');
    if (endRaw !== null) {
      const parsedEnd = Number.parseInt(endRaw, 10);
      if (Number.isFinite(parsedEnd) && parsedEnd >= startLine) {
        endLine = parsedEnd;
      }
    }

    let offsetTop: number;
    let height: number;
    if (el.offsetParent === container) {
      offsetTop = el.offsetTop;
      height = el.offsetHeight;
    } else {
      if (!containerRect) {
        containerRect = container.getBoundingClientRect();
      }
      const elRect = el.getBoundingClientRect();
      offsetTop = elRect.top - containerRect.top + scrollTop;
      height = elRect.height;
    }

    anchors.push({ startLine, endLine, offsetTop, height });
  }

  return anchors;
}
