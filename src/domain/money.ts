// Exact integer Egyptian piastres (bigint) arithmetic. Never use floating-point math.

export type DiscountKind = 'fixed' | 'percent';

/**
 * Parses a decimal EGP string (e.g. "500", "500.5", "500.25") into exact integer piastres (bigint).
 * Rejects negative values and more than 2 decimal places.
 */
export function parseEgpToPiastres(input: string | number): bigint {
  const raw = String(input).trim().replace(/,/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error('أدخل مبلغًا صحيحًا بالجنيه (بحد أقصى قرشين عشريين).');
  }
  const [poundsStr, piastresStr = ''] = raw.split('.');
  const pounds = BigInt(poundsStr);
  const piastres = BigInt(piastresStr.padEnd(2, '0'));
  return pounds * 100n + piastres;
}

export function formatPiastresToEgp(cents: bigint | string | number, includeCurrency = true): string {
  const value = typeof cents === 'bigint' ? cents : BigInt(String(cents));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const pounds = abs / 100n;
  const piastres = abs % 100n;
  const formattedInt = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(pounds);
  const amount = piastres === 0n ? formattedInt : `${formattedInt}.${String(piastres).padStart(2, '0')}`;
  const signed = negative ? `-${amount}` : amount;
  return includeCurrency ? `${signed} ج.م` : signed;
}

export function piastresToDecimalString(cents: bigint | string): string {
  const value = typeof cents === 'bigint' ? cents : BigInt(cents);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const pounds = abs / 100n;
  const piastres = abs % 100n;
  return `${negative ? '-' : ''}${pounds}.${String(piastres).padStart(2, '0')}`;
}

/**
 * Computes discount in piastres with deterministic half-up rounding for basis points (10000 bps = 100%).
 * Capped strictly at grossCents.
 */
export function computeDiscountCents(grossCents: bigint, kind: DiscountKind, value: bigint): bigint {
  if (grossCents <= 0n || value <= 0n) return 0n;
  let applied = 0n;
  if (kind === 'fixed') {
    applied = value;
  } else {
    // Half-up rounding: floor((gross * bps + 5000) / 10000)
    const clampedBps = value > 10000n ? 10000n : value;
    applied = (grossCents * clampedBps + 5000n) / 10000n;
  }
  return applied > grossCents ? grossCents : applied;
}

export function computeOutstanding(netBilledCents: bigint, netCollectedCents: bigint): bigint {
  const diff = netBilledCents - netCollectedCents;
  return diff > 0n ? diff : 0n;
}
