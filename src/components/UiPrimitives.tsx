import { useEffect, useRef, type ReactNode } from 'react';
import { X, ArrowRight, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { COVERAGE_STATE_LABELS, type CoverageState } from '../domain/coverage.ts';

export function StatusBadge({ state }: { state: CoverageState }) {
  const styles: Record<CoverageState, string> = {
    active: 'bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0]',
    expiring: 'bg-[#F8EDD0] text-[#784A06] dark:bg-[#3A2B0A] dark:text-[#F6D37C]',
    frozen: 'bg-[#E4EDF4] text-[#1D4E6E] dark:bg-[#162C3B] dark:text-[#9CD1F3]',
    expired: 'bg-[#FBE4E4] text-[#A92324] dark:bg-[#3B1718] dark:text-[#FF9696]',
    scheduled: 'bg-[var(--lime-soft)] text-[var(--on-brand)] dark:bg-[#2F3512] dark:text-[#E8EEA8]',
    cancelled: 'bg-[#EAEBE6] text-[#51594A] dark:bg-[#272B23] dark:text-[#AFB7A5]',
    none: 'bg-[#EAEBE6] text-[#51594A] dark:bg-[#272B23] dark:text-[#AFB7A5]',
  };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${styles[state]}`}>
      {COVERAGE_STATE_LABELS[state]}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  maxWidth?: string;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const el = dialogRef.current;
    const timer = window.setTimeout(() => {
      const firstField = el?.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
      );
      firstField?.focus();
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      previousFocus.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  const pageWidth = maxWidth === 'max-w-3xl' || maxWidth === 'max-w-4xl' || maxWidth === 'max-w-5xl'
    ? 'max-w-4xl'
    : 'max-w-3xl';

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      className="fixed inset-0 z-50 bg-[var(--canvas)] text-[var(--text)] overflow-y-auto print:static print:overflow-visible print:bg-white"
    >
      <header className="sticky top-0 z-20 bg-[var(--paper)]/95 backdrop-blur-sm border-b border-[var(--border)] print:hidden">
        <div className={`mx-auto w-full ${pageWidth} px-4 sm:px-6 h-16 flex items-center justify-between gap-4`}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="رجوع"
              className="shrink-0 inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg text-sm font-semibold text-[var(--text)] hover:bg-[var(--warm)] transition-colors"
            >
              <ArrowRight className="w-4 h-4" />
              <span>رجوع</span>
            </button>
            <span className="h-5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />
            <h2 id="modal-title" className="text-base font-bold truncate text-[var(--text)]">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="اقفل وارجع"
            className="shrink-0 p-2 rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--warm)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      <main className={`mx-auto w-full ${pageWidth} px-4 sm:px-6 py-6 sm:py-8 print:p-0 print:max-w-none`}>
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 sm:p-8 shadow-sm print:border-0 print:shadow-none print:p-0 print:bg-white">
          {children}
        </div>
      </main>
    </div>
  );
}

export function SkeletonRows({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true" aria-label="بنحمّل">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div key={c} className="h-7 rounded-md skeleton-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6 bg-[var(--paper)] border border-[var(--border)] rounded-2xl">
      <h3 className="text-base font-semibold text-[var(--text)]">{title}</h3>
      {description && <p className="mt-1.5 text-sm text-[var(--muted)] max-w-md">{description}</p>}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-5 py-2.5 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95 transition"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex items-center justify-between gap-4 p-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/5 text-[var(--danger)] text-sm"
    >
      <div className="flex items-center gap-2.5">
        <AlertCircle className="w-5 h-5 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 rounded-lg border border-[var(--danger)]/40 text-xs font-semibold hover:bg-[var(--danger)]/10 transition whitespace-nowrap"
        >
          حاول مرة تانية
        </button>
      )}
    </div>
  );
}

export function Toast({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(onDismiss, 4200);
    return () => window.clearTimeout(id);
  }, [toast, onDismiss]);

  if (!toast) return null;
  const Icon = toast.type === 'success' ? CheckCircle2 : toast.type === 'error' ? AlertCircle : Info;
  const bg =
    toast.type === 'success'
      ? 'bg-[#192114] text-white border-[#D3E810]/40'
      : toast.type === 'error'
        ? 'bg-[#A92324] text-white border-white/20'
        : 'bg-[#1A1A1A] text-white border-white/15';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-6 start-6 z-[60] flex items-center gap-3 px-4 py-3 rounded-xl border overlay-shadow text-sm font-medium ${bg}`}
    >
      <Icon className="w-4 h-4 shrink-0 text-[var(--brand)]" />
      <span>{toast.message}</span>
      <button type="button" onClick={onDismiss} aria-label="اقفل التنبيه" className="opacity-75 hover:opacity-100">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

export const inputClass =
  'w-full h-11 px-3.5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-[var(--text)] text-sm placeholder:text-[var(--muted)]/60 hover:border-[var(--muted)]/40 focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition-all duration-150 caret-[var(--ink)] dark:caret-[var(--brand)]';
export const labelClass = 'block text-sm font-medium text-[var(--text)] mb-1.5';
export const primaryBtnClass =
  'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-sm font-semibold hover:brightness-95 active:scale-[0.99] transition whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';
export const darkBtnClass =
  'inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold hover:bg-neutral-800 dark:bg-[#23281A] dark:border dark:border-[var(--border)] dark:hover:bg-[#2D3421] active:scale-[0.99] transition whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';
export const secondaryBtnClass =
  'inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-[var(--text)] text-sm font-medium hover:bg-[var(--warm)] transition whitespace-nowrap disabled:opacity-50';
