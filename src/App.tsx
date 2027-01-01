import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Clock,
  LayoutGrid,
  LogOut,
  Moon,
  ReceiptText,
  ScrollText,
  Settings as SettingsIcon,
  Sun,
  WifiOff,
  Wifi,
} from 'lucide-react';
import { AppProvider, useApp } from './state/AppContext';
import { LoginScreen } from './components/LoginScreen';
import { Toasts } from './components/ui';
import { RegisterPage } from './pages/RegisterPage';
import { OrdersPage } from './pages/OrdersPage';
import { InventoryPage } from './pages/InventoryPage';
import { ShiftsPage } from './pages/ShiftsPage';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';
import { AuditPage } from './pages/AuditPage';
import { can, ROLE_LABEL, type Area } from './lib/permissions';
import { getOpenShift } from './db/repo';
import type { Shift } from './types';

interface NavItem {
  area: Area;
  label: string;
  icon: typeof LayoutGrid;
}

const NAV: NavItem[] = [
  { area: 'register', label: 'Register', icon: LayoutGrid },
  { area: 'orders', label: 'Sales', icon: ReceiptText },
  { area: 'inventory', label: 'Inventory', icon: Boxes },
  { area: 'shifts', label: 'Shifts', icon: Clock },
  { area: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { area: 'audit', label: 'Audit', icon: ScrollText },
  { area: 'settings', label: 'Settings', icon: SettingsIcon },
];

function Shell() {
  const { ready, bootError, user, settings, revision, logout, toggleTheme, toasts, dismissToast } = useApp();
  const [view, setView] = useState<Area>('register');
  const [openShift, setOpenShift] = useState<Shift | undefined>(undefined);
  const [online, setOnline] = useState<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setView('register');
      return;
    }
    if (!can(user.role, view)) setView('register');
  }, [user, view]);

  const loadShift = useCallback(async () => {
    try {
      setOpenShift(await getOpenShift());
    } catch {
      setOpenShift(undefined);
    }
  }, []);

  useEffect(() => {
    if (user) void loadShift();
  }, [user, revision, view, loadShift]);

  const navItems = useMemo(() => (user ? NAV.filter((n) => can(user.role, n.area)) : []), [user]);

  if (!ready) {
    return (
      <div className="flex min-h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-muted">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-line border-t-brand" />
          <div className="text-sm">Opening Point of Sale…</div>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="card max-w-md p-6 text-center">
          <h1 className="text-lg font-bold text-bad">Cannot open local storage</h1>
          <p className="mt-2 text-sm text-muted">
            Point of Sale stores sales in IndexedDB. Your browser blocked it: {bootError}. Allow site data for this page (or turn off private browsing) and reload.
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen />
        <Toasts toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const go = (area: Area) => {
    if (!can(user.role, area)) return;
    setView(area);
  };

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-lg font-black text-brand-ink shadow-glow">₵</div>
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold leading-tight">Point of Sale</div>
            <div className="truncate text-[11px] text-muted">{settings.businessName}</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3 py-2" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.area;
            return (
              <button
                key={item.area}
                type="button"
                data-testid={`nav-${item.area}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => go(item.area)}
                className={`flex min-h-[46px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition ${
                  active ? 'bg-brand/15 text-brand' : 'text-muted hover:bg-card hover:text-ink'
                }`}
              >
                <Icon size={19} />
                {item.label}
                {item.area === 'register' && openShift === undefined && <span className="ml-auto h-2 w-2 rounded-full bg-warn" title="No shift open" />}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-line p-3">
          <div className="mb-2 flex items-center gap-2 rounded-xl bg-card px-3 py-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/15 text-sm font-black text-brand">{user.name.slice(0, 1)}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">{user.name}</div>
              <div className="truncate text-[11px] text-muted">{ROLE_LABEL[user.role]}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn flex-1 btn-sm" onClick={() => void toggleTheme()} aria-label="Toggle light and dark theme">
              {settings.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              {settings.theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button type="button" className="btn flex-1 btn-sm" onClick={logout} data-testid="logout">
              <LogOut size={16} /> Lock
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile / tablet top bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-base font-black text-brand-ink">₵</div>
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold leading-tight">{settings.businessName}</div>
            <div className="truncate text-[11px] text-muted">
              {user.name} · {ROLE_LABEL[user.role]}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" className="btn btn-ghost btn-icon" onClick={() => void toggleTheme()} aria-label="Toggle light and dark theme">
            {settings.theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button type="button" className="btn btn-ghost btn-icon" onClick={logout} aria-label="Lock register" data-testid="logout-mobile">
            <LogOut size={19} />
          </button>
        </div>
      </header>

      <main className="min-w-0 flex-1 px-3 py-4 pb-28 sm:px-5 lg:overflow-y-auto lg:px-6 lg:py-5 lg:pb-6">
        {view === 'register' && <RegisterPage onGoShifts={() => go('shifts')} />}
        {view === 'orders' && <OrdersPage />}
        {view === 'inventory' && can(user.role, 'inventory') && <InventoryPage />}
        {view === 'shifts' && <ShiftsPage />}
        {view === 'dashboard' && can(user.role, 'dashboard') && <DashboardPage />}
        {view === 'audit' && can(user.role, 'audit') && <AuditPage />}
        {view === 'settings' && can(user.role, 'settings') && <SettingsPage />}
      </main>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex items-stretch justify-around border-t border-line bg-surface/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Main navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = view === item.area;
          return (
            <button
              key={item.area}
              type="button"
              data-testid={`mnav-${item.area}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => go(item.area)}
              className={`flex min-h-[60px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-bold uppercase tracking-wide transition ${
                active ? 'text-brand' : 'text-muted'
              }`}
            >
              <Icon size={20} />
              {item.label}
            </button>
          );
        })}
        <div className={`pointer-events-none fixed left-2 top-2 z-30 rounded-full px-2 py-1 text-[10px] font-bold ${online ? 'hidden' : 'bg-warn/20 text-warn'}`}>
          <WifiOff size={12} className="inline" /> Offline mode
        </div>
        <div className="hidden"><Wifi size={12} /></div>
      </nav>

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
