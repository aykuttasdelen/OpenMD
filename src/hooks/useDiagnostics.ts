import { useEffect, useState } from 'react';
import { isTauri } from '../api/tauriBridge';

/**
 * Return value of the {@link useDiagnostics} hook.
 */
export interface UseDiagnosticsReturn {
  historyUnavailable: boolean;
  autoSaveError: string | null;
  setAutoSaveError: React.Dispatch<React.SetStateAction<string | null>>;
}

/**
 * Manages application diagnostics state (SQLite history availability and auto-save error badge).
 */
export function useDiagnostics(): UseDiagnosticsReturn {
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const api = window.electronAPI;
    if (!isTauri() || !api?.getAppDiagnostics) return;

    api.getAppDiagnostics()
      .then((diag) => {
        if (!cancelled) {
          setHistoryUnavailable(!diag.historyAvailable);
        }
      })
      .catch((err) => {
        console.warn('Failed to load app diagnostics:', err);
        if (!cancelled) {
          setHistoryUnavailable(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return {
    historyUnavailable,
    autoSaveError,
    setAutoSaveError,
  };
}
