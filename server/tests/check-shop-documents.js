// Optional browser-backed document smoke check. Uses fixtures only: no database or messages.
// Run: node --experimental-test-module-mocks tests/check-shop-documents.js
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { mock } from 'node:test';
import puppeteer from 'puppeteer-core';
import { convertHtmlToPdfWithBrowser, stopPdfBrowser } from '../src/services/pdfBrowser.js';

let capturedHtml;
let browserBinary;
mock.module('../src/services/pdfBrowser.js', { namedExports: {
  convertHtmlToPdfWithBrowser: async (binary, html) => {
    browserBinary = binary;
    capturedHtml = html;
    return convertHtmlToPdfWithBrowser(binary, html);
  },
} });
const { generateInvoicePdfBuffer, generateJobSheetPdfBuffer, generateSaleInvoicePdfBuffer } = await import('../src/services/pdfService.js');
const output = process.env.PDF_CHECK_OUTPUT || fileURLToPath(new URL('../../tmp/shop-profile-checks/documents/', import.meta.url));
await fs.mkdir(output, { recursive: true });
const shop = {
  name: 'Example Repair Workshop', tagline: 'Your local repair experts', phone: '1234567890',
  email: 'workshop@example.test', address: '12 Example Road, Example City',
  website: 'https://workshop.example.test', instagram_url: '@example_workshop', facebook_url: 'facebook.com/exampleworkshop',
  terms_conditions: 'Please check your device and accessories before collecting.\nWarranty follows the terms shown on this invoice.',
  logo_url_dark: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><rect width="200" height="50" fill="#0369a1"/><text x="12" y="32" fill="white" font-size="20">Example Workshop</text></svg>').toString('base64'),
};
const job = {
  id: 'fixture-job', job_number: 'example-workshop-2026-0001', created_at: '2026-12-29T10:00:00Z',
  customer: { full_name: 'Example Customer', phone: '0987654321', address: '34 Customer Road' },
  device: { brand: 'Example', model: 'Phone', imei: '123456789012345' },
  customer_complaint: 'Screen replacement', device_condition: {}, accessories_received: [], payments: [],
  technician: { full_name: 'Example Technician' }, total_amount: 500, paid_amount: 500, balance_due: 0,
};
const invoice = { invoice_number: 'example-workshop-INV-2026-000001', issued_at: '2026-12-29T10:00:00Z', total_amount: 500, subtotal: 500, paid_amount: 500, items: [
  { item_name: 'Display replacement', quantity: 1, unit_price: 500, total_price: 500, warranty: '30 Days' },
] };
const sale = {
  invoice_number: 'example-workshop-INV-2026-000002', invoice_date: '2026-12-29', customer_name: 'Example Customer', customer_phone: '0987654321',
  total_amount: 500, taxable_amount: 500, subtotal: 500, gst_enabled: false, total_tax: 0,
  items: [{ name: 'Charging adapter', item_name: 'Charging adapter', quantity: 1, unit_price: 500, rate: 500, taxable_value: 500, total: 500 }],
};
const fixtures = [
  ['job-sheet', () => generateJobSheetPdfBuffer({ job, shop })],
  ['repair-invoice', () => generateInvoicePdfBuffer({ job, invoice, shop })],
  ['sales-invoice', () => generateSaleInvoicePdfBuffer({ sale, shop })],
];
const htmlFiles = [];
try {
  for (const [name, render] of fixtures) {
    capturedHtml = undefined;
    const pdf = await render();
    assert.ok(capturedHtml, `${name} used a fallback renderer`);
    const pages = [...pdf.toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length;
    assert.equal(pages, 1, `${name} must remain one A4 page`);
    assert.ok(capturedHtml.includes('https://www.instagram.com/example_workshop/'));
    await fs.writeFile(`${output}/${name}.pdf`, pdf);
    await fs.writeFile(`${output}/${name}.html`, capturedHtml);
    htmlFiles.push([name, capturedHtml]);
    console.log(`${name}: one A4 page, ${pdf.length} bytes, saved shop branding`);
  }
} finally {
  await stopPdfBrowser();
}

const browser = await puppeteer.launch({ executablePath: browserBinary, headless: true, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 794, height: 1123 });
  await page.setJavaScriptEnabled(false);
  await page.setOfflineMode(true);
  await page.emulateMediaType('print');
  for (const [name, html] of htmlFiles) {
    await page.setContent(html, { waitUntil: 'load' });
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.page')]
      .filter(element => getComputedStyle(element).display !== 'none')
      .some(element => element.scrollHeight > element.clientHeight + 2));
    assert.equal(overflow, false, `${name} clips its content`);
    await page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
  }
} finally {
  await browser.close();
}
