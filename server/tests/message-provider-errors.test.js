import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const env = { NODE_ENV: 'production', FAST2SMS_API_KEY: '', FAST2SMS_PHONE_NUMBER_ID: '', BREVO_API_KEY: '', EMAIL_USER: '', EMAIL_PASSWORD: '', EMAIL_HOST: 'smtp.example.test' };
let calls = 0;
let shop = {};
let emailPayload;
let acceptEmail = false;
let providerFailure = 'Provider unavailable';
mock.module('../src/config/env.js', { namedExports: { env } });
mock.module('../src/db/db.js', { namedExports: { db: { settings: { get: async () => null }, shops: { getProfile: async () => shop } } } });
mock.module('axios', { defaultExport: {
  post: async (_url, payload) => {
    calls++;
    emailPayload = payload;
    if (acceptEmail) return { data: { messageId: 'accepted' } };
    throw new Error(providerFailure);
  },
  get: async () => { calls++; return { data: { return: false, message: 'Rejected' } }; },
} });
mock.module('nodemailer', { defaultExport: { createTransport: () => ({ sendMail: async () => { throw new Error(providerFailure); } }) } });
const { sendFast2SmsWhatsApp } = await import('../src/services/fast2smsService.js');
const { sendBrevoEmail } = await import('../src/services/brevoEmailService.js');

test('unconfigured WhatsApp and Fast2SMS without a number ID cannot pretend to send', async () => {
  env.FAST2SMS_API_KEY = '';
  await assert.rejects(sendFast2SmsWhatsApp({ phone: '9876543210', message: 'test' }), /not connected/i);
  env.FAST2SMS_API_KEY = 'test-key';
  await assert.rejects(sendFast2SmsWhatsApp({ phone: '9876543210', message: 'test' }), /PHONE_NUMBER_ID/);
  assert.equal(calls, 0);
});

test('a rejected Fast2SMS template request is a failure', async () => {
  await assert.rejects(sendFast2SmsWhatsApp({ phone: '9876543210', message: 'test', messageId: 'template' }), /Rejected/);
  assert.equal(calls, 1);
});

test('a Brevo API failure without SMTP cannot become a simulated success in production', async () => {
  env.BREVO_API_KEY = 'xkeysib-test';
  env.EMAIL_FROM = 'sender@example.test';
  await assert.rejects(sendBrevoEmail({ toEmail: 'customer@example.test', subject: 'test' }), /Email delivery failed: Provider unavailable/);
});

test('shop branding changes the email sender name while preserving the configured verified sender address', async () => {
  shop = { name: 'My Repair Workshop', email: 'owner@example.test', address: '12 Test Road', logo_url_dark: 'https://cdn.example.test/dark.png', instagram_url: '@my_workshop' };
  env.EMAIL_FROM = 'Existing Sender <verified@example.test>';
  env.BREVO_SENDER_NAME = 'Legacy Sender';
  acceptEmail = true;
  await sendBrevoEmail({ toEmail: 'customer@example.test', subject: 'Branding test' });
  assert.deepEqual(emailPayload.sender, { name: 'My Repair Workshop', email: 'verified@example.test' });
  assert.equal(emailPayload.replyTo.email, 'owner@example.test');
  assert.match(emailPayload.htmlContent, /https:\/\/cdn.example.test\/dark.png/);
  assert.match(emailPayload.htmlContent, /12 Test Road/);
  assert.match(emailPayload.htmlContent, /https:\/\/www.instagram.com\/my_workshop\//);
});

test('a missing sender uses the saved support email, never a hardcoded mailbox', async () => {
  env.EMAIL_FROM = '';
  shop = { name: 'New Workshop', email: 'new-workshop@example.test' };
  await sendBrevoEmail({ toEmail: 'customer@example.test', subject: 'Shop support test' });
  assert.equal(emailPayload.sender.email, 'new-workshop@example.test');
});

test('a missing sender and support email stops before contacting any provider', async () => {
  env.EMAIL_FROM = '';
  shop = {};
  const previousCalls = calls;
  await assert.rejects(sendBrevoEmail({ toEmail: 'customer@example.test', subject: 'Missing sender' }), { code: 'EMAIL_SENDER_REQUIRED' });
  assert.equal(calls, previousCalls);
});

test('Brevo API and SMTP failures retain delivery errors without exposing provider payloads in console output', async t => {
  const secret = 'private-customer@example.test 9999999999 token-secret https://provider.test/?key=secret';
  const logged = [];
  t.mock.method(console, 'warn', (...args) => logged.push(args));
  t.mock.method(console, 'error', (...args) => logged.push(args));
  providerFailure = secret;
  acceptEmail = false;
  env.BREVO_API_KEY = 'xkeysib-fixture';
  env.EMAIL_FROM = 'verified@example.test';
  env.EMAIL_USER = 'smtp-fixture';
  env.EMAIL_PASSWORD = 'fixture-password';
  t.after(() => { providerFailure = 'Provider unavailable'; });
  await assert.rejects(sendBrevoEmail({ toEmail: 'private-customer@example.test', subject: 'Fixture' }), /Failed to send email via Brevo SMTP/);
  assert.ok(logged.length > 0);
  const output = JSON.stringify(logged);
  for (const value of [secret, 'private-customer@example.test', '9999999999', 'token-secret', 'key=secret']) {
    assert.equal(output.includes(value), false);
  }
  assert.match(output, /Brevo|SMTP/);
});
