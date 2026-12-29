import { useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { Loader2, Printer, Receipt } from 'lucide-react';
import { Modal, secondaryBtnClass } from './UiPrimitives.tsx';
import { formatPiastresToEgp } from '../domain/money.ts';
import { formatArabicDateTime } from '../domain/cairo.ts';
import { formatShortReceiptNo } from '../domain/receipt.ts';

export interface PrintableReceiptData {
  id: string;
  receiptNo: string;
  memberName: string;
  planName?: string | null;
  amountCents: string | number;
  refundedCents?: string | number;
  methodLabel: string;
  reference?: string | null;
  note?: string | null;
  paidAt: string;
  gymName?: string | null;
  gymPhone?: string | null;
  gymAddress?: string | null;
  issuedBy?: string | null;
}

const QOWWA_RECEIPT_LOGO = (
  <svg width="26" height="26" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="10" width="5" height="16" rx="2" fill="#D3E810" />
    <rect x="9" y="13" width="3.5" height="10" rx="1.2" fill="#D3E810" fillOpacity="0.88" />
    <rect x="12.5" y="16" width="11" height="4" rx="1" fill="#D3E810" />
    <rect x="23.5" y="13" width="3.5" height="10" rx="1.2" fill="#D3E810" fillOpacity="0.88" />
    <rect x="28" y="10" width="5" height="16" rx="2" fill="#D3E810" />
  </svg>
);

export function ReceiptIconButton({
  onClick,
  title = 'شوف واطبع الإيصال',
}: {
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="h-9 w-9 rounded-xl border border-[#1D5421]/25 bg-[#F0F7EC] hover:bg-[#E2F0D9] text-[#1D5421] dark:bg-[#142616] dark:border-[#9BE3A0]/35 dark:text-[#9BE3A0] dark:hover:bg-[#1B331E] inline-flex items-center justify-center transition-colors active:scale-90 shrink-0"
    >
      <Receipt className="w-4 h-4 shrink-0" />
    </button>
  );
}

export function ReceiptPrintModal({
  receipt,
  onClose,
  onToast,
}: {
  receipt: PrintableReceiptData | null;
  onClose: () => void;
  onToast?: (toast: { type: 'success' | 'error' | 'info'; message: string }) => void;
}) {
  const ticketRef = useRef<HTMLDivElement>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);

  const renderReceiptPng = async (): Promise<string> => {
    const el = ticketRef.current;
    if (!el) throw new Error('معرفناش نجهّز الإيصال.');
    if (document.fonts?.ready) await document.fonts.ready;
    return await toPng(el, {
      cacheBust: true,
      pixelRatio: 3,
      backgroundColor: '#FFFFFF',
    });
  };

  const handleDownloadPdf = async () => {
    if (!receipt || pdfBusy) return;
    setPdfBusy(true);
    try {
      const dataUrl = await renderReceiptPng();
      const img = new Image();
      img.src = dataUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('معرفناش نقرا صورة الإيصال.'));
      });

      // Crisp voucher PDF proportioned cleanly (96mm wide thermal-style executive receipt)
      const pageW = 96;
      const margin = 4;
      const contentW = pageW - margin * 2;
      const contentH = (img.height * contentW) / img.width;
      const pageH = Math.max(120, contentH + margin * 2);

      const pdf = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: [pageW, pageH],
        compress: true,
      });

      pdf.setFillColor(255, 255, 255);
      pdf.rect(0, 0, pageW, pageH, 'F');
      pdf.addImage(dataUrl, 'PNG', margin, margin, contentW, contentH, undefined, 'FAST');

      const shortNo = formatShortReceiptNo(receipt.receiptNo || receipt.id);
      const safeRef = shortNo.replace(/[^a-zA-Z0-9_-]/g, '-');
      pdf.save(`qowwa-receipt-${safeRef}.pdf`);
      onToast?.({ type: 'success', message: 'تمام، الإيصال نزل PDF.' });
    } catch (err: any) {
      onToast?.({ type: 'error', message: err?.message ?? 'معرفناش ننزّل الإيصال.' });
    } finally {
      setPdfBusy(false);
    }
  };

  const handlePrint = async () => {
    if (!receipt || printBusy) return;
    setPrintBusy(true);
    try {
      const dataUrl = await renderReceiptPng();
      // Iframe-safe printing without window.open or modifying the main page layout
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;right:-9999px;bottom:-9999px;width:0;height:0;border:0;';
      document.body.appendChild(iframe);

      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc || !iframe.contentWindow) {
        iframe.remove();
        throw new Error('معرفناش نفتح صفحة الطباعة.');
      }

      doc.open();
      doc.write(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>إيصال ${formatShortReceiptNo(receipt.receiptNo)}</title>
  <style>
    @page { size: auto; margin: 8mm; }
    html, body { margin: 0; padding: 0; background: #fff; text-align: center; }
    img { width: 100%; max-width: 380px; height: auto; display: inline-block; }
  </style>
</head>
<body>
  <img src="${dataUrl}" alt="إيصال سداد" />
</body>
</html>`);
      doc.close();

      await new Promise((resolve) => setTimeout(resolve, 250));
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      window.setTimeout(() => iframe.remove(), 1500);
    } catch (err: any) {
      onToast?.({ type: 'error', message: err?.message ?? 'معرفناش نطبع الإيصال.' });
    } finally {
      setPrintBusy(false);
    }
  };

  const amountBig = receipt ? BigInt(receipt.amountCents ?? 0) : 0n;
  const refundedBig = receipt ? BigInt(receipt.refundedCents ?? 0) : 0n;
  const netBig = amountBig > refundedBig ? amountBig - refundedBig : 0n;
  const hasRefund = refundedBig > 0n;

  return (
    <Modal
      open={Boolean(receipt)}
      onClose={onClose}
      title={receipt ? `إيصال سداد: ${formatShortReceiptNo(receipt.receiptNo)}` : 'إيصال سداد'}
    >
      {receipt && (
        <div className="space-y-4">
          {/* Branded Light Voucher Ticket (always crisp print styling) */}
          <div className="flex justify-center bg-[var(--canvas)] rounded-2xl p-3 border border-[var(--border)]">
            <div
              ref={ticketRef}
              dir="rtl"
              style={{
                width: '360px',
                maxWidth: '100%',
                backgroundColor: '#FFFFFF',
                color: '#161810',
                fontFamily: '"Alexandria", system-ui, sans-serif',
                borderRadius: '14px',
                overflow: 'hidden',
                border: '1px solid #DFE3D7',
              }}
            >
              {/* Dark Brand Letterhead */}
              <div
                style={{
                  backgroundColor: '#0A0A0A',
                  color: '#FFFFFF',
                  padding: '16px 20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', whiteSpace: 'nowrap' }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '11px',
                      backgroundColor: 'rgba(211,232,16,0.12)',
                      border: '1px solid rgba(211,232,16,0.35)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {QOWWA_RECEIPT_LOGO}
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '18px', fontWeight: 800, color: '#D3E810', lineHeight: 1.35, letterSpacing: 0 }}>
                        قوّة
                      </span>
                      <span
                        dir="ltr"
                        style={{
                          display: 'inline-block',
                          fontSize: '8.5px',
                          fontWeight: 800,
                          letterSpacing: '0.1em',
                          color: '#0A0A0A',
                          backgroundColor: '#D3E810',
                          padding: '2px 5px',
                          borderRadius: '4px',
                        }}
                      >
                        QOWWA
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.78)', marginTop: '4px' }}>
                      {receipt.gymName?.trim() || 'إدارة الجيم'}
                    </div>
                  </div>
                </div>

                <span
                  style={{
                    display: 'inline-block',
                    whiteSpace: 'nowrap',
                    fontSize: '10px',
                    fontWeight: 700,
                    color: '#0A0A0A',
                    backgroundColor: '#D3E810',
                    padding: '4px 10px',
                    borderRadius: '99px',
                  }}
                >
                  إيصال سداد
                </span>
              </div>

              <div
                style={{
                  height: '4px',
                  background: 'linear-gradient(90deg, #D3E810 0%, #9FB808 50%, #1D5421 100%)',
                }}
              />

              {/* Ticket Body */}
              <div style={{ padding: '18px 20px' }}>
                {/* Receipt # + Date */}
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', marginBottom: '12px' }}>
                  <tbody>
                    <tr>
                      <td style={{ color: '#51594A', paddingBottom: '6px', whiteSpace: 'nowrap' }}>رقم الإيصال</td>
                      <td style={{ textAlign: 'left', fontWeight: 700, paddingBottom: '6px', whiteSpace: 'nowrap' }}>
                        <span dir="ltr" style={{ display: 'inline-block', unicodeBidi: 'isolate' }}>
                          {formatShortReceiptNo(receipt.receiptNo)}
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: '#51594A', paddingBottom: '6px', whiteSpace: 'nowrap' }}>تاريخ الدفع</td>
                      <td style={{ textAlign: 'left', fontWeight: 600, paddingBottom: '6px', whiteSpace: 'nowrap' }}>
                        {formatArabicDateTime(receipt.paidAt)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ color: '#51594A', whiteSpace: 'nowrap' }}>طريقة الدفع</td>
                      <td style={{ textAlign: 'left', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            backgroundColor: '#F2F4ED',
                            border: '1px solid #DFE3D7',
                            padding: '2px 9px',
                            borderRadius: '99px',
                            fontSize: '10.5px',
                            color: '#161810',
                          }}
                        >
                          {receipt.methodLabel}
                        </span>
                      </td>
                    </tr>
                    {receipt.reference && (
                      <tr>
                        <td style={{ color: '#51594A', paddingTop: '6px', whiteSpace: 'nowrap' }}>رقم المرجع</td>
                        <td style={{ textAlign: 'left', fontWeight: 600, paddingTop: '6px', whiteSpace: 'nowrap' }}>
                          <span dir="ltr" style={{ display: 'inline-block', unicodeBidi: 'isolate' }}>
                            {receipt.reference}
                          </span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Dashed divider */}
                <div style={{ borderTop: '1.5px dashed #CFD5C6', margin: '12px 0' }} />

                {/* Member & Plan */}
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', marginBottom: '14px' }}>
                  <tbody>
                    <tr>
                      <td style={{ color: '#51594A', paddingBottom: '6px', whiteSpace: 'nowrap' }}>المشترك</td>
                      <td style={{ textAlign: 'left', fontWeight: 800, color: '#0A0A0A', paddingBottom: '6px' }}>
                        {receipt.memberName}
                      </td>
                    </tr>
                    {receipt.planName && (
                      <tr>
                        <td style={{ color: '#51594A', whiteSpace: 'nowrap' }}>الباقة</td>
                        <td style={{ textAlign: 'left', fontWeight: 600, color: '#161810' }}>
                          {receipt.planName}
                        </td>
                      </tr>
                    )}
                    {receipt.issuedBy && (
                      <tr>
                        <td style={{ color: '#51594A', paddingTop: '6px', whiteSpace: 'nowrap' }}>بواسطة</td>
                        <td style={{ textAlign: 'left', fontWeight: 600, color: '#161810', paddingTop: '6px' }}>
                          {receipt.issuedBy}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                {/* Total Box */}
                <div
                  style={{
                    backgroundColor: hasRefund ? '#FFF8F1' : '#F2F7EE',
                    border: `1px solid ${hasRefund ? '#F3D2B3' : '#CBE1BE'}`,
                    borderRadius: '11px',
                    padding: '12px 14px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#1D5421', whiteSpace: 'nowrap' }}>
                      {hasRefund ? 'المبلغ الأصلي' : 'المبلغ المدفوع'}
                    </span>
                    <span
                      dir="ltr"
                      style={{
                        display: 'inline-block',
                        unicodeBidi: 'isolate',
                        fontSize: hasRefund ? '14px' : '20px',
                        fontWeight: 800,
                        color: hasRefund ? '#161810' : '#1D5421',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {formatPiastresToEgp(amountBig.toString())}
                    </span>
                  </div>

                  {hasRefund && (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          marginTop: '6px',
                          fontSize: '11.5px',
                          color: '#A92324',
                          fontWeight: 700,
                        }}
                      >
                        <span style={{ whiteSpace: 'nowrap' }}>المبلغ المسترد</span>
                        <span dir="ltr" style={{ display: 'inline-block', unicodeBidi: 'isolate', fontVariantNumeric: 'tabular-nums' }}>
                          - {formatPiastresToEgp(refundedBig.toString())}
                        </span>
                      </div>
                      <div
                        style={{
                          borderTop: '1px dashed #D8C4AF',
                          marginTop: '8px',
                          paddingTop: '8px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <span style={{ fontSize: '12px', fontWeight: 800, color: '#0A0A0A', whiteSpace: 'nowrap' }}>
                          صافي المدفوع
                        </span>
                        <span
                          dir="ltr"
                          style={{
                            display: 'inline-block',
                            unicodeBidi: 'isolate',
                            fontSize: '18px',
                            fontWeight: 800,
                            color: '#1D5421',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {formatPiastresToEgp(netBig.toString())}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {receipt.note && (
                  <p style={{ margin: '10px 0 0', fontSize: '11px', color: '#51594A', lineHeight: 1.5 }}>
                    <strong style={{ color: '#161810' }}>ملاحظة:</strong> {receipt.note}
                  </p>
                )}

                {/* Dashed footer */}
                <div style={{ borderTop: '1.5px dashed #CFD5C6', margin: '14px 0 10px' }} />
                <div style={{ textAlign: 'center', fontSize: '10.5px', color: '#51594A', lineHeight: 1.6 }}>
                  <div style={{ fontWeight: 700, color: '#0A0A0A' }}>شكرًا إنك بتتمرّن معانا في {receipt.gymName?.trim() || 'الجيم'}</div>
                  {(receipt.gymPhone || receipt.gymAddress) && (
                    <div style={{ marginTop: '2px' }}>
                      {receipt.gymPhone && (
                        <span dir="ltr" style={{ display: 'inline-block', unicodeBidi: 'isolate' }}>
                          {receipt.gymPhone}
                        </span>
                      )}
                      {receipt.gymPhone && receipt.gymAddress ? ' · ' : ''}
                      {receipt.gymAddress ?? ''}
                    </div>
                  )}
                  <div style={{ marginTop: '3px', fontSize: '9.5px', opacity: 0.78 }}>
                    إيصال إلكتروني من نظام قوّة لإدارة الجيم
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={onClose} className={secondaryBtnClass}>
              اقفل
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={printBusy || pdfBusy}
              className="min-h-[42px] px-4 rounded-xl bg-[var(--ink)] text-white dark:bg-[var(--brand)] dark:text-[var(--on-brand)] text-xs font-bold inline-flex items-center gap-2 hover:opacity-90 active:scale-95 transition disabled:opacity-50"
            >
              {printBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
              <span>اطبع الإيصال</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={pdfBusy || printBusy}
              className="min-h-[42px] px-4 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2C1414] dark:border-[#EF4444]/40 dark:text-[#FCA5A5] text-xs font-bold inline-flex items-center gap-2 active:scale-95 transition disabled:opacity-50"
              title="نزّل الإيصال PDF"
            >
              {pdfBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span className="px-1.5 py-0.5 rounded bg-[#DC2626] text-white text-[9px] font-black leading-none">
                  PDF
                </span>
              )}
              <span>نزّل</span>
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
