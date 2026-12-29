import { useState, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { exportElementToPdf, type PdfExportMeta } from '../lib/pdf-export.ts';

interface PdfExportButtonProps {
  targetRef: RefObject<HTMLElement | null>;
  fileName: string;
  label?: string;
  disabled?: boolean;
  className?: string;
  meta?: PdfExportMeta;
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
}

export function PdfExportButton({
  targetRef,
  fileName,
  label = 'نزّل PDF',
  disabled = false,
  className = '',
  meta,
  onSuccess,
  onError,
}: PdfExportButtonProps) {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (!targetRef.current || busy || disabled) return;
    setBusy(true);
    try {
      await exportElementToPdf(targetRef.current, fileName, meta);
      onSuccess?.('تمام، ملف PDF نزل.');
    } catch (err: any) {
      onError?.(err?.message ?? 'معرفناش ننزّل ملف PDF.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      data-pdf-ignore="true"
      disabled={busy || disabled}
      onClick={handleClick}
      title={busy ? 'بنجهّز PDF...' : label}
      aria-label={busy ? 'بنجهّز PDF' : label}
      className={`h-10 w-10 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2C1414] dark:border-[#EF4444]/40 dark:text-[#FCA5A5] dark:hover:bg-[#3A1A1A] inline-flex items-center justify-center transition-colors active:scale-90 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${className}`}
    >
      {busy ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
      ) : (
        <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-[#DC2626] text-white text-[9px] font-black tracking-tight leading-none shrink-0">
          PDF
        </span>
      )}
    </button>
  );
}
