import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Normalizes a phone number to E.164. Egyptian local formats
 * ("010 1234 5678", "01012345678", "+20 10 1234 5678", "0020...") are accepted.
 * Returns null when the number is not a valid mobile/fixed number.
 */
export function normalizePhone(input: string, defaultCountry: 'EG' = 'EG'): string | null {
  if (typeof input !== 'string') return null;
  let raw = input.trim().replace(/[\s\-().]/g, '');
  // Arabic-Indic and Eastern Arabic digits -> ASCII
  raw = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
           .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  if (raw.startsWith('00')) raw = `+${raw.slice(2)}`;
  if (!/^\+?[0-9]{6,16}$/.test(raw)) return null;
  const parsed = parsePhoneNumberFromString(raw, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}
