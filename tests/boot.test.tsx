// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import App from '../src/App';
import { destroyDb, useDbName } from '../src/db/db';
import { listSales, listShifts } from '../src/db/repo';

const DB = `pos-boot-${Math.random().toString(36).slice(2)}`;

afterAll(async () => {
  cleanup();
  await destroyDb(DB);
});

describe('fresh boot in React Strict Mode', () => {
  it('seeds once, shows the PIN pad and does not hit an "already open" shift error', async () => {
    await useDbName(DB);
    localStorage.clear();
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );
    expect(await screen.findByText('Enter your 4-digit PIN', {}, { timeout: 10000 })).toBeTruthy();
    expect(screen.queryByText('Cannot open local storage')).toBeNull();
    // Neutral branding: login heading and seeded business name carry no old brand name.
    expect(screen.getByRole('heading', { level: 1 }).textContent?.replace(/\s+/g, ' ').trim()).toBe('Point of Sale');
    expect(document.body.textContent).not.toMatch(/saleslip/i);
    expect(screen.getByText('My Business')).toBeTruthy();

    const shifts = await listShifts();
    expect(shifts).toHaveLength(1);
    expect(shifts[0].status).toBe('closed');
    expect(shifts[0].zReport?.overShort).toBe(0);
    const sales = await listSales();
    expect(sales.length).toBeGreaterThanOrEqual(20);
    // Receipt numbers are sequential and unique even after the double effect.
    const numbers = sales.map((s) => s.receiptNo).sort();
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers[0]).toBe('POS-000001');
    expect(numbers[numbers.length - 1]).toBe(`POS-${String(numbers.length).padStart(6, '0')}`);
  });
});
