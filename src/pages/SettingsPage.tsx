import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Database, Download, KeyRound, RotateCcw, Save, Store, Upload, UserCog } from 'lucide-react';
import type { User } from '../types';
import { useApp } from '../state/AppContext';
import {
  authenticate,
  listUsers,
  setUserActive,
  updateUserPin,
  updateUserName,
  type Actor,
} from '../db/repo';
import { backupToJson, exportBackup, factoryReset, restoreBackup } from '../db/backup';
import { backupFilename } from '../lib/exports';
import { downloadText } from '../lib/csv';
import { formatDateTime } from '../lib/dates';
import { ROLE_LABEL } from '../lib/permissions';
import { isValidPin } from '../lib/hash';
import { ConfirmDialog, ErrorBanner, Modal, Segmented } from '../components/ui';

export function SettingsPage() {
  const { settings, user, revision, refresh, saveSettingsPatch, toast } = useApp();
  const actor: Actor | null = user ? { id: user.id, name: user.name, role: user.role } : null;

  const [businessName, setBusinessName] = useState(settings.businessName);
  const [phone, setPhone] = useState(settings.phone);
  const [address, setAddress] = useState(settings.address);
  const [currencySymbol, setCurrencySymbol] = useState(settings.currencySymbol);
  const [taxPct, setTaxPct] = useState((settings.taxRateBp / 100).toString());
  const [footer, setFooter] = useState(settings.footer);
  const [logoDataUrl, setLogoDataUrl] = useState(settings.logoDataUrl);
  const [receiptWidth, setReceiptWidth] = useState<58 | 80>(settings.receiptWidth);
  const [lowStockDefault, setLowStockDefault] = useState(String(settings.lowStockDefault));
  const [paystackMode, setPaystackMode] = useState(settings.paystack.mode);
  const [paystackKey, setPaystackKey] = useState(settings.paystack.publicKey);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);

  const [users, setUsers] = useState<User[]>([]);
  const [pinUser, setPinUser] = useState<User | null>(null);
  const [newPin, setNewPin] = useState('');
  const [newPin2, setNewPin2] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [nameUser, setNameUser] = useState<User | null>(null);
  const [newName, setNewName] = useState('');

  const [restoreText, setRestoreText] = useState<string | null>(null);
  const [restoreName, setRestoreName] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPin, setResetPin] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const logoRef = useRef<HTMLInputElement | null>(null);

  const loadUsers = useCallback(async () => {
    setUsers(await listUsers());
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers, revision]);

  // Keep the form in sync when settings change elsewhere (e.g. after restore/reset).
  useEffect(() => {
    setBusinessName(settings.businessName);
    setPhone(settings.phone);
    setAddress(settings.address);
    setCurrencySymbol(settings.currencySymbol);
    setTaxPct((settings.taxRateBp / 100).toString());
    setFooter(settings.footer);
    setLogoDataUrl(settings.logoDataUrl);
    setReceiptWidth(settings.receiptWidth);
    setLowStockDefault(String(settings.lowStockDefault));
    setPaystackMode(settings.paystack.mode);
    setPaystackKey(settings.paystack.publicKey);
  }, [settings]);

  const dirty = useMemo(
    () =>
      businessName !== settings.businessName ||
      phone !== settings.phone ||
      address !== settings.address ||
      currencySymbol !== settings.currencySymbol ||
      taxPct !== (settings.taxRateBp / 100).toString() ||
      footer !== settings.footer ||
      logoDataUrl !== settings.logoDataUrl ||
      receiptWidth !== settings.receiptWidth ||
      lowStockDefault !== String(settings.lowStockDefault) ||
      paystackMode !== settings.paystack.mode ||
      paystackKey !== settings.paystack.publicKey,
    [businessName, phone, address, currencySymbol, taxPct, footer, logoDataUrl, receiptWidth, lowStockDefault, paystackMode, paystackKey, settings]
  );

  const saveProfile = async () => {
    setProfileError(null);
    if (!businessName.trim()) {
      setProfileError('Business name is required');
      return;
    }
    if (!currencySymbol.trim()) {
      setProfileError('Currency symbol is required');
      return;
    }
    const pct = Number(taxPct);
    if (taxPct.trim() === '' || Number.isNaN(pct) || pct < 0 || pct > 100) {
      setProfileError('Tax rate must be between 0 and 100');
      return;
    }
    if (paystackMode !== 'manual') {
      const key = paystackKey.trim();
      if (!key) {
        setProfileError(`Paystack ${paystackMode} mode needs a public key. Add it below, or switch to Manual.`);
        return;
      }
      if (!key.startsWith('pk_')) {
        setProfileError('Paystack public key must start with pk_ (test or live). Never paste a secret key (sk_) here.');
        return;
      }
      if (paystackMode === 'live' && !key.startsWith('pk_live_')) {
        setProfileError('Live mode needs a live public key starting with pk_live_.');
        return;
      }
    }
    const low = Number(lowStockDefault);
    if (!Number.isInteger(low) || low < 0) {
      setProfileError('Default low stock level must be a whole number, zero or more');
      return;
    }
    setProfileBusy(true);
    try {
      await saveSettingsPatch({
        businessName: businessName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        currencySymbol: currencySymbol.trim(),
        taxRateBp: Math.round(pct * 100),
        footer: footer.trim(),
        logoDataUrl,
        receiptWidth,
        lowStockDefault: low,
        paystack: { mode: paystackMode, publicKey: paystackKey.trim() },
      });
      toast('Settings saved');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not save settings');
    } finally {
      setProfileBusy(false);
    }
  };

  const onLogoPicked = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileError('Pick an image file for the logo');
      return;
    }
    if (file.size > 300 * 1024) {
      setProfileError('Logo must be smaller than 300 KB so it fits in the local database');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogoDataUrl(String(reader.result ?? ''));
    reader.onerror = () => setProfileError('Could not read that image');
    reader.readAsDataURL(file);
  };

  const openPinModal = (u: User) => {
    setPinUser(u);
    setNewPin('');
    setNewPin2('');
    setPinError(null);
  };

  const savePin = async () => {
    if (!pinUser || !actor) return;
    setPinError(null);
    if (!isValidPin(newPin)) {
      setPinError('PIN must be exactly 4 digits');
      return;
    }
    if (newPin !== newPin2) {
      setPinError('The two PINs do not match');
      return;
    }
    setBusy(true);
    try {
      await updateUserPin(pinUser.id, newPin, actor);
      toast(`PIN updated for ${pinUser.name}`);
      setPinUser(null);
      refresh();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not update PIN');
    } finally {
      setBusy(false);
    }
  };

  const saveName = async () => {
    if (!nameUser || !actor) return;
    setBusy(true);
    try {
      await updateUserName(nameUser.id, newName, actor);
      toast('Staff name updated');
      setNameUser(null);
      await loadUsers();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not rename staff', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (u: User) => {
    if (!actor) return;
    try {
      await setUserActive(u.id, !u.active, actor);
      toast(`${u.name} ${u.active ? 'disabled' : 'enabled'}`);
      await loadUsers();
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update staff', 'error');
    }
  };

  const handleBackup = async () => {
    const backup = await exportBackup();
    downloadText(backupFilename(), backupToJson(backup), 'application/json');
    await saveSettingsPatch({ lastBackupAt: new Date().toISOString() });
    toast(`Backup exported (${backup.data.sales.length} sales, ${backup.data.products.length} products)`);
  };

  const onRestoreFile = (file: File | null) => {
    if (!file) return;
    setRestoreError(null);
    const reader = new FileReader();
    reader.onload = () => {
      setRestoreText(String(reader.result ?? ''));
      setRestoreName(file.name);
      setConfirmRestore(true);
    };
    reader.onerror = () => setRestoreError('Could not read that file');
    reader.readAsText(file);
  };

  const doRestore = async () => {
    if (!restoreText || !actor) return;
    setBusy(true);
    setRestoreError(null);
    try {
      const backup = await restoreBackup(restoreText, actor);
      toast(`Backup restored: ${backup.data.sales.length} sales, ${backup.data.products.length} products`);
      setConfirmRestore(false);
      setRestoreText(null);
      setRestoreName('');
      refresh();
      await loadUsers();
    } catch (err) {
      setConfirmRestore(false);
      setRestoreError(err instanceof Error ? err.message : 'Restore failed');
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const doFactoryReset = async () => {
    if (!actor) return;
    setResetError(null);
    const pin = resetPin.trim();
    if (!isValidPin(pin)) {
      setResetError('Enter your 4-digit admin PIN');
      return;
    }
    setBusy(true);
    try {
      const verified = await authenticate(pin);
      if (!verified || verified.role !== 'admin') {
        setResetError('That PIN is not an admin PIN. Reset cancelled.');
        setBusy(false);
        return;
      }
      await factoryReset({ id: verified.id, name: verified.name, role: verified.role });
      setResetOpen(false);
      setResetPin('');
      toast('Factory reset complete. Starter data reloaded.', 'info');
      refresh();
      await loadUsers();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Settings</h1>
        <p className="text-sm text-muted">Owner-only. Business profile, receipts, Paystack, staff PINs and backups.</p>
      </div>

      {/* Business profile */}
      <section className="card p-5">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><Store size={18} /></span>
          <div>
            <h2 className="font-bold">Business profile & receipts</h2>
            <p className="text-xs text-muted">Shown on receipts and printed Z-reports.</p>
          </div>
        </div>
        <ErrorBanner message={profileError} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="set-name">Business name</label>
            <input id="set-name" data-testid="settings-name" className="input" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="set-phone">Phone</label>
            <input id="set-phone" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="set-address">Address</label>
            <input id="set-address" className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="set-symbol">Currency symbol</label>
            <input id="set-symbol" className="input" value={currencySymbol} onChange={(e) => setCurrencySymbol(e.target.value)} maxLength={4} />
          </div>
          <div>
            <label className="label" htmlFor="set-tax">Tax / VAT rate (%)</label>
            <input id="set-tax" data-testid="settings-tax" className="input tabular-nums" inputMode="decimal" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="set-footer">Receipt footer</label>
            <input id="set-footer" className="input" value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Thank you! Come back soon." />
          </div>
          <div>
            <span className="label">Receipt width</span>
            <Segmented
              options={[
                { value: '58', label: '58mm thermal' },
                { value: '80', label: '80mm thermal' },
              ]}
              value={String(receiptWidth) as '58' | '80'}
              onChange={(v) => setReceiptWidth(v === '58' ? 58 : 80)}
              size="sm"
            />
          </div>
          <div>
            <label className="label" htmlFor="set-low">Default low-stock alert level</label>
            <input id="set-low" className="input tabular-nums" type="number" min={0} step={1} value={lowStockDefault} onChange={(e) => setLowStockDefault(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <span className="label">Logo (optional, printed on receipts)</span>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-line bg-bg">
                {logoDataUrl ? <img src={logoDataUrl} alt="Logo preview" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted">No logo</span>}
              </div>
              <input ref={logoRef} type="file" accept="image/*" className="hidden" onChange={(e) => onLogoPicked(e.target.files?.[0] ?? null)} />
              <button type="button" className="btn" onClick={() => logoRef.current?.click()}>
                <Upload size={16} /> Choose image
              </button>
              {logoDataUrl && (
                <button type="button" className="btn btn-danger" onClick={() => setLogoDataUrl('')}>
                  Remove logo
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <h3 className="mb-2 text-sm font-bold">Paystack</h3>
          <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
            <div>
              <span className="label">Mode</span>
              <Segmented
                options={[
                  { value: 'manual', label: 'Manual' },
                  { value: 'test', label: 'Test' },
                  { value: 'live', label: 'Live' },
                ]}
                value={paystackMode}
                onChange={setPaystackMode}
                size="sm"
              />
            </div>
            <div>
              <label className="label" htmlFor="set-paystack">Public key (pk_test_… or pk_live_…)</label>
              <input id="set-paystack" data-testid="settings-paystack-key" className="input font-mono text-sm" placeholder="Leave empty to record payments manually" value={paystackKey} onChange={(e) => setPaystackKey(e.target.value)} autoComplete="off" spellCheck={false} />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">
            Manual: record MoMo/card references yourself. Test/Live: the checkout can open the Paystack popup. Only the public key is kept on this device. Never paste a secret key (sk_…) into a browser app: it is not safe. If the key is empty the app keeps working and shows a clear message.
          </p>
        </div>

        <div className="mt-4 flex justify-end">
          <button type="button" className="btn btn-primary" onClick={() => void saveProfile()} disabled={profileBusy || !dirty} data-testid="save-settings">
            <Save size={17} /> {profileBusy ? 'Saving…' : dirty ? 'Save settings' : 'Saved'}
          </button>
        </div>
      </section>

      {/* Staff */}
      <section className="card p-5">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><UserCog size={18} /></span>
          <div>
            <h2 className="font-bold">Staff & PINs</h2>
            <p className="text-xs text-muted">Change a PIN, rename staff, or disable a login. PINs are hashed before they are stored.</p>
          </div>
        </div>
        <ul className="flex flex-col gap-2">
          {users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-card px-3.5 py-3">
              <div>
                <div className="font-semibold">
                  {u.name} {!u.active && <span className="badge ml-1 bg-bad/15 text-bad">Disabled</span>}
                </div>
                <div className="text-xs text-muted">{ROLE_LABEL[u.role]}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-sm" onClick={() => openPinModal(u)} data-testid={`reset-pin-${u.id}`}>
                  <KeyRound size={14} /> Change PIN
                </button>
                <button type="button" className="btn btn-sm" onClick={() => { setNameUser(u); setNewName(u.name); }}>
                  Rename
                </button>
                <button type="button" className={`btn btn-sm ${u.active ? 'btn-danger' : ''}`} onClick={() => void toggleActive(u)} disabled={u.role === 'admin' && u.active} title={u.role === 'admin' ? 'The owner account cannot be disabled' : undefined}>
                  {u.active ? 'Disable' : 'Enable'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Data */}
      <section className="card p-5">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><Database size={18} /></span>
          <div>
            <h2 className="font-bold">Backup, restore & reset</h2>
            <p className="text-xs text-muted">
              Everything lives in this browser's IndexedDB. Export a JSON backup often.
              {settings.lastBackupAt ? ` Last backup: ${formatDateTime(settings.lastBackupAt)}.` : ' No backup exported yet.'}
            </p>
          </div>
        </div>
        <ErrorBanner message={restoreError} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={() => void handleBackup()} data-testid="export-backup">
            <Download size={17} /> Export JSON backup
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" data-testid="restore-file" onChange={(e) => { onRestoreFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            <Upload size={17} /> Restore from backup
          </button>
          <button type="button" className="btn btn-danger ml-auto" onClick={() => { setResetOpen(true); setResetPin(''); setResetError(null); }} data-testid="open-factory-reset">
            <RotateCcw size={17} /> Factory reset
          </button>
        </div>
        <p className="mt-3 text-xs text-muted">
          Restore replaces all current data with the backup file. Factory reset wipes everything and reloads the starter catalogue, sample sales and default staff PINs.
        </p>
      </section>

      {/* PIN modal */}
      <Modal
        open={pinUser !== null}
        onClose={() => { if (!busy) setPinUser(null); }}
        title={`Change PIN — ${pinUser?.name ?? ''}`}
        subtitle="4 digits. The new PIN works the next time this person signs in."
        size="sm"
        onSubmit={() => void savePin()}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setPinUser(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="save-pin">Save PIN</button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <ErrorBanner message={pinError} />
          <div>
            <label className="label" htmlFor="new-pin">New PIN</label>
            <input id="new-pin" data-testid="new-pin" className="input text-center text-2xl font-black tracking-[0.5em] tabular-nums" type="password" inputMode="numeric" maxLength={4} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="new-pin-2">Repeat new PIN</label>
            <input id="new-pin-2" data-testid="new-pin-2" className="input text-center text-2xl font-black tracking-[0.5em] tabular-nums" type="password" inputMode="numeric" maxLength={4} value={newPin2} onChange={(e) => setNewPin2(e.target.value.replace(/\D/g, '').slice(0, 4))} />
          </div>
        </div>
      </Modal>

      {/* Rename modal */}
      <Modal
        open={nameUser !== null}
        onClose={() => { if (!busy) setNameUser(null); }}
        title={`Rename ${nameUser?.name ?? ''}`}
        size="sm"
        onSubmit={() => void saveName()}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setNameUser(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !newName.trim()}>Save name</button>
          </>
        }
      >
        <label className="label" htmlFor="staff-name">Staff name</label>
        <input id="staff-name" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
      </Modal>

      <ConfirmDialog
        open={confirmRestore}
        title="Restore this backup?"
        message={
          <>
            <p>
              <span className="font-semibold">{restoreName}</span> will replace all current products, sales, shifts, staff and settings on this device.
            </p>
            <p className="mt-2 text-muted">Export a backup of the current data first if you are not sure.</p>
          </>
        }
        confirmLabel="Restore backup"
        danger
        busy={busy}
        onCancel={() => { setConfirmRestore(false); setRestoreText(null); setRestoreName(''); }}
        onConfirm={() => void doRestore()}
      />

      <ConfirmDialog
        open={resetOpen}
        onCancel={() => {
          if (busy) return;
          setResetOpen(false);
          setResetPin('');
          setResetError(null);
        }}
        onConfirm={() => void doFactoryReset()}
        confirmLabel={busy ? 'Resetting…' : 'Factory reset now'}
        title="Factory reset"
        message={
          <>
            <p>This deletes all sales, products, shifts, staff changes and settings on this device. Starter data is loaded again, including the default PINs.</p>
            <p className="mt-2 font-semibold text-bad">This cannot be undone. Enter the admin PIN to confirm.</p>
          </>
        }
      >
        <div className="mt-3">
          <ErrorBanner message={resetError} />
          <label className="label" htmlFor="reset-pin">Admin PIN</label>
          <input id="reset-pin" data-testid="reset-pin" className="input text-center text-2xl font-black tracking-[0.5em] tabular-nums" type="password" inputMode="numeric" maxLength={4} value={resetPin} onChange={(e) => setResetPin(e.target.value.replace(/\D/g, '').slice(0, 4))} autoFocus />
        </div>
      </ConfirmDialog>
    </div>
  );
}

