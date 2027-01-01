import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Settings, User } from '../types';
import { openPosDb } from '../db/db';
import { getSettings, logAudit, putSettings } from '../db/repo';
import { seedIfEmpty } from '../db/seed';
import { hashPin } from '../lib/hash';

export const SESSION_KEY = 'pos:session';
export const THEME_KEY = 'pos:theme';

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'err' | 'info';
}

interface AppContextValue {
  ready: boolean;
  error: string | null;
  dbVersion: number;
  settings: Settings | null;
  user: User | null;
  /** Bumps after any data write so pages can reload. */
  revision: number;
  refresh: () => void;
  bumpRevision: () => void;
  login: (user: User) => void;
  logout: (reason?: string) => void;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  toggleTheme: () => void;
  setSessionUser: (user: User) => void;
  loginWithPin: (pin: string) => Promise<{ ok: true; user: User } | { ok: false; error: string }>;
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  seeded: boolean;
}

const Ctx = createContext<AppContextValue | null>(null);

// Single-flight guard so React Strict Mode (double effect) never seeds twice.
let bootPromise: Promise<void> | null = null;

async function seedOnce(): Promise<void> {
  if (!bootPromise) {
    bootPromise = (async () => {
      await openPosDb();
      await seedIfEmpty();
    })();
    bootPromise.catch(() => {
      bootPromise = null;
    });
  }
  return bootPromise;
}

function readSession(): { userId: string } | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userId?: string };
    return parsed.userId ? { userId: parsed.userId } : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: 'dark' | 'light'): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [revision, setRevision] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [seeded, setSeeded] = useState(false);
  const toastId = useRef(1);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = toastId.current++;
    setToasts((list) => [...list, { id, text, kind }]);
    setTimeout(() => {
      setToasts((list) => list.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await seedOnce();
        const db = await openPosDb();
        const s = await getSettings();
        if (!alive) return;
        setSettings(s);
        applyTheme(s.theme);
        setSeeded(true);
        const sess = readSession();
        if (sess) {
          const u = await db.get('users', sess.userId);
          if (u && u.active) {
            setUser(u);
          } else {
            try {
              localStorage.removeItem(SESSION_KEY);
            } catch {
              // ignore
            }
          }
        }
        setReady(true);
      } catch (err) {
        if (!alive) return;
        console.error('Boot failed', err);
        setError(err instanceof Error ? err.message : 'Could not open the local database.');
        setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const bumpRevision = useCallback(() => setRevision((r) => r + 1), []);
  const refresh = bumpRevision;

  const setSessionUser = useCallback((u: User) => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: u.id, at: new Date().toISOString() }));
    } catch {
      // ignore
    }
    setUser(u);
  }, []);

  const login = useCallback(
    (u: User) => {
      setSessionUser(u);
      void logAudit({ actor: u, action: 'login', summary: `${u.name} signed in` });
    },
    [setSessionUser]
  );

  const logout = useCallback(
    (reason?: string) => {
      if (user) {
        void logAudit({ actor: user, action: 'logout', summary: `${user.name} signed out${reason ? ` (${reason})` : ''}` });
      }
      try {
        localStorage.removeItem(SESSION_KEY);
      } catch {
        // ignore
      }
      setUser(null);
    },
    [user]
  );

  const loginWithPin = useCallback(
    async (pin: string): Promise<{ ok: true; user: User } | { ok: false; error: string }> => {
      const db = await openPosDb();
      const users = await db.getAll('users');
      for (const u of users) {
        if (!u.active) continue;
        const h = await hashPin(pin, u.pinSalt);
        if (h === u.pinHash) {
          setSessionUser(u);
          await logAudit({ actor: u, action: 'login', summary: `${u.name} signed in` });
          return { ok: true, user: u };
        }
      }
      return { ok: false, error: 'Wrong PIN. Try again.' };
    },
    [setSessionUser]
  );

  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const current = await getSettings();
      const next: Settings = { ...current, ...patch, id: 'app' };
      await putSettings(next);
      setSettings(next);
      if (patch.theme) applyTheme(patch.theme);
      setRevision((r) => r + 1);
    },
    []
  );

  const toggleTheme = useCallback(() => {
    setSettings((prev) => {
      const nextTheme = (prev?.theme ?? 'dark') === 'dark' ? 'light' : 'dark';
      applyTheme(nextTheme);
      if (prev) {
        const next = { ...prev, theme: nextTheme } as Settings;
        void putSettings(next).catch(() => undefined);
      }
      return prev ? { ...prev, theme: nextTheme } : prev;
    });
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      error,
      dbVersion: revision,
      settings,
      user,
      revision,
      refresh,
      bumpRevision,
      login,
      logout,
      saveSettings,
      toggleTheme,
      setSessionUser,
      loginWithPin,
      toasts,
      toast,
      dismissToast,
      seeded,
    }),
    [ready, error, revision, settings, user, refresh, bumpRevision, login, logout, saveSettings, toggleTheme, setSessionUser, loginWithPin, toasts, toast, dismissToast, seeded]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
