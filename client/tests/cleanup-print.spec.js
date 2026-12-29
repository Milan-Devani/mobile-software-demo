import { test, expect } from '@playwright/test';

test('repair invoice and intake preview preserve branding, numbers, technician and active terms', async ({ page }) => {
  const user = { id: 'fixture-user', full_name: 'Fixture Owner', role_id: 'admin' };
  const job = {
    id: 'fixture-job', job_number: 'OLD-JOB-2020-001', status: 'DELIVERED',
    created_at: '2026-12-29T10:00:00Z', customer_complaint: 'Screen replacement',
    customer: { full_name: 'Fixture Customer', phone: '9999999999' },
    device: { brand: 'Fixture', model: 'Phone' }, technician: { full_name: 'Assigned Technician' },
    total_amount: 500, paid_amount: 500, balance_due: 0,
    payments: [], tests: [], attachments: [], status_history: [],
    invoice: { invoice_number: 'OLD-INV-2020-0042', total_amount: 500, paid_amount: 500, items: [] },
  };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(user => {
    localStorage.setItem('token', 'fixture-token');
    localStorage.setItem('user', JSON.stringify(user));
  }, user);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'http://127.0.0.1:4179' && !url.pathname.startsWith('/api/')) return route.continue();
    if (url.hostname !== 'fixture.test') return route.abort();
    let data = { users: [], logs: [], notifications: [], total: 0 };
    if (url.pathname === '/api/jobs/fixture-job') data = { job };
    if (url.pathname === '/api/auth/me') data = { user };
    if (url.pathname === '/api/settings') data = { shop: { name: 'Fixture Workshop', terms_conditions: 'Fixture active service terms' } };
    return route.fulfill({ json: { success: true, data } });
  });
  await page.goto('/jobs/fixture-job');
  await page.getByRole('button', { name: 'Invoice', exact: true }).click();
  const invoice = page.locator('#print-invoice-portal');
  await expect(invoice).toContainText('OLD-INV-2020-0042');
  await expect(invoice).toContainText('Fixture Workshop');
  await expect(invoice).toContainText('Assigned Technician');
  await expect(invoice).toContainText('Tax Invoice & Device Inspection Report');
  await expect(invoice).toContainText('Fixture active service terms');
  await expect(invoice.locator('.invoice-page-container')).toHaveCount(1);
  await expect(invoice.getByText('Page 2', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.reload();
  await page.getByRole('button', { name: 'Service Order Sheet', exact: true }).click();
  const intake = page.locator('#print-jobsheet-portal');
  await expect(intake).toContainText('OLD-JOB-2020-001');
  await expect(intake).toContainText('Fixture Workshop');
  await expect(intake).toContainText('Assigned Technician');
  await expect(intake).toContainText('Delivery on Claim Slip');
  expect(errors).toEqual([]);
});
