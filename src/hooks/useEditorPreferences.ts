import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ThemeMode } from '../types/electron';

export type ReadingWidth = 'narrow' | 'medium' | 'wide' | 'full';
export type PreviewFontFamily = 'sans' | 'serif' | 'mono';

export const READING_WIDTH_MAP: Record<ReadingWidth, string> = {
  narrow: '680px',
  medium: '820px',
  wide: '980px',
  full: '100%',
};

export const FONT_FAMILY_MAP: Record<PreviewFontFamily, string> = {
  sans: 'var(--font-preview)',
  serif: 'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif',
  mono: 'var(--font-editor)',
};

const STORAGE_KEYS = {
  THEME: 'openmd-theme',
  FONT_SIZE: 'openmd-font-size',
  READING_WIDTH: 'openmd-reading-width',
  FONT_FAMILY: 'openmd-font-family',
  LINE_HEIGHT: 'openmd-line-height',
  SCROLL_SYNC: 'openmd-scroll-sync',
  TYPEWRITER_MODE: 'openmd-typewriter-mode',
  SPLIT_RATIO: 'openmd-split-ratio',
  SIDEBAR_WIDTH: 'openmd-sidebar-width',
} as const;

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function readTheme(): ThemeMode {
  const saved = readStorage(STORAGE_KEYS.THEME);
  return saved === 'light' || saved === 'dark' || saved === 'auto' ? saved : 'dark';
}

function readFontSize(): number {
  const raw = readStorage(STORAGE_KEYS.FONT_SIZE);
  const parsed = raw ? Number.parseInt(raw, 10) : 14;
  if (!Number.isFinite(parsed)) return 14;
  return Math.max(11, Math.min(28, parsed));
}

function readReadingWidth(): ReadingWidth {
  const saved = readStorage(STORAGE_KEYS.READING_WIDTH);
  return saved === 'narrow' || saved === 'medium' || saved === 'wide' || saved === 'full'
    ? saved
    : 'medium';
}

function readFontFamily(): PreviewFontFamily {
  const saved = readStorage(STORAGE_KEYS.FONT_FAMILY);
  return saved === 'sans' || saved === 'serif' || saved === 'mono' ? saved : 'sans';
}

function readLineHeight(): number {
  const raw = readStorage(STORAGE_KEYS.LINE_HEIGHT);
  const parsed = raw ? Number.parseFloat(raw) : 1.65;
  if (!Number.isFinite(parsed)) return 1.65;
  return Math.max(1.4, Math.min(2.0, Math.round(parsed * 100) / 100));
}

function readSplitRatio(): number {
  const raw = readStorage(STORAGE_KEYS.SPLIT_RATIO);
  const parsed = raw ? Number.parseFloat(raw) : 50;
  if (!Number.isFinite(parsed)) return 50;
  return Math.max(20, Math.min(80, parsed));
}

function readSidebarWidth(): number {
  const raw = readStorage(STORAGE_KEYS.SIDEBAR_WIDTH);
  const parsed = raw ? Number.parseInt(raw, 10) : 260;
  if (!Number.isFinite(parsed)) return 260;
  return Math.max(180, Math.min(500, parsed));
}

function getInitialSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export interface UseEditorPreferencesOptions {
  splitPaneRef?: React.RefObject<HTMLDivElement | null>;
}

