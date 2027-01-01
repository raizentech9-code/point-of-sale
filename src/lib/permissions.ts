import type { Role } from '../types';

export type Area = 'register' | 'orders' | 'inventory' | 'shifts' | 'dashboard' | 'settings' | 'audit';

const MATRIX: Record<Role, Area[]> = {
  admin: ['register', 'orders', 'inventory', 'shifts', 'dashboard', 'audit', 'settings'],
  manager: ['register', 'orders', 'inventory', 'shifts', 'dashboard', 'audit'],
  cashier: ['register', 'orders', 'shifts'],
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Owner / Admin',
  manager: 'Manager',
  cashier: 'Cashier',
};

export function can(role: Role | undefined | null, area: Area): boolean {
  if (!role) return false;
  return MATRIX[role].includes(area);
}

export function canRefund(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'manager';
}

export function canManageInventory(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'manager';
}

export function canViewReports(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'manager';
}

export function canManageSettings(role: Role | undefined | null): boolean {
  return role === 'admin';
}

export function canOverrideShift(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'manager';
}

export function canApplyDiscount(role: Role | undefined | null): boolean {
  return role === 'admin' || role === 'manager' || role === 'cashier';
}
