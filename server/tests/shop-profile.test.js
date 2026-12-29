import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { DEMO_SHOP, getShopDetails } from '../src/utils/shopProfile.js';
import { DEMO_SHOP as clientDemo, getShopDetails as clientDetails } from '../../client/src/utils/shopProfile.js';
import * as serverProfile from '../src/utils/shopProfile.js';
import * as clientProfile from '../../client/src/utils/shopProfile.js';
import { brandShopEmail } from '../src/utils/shopBranding.js';

let shop = {};
let capturedHtml;
let sentEmail;
let savedUpdates;
mock.module('../src/db/db.js', { namedExports: { db: {
  shops: {
    getProfile: async () => shop,
    updateProfile: async updates => { savedUpdates = updates; shop = { ...shop, ...updates }; return shop; },
  },
  settings: { get: async () => ({}) },
} } });
mock.module('../src/config/env.js', { namedExports: { env: {} } });
mock.module('../src/services/notificationService.js', { namedExports: { getDynamicGreeting: () => 'Hello' } });
mock.module('../src/services/brevoEmailService.js', { namedExports: {
  sendBrevoEmail: async message => { sentEmail = message; return { success: true }; },
} });
mock.module('../src/services/pdfBrowser.js', { namedExports: {
  convertHtmlToPdfWithBrowser: async (_binary, html) => { capturedHtml = html; return Buffer.from('%PDF-test'); },
} });
// A real existing path selects the mocked PDF renderer without launching a browser.
process.env.CHROME_BIN = fileURLToPath(import.meta.url);
const { generateInvoicePdfBuffer, generateJobSheetPdfBuffer, generateSaleInvoicePdfBuffer } = await import('../src/services/pdfService.js');
const { getShopBranding, getSettings, updateShopProfile, testEmailDispatch } = await import('../src/controllers/settingsController.js');

test('frontend and backend use identical field-by-field fallbacks without modifying saved data', () => {
  assert.deepEqual(clientDemo, DEMO_SHOP);
  for (const profile of [undefined, null, {}, { name: '', tagline: ' ', phone: null, email: undefined, address: '\t' }]) {
    assert.deepEqual(getShopDetails(profile), DEMO_SHOP);
    assert.deepEqual(clientDetails(profile), DEMO_SHOP);
  }
  const raw = { name: '  My Workshop  ', phone: '', currency_symbol: '$', tax_rate: 0, logo_url: '/logo.png' };
  const copy = { ...raw };
  const result = getShopDetails(raw);
  assert.equal(result.name, 'My Workshop');
  assert.equal(result.phone, DEMO_SHOP.phone);
  assert.equal(result.tax_rate, 0);
  assert.equal(result.logo_url, '/logo.png');
  assert.deepEqual(raw, copy);
  assert.deepEqual(clientDetails(raw), result);
});

async function invoke(controller, body = {}) {
  let response;
  await controller({ body }, { json: value => { response = value; } }, err => { throw err; });
  return response;
}

test('settings retain blank fields when saving and reading, while public branding exposes only its allowlist', async () => {
  shop = { id: 'shop-1', name: 'Existing Workshop', phone: '12345', tax_number: 'PRIVATE-TAX', bank_details: { account_number: 'PRIVATE-ACCOUNT' }, internal_setting: 'private' };
  const updates = { name: '', tagline: '', phone: '', address: '', email: '' };
  const updated = await invoke(updateShopProfile, updates);
  assert.deepEqual(savedUpdates, updates);
  assert.equal(updated.data.shop.name, '');
  assert.equal((await invoke(getSettings)).data.shop.phone, '');
  const branding = (await invoke(getShopBranding)).data.shop;
  assert.deepEqual(branding, {
    name: DEMO_SHOP.name, tagline: DEMO_SHOP.tagline, logo_url: '', logo_url_dark: '',
    phone: DEMO_SHOP.phone, email: DEMO_SHOP.email, address: DEMO_SHOP.address,
    website: '', instagram_url: '', facebook_url: '', instagram_qr_url: '',
  });
  assert.equal(branding.internal_setting, undefined);
  assert.equal(branding.tax_number, undefined);
  assert.equal(branding.bank_details, undefined);
});

test('verification emails use saved branding and escape shop names in HTML', async () => {
  shop = { name: 'A & B <Repairs>', email: 'owner@example.test' };
  await invoke(testEmailDispatch, { email: 'test@example.test' });
  assert.equal(sentEmail.toEmail, 'test@example.test');
  assert.equal(sentEmail.subject, 'A & B <Repairs> - Email Service Verification');
  assert.ok(sentEmail.htmlContent.includes('A &amp; B &lt;Repairs&gt;'));
  assert.ok(!sentEmail.htmlContent.includes('MoboTech'));
});

