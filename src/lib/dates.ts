// Local-time date helpers.

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local YYYY-MM-DD key for a Date or ISO string. */
export function dateKey(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function startOfDay(value: Date | string): Date {
  const d = typeof value === 'string' ? new Date(value) : new Date(value.getTime());
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(value: Date | string): Date {
  const d = typeof value === 'string' ? new Date(value) : new Date(value.getTime());
  d.setHours(23, 59, 59, 999);
  return d;
}

export function addDays(value: Date, days: number): Date {
  const d = new Date(value.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

export function formatDateTime(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  return `${dateKey(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatTime(value: Date | string): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  let h = d.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad2(d.getMinutes())} ${ampm}`;
}

export type RangePreset = 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export interface DateRange {
  from: Date;
  to: Date;
  label: string;
}

export function resolveRange(preset: RangePreset, customFrom?: string, customTo?: string, now = new Date()): DateRange {
  const today = startOfDay(now);
  switch (preset) {
    case 'today':
      return { from: today, to: endOfDay(now), label: 'Today' };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: y, to: endOfDay(y), label: 'Yesterday' };
    }
    case '7d':
      return { from: addDays(today, -6), to: endOfDay(now), label: 'Last 7 days' };
    case '30d':
      return { from: addDays(today, -29), to: endOfDay(now), label: 'Last 30 days' };
    case 'custom': {
      const from = customFrom ? startOfDay(customFrom) : addDays(today, -6);
      const to = customTo ? endOfDay(customTo) : endOfDay(now);
      return { from, to, label: `${dateKey(from)} to ${dateKey(to)}` };
    }
  }
}

export function inRange(iso: string, from: Date, to: Date): boolean {
  const t = new Date(iso).getTime();
  return t >= from.getTime() && t <= to.getTime();
}
