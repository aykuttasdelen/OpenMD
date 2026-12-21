import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { ToastItem, ToastKind } from '../hooks/useToast';
import { useTranslation } from '../i18n/LanguageContext';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TOAST_ICONS: Record<ToastKind, React.ReactNode> = {
  info: <Info size={16} />,
  warning: <AlertTriangle size={16} />,
  error: <AlertCircle size={16} />,
  success: <CheckCircle2 size={16} />,
};

/**
 * Renders non-blocking floating toast notifications above the status bar.
 */
export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  const { t } = useTranslation();

  if (toasts.length === 0) return null;

  return (
    <div className="toast-container" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast-item toast-${toast.kind}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          <span className="toast-icon" aria-hidden="true">
            {TOAST_ICONS[toast.kind]}
          </span>
          <span className="toast-message">{toast.message}</span>
          <button
            type="button"
            className="btn-icon toast-dismiss-btn"
            onClick={() => onDismiss(toast.id)}
            aria-label={t('toast.dismiss')}
            title={t('toast.dismiss')}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
};