const job = {
  job_number: 'JOB-1', customer: { full_name: 'Test Customer' }, device: { brand: 'Test', model: 'Phone' },
  created_at: '2026-01-01T00:00:00Z', payments: [],
};
const renderers = [
  ['repair invoice', profile => generateInvoicePdfBuffer({ job, invoice: {}, shop: profile })],
  ['job sheet', profile => generateJobSheetPdfBuffer({ job, shop: profile })],
  ['sales invoice', profile => generateSaleInvoicePdfBuffer({ sale: { items: [], invoice_number: 'test-shop-INV-2026-000025', invoice_no_seq: 25 }, shop: profile })],
];
for (const [label, render] of renderers) {
  test(`${label} renders saved details and uses demo details only for missing fields`, async () => {
    const profile = { name: 'My Workshop', tagline: 'Care & Repair', address: '12 Test Road', phone: '1234567890', email: 'shop@example.test' };
    await render(profile);
    for (const value of ['my workshop', 'care &amp; repair', profile.address, profile.phone]) {
      assert.ok(capturedHtml.toLowerCase().includes(value.toLowerCase()), `${label} missing ${value}`);
    }
    assert.ok(!capturedHtml.includes('Demo Mobile Repair'));
    assert.ok(!capturedHtml.includes('080000 24439'));
    if (label === 'sales invoice') assert.ok(capturedHtml.includes('test-shop-INV-2026-000025'));
    await render({ name: profile.name, phone: ' ' });
    assert.ok(capturedHtml.toLowerCase().includes('my workshop'));
    assert.ok(capturedHtml.includes(DEMO_SHOP.phone));
    assert.ok(capturedHtml.includes(DEMO_SHOP.address));
    assert.ok(capturedHtml.includes(DEMO_SHOP.tagline));
    await render(null);
    assert.ok(capturedHtml.toLowerCase().includes(DEMO_SHOP.name.toLowerCase()));
  });

  test(`${label} preserves the saved logo, social links and custom terms`, async () => {
    const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    await render({
      name: 'New Workshop', logo_url_dark: logo, terms_conditions: 'Our custom workshop terms.',
      website: 'example.test', instagram_url: '@new_workshop', facebook_url: 'facebook.com/newworkshop',
    });
    assert.ok(capturedHtml.includes(logo));
    assert.ok(capturedHtml.includes('https://example.test/'));
    assert.ok(capturedHtml.includes('https://www.instagram.com/new_workshop/'));
    assert.ok(capturedHtml.includes('https://facebook.com/newworkshop'));
    assert.ok(capturedHtml.includes('Our custom workshop terms.'));
  });
}

test('logo and social helpers agree across frontend and backend, including legacy QR fields', () => {
  const profile = { logo_url: '  ', logo_url_dark: '/dark.png', instagram_qr_url: '@existing_shop', website: 'example.test' };
  for (const helpers of [serverProfile, clientProfile]) {
    assert.equal(helpers.getShopLogo(profile), '/dark.png');
    assert.equal(helpers.getShopLogo({ logo_url: '/light.png', logo_url_dark: '/dark.png' }, { dark: true }), '/dark.png');
    assert.equal(helpers.getShopLogo({ logo_url: '' }), '');
    assert.deepEqual(helpers.getShopLinks(profile), [
      { label: 'Website', url: 'https://example.test/' },
      { label: 'Instagram', url: 'https://www.instagram.com/existing_shop/' },
    ]);
    assert.equal(helpers.getShopLinks({ instagram_qr_url: '/uploads/qr.png' }).length, 0);
    assert.equal(helpers.getInstagramQrSource({ instagram_qr_url: '/uploads/qr.png', instagram_url: '@new' }), 'https://www.instagram.com/new/');
    assert.equal(helpers.getInstagramQrSource({ instagram_qr_url: '/uploads/qr.png' }), '/uploads/qr.png');
    assert.equal(helpers.getInstagramQrSource({ instagram_url: '@new' }), 'https://www.instagram.com/new/');
    assert.equal(helpers.normalizeShopLink('javascript:bad()'), '');
    assert.deepEqual(helpers.getShopLinks({}), []);
  }
});

test('all document renderers use the saved currency and bank details on invoices', async () => {
  for (const [label, render] of renderers) {
    await render({ name: 'Currency Shop', currency_symbol: '$', bank_details: { bank_name: 'Fixture Bank', account_number: 'FIXTURE-ACCOUNT' } });
    assert.ok(!capturedHtml.includes('₹'), label);
    if (label !== 'job sheet') {
      assert.ok(capturedHtml.includes('Fixture Bank'), label);
      assert.ok(capturedHtml.includes('FIXTURE-ACCOUNT'), label);
    }
  }
});

test('email branding keeps the original body and adds only saved logo and links', () => {
  const content = brandShopEmail({ name: 'A & B $& Repairs', logo_url: '/logo.png', website: 'example.test', instagram_qr_url: '/uploads/qr.png' }, {
    html: '<html><body><p>Original message</p></body></html>', text: 'Original message', apiUrl: 'https://api.example.test/api',
  });
  assert.ok(content.html.includes('<body><div'));
  assert.ok(content.html.includes('https://api.example.test/logo.png'));
  assert.ok(content.html.includes('A &amp; B $&amp; Repairs'));
  assert.ok(content.html.includes('Original message'));
  assert.ok(content.html.includes('https://example.test/'));
  assert.ok(!content.html.includes('href="/uploads/qr.png"'));
  assert.ok(content.text.startsWith('Original message'));
});
