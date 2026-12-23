import { z } from 'zod';
import { db } from '../db/db.js';
import { AppError } from '../middleware/errorHandler.js';
import { resolveAuthorizedShop } from './googleBusinessController.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTRY_TYPES = ['GOT', 'GIVE'];
const PAYMENT_MODES = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'];

export const GIVE_SUGGESTIONS = [
  'Shop Rent',
  'Shop Maintenance',
  'Nasto',
  'Other Transfer',
  'Electricity / WiFi Bill',
  'Parts / Tools Purchase',
  'Staff Advance',
];

export const GOT_SUGGESTIONS = [
  'Owner Deposit / Opening Cash',
  'Quick Service / Cash',
  'Bank Withdrawal',
  'Scrap / Old Parts Sale',
  'Other Income',
];

const recentSubmitGuard = new Map();
const isDuplicateExpenseSubmit = (userId, shopId, entryType, category, amount) => {
  const key = `${userId || 'anon'}_${shopId}_${entryType}_${category}_${Number(amount).toFixed(2)}`;
  const now = Date.now();
  const prev = recentSubmitGuard.get(key);
  if (prev && now - prev < 3000) return true;
  recentSubmitGuard.set(key, now);
  if (recentSubmitGuard.size > 200) {
    for (const [k, ts] of recentSubmitGuard.entries()) {
      if (now - ts > 10000) recentSubmitGuard.delete(k);
    }
  }
  return false;
};

const createExpenseSchema = z.object({
  entry_type: z.enum(ENTRY_TYPES),
  category: z.string().trim().min(2, 'Category / expense title is required (min 2 chars)').max(120),
  amount: z.coerce.number().positive('Amount must be greater than 0').max(9999999.99, 'Amount exceeds limit'),
  payment_mode: z.enum(PAYMENT_MODES).optional().default('CASH'),
  description: z.string().trim().max(1000).optional().default(''),
  reference_no: z.string().trim().max(100).optional().default(''),
  entry_date: z.string().trim().max(60).optional(),
});

const updateExpenseSchema = z.object({
  entry_type: z.enum(ENTRY_TYPES).optional(),
  category: z.string().trim().min(2, 'Category / title must be at least 2 characters').max(120).optional(),
  amount: z.coerce.number().positive('Amount must be greater than 0').max(9999999.99).optional(),
  payment_mode: z.enum(PAYMENT_MODES).optional(),
  description: z.string().trim().max(1000).optional(),
  reference_no: z.string().trim().max(100).optional(),
  entry_date: z.string().trim().max(60).optional(),
});

const bulkDeleteSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1, 'Select at least one entry to delete').max(500),
});

