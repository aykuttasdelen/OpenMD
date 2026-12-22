import React, { useEffect, useId, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { ConfirmOptions } from '../hooks/useConfirm';
import { useTranslation } from '../i18n/LanguageContext';

interface ConfirmModalProps {
  options: ConfirmOptions | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Accessible non-blocking replacement for browser confirmation dialogs.
 */
export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  options,
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!options) return;

    const previousActive = document.activeElement as HTMLElement | null;
    if (options.destructive) {
      cancelBtnRef.current?.focus();
    } else {
      confirmBtnRef.current?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (previousActive && typeof previousActive.focus === 'function' && previousActive.isConnected) {
        previousActive.focus();
      }
    };
  }, [options, onCancel]);

  if (!options) return null;

  const isDestructive = Boolean(options.destructive);

  return (
    <div
      className="modal-overlay confirm-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        className="palette-box confirm-modal-box"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="confirm-modal-header">
          <div className="confirm-modal-title-row">
            <div className={`confirm-modal-icon ${isDestructive ? 'is-destructive' : ''}`}>
              <AlertTriangle size={18} />
            </div>
            <h3 id={titleId} className="confirm-modal-title">
              {options.title || t('common.confirm')}
            </h3>
          </div>
          <button
            type="button"
            className="btn-icon confirm-modal-close"
            onClick={onCancel}
            aria-label={t('common.close')}
            title={t('common.close')}
          >
            <X size={16} />
          </button>
        </div>

        <div className="confirm-modal-body">
          <p id={descId} className="confirm-modal-message">
            {options.message}
          </p>
        </div>

        <div className="confirm-modal-footer">
          <button
            ref={cancelBtnRef}
            type="button"
            className="confirm-btn confirm-btn-secondary"
            onClick={onCancel}
          >
            {options.cancelLabel || t('common.cancel')}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className={`confirm-btn ${isDestructive ? 'confirm-btn-danger' : 'confirm-btn-primary'}`}
            onClick={onConfirm}
          >
            {options.confirmLabel || t('common.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
};
