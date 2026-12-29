import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Normalizes Egyptian local phone numbers (e.g. 01012345678) and supported international numbers to E.164.
 */
export function normalizePhoneE164(input: string | null | undefined): string | null {
  if (!input) return null;
  const cleaned = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\-()]/g, '');
  if (!cleaned) return null;

  const parsed = parsePhoneNumberFromString(cleaned, 'EG');
  if (parsed && parsed.isValid()) {
    return parsed.number;
  }
  // Reject malformed phone strings
  throw new Error('رقم الهاتف غير صالح. مثال: 01012345678 أو +201012345678');
}

export function buildWhatsAppLink(phoneE164: string | null | undefined, message: string): string | null {
  if (!phoneE164) return null;
  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
