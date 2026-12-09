/** Return the canonical E.164 form used for Kenyan patient phone accounts. */
export function normalizeKenyanPhoneNumber(input: string): string {
  const digits = input.replace(/\D/g, "");
  let canonical = digits;
  if (digits.length === 10 && digits.startsWith("0")) canonical = `254${digits.slice(1)}`;
  else if (digits.length === 9 && /^[17]/.test(digits)) canonical = `254${digits}`;

  if (!/^254[17]\d{8}$/.test(canonical)) {
    throw new Error("Enter a valid Kenyan mobile number, for example +254 7XX XXX XXX.");
  }
  return `+${canonical}`;
}

export function isEmailIdentifier(input: string): boolean {
  return input.trim().includes("@");
}