export const listExpenseEntries = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const {
      search = '',
      entryType = 'ALL',
      sourceType = 'ALL',
      category = 'ALL',
      paymentMode = 'ALL',
      startDate = '',
      endDate = '',
      page = 1,
      limit = 25,
      all = '',
    } = req.query;

    const result = await db.expenseEntries.listUnified(shop.id, {
      search: String(search),
      entryType: String(entryType),
      sourceType: String(sourceType),
      category: String(category),
      paymentMode: String(paymentMode),
      startDate: String(startDate),
      endDate: String(endDate),
      page: parseInt(page, 10) || 1,
      limit: parseInt(limit, 10) || 25,
      all: all === 'true',
    });

    res.json({
      success: true,
      data: {
        ...result,
        suggestions: {
          give: GIVE_SUGGESTIONS,
          got: GOT_SUGGESTIONS,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createExpenseEntry = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const parsed = createExpenseSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError(parsed.error.issues[0]?.message || 'Invalid expense entry payload.', 400, 'VALIDATION_ERROR');
    }

    const { entry_type, category, amount, payment_mode, description, reference_no, entry_date } = parsed.data;

    if (isDuplicateExpenseSubmit(req.user?.id, shop.id, entry_type, category, amount)) {
      throw new AppError('Duplicate submission detected. Please wait a moment before submitting again.', 409, 'DUPLICATE_EXPENSE_ENTRY');
    }

    const entry = await db.expenseEntries.create(shop.id, {
      entry_type,
      category,
      amount,
      payment_mode,
      description,
      reference_no,
      entry_date: entry_date || new Date().toISOString(),
      created_by_user_id: req.user?.id || null,
      created_by_name: req.user?.full_name || 'Staff',
    });

    res.status(201).json({
      success: true,
      message: `${entry_type === 'GIVE' ? 'Give Money' : 'Got Money'} entry (${category}) saved.`,
      data: { entry },
    });
  } catch (err) {
    if (err.statusCode) return next(err);
    next(err);
  }
};

export const updateExpenseEntry = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { id } = req.params;

    if (String(id || '').startsWith('auto-')) {
      throw new AppError(
        'Auto-generated repair/sale entries can only be edited from their Repair Job or Sales Invoice.',
        400,
        'AUTO_ENTRY_READONLY'
      );
    }
    if (!UUID_REGEX.test(String(id || ''))) {
      throw new AppError('Invalid expense entry ID.', 400, 'INVALID_ID');
    }

    const parsed = updateExpenseSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError(parsed.error.issues[0]?.message || 'Invalid update payload.', 400, 'VALIDATION_ERROR');
    }

    const updated = await db.expenseEntries.update(id, shop.id, parsed.data);
    if (!updated) {
      throw new AppError('Expense entry not found.', 404, 'EXPENSE_ENTRY_NOT_FOUND');
    }

    res.json({
      success: true,
      message: 'Entry updated successfully.',
      data: { entry: updated },
    });
  } catch (err) {
    if (err.statusCode) return next(err);
    next(err);
  }
};

export const deleteExpenseEntry = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { id } = req.params;

    if (String(id || '').startsWith('auto-')) {
      throw new AppError(
        'Auto-generated repair/sale entries cannot be deleted here. Delete the payment or sale invoice if needed.',
        400,
        'AUTO_ENTRY_READONLY'
      );
    }
    if (!UUID_REGEX.test(String(id || ''))) {
      throw new AppError('Invalid expense entry ID.', 400, 'INVALID_ID');
    }

    const deleted = await db.expenseEntries.delete(id, shop.id);
    if (!deleted) {
      throw new AppError('Expense entry not found.', 404, 'EXPENSE_ENTRY_NOT_FOUND');
    }

    res.json({
      success: true,
      message: 'Entry deleted successfully.',
    });
  } catch (err) {
    if (err.statusCode) return next(err);
    next(err);
  }
};

export const bulkDeleteExpenseEntries = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const parsed = bulkDeleteSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError(parsed.error.issues[0]?.message || 'Select at least one entry to delete.', 400, 'VALIDATION_ERROR');
    }

    const uniqueIds = Array.from(new Set(parsed.data.ids));
    const autoIds = [];
    const manualIds = [];
    for (const id of uniqueIds) {
      if (id.startsWith('auto-')) {
        autoIds.push(id);
      } else if (UUID_REGEX.test(id)) {
        manualIds.push(id);
      } else {
        throw new AppError(`Invalid expense entry ID: ${id}`, 400, 'INVALID_ID');
      }
    }

    if (manualIds.length === 0) {
      throw new AppError(
        'Auto-generated repair/sale entries cannot be deleted here. Delete the payment or sale invoice if needed.',
        400,
        'AUTO_ENTRY_READONLY'
      );
    }

    const deletedCount = await db.expenseEntries.bulkDelete(manualIds, shop.id);
    if (deletedCount === 0) {
      throw new AppError('No matching manual expense entries found to delete.', 404, 'EXPENSE_ENTRY_NOT_FOUND');
    }

    res.json({
      success: true,
      message: `${deletedCount} entry(s) deleted successfully.`,
      data: {
        deletedCount,
        skippedAutoCount: autoIds.length,
      },
    });
  } catch (err) {
    if (err.statusCode) return next(err);
    next(err);
  }
};
