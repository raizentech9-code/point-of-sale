import { useCallback, useEffect, useState } from 'react';
import { Delete, Moon, ShieldCheck, Sun, WifiOff, Zap } from 'lucide-react';
import { useApp } from '../state/AppContext';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

export function LoginScreen() {
  const { login, settings, toggleTheme, toast } = useApp();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);

  const submit = useCallback(
    async (value: string) => {
      if (busy) return;
      setBusy(true);
      const res = await login(value);
      if (!res.ok) {
        setError(res.error ?? 'Login failed');
        setShake((s) => s + 1);
        setPin('');
        setBusy(false);
        return;
      }
      setError(null);
      setPin('');
      setBusy(false);
      toast(`Welcome, ${res.user!.name}`, 'success');
    },
    [busy, login, toast]
  );

  const press = useCallback(
    (key: string) => {
      setError(null);
      if (key === 'clear') {
        setPin('');
        return;
      }
      if (key === 'back') {
        setPin((p) => p.slice(0, -1));
        return;
      }
      setPin((p) => {
        if (p.length >= 4) return p;
        const next = p + key;
        if (next.length === 4) {
          setTimeout(() => void submit(next), 60);
        }
        return next;
      });
    },
    [submit]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Escape') press('clear');
      else if (e.key === 'Enter' && pin.length === 4) void submit(pin);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, pin, submit]);

  return (
    <div className="relative flex min-h-full flex-col items-center justify-center overflow-hidden px-4 py-8">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[42rem] -translate-x-1/2 rounded-full bg-brand/20 blur-3xl" />
      <button
        type="button"
        onClick={() => void toggleTheme()}
        className="btn btn-ghost btn-icon absolute right-4 top-4"
        aria-label="Toggle light and dark theme"
      >
        {settings.theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
      </button>

      <div className="relative grid w-full max-w-4xl items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
        <div className="hidden flex-col gap-5 lg:flex">
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-xs font-bold uppercase tracking-widest text-brand">
            <span className="h-2 w-2 rounded-full bg-brand" /> Offline-first POS
          </div>
          <h1 className="text-5xl font-black leading-[1.05] tracking-tight text-ink">
            Point of <span className="text-brand">Sale</span>
          </h1>
          <p className="max-w-md text-base leading-relaxed text-muted">
            A fast till for bars, lounges and shops. Works without internet. Every sale is saved on this device the moment you charge.
          </p>
          <ul className="flex flex-col gap-3 text-sm text-ink/90">
            <li className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><Zap size={18} /></span>
              Charge in seconds with PIN login, tabs and split payments
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><WifiOff size={18} /></span>
              Offline-first: IndexedDB storage, receipts and Z-reports on device
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><ShieldCheck size={18} /></span>
              Roles for owner, manager and cashier with a full audit trail
            </li>
          </ul>
        </div>

        <div className="card mx-auto w-full max-w-sm p-6 shadow-2xl">
          <div className="mb-5 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-2xl font-black text-brand-ink shadow-glow">₵</div>
            <div className="text-xl font-extrabold text-ink">{settings.businessName}</div>
            <div className="mt-1 text-sm text-muted">Enter your 4-digit PIN</div>
          </div>

          <div key={shake} className={`mb-4 flex justify-center gap-3 ${error ? 'animate-shake' : ''}`} aria-label="PIN entry">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                data-testid={`pin-dot-${i}`}
                data-filled={i < pin.length ? 'true' : 'false'}
                className={`flex h-12 w-11 items-center justify-center rounded-xl border text-2xl font-black transition ${
                  i < pin.length ? 'border-brand bg-brand/15 text-brand' : 'border-line bg-bg text-transparent'
                }`}
              >
                •
              </div>
            ))}
          </div>

          <div className="mb-3 min-h-[20px] text-center text-sm font-medium text-bad" role="alert" aria-live="assertive">
            {error}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {KEYS.map((k) => {
              if (k === 'clear')
                return (
                  <button key={k} type="button" className="pinpad-key text-xs font-bold uppercase tracking-wider text-muted" onClick={() => press('clear')} aria-label="Clear PIN">
                    Clear
                  </button>
                );
              if (k === 'back')
                return (
                  <button key={k} type="button" className="pinpad-key text-muted" onClick={() => press('back')} aria-label="Delete last digit">
                    <Delete size={24} />
                  </button>
                );
              return (
                <button key={k} type="button" className="pinpad-key" onClick={() => press(k)} aria-label={`Digit ${k}`}>
                  {k}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-muted">
            <ShieldCheck size={13} /> PINs are stored hashed on this device only.
          </div>
        </div>
      </div>
    </div>
  );
}
