import { db } from '../db/db.js';
import { getShopDetails } from '../utils/shopProfile.js';
import { AppError } from '../middleware/errorHandler.js';
import { createRepairIntake } from '../services/repairIntakeService.js';
import { INWARD_CHECKLIST_CONFIG } from '../utils/checklistConstants.js';
import { requestCustomerVerification, verifyCustomerDetails, getVerifiedIntakeCustomer } from '../services/intakeCustomerVerificationService.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACCESSORIES = ['SIM Card', 'Original Charger', 'Cable', 'Protective Case'];
const invalid = (message) => { throw new AppError(message, 400, 'INVALID_INTAKE'); };
const text = (value, label, max = 150, min = 0) => {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') invalid(`${label} must be text.`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) invalid(`${label} must contain ${min} to ${max} characters.`);
  // These values are also used by existing HTML/PDF document templates.
  if (/<\s*[a-z!/?]/i.test(clean) || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(clean)) invalid(`${label} cannot contain HTML markup or control characters.`);
  return clean;
};
const object = (value, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${label} is required.`);
  return value;
};
const phone = (value, label, required = false) => {
  const clean = text(value, label, 10, required ? 10 : 0);
  if (clean && !/^\d{10}$/.test(clean)) invalid(`${label} must be 10 digits.`);
  return clean;
};
const date = (value, label, pastOnly = false) => {
  const clean = text(value, label, 10);
  if (!clean) return null;
  const parsed = new Date(`${clean}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== clean || clean < '1900-01-01' || (pastOnly && parsed.getTime() > Date.now())) {
    invalid(`${label} must be a valid${pastOnly ? ' past' : ''} date.`);
  }
  return clean;
};

async function intakeShop(id) {
  const shop = await db.shops.getProfile();
  // Follow the application's active shop rather than accepting a caller's tenant.
  if (!shop?.id || (id && id !== shop.id)) throw new AppError('This shop intake link is unavailable. Please ask the shop for a new QR code.', 404, 'INTAKE_NOT_FOUND');
  return shop;
}

function publicShop(shop) {
  shop = getShopDetails(shop);
  return {
    id: shop.id, name: shop.name, tagline: shop.tagline, phone: shop.phone, address: shop.address,
    city: shop.city, logo_url: shop.logo_url, logo_url_dark: shop.logo_url_dark,
    website: shop.website, instagram_url: shop.instagram_url, facebook_url: shop.facebook_url,
    instagram_qr_url: shop.instagram_qr_url, terms_conditions: shop.terms_conditions || '',
  };
}

export const getIntakeShop = async (req, res, next) => {
  try {
    const shop = await intakeShop(req.params.shopId);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { shop: publicShop(shop) } });
  } catch (error) { next(error); }
};

export const requestIntakeCustomerLookup = async (req, res, next) => {
  try {
    const shop = await intakeShop(req.params.shopId);
    const body = object(req.body, 'Contact details');
    const primaryPhone = phone(body.phone, 'Phone number', true);
    const email = text(body.email, 'Email address', 254, 3);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Please enter your saved email address.');
    const result = await requestCustomerVerification(shop, primaryPhone, email);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
};

export const verifyIntakeCustomer = async (req, res, next) => {
  try {
    const shop = await intakeShop(req.params.shopId);
    const result = await verifyCustomerDetails(shop, req.body?.token);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: result });
  } catch (error) { next(error); }
};

function newCustomer(c) {
  const email = text(c.email, 'Email address', 254, 3);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Please enter a valid email address.');
  const primaryPhone = phone(c.phone, 'Phone number', true);
  return {
    full_name: text(c.full_name, 'Full name', 255, 1), phone: primaryPhone, email,
    whatsapp_number: phone(c.whatsapp_number, 'WhatsApp number') || primaryPhone,
    alternate_phone: phone(c.alternate_phone, 'Alternate phone'),
    alternate_whatsapp: phone(c.alternate_whatsapp, 'Alternate WhatsApp number'),
    gender: 'male', user_type: 'End User',
    address: text(c.address, 'Address', 500), city: text(c.city, 'City', 100),
    state: text(c.state, 'State', 100), postal_code: text(c.postal_code, 'Postal code', 20),
    date_of_birth: date(c.date_of_birth, 'Date of birth', true),
    notes: text(c.notes, 'Customer notes', 2000),
  };
}

export const submitRepairIntake = async (req, res, next) => {
  try {
    const shop = await intakeShop(req.params.shopId);
    const body = object(req.body, 'Repair details');
    if (typeof body.submission_id !== 'string' || !UUID.test(body.submission_id)) invalid('Please reopen the form to start a valid submission.');
    if (body.consent !== true) invalid('Please confirm that the details are correct.');
    if (body.website) invalid('Unable to accept this submission.');
    const c = object(body.customer, 'Customer details');
    const d = object(body.device, 'Device details');
    const imei = text(d.imei, 'IMEI', 15);
    if (imei && !/^\d{15}$/.test(imei)) invalid('IMEI must be exactly 15 digits.');
    const device = {
      brand: text(d.brand, 'Device brand', 100, 1), model: text(d.model, 'Device model', 150, 1),
      color: text(d.color, 'Color', 50), storage_capacity: text(d.storage_capacity, 'Storage', 50), imei,
      serial_number: text(d.serial_number, 'Serial number', 100), passcode: text(d.passcode, 'Device PIN', 100),
      operating_system: text(d.operating_system, 'Operating system', 30) || 'Android',
      invoice_date: date(d.invoice_date, 'Purchase date'), invoice_number: text(d.invoice_number, 'Purchase invoice number', 100),
      expiry_date: date(d.expiry_date, 'Warranty expiry date'), cosmetic_condition: text(d.cosmetic_condition, 'Cosmetic condition', 100) || 'Wear And Tear',
    };
    const reported = body.condition === undefined ? {} : object(body.condition, 'Device condition');
    const checklist = {};
    const values = reported.checklist === undefined ? {} : object(reported.checklist, 'Condition checklist');
    for (const item of INWARD_CHECKLIST_CONFIG) {
      const value = values[item.key];
      if (value !== undefined && !['Yes', 'No', 'Not sure'].includes(value)) invalid('Please select a valid device condition.');
      if (value === 'Yes' || value === 'No') checklist[item.key] = value;
    }
    if (reported.water_damage !== undefined && typeof reported.water_damage !== 'boolean') invalid('Please select a valid water damage option.');
    const conditionNotes = text(reported.notes, 'Condition notes', 2000);
    const condition = {
      ...checklist, checklist, water_damage: reported.water_damage === true,
      notes: `Customer-reported condition; staff inspection pending.${conditionNotes ? `\n${conditionNotes}` : ''}`,
    };
    const accessories = body.accessories_received ?? [];
    if (!Array.isArray(accessories) || accessories.length > ACCESSORIES.length || accessories.some(item => !ACCESSORIES.includes(item))) invalid('Please choose accessories from the list.');
    const existingCustomer = body.customer_token
      ? await getVerifiedIntakeCustomer(shop, body.customer_token, c.id)
      : null;
    const customer = existingCustomer ? { id: existingCustomer.id } : newCustomer(c);
    const receipt = await createRepairIntake({
      shop, submissionId: body.submission_id.toLowerCase(), customer, device, condition,
      existingCustomer,
      accessories: [...new Set(accessories)], complaint: text(body.customer_complaint, 'Reported issue', 4000, 5),
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ success: true, data: { receipt } });
  } catch (error) { next(error); }
};
