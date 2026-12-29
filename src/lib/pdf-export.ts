import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { formatArabicDate, formatArabicDateTime, getCairoToday } from '../domain/cairo.ts';

export interface PdfExportMeta {
  title?: string;
  subtitle?: string;
  gymName?: string;
  categoryLabel?: string;
  periodLabel?: string;
  preparedBy?: string;
}

const QOWWA_LOGO_SVG = `
<svg width="34" height="34" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect x="3" y="10" width="5" height="16" rx="2" fill="#D3E810"/>
  <rect x="9" y="13" width="3.5" height="10" rx="1.2" fill="#D3E810" fill-opacity="0.88"/>
  <rect x="12.5" y="16" width="11" height="4" rx="1" fill="#D3E810"/>
  <rect x="23.5" y="13" width="3.5" height="10" rx="1.2" fill="#D3E810" fill-opacity="0.88"/>
  <rect x="28" y="10" width="5" height="16" rx="2" fill="#D3E810"/>
</svg>`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeDocRef(): string {
  const today = getCairoToday().replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `QW-${today}-${rand}`;
}

function stripIgnoredNodes(root: HTMLElement): void {
  const ignored = root.querySelectorAll('[data-pdf-ignore="true"]');
  ignored.forEach((el) => el.remove());

  // Expand horizontally-scrolling tables so no columns get clipped in PDF
  const scrollers = root.querySelectorAll('.overflow-x-auto');
  scrollers.forEach((el) => {
    const htmlEl = el as HTMLElement;
    htmlEl.style.overflow = 'visible';
    htmlEl.style.maxWidth = 'none';
  });

  // Ensure tables fill the full A4 width cleanly without awkward wrapped headers or badges
  const tables = root.querySelectorAll('table');
  tables.forEach((t) => {
    (t as HTMLElement).style.minWidth = '100%';
    (t as HTMLElement).style.width = '100%';
    (t as HTMLElement).style.borderCollapse = 'collapse';
  });

  root.querySelectorAll('th').forEach((th) => {
    (th as HTMLElement).style.whiteSpace = 'nowrap';
  });

  root.querySelectorAll('span.rounded-full, bdi').forEach((el) => {
    const htmlEl = el as HTMLElement;
    if ((htmlEl.textContent?.trim().length ?? 0) <= 32) {
      htmlEl.style.whiteSpace = 'nowrap';
    }
  });

  // Neutralize dark-mode utility classes inside the cloned light executive report
  root.querySelectorAll('*').forEach((node) => {
    if (node instanceof HTMLElement && typeof node.className === 'string') {
      const cleaned = node.className
        .split(/\s+/)
        .filter((cls) => !cls.startsWith('dark:'))
        .join(' ');
      if (cleaned !== node.className) {
        node.className = cleaned;
      }
    }
  });
}

