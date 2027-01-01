// Small independent helper used by UI tests to cross-check money math.
import type { Payment } from '../src/types';

export function paymentTotalPesewas(payments: Payment[]): number {
  return payments.reduce((sum, p) => sum + p.amount, 0);
}
