import { test, expect } from '@playwright/test';
import { DEMO_SHOP } from '../src/utils/shopProfile.js';

async function fixture(page, { initialShop = {}, failSave = false, authenticated = true } = {}) {
  let shop = { ...initialShop };
  const saves = [];
  if (authenticated) {
    await page.addInitScript(() => {
      localStorage.setItem('token', 'fixture-token');
      localStorage.setItem('user', JSON.stringify({ id: 'owner', full_name: 'Owner', role_id: 'admin' }));
    });
  }
  await page.route('http://fixture.test/**', async route => {
    const url = new URL(route.request().url());
    let data = {};
    if (url.pathname === '/api/settings/profile') {
      saves.push(route.request().postDataJSON());
      if (failSave) return route.fulfill({ status: 400, json: { success: false, message: 'Profile could not be saved' } });
      shop = { ...shop, ...saves.at(-1), updated_at: '2026-12-29T12:00:00Z' };
      data = { shop };
    } else if (url.pathname === '/api/settings' || url.pathname === '/api/settings/branding') {
      data = { shop, notifications: {} };
    } else if (url.pathname === '/api/auth/users') {
      data = { users: [], total: 0, counts: {} };
    }
    return route.fulfill({ json: { success: true, data } });
  });
  return { saves, savedShop: () => shop };
}

test('shop profile saves custom details and blank fields use demo display values after reload', async ({ page }) => {
  test.setTimeout(60000); // This scenario verifies three full page loads as well as two saves.
  const state = await fixture(page);
  await page.goto('/settings');
  const sidebarName = page.locator('aside h1');
  await expect(sidebarName).toHaveText(DEMO_SHOP.name);
  await expect(page.getByPlaceholder(DEMO_SHOP.name, { exact: true })).toHaveValue('');

  const custom = { name: 'My Repair Workshop', tagline: 'Repair with care', phone: '1234567890', email: 'owner@example.test', address: '12 Test Road' };
  for (const [field, value] of Object.entries(custom)) {
    await page.getByPlaceholder(DEMO_SHOP[field], { exact: true }).fill(value);
  }
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect(sidebarName).toHaveText(custom.name);
  await expect(page.locator('aside')).toContainText(custom.tagline);
  await expect(page).toHaveTitle(`${custom.name} — Mobile Repair Management System`);
  expect(state.saves[0]).toMatchObject(custom);
  await page.reload();
  for (const [field, value] of Object.entries(custom)) {
    await expect(page.getByPlaceholder(DEMO_SHOP[field], { exact: true })).toHaveValue(value);
  }

  for (const field of ['name', 'tagline', 'phone']) {
    await page.getByPlaceholder(DEMO_SHOP[field], { exact: true }).fill('');
  }
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect(sidebarName).toHaveText(DEMO_SHOP.name);
  await expect(page.locator('aside')).toContainText(DEMO_SHOP.tagline);
  expect(state.savedShop()).toMatchObject({ name: '', tagline: '', phone: '', email: custom.email, address: custom.address });
  await page.reload();
  await expect(sidebarName).toHaveText(DEMO_SHOP.name);
  await expect(page.getByPlaceholder(DEMO_SHOP.phone, { exact: true })).toHaveValue('');
  await expect(page.getByPlaceholder(DEMO_SHOP.address, { exact: true })).toHaveValue(custom.address);
});

test('a failed save preserves the previously saved sidebar branding', async ({ page }) => {
  const state = await fixture(page, { initialShop: { name: 'Existing Workshop' }, failSave: true });
  await page.goto('/settings');
  await expect(page.locator('aside h1')).toHaveText('Existing Workshop');
  await page.getByPlaceholder(DEMO_SHOP.name, { exact: true }).fill('Unsaved Workshop');
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect(page.getByText('Profile could not be saved', { exact: true })).toBeVisible();
  await expect(page.locator('aside h1')).toHaveText('Existing Workshop');
  expect(state.savedShop().name).toBe('Existing Workshop');
});

test('the login screen loads saved public shop branding', async ({ page }) => {
  await fixture(page, { initialShop: { name: 'Public Workshop', tagline: 'Local repair experts' }, authenticated: false });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Public Workshop', exact: true })).toBeVisible();
  await expect(page).toHaveTitle('Public Workshop — Mobile Repair Management System');
  await expect(page.getByPlaceholder('admin@demo.com', { exact: true })).toBeVisible();
});

test('sales previews and saved sales display the full shop-prefixed invoice number', async ({ page }) => {
  test.setTimeout(60000);
  await fixture(page, { initialShop: { name: 'Sai Repair' } });
  const fullNumber = `sai-repair-INV-${new Date().getFullYear()}-000025`;
  await page.route('http://fixture.test/api/sales/next-number', route => route.fulfill({ json: {
    success: true, data: { fullNumber, seqNumber: 25, shortNumber: '25' },
  } }));
  await page.route('http://fixture.test/api/parts?**', route => route.fulfill({ json: { success: true, data: { parts: [], total: 0 } } }));
  await page.route('http://fixture.test/api/customers?**', route => route.fulfill({ json: { success: true, data: { customers: [], total: 0 } } }));
  await page.route('http://fixture.test/api/sales?**', route => route.fulfill({ json: { success: true, data: {
    sales: [{ id: 'sale-1', invoice_number: fullNumber, invoice_no_seq: 25, customer_name: 'Test Customer', total_amount: 100, invoice_date: '2026-12-29', payment_status: 'PAID', items: [] }], total: 1,
  } } }));
  const nextNumberLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/sales/next-number');
  await page.goto('/sales/new');
  await nextNumberLoaded;
  await expect(page.getByText(`Bill #${fullNumber}`, { exact: true })).toBeVisible();
  await page.goto('/sales');
  await expect(page.getByText(`#${fullNumber}`, { exact: true })).toBeVisible();
});