async function renderFooterStrip(
  gymName: string,
  docRef: string,
  pageNo: number,
  totalPages: number,
  issueDateStr: string,
): Promise<string> {
  const footer = document.createElement('div');
  footer.setAttribute('dir', 'rtl');
  footer.style.cssText = [
    'position: fixed',
    'left: -12000px',
    'top: 0',
    'width: 1120px',
    'font-family: "Alexandria", system-ui, sans-serif',
    'background: #FFFFFF',
    'padding: 10px 32px 12px',
    'border-top: 2px solid #E2E5DC',
    'display: flex',
    'align-items: center',
    'justify-content: space-between',
    'flex-wrap: nowrap',
    'gap: 16px',
    'color: #51594A',
    'font-size: 11px',
    'box-sizing: border-box',
  ].join(';');

  footer.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;white-space:nowrap;flex-shrink:0;">
      <span style="display:inline-block;width:8px;height:8px;border-radius:99px;background:#D3E810;border:1px solid #0A0A0A;flex-shrink:0;"></span>
      <strong style="color:#0A0A0A;white-space:nowrap;">قوّة (QOWWA)</strong>
      <span>·</span>
      <span style="white-space:nowrap;">${escapeHtml(gymName)}</span>
      <span>·</span>
      <span dir="ltr" style="display:inline-block;unicode-bidi:isolate;font-variant-numeric:tabular-nums;white-space:nowrap;">#${escapeHtml(docRef)}</span>
    </div>
    <div style="display:flex;align-items:center;gap:14px;font-variant-numeric:tabular-nums;white-space:nowrap;flex-shrink:0;">
      <span style="white-space:nowrap;">${escapeHtml(issueDateStr)}</span>
      <span style="display:inline-block;white-space:nowrap;background:#F2F4ED;color:#0A0A0A;font-weight:700;padding:4px 12px;border-radius:99px;border:1px solid #E2E5DC;">
        صفحة ${pageNo} من ${totalPages}
      </span>
    </div>
  `;

  document.body.appendChild(footer);
  try {
    return await toPng(footer, {
      cacheBust: true,
      pixelRatio: 2,
      backgroundColor: '#FFFFFF',
    });
  } finally {
    footer.remove();
  }
}

export async function exportElementToPdf(
  element: HTMLElement,
  fileName: string,
  meta: PdfExportMeta = {},
): Promise<void> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const todayCairo = getCairoToday();
  const issueDateStr = formatArabicDate(todayCairo);
  const issueTimeStr = formatArabicDateTime(new Date());
  const docRef = makeDocRef();
  const gymName = meta.gymName?.trim() || 'إدارة الجيم';
  const reportTitle = meta.title?.trim() || 'تقرير رسمي من نظام قوّة';
  const categoryLabel = meta.categoryLabel?.trim() || 'تقرير إداري رسمي';
  const periodLabel = meta.periodLabel?.trim() || issueDateStr;
  const preparedBy = meta.preparedBy?.trim() || 'إدارة الجيم';
  const subtitle = meta.subtitle?.trim() || '';

  // Build crisp executive off-screen print wrapper (always light corporate theme)
  const wrapper = document.createElement('div');
  wrapper.setAttribute('dir', 'rtl');
  wrapper.setAttribute('data-theme', 'light');
  wrapper.style.cssText = [
    'position: fixed',
    'left: -12000px',
    'top: 0',
    'width: 1120px',
    'background: #FFFFFF',
    'color: #161810',
    'font-family: "Alexandria", system-ui, -apple-system, sans-serif',
    'box-sizing: border-box',
    'overflow: hidden',
    '--brand: #D3E810',
    '--ink: #0A0A0A',
    '--canvas: #F5F7F0',
    '--paper: #FFFFFF',
    '--warm: #F6F6ED',
    '--lime-soft: #E8EEA8',
    '--border: #DFE3D7',
    '--row-hover: #EDF3E6',
    '--revenue-card: #FFFFFF',
    '--chart-line: #585C2D',
    '--chart-bar: #1D5421',
    '--text: #161810',
    '--muted: #51594A',
    '--danger: #A92324',
    '--focus: #48540B',
    '--on-brand: #101208',
  ].join(';');

  // Executive dark/lime letterhead banner (table layout for doc meta prevents any Arabic wrap/bidi drift)
  const letterhead = document.createElement('div');
  letterhead.innerHTML = `
    <div style="background:#0A0A0A;color:#FFFFFF;padding:24px 32px;display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:28px;">
      <div style="display:flex;align-items:center;gap:14px;flex-shrink:0;white-space:nowrap;">
        <div style="width:52px;height:52px;border-radius:14px;background:rgba(211,232,16,0.12);border:1px solid rgba(211,232,16,0.35);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
          ${QOWWA_LOGO_SVG}
        </div>
        <div style="white-space:nowrap;">
          <div style="display:flex;align-items:center;gap:8px;white-space:nowrap;">
            <span style="font-size:24px;font-weight:800;color:#D3E810;letter-spacing:0;line-height:1.35;white-space:nowrap;">قوّة</span>
            <span dir="ltr" style="display:inline-block;unicode-bidi:isolate;font-size:10px;font-weight:700;letter-spacing:0.12em;color:#0A0A0A;background:#D3E810;padding:3px 8px;border-radius:6px;white-space:nowrap;line-height:1.3;">QOWWA</span>
          </div>
          <div style="font-size:12px;color:rgba(255,255,255,0.74);margin-top:6px;white-space:nowrap;">
            نظام إدارة الجيم والمشتركين
          </div>
        </div>
      </div>

      <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:12px 18px;flex-shrink:0;">
        <table style="border-collapse:collapse;width:auto;min-width:290px;">
          <tbody>
            <tr>
              <td style="font-size:11px;color:rgba(255,255,255,0.68);padding:2px 0 4px 20px;white-space:nowrap;text-align:right;">رقم المستند:</td>
              <td style="font-size:11.5px;padding:2px 0 4px 0;white-space:nowrap;text-align:left;">
                <strong dir="ltr" style="display:inline-block;unicode-bidi:isolate;color:#D3E810;font-variant-numeric:tabular-nums;white-space:nowrap;">#${escapeHtml(docRef)}</strong>
              </td>
            </tr>
            <tr>
              <td style="font-size:11px;color:rgba(255,255,255,0.68);padding:2px 0 4px 20px;white-space:nowrap;text-align:right;">تاريخ الإصدار:</td>
              <td style="font-size:11.5px;padding:2px 0 4px 0;white-space:nowrap;text-align:left;">
                <strong style="color:#FFFFFF;font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtml(issueTimeStr)}</strong>
              </td>
            </tr>
            <tr>
              <td style="font-size:11px;color:rgba(255,255,255,0.68);padding:2px 0 0 20px;white-space:nowrap;text-align:right;">أُعدّ بواسطة:</td>
              <td style="font-size:11.5px;padding:2px 0 0 0;white-space:nowrap;text-align:left;">
                <strong style="color:#FFFFFF;white-space:nowrap;">${escapeHtml(preparedBy)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <div style="height:5px;background:linear-gradient(90deg, #D3E810 0%, #9FB808 50%, #1D5421 100%);"></div>

    <div style="background:#F7F8F3;border-bottom:1px solid #DFE3D7;padding:22px 32px;display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:24px;">
      <div style="flex:1 1 auto;min-width:0;text-align:right;">
        <div style="margin-bottom:8px;">
          <span style="display:inline-block;width:max-content;background:#E5F2DC;color:#1D5421;border:1px solid #C7DFB8;font-size:11px;font-weight:700;padding:4px 12px;border-radius:99px;white-space:nowrap;line-height:1.4;">
            ${escapeHtml(categoryLabel)}
          </span>
        </div>
        <h1 style="margin:0;font-size:24px;font-weight:800;color:#0A0A0A;line-height:1.42;letter-spacing:0;">
          ${escapeHtml(reportTitle)}
        </h1>
        ${
          subtitle
            ? `<p style="margin:6px 0 0;font-size:12.5px;color:#51594A;line-height:1.6;">${escapeHtml(subtitle)}</p>`
            : ''
        }
      </div>

      <div style="display:flex;align-items:stretch;gap:10px;flex-shrink:0;flex-wrap:nowrap;">
        <div style="background:#FFFFFF;border:1px solid #DFE3D7;border-radius:10px;padding:10px 16px;min-width:140px;white-space:nowrap;text-align:right;">
          <div style="font-size:10.5px;color:#51594A;white-space:nowrap;">اسم الجيم</div>
          <div style="font-size:13px;font-weight:700;color:#0A0A0A;margin-top:3px;white-space:nowrap;">${escapeHtml(gymName)}</div>
        </div>
        <div style="background:#FFFFFF;border:1px solid #DFE3D7;border-radius:10px;padding:10px 16px;min-width:140px;white-space:nowrap;text-align:right;">
          <div style="font-size:10.5px;color:#51594A;white-space:nowrap;">النطاق / التاريخ</div>
          <div style="font-size:13px;font-weight:700;color:#1D5421;margin-top:3px;font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtml(periodLabel)}</div>
        </div>
      </div>
    </div>
  `;

  const bodySlot = document.createElement('div');
  bodySlot.style.cssText = 'padding: 24px 32px 28px; background: #FFFFFF;';

  const clone = element.cloneNode(true) as HTMLElement;
  clone.classList.remove('animate-fade-in');
  stripIgnoredNodes(clone);
  bodySlot.appendChild(clone);

  wrapper.appendChild(letterhead);
  wrapper.appendChild(bodySlot);
  document.body.appendChild(wrapper);

  let dataUrl = '';
  try {
    // Allow layout & SVGs one frame to settle
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    dataUrl = await toPng(wrapper, {
      cacheBust: true,
      pixelRatio: 2,
      backgroundColor: '#FFFFFF',
    });
  } finally {
    wrapper.remove();
  }

  const img = new Image();
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('تعذر تجهيز ملف PDF.'));
  });

  const pdf = new jsPDF({
    orientation: 'p',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth(); // 210
  const pageHeight = pdf.internal.pageSize.getHeight(); // 297
  const marginX = 6;
  const marginTop = 6;
  const footerHeightMm = 11;
  const contentWidthMm = pageWidth - marginX * 2;
  const contentHeightMm = pageHeight - marginTop - footerHeightMm - 3;

  const pxPerMm = img.width / contentWidthMm;
  const sliceHeightPx = Math.floor(contentHeightMm * pxPerMm);
  const totalPages = Math.max(1, Math.ceil(img.height / sliceHeightPx));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('تعذر إنشاء صفحات ملف PDF.');

  for (let i = 0; i < totalPages; i++) {
    if (i > 0) pdf.addPage();
    pdf.setFillColor(255, 255, 255);
    pdf.rect(0, 0, pageWidth, pageHeight, 'F');

    const sy = i * sliceHeightPx;
    const sh = Math.min(sliceHeightPx, img.height - sy);
    canvas.width = img.width;
    canvas.height = sh;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, sy, img.width, sh, 0, 0, img.width, sh);

    const sliceDataUrl = canvas.toDataURL('image/png');
    const sliceHeightMm = (sh * contentWidthMm) / img.width;
    pdf.addImage(sliceDataUrl, 'PNG', marginX, marginTop, contentWidthMm, sliceHeightMm, undefined, 'FAST');

    // Subtle crisp top accent bar on continuation pages
    if (i > 0) {
      pdf.setFillColor(10, 10, 10);
      pdf.rect(0, 0, pageWidth, 2, 'F');
      pdf.setFillColor(211, 232, 16);
      pdf.rect(0, 2, pageWidth, 0.8, 'F');
    }

    // Crisp Arabic RTL footer on every single page
    const footerDataUrl = await renderFooterStrip(gymName, docRef, i + 1, totalPages, issueDateStr);
    pdf.addImage(
      footerDataUrl,
      'PNG',
      marginX,
      pageHeight - footerHeightMm,
      contentWidthMm,
      footerHeightMm - 1.5,
      undefined,
      'FAST',
    );
  }

  const safeName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  pdf.save(safeName);
}
