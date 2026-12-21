import { useCallback, useEffect, useRef, useState } from 'react';

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

/**
 * Provides an async confirmation dialog hook backed by ConfirmModal.
 */
export function useConfirm(): {
  confirmState: ConfirmOptions | null;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  handleConfirm: () => void;
  handleCancel: () => void;
} {
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settlePending = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setConfirmState(null);
    if (resolve) {
      resolve(result);
    }
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }

    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setConfirmState(options);
    });
  }, []);

  const handleConfirm = useCallback(() => {
    settlePending(true);
  }, [settlePending]);

  const handleCancel = useCallback(() => {
    settlePending(false);
  }, [settlePending]);

  useEffect(() => {
    return () => {
      if (resolverRef.current) {
        resolverRef.current(false);
        resolverRef.current = null;
      }
    };
  }, []);

  return { confirmState, confirm, handleConfirm, handleCancel };
}