export function useEditorPreferences(options?: UseEditorPreferencesOptions) {
  const [theme, setTheme] = useState<ThemeMode>(readTheme);
  const [systemIsDark, setSystemIsDark] = useState<boolean>(getInitialSystemDark);
  const [fontSize, setFontSizeState] = useState<number>(readFontSize);
  const [readingWidth, setReadingWidth] = useState<ReadingWidth>(readReadingWidth);
  const [fontFamily, setFontFamily] = useState<PreviewFontFamily>(readFontFamily);
  const [lineHeight, setLineHeightState] = useState<number>(readLineHeight);
  const [scrollSyncEnabled, setScrollSyncEnabled] = useState<boolean>(
    () => readStorage(STORAGE_KEYS.SCROLL_SYNC) !== 'false'
  );
  const [typewriterMode, setTypewriterMode] = useState<boolean>(
    () => readStorage(STORAGE_KEYS.TYPEWRITER_MODE) === 'true'
  );
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [splitRatio, setSplitRatio] = useState<number>(readSplitRatio);
  const [sidebarWidth, setSidebarWidth] = useState<number>(readSidebarWidth);
  const [dragTarget, setDragTarget] = useState<'split' | 'sidebar' | null>(null);
  const splitRatioRef = useRef(splitRatio);
  splitRatioRef.current = splitRatio;
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const splitPaneRef = options?.splitPaneRef;

  // Live macOS / system appearance listener
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemIsDark(mq.matches);
    const handleChange = (e: MediaQueryListEvent) => setSystemIsDark(e.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const resolvedTheme: 'dark' | 'light' =
    theme === 'auto' ? (systemIsDark ? 'dark' : 'light') : theme;

  // Apply resolved theme to DOM and raw theme to native window
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', resolvedTheme);
    }
    writeStorage(STORAGE_KEYS.THEME, theme);
    if (typeof window !== 'undefined') {
      window.electronAPI?.setWindowTheme?.(theme);
    }
  }, [theme, resolvedTheme]);

  // Persist editor/typography preferences and apply CSS variables
  useEffect(() => {
    writeStorage(STORAGE_KEYS.FONT_SIZE, String(fontSize));
  }, [fontSize]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.READING_WIDTH, readingWidth);
    writeStorage(STORAGE_KEYS.FONT_FAMILY, fontFamily);
    writeStorage(STORAGE_KEYS.LINE_HEIGHT, String(lineHeight));
    if (typeof document !== 'undefined') {
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--reading-max-width', READING_WIDTH_MAP[readingWidth]);
      rootStyle.setProperty('--font-preview-active', FONT_FAMILY_MAP[fontFamily]);
      rootStyle.setProperty('--editor-line-height', String(lineHeight));
    }
  }, [readingWidth, fontFamily, lineHeight]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.SCROLL_SYNC, String(scrollSyncEnabled));
  }, [scrollSyncEnabled]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.TYPEWRITER_MODE, String(typewriterMode));
  }, [typewriterMode]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--sidebar-width', `${sidebarWidth}px`);
      rootStyle.setProperty('--split-ratio', `${splitRatio}%`);
    }
  }, [sidebarWidth, splitRatio]);

  // Unified rAF drag resizing for split pane and sidebar
  useEffect(() => {
    if (!dragTarget || typeof window === 'undefined') return;
    let rafId: number | null = null;
    document.body.classList.add('is-resizing');

    const handleMouseMove = (e: MouseEvent) => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (dragTarget === 'split' && splitPaneRef?.current) {
          const rect = splitPaneRef.current.getBoundingClientRect();
          setSplitRatio(Math.max(20, Math.min(80, ((e.clientX - rect.left) / rect.width) * 100)));
        } else if (dragTarget === 'sidebar') {
          setSidebarWidth(Math.max(180, Math.min(500, e.clientX)));
        }
      });
    };

    const handleMouseUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      document.body.classList.remove('is-resizing');
      writeStorage(
        dragTarget === 'split' ? STORAGE_KEYS.SPLIT_RATIO : STORAGE_KEYS.SIDEBAR_WIDTH,
        String(dragTarget === 'split' ? splitRatioRef.current : sidebarWidthRef.current)
      );
      setDragTarget(null);
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.classList.remove('is-resizing');
    };
  }, [dragTarget, splitPaneRef]);

  const setFontSize = useCallback((next: number | ((prev: number) => number)) => {
    setFontSizeState((prev) => {
      const raw = typeof next === 'function' ? next(prev) : next;
      if (!Number.isFinite(raw)) return prev;
      return Math.max(11, Math.min(28, raw));
    });
  }, []);

  const setLineHeight = useCallback((next: number) => {
    if (!Number.isFinite(next)) return;
    setLineHeightState(Math.max(1.4, Math.min(2.0, Math.round(next * 100) / 100)));
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [resolvedTheme]);

  const zoomIn = useCallback(() => setFontSize((prev) => Math.min(28, prev + 1)), [setFontSize]);
  const zoomOut = useCallback(() => setFontSize((prev) => Math.max(11, prev - 1)), [setFontSize]);
  const resetZoom = useCallback(() => setFontSize(14), [setFontSize]);
  const toggleZenMode = useCallback(() => setZenMode((prev) => !prev), []);
  const toggleScrollSync = useCallback(() => setScrollSyncEnabled((prev) => !prev), []);
  const toggleTypewriterMode = useCallback(() => setTypewriterMode((prev) => !prev), []);
  const resetSplitRatio = useCallback(() => {
    setSplitRatio(50);
    writeStorage(STORAGE_KEYS.SPLIT_RATIO, '50');
  }, []);
  const resetSidebarWidth = useCallback(() => {
    setSidebarWidth(260);
    writeStorage(STORAGE_KEYS.SIDEBAR_WIDTH, '260');
  }, []);

  return {
    theme,
    setTheme,
    resolvedTheme,
    systemIsDark,
    toggleTheme,
    fontSize,
    setFontSize,
    zoomIn,
    zoomOut,
    resetZoom,
    readingWidth,
    setReadingWidth,
    fontFamily,
    setFontFamily,
    lineHeight,
    setLineHeight,
    scrollSyncEnabled,
    setScrollSyncEnabled,
    toggleScrollSync,
    typewriterMode,
    setTypewriterMode,
    toggleTypewriterMode,
    zenMode,
    setZenMode,
    toggleZenMode,
    splitRatio,
    setSplitRatio,
    resetSplitRatio,
    sidebarWidth,
    setSidebarWidth,
    resetSidebarWidth,
    dragTarget,
    setDragTarget,
  };
}