const lightLogo = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="30"%3E%3Crect width="100" height="30" fill="blue"/%3E%3C/svg%3E';
const darkLogo = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="30"%3E%3Crect width="100" height="30" fill="orange"/%3E%3C/svg%3E';

test('saving logos and social links preserves both logo variants across reloads and theme changes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mobotech_theme_mode', sessionStorage.getItem('fixture-theme') || 'dark'));
  const state = await fixture(page, { initialShop: { name: 'My Workshop' } });
  await page.goto('/settings');
  await page.getByLabel('Website', { exact: true }).fill('example.test');
  await page.getByLabel('Instagram Profile', { exact: true }).fill('@my_workshop');
  await page.getByLabel('Facebook Page', { exact: true }).fill('facebook.com/myworkshop');
  const logos = page.getByPlaceholder('Or paste image URL (https://...)', { exact: true });
  await logos.nth(0).fill(lightLogo);
  await logos.nth(1).fill(darkLogo);
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect(page.locator('aside img')).toHaveAttribute('src', darkLogo);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', lightLogo);
  expect(state.savedShop()).toMatchObject({ logo_url: lightLogo, logo_url_dark: darkLogo, instagram_url: '@my_workshop', website: 'example.test' });
  await page.reload();
  await expect(page.locator('aside img')).toHaveAttribute('src', darkLogo);
  await expect(page.getByLabel('Facebook Page', { exact: true })).toHaveValue('facebook.com/myworkshop');
  await page.evaluate(() => sessionStorage.setItem('fixture-theme', 'light'));
  await page.reload();
  await expect(page.locator('aside img')).toHaveAttribute('src', lightLogo);
  await page.screenshot({ path: '../tmp/shop-profile-checks/settings-assets.png', fullPage: false });
});

test('login branding displays saved logos and social links, with a fallback for a missing light logo', async ({ page }) => {
  await fixture(page, { initialShop: { name: 'Public Workshop', tagline: 'Our repair experts', logo_url_dark: darkLogo, instagram_url: '@public_workshop', website: 'example.test' }, authenticated: false });
  await page.goto('/login');
  await expect(page.getByRole('img', { name: 'Public Workshop', exact: true })).toHaveAttribute('src', darkLogo);
  await expect(page.getByRole('link', { name: /Instagram:/ })).toHaveAttribute('href', 'https://www.instagram.com/public_workshop/');
  await expect(page.getByRole('link', { name: /Website:/ })).toHaveAttribute('href', 'https://example.test/');
  await expect(page.getByText('Our repair experts', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Facebook:/ })).toHaveCount(0);
});

test('public review pages use saved branding and disable an unconfigured Google review destination', async ({ page }) => {
  const shop = { name: 'Review Workshop', logo_url_dark: darkLogo, instagram_url: '@review_workshop' };
  await fixture(page, { initialShop: shop, authenticated: false });
  let googleReviewUrl = '';
  await page.route('http://fixture.test/api/public/reviews/test-review-token', route => route.fulfill({ json: { success: true, data: {
    shop: { ...shop, google_review_url: googleReviewUrl }, repair: { job_number: 'JOB-1', device_brand: 'Test', device_model: 'Phone' }, customer: { first_name: 'Customer' }, ai_enabled: false,
  } } }));
  await page.goto('/review/test-review-token');
  await expect(page.getByRole('img', { name: 'Review Workshop', exact: true })).toHaveAttribute('src', darkLogo);
  await expect(page.getByRole('link', { name: /Instagram:/ })).toHaveAttribute('href', 'https://www.instagram.com/review_workshop/');
  await expect(page.getByRole('button', { name: /Continue.*Google/ })).toBeDisabled();
  googleReviewUrl = 'https://g.page/r/our-workshop/review';
  await page.reload();
  await expect(page.getByRole('button', { name: /Continue.*Google/ })).toBeEnabled();
});

test('shop bank details and review link save, reload and clear without changing unrelated fields', async ({ page }) => {
  const state = await fixture(page, { initialShop: { name: 'Profile Shop', phone: '12345', logo_url_dark: darkLogo } });
  await page.goto('/settings');
  await page.getByLabel('Bank Name', { exact: true }).fill('Fixture Bank');
  await page.getByLabel('Account Number', { exact: true }).fill('FIXTURE-ACCOUNT');
  await page.getByLabel('Google Review Link', { exact: true }).fill('https://example.test/reviews');
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect.poll(() => state.savedShop().bank_details?.account_number).toBe('FIXTURE-ACCOUNT');
  await page.reload();
  await expect(page.getByLabel('Bank Name', { exact: true })).toHaveValue('Fixture Bank');
  await page.getByLabel('Google Review Link', { exact: true }).fill('');
  await page.getByRole('button', { name: 'Save Shop Profile', exact: true }).click();
  await expect.poll(() => state.savedShop().google_review_url).toBe('');
  expect(state.savedShop().phone).toBe('12345');
  expect(state.savedShop().logo_url_dark).toBe(darkLogo);
});

test('a broken preferred logo falls back to the other saved logo', async ({ page }) => {
  await fixture(page, { initialShop: { name: 'Logo Shop', logo_url: lightLogo, logo_url_dark: 'http://fixture.test/broken-logo.png' }, authenticated: false });
  await page.goto('/login');
  await expect(page.getByRole('img', { name: 'Logo Shop', exact: true })).toHaveAttribute('src', lightLogo);
});
