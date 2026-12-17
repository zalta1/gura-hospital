/** 1 GR = 50 KSh. Amounts are whole shillings. */
export const SHILLINGS_PER_CREDIT = 50;

export function creditsForShillings(amountKsh: number): number {
  return amountKsh / SHILLINGS_PER_CREDIT;
}

export function formatKenyanShillings(amountKsh: number): string {
  return `KSh ${Math.round(amountKsh).toLocaleString("en-KE")}`;
}

export function formatGuraCredits(amountKsh: number): string {
  const credits = creditsForShillings(amountKsh);
  const label = Number.isInteger(credits) ? String(credits) : credits.toFixed(2);
  return `${label} GR`;
}

export function formatKenyanPrice(amountKsh: number): string {
  return `${formatKenyanShillings(amountKsh)} · ${formatGuraCredits(amountKsh)}`;
}
