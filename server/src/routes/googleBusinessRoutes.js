import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticateToken } from '../middleware/auth.js';
import { requireAdmin, requireRoles } from '../middleware/roleGuard.js';
import {
  initiateGoogleOAuth,
  handleGoogleOAuthCallback,
  getGoogleBusinessStatus,
  getGoogleBusinessLocations,
  selectGoogleBusinessLocation,
  updateGoogleBusinessSettings,
  disconnectGoogleBusiness,
  getGoogleBusinessReviews,
  triggerManualGoogleReviewSync,
  retryGoogleBusinessReviewReply,
  regenerateGoogleBusinessReviewDraft,
  approveGoogleBusinessReviewReply,
  handleGooglePubSubWebhook,
} from '../controllers/googleBusinessController.js';

const router = express.Router();

const syncRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 15,
  message: {
    success: false,
    message: 'Too many manual review sync requests. Please wait a minute before syncing again.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const oauthCallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
});

// Public OAuth 2.0 Callback & Verified Google Pub/Sub Push Webhook
router.get('/oauth/callback', oauthCallbackLimiter, handleGoogleOAuthCallback);
router.post('/webhook/pubsub', oauthCallbackLimiter, handleGooglePubSubWebhook);

// Protected Shop Routes
router.get('/oauth/connect', authenticateToken, requireAdmin, initiateGoogleOAuth);
router.get('/status', authenticateToken, requireRoles(['admin', 'developer', 'staff']), getGoogleBusinessStatus);
router.get('/locations', authenticateToken, requireAdmin, getGoogleBusinessLocations);
router.post('/locations/select', authenticateToken, requireAdmin, selectGoogleBusinessLocation);
router.put('/settings', authenticateToken, requireAdmin, updateGoogleBusinessSettings);
router.post('/disconnect', authenticateToken, requireAdmin, disconnectGoogleBusiness);

// Reviews & Publishing Management
router.get('/reviews', authenticateToken, requireRoles(['admin', 'developer', 'staff']), getGoogleBusinessReviews);
router.post('/sync', authenticateToken, requireAdmin, syncRateLimiter, triggerManualGoogleReviewSync);
router.post('/reviews/:id/retry', authenticateToken, requireAdmin, retryGoogleBusinessReviewReply);
router.post('/reviews/:id/generate-draft', authenticateToken, requireAdmin, regenerateGoogleBusinessReviewDraft);
router.post('/reviews/:id/approve', authenticateToken, requireAdmin, approveGoogleBusinessReviewReply);

export default router;
