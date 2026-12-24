import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const env = { NODE_ENV: 'production', FAST2SMS_API_KEY: '', FAST2SMS_PHONE_NUMBER_ID: '', BREVO_API_KEY: '', EMAIL_USER: '', EMAIL_PASSWORD: '', EMAIL_HOST: 'smtp.example.test' };
let calls = 0;
mock.module('../src/config/env.js', { namedExports: { env } });
mock.module('../src/db/db.js', { namedExports: { db: { settings: { get: async () => null } } } });
mock.module('axios', { defaultExport: {
  post: async () => { calls++; throw new Error('Provider unavailable'); },
  get: async () => { calls++; return { data: { return: false, message: 'Rejected' } }; },
} });
mock.module('nodemailer', { defaultExport: { createTransport: () => ({ sendMail: async () => { throw new Error('Provider unavailable'); } }) } });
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
  await assert.rejects(sendBrevoEmail({ toEmail: 'customer@example.test', subject: 'test' }), /Email delivery failed: Provider unavailable/);
});
