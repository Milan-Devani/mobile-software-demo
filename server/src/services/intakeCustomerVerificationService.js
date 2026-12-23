import jwt from 'jsonwebtoken';
import { createHash } from 'node:crypto';
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { sendBrevoEmail } from './brevoEmailService.js';

const AUDIENCE = 'repair-intake-customer';
const ISSUER = 'mobotech-repair-intake';
const pendingMessage = 'If your details match a saved customer, check your email for a verification link. If the link does not arrive, check your spam folder or ask the shop for help.';
const recentRequests = new Map();
const normalizePhone = value => String(value || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
const normalizeEmail = value => String(value || '').trim().toLowerCase();
const phoneFields = ['phone', 'whatsapp_number', 'alternate_phone', 'alternate_whatsapp'];
const customerPhones = customer => phoneFields.map(field => normalizePhone(customer[field]));
const contactHash = (phone, email) => createHash('sha256').update(`${normalizePhone(phone)}\n${normalizeEmail(email)}`).digest('hex');
async function customersInShop(records, shopId) {
  const known = records.filter(Boolean);
  const includeLegacy = known.some(customer => !customer.shop_id) && await db.shops.isOnlyShop(shopId);
  return known.filter(customer => customer.shop_id === shopId || (!customer.shop_id && includeLegacy));
}
const secret = () => {
  if (!env.INTAKE_VERIFICATION_SECRET) throw new AppError('Customer email verification is not configured. Please ask the shop for help.', 503, 'INTAKE_VERIFICATION_UNAVAILABLE');
  return env.INTAKE_VERIFICATION_SECRET;
};
const sign = (claims, purpose, expiresIn) => jwt.sign({ ...claims, purpose }, secret(), { algorithm: 'HS256', audience: AUDIENCE, issuer: ISSUER, expiresIn });
const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function decode(token, shopId, purposes) {
  try {
    if (typeof token !== 'string' || token.length > 4096) throw new Error('Invalid token');
    const claims = jwt.verify(token, secret(), { algorithms: ['HS256'], audience: AUDIENCE, issuer: ISSUER });
    if (claims.shop_id !== shopId || !purposes.includes(claims.purpose) || !Array.isArray(claims.customer_ids) || claims.customer_ids.length > 10 || !claims.customer_ids.length) throw new Error('Invalid verification scope');
    return claims;
  } catch (error) {
    if (error.code === 'INTAKE_VERIFICATION_UNAVAILABLE') throw error;
    throw new AppError('Your customer verification link has expired or is invalid. Request a new link using your phone number and saved email.', 401, 'INTAKE_VERIFICATION_INVALID');
  }
}

async function customersForClaims(claims) {
  const records = await Promise.all(claims.customer_ids.map(id => db.customers.findById(id)));
  const scoped = await customersInShop(records, claims.shop_id);
  const customers = scoped.filter(customer => customerPhones(customer).some(phone => contactHash(phone, customer.email) === claims.contact_hash));
  if (customers.length !== claims.customer_ids.length) throw new AppError('These saved contact details have changed. Please request a new verification link.', 401, 'INTAKE_VERIFICATION_INVALID');
  return customers;
}

function publicCustomer(customer) {
  // Staff-only notes and other customers' records are never part of autofill.
  const fields = ['id', 'customer_code', 'full_name', 'phone', 'email', 'whatsapp_number', 'alternate_phone', 'alternate_whatsapp', 'gender', 'user_type', 'address', 'city', 'state', 'postal_code', 'date_of_birth'];
  return Object.fromEntries(fields.map(field => [field, phoneFields.includes(field) ? normalizePhone(customer[field]) : (customer[field] ?? '')]));
}

export async function requestCustomerVerification(shop, phone, email) {
  secret();
  const signature = contactHash(phone, email);
  const cooldownKey = `${shop.id}:${signature}`;
  const now = Date.now();
  for (const [key, expires] of recentRequests) if (expires <= now) recentRequests.delete(key);
  if (recentRequests.has(cooldownKey)) return { message: pendingMessage };
  if (recentRequests.size >= 1000) recentRequests.delete(recentRequests.keys().next().value);
  recentRequests.set(cooldownKey, now + 60_000);
  let link;
  try {
    link = new URL(`/intake/${encodeURIComponent(shop.id)}`, env.CLIENT_URL || env.APP_URL);
    if (!['https:', 'http:'].includes(link.protocol) || (env.NODE_ENV === 'production' && link.protocol !== 'https:')) throw new Error('Invalid client URL');
  } catch {
    throw new AppError('The shop customer form address is not configured. Please ask the shop for help.', 503, 'INTAKE_VERIFICATION_UNAVAILABLE');
  }
  // The response to the public request is independent of both a match and the
  // latency/status of the mail provider. This app runs a long-lived Express server.
  setImmediate(() => sendVerificationLink(shop, normalizePhone(phone), normalizeEmail(email), link).catch(() => {
    console.warn('Repair intake verification lookup or email delivery failed.');
  }));
  return { message: pendingMessage };
}

async function sendVerificationLink(shop, phone, email, link) {
  const records = await db.customers.findByEmail(email);
  const scoped = await customersInShop(records, shop.id);
  const matches = scoped.filter(customer => normalizeEmail(customer.email) === email && customerPhones(customer).includes(phone)).slice(0, 10);
  if (!matches.length) return;
  const claims = { shop_id: shop.id, customer_ids: matches.map(customer => customer.id), contact_hash: contactHash(phone, email) };
  link.hash = new URLSearchParams({ customer: sign(claims, 'email_link', '10m') }).toString();
  await sendBrevoEmail({
    sensitive: true, toEmail: matches[0].email.trim(), toName: matches[0].full_name,
    subject: `${shop.name || 'Repair shop'}: verify your repair intake details`,
    textContent: `You requested your saved customer details for a repair job sheet. Open this link within 10 minutes: ${link.href}\nIf you did not request this, you can ignore this email.`,
    htmlContent: `<p>You requested your saved details for a repair job sheet at ${escapeHtml(shop.name)}.</p><p><a href="${escapeHtml(link.href)}">Verify and fill my customer details</a></p><p>This link expires in 10 minutes. If you did not request it, you can ignore this email.</p>`,
  });
}

export async function verifyCustomerDetails(shop, token) {
  const claims = decode(token, shop.id, ['email_link', 'customer_session']);
  const customers = await customersForClaims(claims);
  const sessionToken = claims.purpose === 'customer_session' ? token : sign({ shop_id: shop.id, customer_ids: claims.customer_ids, contact_hash: claims.contact_hash }, 'customer_session', '30m');
  const phone = customerPhones(customers[0]).find(number => contactHash(number, customers[0].email) === claims.contact_hash);
  return { customers: customers.map(publicCustomer), phone, customer_token: sessionToken };
}

export async function getVerifiedIntakeCustomer(shop, token, customerId) {
  const claims = decode(token, shop.id, ['customer_session']);
  if (!claims.customer_ids.includes(customerId)) throw new AppError('Select one of your verified customer records.', 403, 'INTAKE_CUSTOMER_NOT_VERIFIED');
  const customers = await customersForClaims(claims);
  return customers.find(customer => customer.id === customerId);
}
