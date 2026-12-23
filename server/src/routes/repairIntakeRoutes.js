import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticateToken } from '../middleware/auth.js';
import { requireStaffOrAdmin } from '../middleware/roleGuard.js';
import { requireIntakeLocation } from '../middleware/intakeLocation.js';
import { getIntakeShop, submitRepairIntake, requestIntakeCustomerLookup, verifyIntakeCustomer } from '../controllers/repairIntakeController.js';

const router = express.Router();
const readLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many repair submissions from this network. Please ask the shop for help or try again in 15 minutes.', code: 'RATE_LIMIT_EXCEEDED' },
});
const lookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: 'Too many verification requests. Please wait a few minutes or ask the shop for help.', code: 'RATE_LIMIT_EXCEEDED' },
});

router.get('/shop', authenticateToken, requireStaffOrAdmin, getIntakeShop);
router.post('/:shopId/location', readLimiter, requireIntakeLocation, getIntakeShop);
router.post('/:shopId/customer-lookup', lookupLimiter, requireIntakeLocation, requestIntakeCustomerLookup);
router.post('/:shopId/customer-verify', readLimiter, requireIntakeLocation, verifyIntakeCustomer);
router.get('/:shopId', readLimiter, getIntakeShop);
router.post('/:shopId', submitLimiter, requireIntakeLocation, submitRepairIntake);

export default router;
