import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";

const digitMap = (text: string) =>
  text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** بيرجع الرقم بصيغة ميتا (أرقام دولية من غير +)، أو null لو الرقم غلط */
export function normalizePhone(input: string, country: string): string | null {
  let text = digitMap(input).replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
  if (text.startsWith("00")) text = `+${text.slice(2)}`;
  const local = parsePhoneNumberFromString(text, country as CountryCode);
  if (local?.isValid()) return local.number.slice(1);
  // رقم دولي مكتوب من غير +
  const digits = text.replace(/\D/g, "");
  const international = parsePhoneNumberFromString(`+${digits}`);
  return international?.isValid() ? international.number.slice(1) : null;
}

export function formatPhone(phone: string) {
  return parsePhoneNumberFromString(`+${phone}`)?.formatInternational() ?? `+${phone}`;
}
