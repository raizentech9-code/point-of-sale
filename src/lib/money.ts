// Money helpers. Every amount is an integer number of pesewas (1 GHS = 100 pesewas).

/** Integer division with round-half-up for non-negative numerators and positive denominators. */
export function roundDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new Error('denominator must be positive');
  if (numerator >= 0) return Math.floor((numerator + Math.floor(denominator / 2)) / denominator);
  return -Math.floor((-numerator + Math.floor(denominator / 2)) / denominator);
}

/** Percent of an amount. `percent` may have up to 2 decimals (e.g. 12.5). Result rounded half-up to pesewas. */
export function percentOf(amount: number, percent: number): number {
  if (percent <= 0 || amount <= 0) return 0;
  const pctHundredths = Math.round(percent * 100);
  return roundDiv(amount * pctHundredths, 10000);
}

/** Basis points of an amount (10000 bp = 100%). Rounded half-up to the pesewa. */
export function basisPointsOf(amount: number, bp: number): number {
  if (bp <= 0 || amount <= 0) return 0;
  return roundDiv(amount * bp, 10000);
}

/** Parse a user typed amount like "12", "12.5", "1,250.75" into pesewas. Returns null when invalid. */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[₵,\s]/g, '').trim();
  if (!/^-?\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const negative = cleaned.startsWith('-');
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const pesewas = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(pesewas)) return null;
  return negative ? -pesewas : pesewas;
}

/** Format pesewas for display, e.g. 125050 -> "₵1,250.50". */
export function formatMoney(pesewas: number, symbol = '₵'): string {
  const sign = pesewas < 0 ? '-' : '';
  const abs = Math.abs(Math.round(pesewas));
  const whole = Math.floor(abs / 100).toLocaleString('en-US');
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${symbol}${whole}.${frac}`;
}

/** Plain decimal string without symbol or separators, e.g. 125050 -> "1250.50". Used for exports. */
export function toMajorString(pesewas: number): string {
  const sign = pesewas < 0 ? '-' : '';
  const abs = Math.abs(Math.round(pesewas));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Sum a list of integer amounts. */
export function sum(values: number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}

export const QUICK_CASH = [500, 1000, 2000, 5000, 10000, 20000, 50000];

/**
 * Suggest the smallest set of cedi notes that covers a due amount.
 * Used for the "exact / next note" quick cash buttons.
 */
export function quickTenderOptions(due: number): number[] {
  const options = new Set<number>();
  if (due <= 0) return [];
  options.add(due);
  const notes = [1000, 2000, 5000, 10000, 20000, 50000, 100000];
  for (const note of notes) {
    const rounded = Math.ceil(due / note) * note;
    if (rounded >= due) options.add(rounded);
  }
  return Array.from(options).sort((a, b) => a - b).slice(0, 6);
}
