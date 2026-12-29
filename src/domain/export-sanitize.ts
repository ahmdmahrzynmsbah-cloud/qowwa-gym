// CSV formula injection neutralization with UTF-8 BOM support for Excel.

export function sanitizeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  // Neutralize leading whitespace/control chars followed by formula trigger (=, +, -, @, \t, \r)
  const needsEscape = /^[\s\u0000-\u001F]*[=+\-@\t\r]/.test(str);
  const safe = needsEscape ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvWithBom(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}
