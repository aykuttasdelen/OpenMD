import { useCallback, useEffect, useRef, useState } from 'react';

export type ToastKind = 'info' | 'warning' | 'error' | 'success';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_DURATION_MS = 4500;
const ERROR_DURATION_MS = 7000;

/**
 * Manages a bounded queue of non-blocking toast notifications with auto-dismiss timers.
 */
export function useToast(): {
  toasts: ToastItem[];
  pushToast: (kind: ToastKind, message: string, durationMs?: number) => void;
  dismissToast: (id: string) => void;
} {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const idCounterRef = useRef(0);

  const clearTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer]
  );

  const pushToast = useCallback(
    (kind: ToastKind, message: string, durationMs?: number) => {
      const id = `toast-${Date.now()}-${++idCounterRef.current}`;
      const effectiveDuration =
        durationMs !== undefined
          ? durationMs
          : kind === 'error'
            ? ERROR_DURATION_MS
            : DEFAULT_DURATION_MS;

      setToasts((prev) => {
        const overflowCount = prev.length + 1 - MAX_VISIBLE_TOASTS;
        if (overflowCount > 0) {
          const evicted = prev.slice(0, overflowCount);
          evicted.forEach((item) => clearTimer(item.id));
          return [...prev.slice(overflowCount), { id, kind, message }];
        }
        return [...prev, { id, kind, message }];
      });

      if (effectiveDuration > 0) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, effectiveDuration);
        timersRef.current.set(id, timer);
      }
    },
    [clearTimer]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return { toasts, pushToast, dismissToast };
}
