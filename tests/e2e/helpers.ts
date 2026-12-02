import { Page, expect } from '@playwright/test';

// Passwords come only from the environment (E2E_ADMIN_PASSWORD,
// E2E_MANAGER_PASSWORD, E2E_STAFF_PASSWORD). Never put a password in this file:
// the old fixed defaults were committed here and still signed in to the live shop.
export const USERS = {
  admin: {
    email: process.env.E2E_ADMIN_EMAIL || 'admin@darshana.com',
    password: process.env.E2E_ADMIN_PASSWORD ?? '',
    role: 'admin',
    name: 'Darshana Raj',
  },
  manager: {
    email: process.env.E2E_MANAGER_EMAIL || 'manager@darshana.com',
    password: process.env.E2E_MANAGER_PASSWORD ?? '',
    role: 'manager',
    name: 'Arun Kumar',
  },
  staff: {
    email: process.env.E2E_STAFF_EMAIL || 'staff@darshana.com',
    password: process.env.E2E_STAFF_PASSWORD ?? '',
    role: 'staff',
    name: 'Kumar Muthu',
  },
} as const;

export type UserKey = keyof typeof USERS;

/** Signs in through the real sign-in page and waits for the admin menu. */
export async function loginAs(page: Page, email: string, pass: string) {
  expect(email, 'Email must not be empty').not.toBe('');
  expect(pass, 'Set E2E_ADMIN_PASSWORD, E2E_MANAGER_PASSWORD and E2E_STAFF_PASSWORD before running the browser tests').not.toBe('');
  await page.context().clearCookies();
  await page.goto('/admin/login');
  // A fresh browser has nobody remembered, so the email box is shown straight away.
  await page.locator('#admin-email').waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator('#admin-email').fill(email);
  await page.locator('#admin-password').fill(pass);
  await page.locator('#admin-login-submit').click();
  await expect(page).toHaveURL(/\/admin\/?$/, { timeout: 15_000 });
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible({ timeout: 15_000 });
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).first().click();
  await expect(page).toHaveURL(/\/admin\/login/, { timeout: 10_000 });
}

/** The desktop left menu (the phone tab bar is also labelled "Main"). */
export const mainMenu = (page: Page) => page.getByRole('navigation', { name: 'Main' }).first();
