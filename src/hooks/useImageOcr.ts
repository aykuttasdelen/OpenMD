import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getOpenMDAPI } from '../api/tauriBridge';
import type { EditorHandle } from '../components/Editor';
import type { Language } from '../i18n/translations';
import type { OCRResult } from '../types/electron';
import type { ToastKind } from './useToast';

export interface UseImageOcrParams {
  editorRef: RefObject<EditorHandle | null>;
  pushToast: (kind: ToastKind, message: string, durationMs?: number) => void;
  language: Language;
  t: (key: string, params?: Record<string, string | number>) => string;
}

export interface UseImageOcrReturn {
  isImageOcrRunning: boolean;
  handleOcrClipboardImage: () => Promise<void>;
  handleOcrImageFile: () => Promise<void>;
}

/**
 * Coordinates Apple Vision OCR from the macOS clipboard or an image file,
 * guarding concurrent runs and inserting recognized text into the active editor.
 */
export function useImageOcr({
  editorRef,
  pushToast,
  language,
  t,
}: UseImageOcrParams): UseImageOcrReturn {
  const ocrBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const [isImageOcrRunning, setIsImageOcrRunning] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runOcr = useCallback(
    async (task: (languages: string) => Promise<OCRResult | null>): Promise<void> => {
      if (ocrBusyRef.current) {
        pushToast('info', t('ocr.alreadyRunning'));
        return;
      }
      if (!editorRef.current) {
        pushToast('info', t('ocr.noActiveEditor'));
        return;
      }

      ocrBusyRef.current = true;
      setIsImageOcrRunning(true);
      const languages = language === 'en' ? 'en-US,tr-TR' : 'tr-TR,en-US';

      try {
        const result = await task(languages);
        if (!result || !mountedRef.current) return;

        if (!editorRef.current) {
          pushToast('info', t('ocr.noActiveEditor'));
          return;
        }

        if (!result.markdown?.trim()) {
          pushToast('info', t('ocr.noTextFound'));
        } else {
          editorRef.current.replaceSelection(result.markdown);
          pushToast('success', t('ocr.imageSuccess'));
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('CLIPBOARD_NO_IMAGE')) {
          pushToast('info', t('ocr.clipboardNoImage'));
        } else {
          pushToast('error', t('ocr.imageError', { error: msg }));
        }
      } finally {
        ocrBusyRef.current = false;
        if (mountedRef.current) {
          setIsImageOcrRunning(false);
        }
      }
    },
    [editorRef, language, pushToast, t]
  );

  const handleOcrClipboardImage = useCallback(async (): Promise<void> => {
    const api = getOpenMDAPI();
    if (!api?.ocrClipboardImage) {
      pushToast('info', t('ocr.desktopOnly'));
      return;
    }
    const ocrClipboardImage = api.ocrClipboardImage;
    await runOcr((languages) => ocrClipboardImage(languages));
  }, [pushToast, runOcr, t]);

  const handleOcrImageFile = useCallback(async (): Promise<void> => {
    const api = getOpenMDAPI();
    if (!api?.ocrImageFile || !api?.openImageDialog) {
      pushToast('info', t('ocr.desktopOnly'));
      return;
    }
    const openImageDialog = api.openImageDialog;
    const ocrImageFile = api.ocrImageFile;
    await runOcr(async (languages) => {
      const imagePath = await openImageDialog();
      if (!imagePath || !mountedRef.current) return null;
      return ocrImageFile(imagePath, languages);
    });
  }, [pushToast, runOcr, t]);

  return { isImageOcrRunning, handleOcrClipboardImage, handleOcrImageFile };
}
