/**
 * Formats legacy long receipt numbers (e.g. RCP-20261225-A3F9C1)
 * into a concise, readable code (e.g. R-A3F9C1) without changing DB uniqueness.
 */
export function formatShortReceiptNo(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '—';

  const legacy = /^RCP-\d{8}-([A-Za-z0-9]{4,8})$/i.exec(s);
  if (legacy) return `R-${legacy[1].toUpperCase()}`;

  if (s.length <= 10) return s;

  const parts = s.split('-').filter(Boolean);
  const tail = parts[parts.length - 1] ?? s;
  const compact = tail.length >= 4 && tail.length <= 8 ? tail : s.slice(-6);
  return `R-${compact.toUpperCase()}`;
}
