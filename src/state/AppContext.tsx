import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authenticate, getSettings, listUsers, saveSettings } from '../db/repo';
import { DEFAULT_SETTINGS } from '../db/repo';
import { seedDatabase } from '../db/seed';
import type { Settings, User } from '../types';

const SESSION_KEY = 'pos:session';
const THEME_KEY = 'pos:theme';

export interface ToastItem {
  id: number;
  message: string;
  kind: 'success' | 'error' | 'info';
}

interface AppContextValue {
  ready: boolean;
  bootError: string | null;
  user: User | null;
  settings: Settings;
  revision: number;
  login: (pin: string) => Promise<{ ok: boolean; user?: User; error?: string }>;
  logout: () => void;
  refresh: () => void;
  saveSettingsPatch: (patch: Partial<Settings>) => Promise<void>;
  toggleTheme: () => Promise<void>;
  toast: (message: string, kind?: ToastItem['kind']) => void;
  toasts: ToastItem[];
  dismissToast: (id: number) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

// Single-flight seeding: React Strict Mode (and fast remounts) can fire the boot effect twice.
// Both callers share one seed promise, so starter data is written exactly once.
// Settings and the session are always read fresh, so a remount picks up the current login.
let seedPromise: Promise<boolean> | null = null;

function seedOnce(): Promise<boolean> {
  if (!seedPromise) {
    seedPromise = seedDatabase().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function bootApp(): Promise<{ settings: Settings; user: User | null }> {
  await seedOnce();
  const stored = await getSettings();
  const sessionId = (() => {
    try {
      return localStorage.getItem(SESSION_KEY);
    } catch {
      return null;
    }
  })();
  let sessionUser: User | null = null;
  if (sessionId) {
    const users = await listUsers();
    sessionUser = users.find((u) => u.id === sessionId && u.active) ?? null;
  }
  return { settings: stored, user: sessionUser };
}

function readStoredTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS });
  const [revision, setRevision] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(1);

  const toast = useCallback((message: string, kind: ToastItem['kind'] = 'success') => {
    const id = toastSeq.current++;
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, kind === 'error' ? 6000 : 3500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = readStoredTheme();
  }, []);

  useEffect(() => {
    let cancelled = false;
    bootApp()
      .then(({ settings: stored, user: sessionUser }) => {
        if (cancelled) return;
        setSettings(stored);
        setUser(sessionUser);
        setReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setBootError(err instanceof Error ? err.message : 'Could not open local storage');
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (pin: string) => {
    const found = await authenticate(pin);
    if (!found) return { ok: false, error: 'Wrong PIN. Check the digits and try again.' };
    setUser(found);
    try {
      localStorage.setItem(SESSION_KEY, found.id);
    } catch {
      // storage may be unavailable in private mode; session still works in memory
    }
    return { ok: true, user: found };
  }, []);

  const logout = useCallback(() => {
    setUser(null);
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }, []);

  const refresh = useCallback(() => {
    setRevision((r) => r + 1);
    getSettings()
      .then(setSettings)
      .catch(() => {});
  }, []);

  const saveSettingsPatch = useCallback(async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch);
    setSettings(next);
    if (patch.theme) {
      try {
        localStorage.setItem(THEME_KEY, patch.theme);
      } catch {
        // ignore
      }
      document.documentElement.dataset.theme = patch.theme;
    }
    setRevision((r) => r + 1);
  }, []);

  const toggleTheme = useCallback(async () => {
    const next: 'dark' | 'light' = readStoredTheme() === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
    document.documentElement.dataset.theme = next;
    setSettings((s) => ({ ...s, theme: next }));
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      bootError,
      user,
      settings,
      revision,
      login,
      logout,
      refresh,
      saveSettingsPatch,
      toggleTheme,
      toast,
      toasts,
      dismissToast,
    }),
    [ready, bootError, user, settings, revision, login, logout, refresh, saveSettingsPatch, toggleTheme, toast, toasts, dismissToast]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
