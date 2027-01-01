import type { PaystackSettings } from '../types';

export interface PaystackChargeInput {
  email: string;
  phone?: string;
  /** Amount in pesewas. */
  amount: number;
  reference: string;
}

export interface PaystackChargeResult {
  status: 'confirmed' | 'pending' | 'unavailable' | 'failed';
  reference: string;
  message: string;
}

interface PaystackWindow extends Window {
  PaystackPop?: {
    setup(opts: Record<string, unknown>): { openIframe(): void };
  };
}

const PAYSTACK_SCRIPT = 'https://js.paystack.co/v1/inline.js';

function loadPaystackScript(): Promise<boolean> {
  return new Promise((resolve) => {
    const w = window as PaystackWindow;
    if (w.PaystackPop) {
      resolve(true);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${PAYSTACK_SCRIPT}"]`);
    const finish = () => resolve(Boolean((window as PaystackWindow).PaystackPop));
    if (existing) {
      existing.addEventListener('load', finish);
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = PAYSTACK_SCRIPT;
    script.async = true;
    script.onload = finish;
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

export function paystackConfigError(paystack: PaystackSettings | undefined | null): string | null {
  if (!paystack || paystack.mode === 'manual') return null;
  if (!paystack.publicKey || !paystack.publicKey.trim()) {
    return `Paystack is in ${paystack.mode} mode but no public key is saved. Add a key in Settings or switch to Manual.`;
  }
  if (!paystack.publicKey.trim().startsWith('pk_')) {
    return 'Paystack public key must start with pk_ (test or live).';
  }
  if (paystack.mode === 'live' && !paystack.publicKey.trim().startsWith('pk_live_')) {
    return 'Live mode needs a live public key (pk_live_...).';
  }
  return null;
}

/** Adapter that never throws: every failure is returned as a status the UI can show. */
export async function chargeWithPaystack(
  paystack: PaystackSettings | undefined | null,
  input: PaystackChargeInput
): Promise<PaystackChargeResult> {
  const cfg = paystack ?? { mode: 'manual', publicKey: '' };
  try {
    if (cfg.mode === 'manual') {
      return {
        status: 'pending',
        reference: input.reference,
        message: 'Manual mode: confirm the transfer on your POS/bank app, then mark it confirmed.',
      };
    }
    const error = paystackConfigError(cfg);
    if (error) return { status: 'unavailable', reference: input.reference, message: error };
    if (typeof window === 'undefined') {
      return { status: 'unavailable', reference: input.reference, message: 'Paystack is only available in a browser.' };
    }
    const loaded = await loadPaystackScript();
    const Pop = (window as PaystackWindow).PaystackPop;
    if (!loaded || !Pop) {
      return { status: 'pending', reference: input.reference, message: 'Paystack could not load (offline?). Payment is saved as pending.' };
    }
    return await new Promise<PaystackChargeResult>((resolve) => {
      try {
        const handler = Pop.setup({
          key: cfg.publicKey.trim(),
          email: input.email,
          amount: input.amount,
          currency: 'GHS',
          ref: input.reference,
          metadata: { phone: input.phone || '' },
          callback: (response: { reference?: string }) => {
            resolve({
              status: 'confirmed',
              reference: response?.reference || input.reference,
              message: 'Paystack payment confirmed.',
            });
          },
          onClose: () => {
            resolve({ status: 'pending', reference: input.reference, message: 'Paystack window closed before payment. Saved as pending.' });
          },
        });
        handler.openIframe();
      } catch (err) {
        resolve({
          status: 'pending',
          reference: input.reference,
          message: `Paystack error: ${err instanceof Error ? err.message : 'unknown'}. Saved as pending.`,
        });
      }
    });
  } catch (err) {
    return {
      status: 'pending',
      reference: input.reference,
      message: `Paystack error: ${err instanceof Error ? err.message : 'unknown'}. Saved as pending.`,
    };
  }
}

/** Test-mode helper: simulate a confirmed charge without touching the network. */
export function paystackTestReference(): string {
  return `TEST-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 9000 + 1000)}`;
}
