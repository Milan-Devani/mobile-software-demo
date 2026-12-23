import { z } from 'zod';
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  encryptOAuthToken,
  decryptOAuthToken,
  createSignedOAuthState,
  verifySignedOAuthState,
  timingSafeTokenEqual,
} from '../services/googleTokenCrypto.js';
import {
  getGoogleBusinessOAuthConfig,
  buildGoogleBusinessAuthUrl,
  exchangeGoogleBusinessCode,
  fetchGoogleUserEmail,
  listAuthorizedBusinessLocations,
  revokeGoogleTokenBestEffort,
  logGbpEvent,
} from '../services/googleBusinessApiService.js';
import {
  syncShopGoogleReviews,
  approveAndPublishReview,
  retryFailedReviewReply,
  regenerateReviewReplyDraft,
} from '../services/googleReviewSyncService.js';
import { getGoogleReviewSchedulerInfo } from '../services/googleReviewSyncScheduler.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const updateSettingsSchema = z.object({
  auto_reply_enabled: z.boolean().optional(),
  reply_language: z.enum(['AUTO', 'English', 'Hindi', 'Gujarati']).optional(),
  reply_tone: z.enum(['PROFESSIONAL', 'FRIENDLY', 'FORMAL']).optional(),
  custom_instructions: z.string().max(500).optional(),
  require_negative_approval: z.boolean().optional(),
  negative_rating_threshold: z.number().int().min(1).max(4).optional(),
});

const selectLocationSchema = z.object({
  location_resource_name: z.string().min(5).max(500),
});

const approveReplySchema = z.object({
  reply_text: z.string().min(5).max(3500).optional(),
});

/**
 * Verifies shop-level access for the authenticated user.
 * Never trusts frontend-supplied shopId unless authorized.
 */
export async function resolveAuthorizedShop(req) {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }

  const rawRequestedShopId = req.query?.shopId || req.body?.shopId || null;
  const requestedShopId = rawRequestedShopId ? String(rawRequestedShopId).trim() : null;

  if (requestedShopId && !UUID_REGEX.test(requestedShopId)) {
    throw new AppError('Invalid shopId format.', 400, 'INVALID_SHOP_ID');
  }

  // User explicitly bound to a specific shop tenant
  if (req.user.shop_id) {
    if (requestedShopId && requestedShopId !== req.user.shop_id) {
      throw new AppError('Forbidden: You do not have access to the requested shop.', 403, 'SHOP_ACCESS_DENIED');
    }
    const assignedShop = await db.shops.findById(req.user.shop_id);
    if (!assignedShop) {
      throw new AppError('Assigned shop record was not found.', 404, 'SHOP_NOT_FOUND');
    }
    return assignedShop;
  }

  // Default shop lookup for unassigned accounts
  const primaryShop = await db.shops.getProfile();
  if (!requestedShopId || (primaryShop && requestedShopId === primaryShop.id)) {
    if (!primaryShop) {
      throw new AppError('Shop profile is not initialized.', 404, 'SHOP_NOT_FOUND');
    }
    return primaryShop;
  }

  // Only admin/developer without a pinned shop_id may manage secondary shop rows
  if (!['admin', 'developer'].includes(req.user.role_id)) {
    throw new AppError('Forbidden: Insufficient permissions for target shop.', 403, 'SHOP_ACCESS_DENIED');
  }

  const targetShop = await db.shops.findById(requestedShopId);
  if (!targetShop) {
    throw new AppError('Requested shop was not found.', 404, 'SHOP_NOT_FOUND');
  }
  return targetShop;
}

function resolveSafeClientRedirectBase(req) {
  const configured = (env.CLIENT_URL || env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const candidate = req.query?.clientOrigin || req.get('origin') || '';
  if (!candidate || typeof candidate !== 'string') return configured;

  try {
    const parsed = new URL(candidate);
    const cleanOrigin = `${parsed.protocol}//${parsed.host}`;
    const allowed = new Set(
      [env.CLIENT_URL, env.APP_URL, 'http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000']
        .filter(Boolean)
        .map((u) => u.replace(/\/+$/, ''))
    );
    if (allowed.has(cleanOrigin) || cleanOrigin.startsWith('http://localhost:')) {
      return cleanOrigin;
    }
  } catch (_) {}
  return configured;
}

function resolveApiOrigin(req) {
  if (env.GOOGLE_BUSINESS_REDIRECT_URI) return null;
  if (env.API_URL && !env.API_URL.includes('localhost')) return env.API_URL;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host');
  return host ? `${proto}://${host}` : env.API_URL;
}

export const initiateGoogleOAuth = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const clientRedirectBase = resolveSafeClientRedirectBase(req);
    const apiOrigin = resolveApiOrigin(req);

    const { state, nonceHash, expiresAtIso } = createSignedOAuthState({
      shopId: shop.id,
      userId: req.user.id,
    });

    const { authUrl, redirectUri } = buildGoogleBusinessAuthUrl({
      state,
      apiBaseOverride: apiOrigin,
    });

    await db.googleBusinessConnections.upsertByShopId(shop.id, {
      oauth_state_hash: nonceHash,
      oauth_state_expires_at: expiresAtIso,
      oauth_client_redirect: clientRedirectBase,
    });

    logGbpEvent('info', 'oauth_initiated', { shopId: shop.id, userId: req.user.id });
    res.json({
      success: true,
      data: { authUrl, redirectUri, shopId: shop.id },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_OAUTH_ERROR'));
    next(err);
  }
};

export const handleGoogleOAuthCallback = async (req, res) => {
  const defaultClientBase = (env.CLIENT_URL || env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const redirectWithParams = (base, paramsObj) => {
    const qs = new URLSearchParams({ tab: 'google-reviews', ...paramsObj }).toString();
    return res.redirect(302, `${base}/settings?${qs}`);
  };

  try {
    const { code, state, error: oauthError } = req.query;
    const verified = verifySignedOAuthState(String(state || ''));
    if (!verified.valid || !verified.shopId) {
      return redirectWithParams(defaultClientBase, { gbp_error: verified.error || 'Invalid OAuth state.' });
    }

    const shopId = verified.shopId;
    const existingConn = await db.googleBusinessConnections.getByShopId(shopId);
    const targetClientBase = existingConn?.oauth_client_redirect || defaultClientBase;

    const expiresMs = existingConn?.oauth_state_expires_at ? new Date(existingConn.oauth_state_expires_at).getTime() : 0;
    if (
      !existingConn?.oauth_state_hash ||
      existingConn.oauth_state_hash !== verified.nonceHash ||
      !expiresMs ||
      Date.now() > expiresMs
    ) {
      return redirectWithParams(targetClientBase, {
        gbp_error: 'OAuth session expired or already used. Please click Connect Google Account again.',
      });
    }

    await db.googleBusinessConnections.upsertByShopId(shopId, {
      oauth_state_hash: null,
      oauth_state_expires_at: null,
    });

    if (oauthError) {
      return redirectWithParams(targetClientBase, {
        gbp_error: oauthError === 'access_denied' ? 'Google authorization was cancelled.' : String(oauthError),
      });
    }

    if (!code || typeof code !== 'string') {
      return redirectWithParams(targetClientBase, { gbp_error: 'Authorization code missing from Google callback.' });
    }

    const tokens = await exchangeGoogleBusinessCode({ code: code.trim(), apiBaseOverride: resolveApiOrigin(req) });
    if (!tokens?.access_token) {
      return redirectWithParams(targetClientBase, { gbp_error: 'Failed to obtain access token from Google.' });
    }

    const encryptedAccess = encryptOAuthToken(tokens.access_token);
    const encryptedRefresh = tokens.refresh_token
      ? encryptOAuthToken(tokens.refresh_token)
      : existingConn.encrypted_refresh_token;

    if (!encryptedRefresh) {
      return redirectWithParams(targetClientBase, {
        gbp_error: 'Google did not issue a refresh token. Please revoke app permission in your Google Account and reconnect.',
      });
    }

    const expiryIso = tokens.expiry_date
      ? new Date(tokens.expiry_date).toISOString()
      : new Date(Date.now() + Number(tokens.expires_in || 3500) * 1000).toISOString();

    const accountEmail = await fetchGoogleUserEmail(tokens.access_token);

    await db.googleBusinessConnections.upsertByShopId(shopId, {
      encrypted_access_token: encryptedAccess,
      encrypted_refresh_token: encryptedRefresh,
      token_expiry_at: expiryIso,
      oauth_scopes: tokens.scope || null,
      google_account_email: accountEmail || existingConn.google_account_email || null,
      connected_by_user_id: verified.userId || null,
      connected_at: new Date().toISOString(),
      disconnected_at: null,
      last_error: null,
      last_error_code: null,
    });

    let locations = [];
    let locWarning = null;
    try {
      locations = await listAuthorizedBusinessLocations(shopId);
    } catch (locErr) {
      locWarning = locErr?.response?.data?.error?.message || locErr.message;
      logGbpEvent('warn', 'oauth_callback_locations_warning', { shopId, error: locWarning });
    }

    const stillValidSelected =
      existingConn.location_resource_name &&
      locations.some((l) => l.location_resource_name === existingConn.location_resource_name);

    await db.googleBusinessConnections.upsertByShopId(shopId, {
      available_locations: locations,
      connection_status: stillValidSelected ? 'CONNECTED' : 'CONNECTED_SELECT_LOCATION',
      ...(stillValidSelected
        ? {}
        : {
            location_id: null,
            location_resource_name: null,
            business_name: null,
            location_address: null,
            auto_reply_enabled: false,
          }),
      last_error: locWarning ? `Connected, but could not list locations yet: ${locWarning.slice(0, 200)}` : null,
      last_error_code: locWarning ? 'LOCATIONS_FETCH_WARNING' : null,
    });

    logGbpEvent('info', 'oauth_connected', { shopId, locationsFound: locations.length });
    return redirectWithParams(targetClientBase, { gbp_connected: '1' });
  } catch (err) {
    logGbpEvent('error', 'oauth_callback_failed', { error: err.message });
    return redirectWithParams(defaultClientBase, {
      gbp_error: 'Failed to complete Google connection. Please check Google Cloud OAuth configuration.',
    });
  }
};

export const getGoogleBusinessStatus = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const connection = await db.googleBusinessConnections.getPublicByShopId(shop.id);
    const stats = await db.googleBusinessReviews.getStatsByShop(shop.id);
    const oauthConfig = getGoogleBusinessOAuthConfig(resolveApiOrigin(req));
    const scheduler = getGoogleReviewSchedulerInfo();

    res.json({
      success: true,
      data: {
        shop: { id: shop.id, name: shop.name },
        connection,
        stats,
        scheduler,
        oauth_configured: oauthConfig.isConfigured,
        redirect_uri: oauthConfig.redirectUri,
        gemini_configured: Boolean(env.GEMINI_API_KEY || env.GROQ_API_KEY || env.OPENROUTER_API_KEY),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getGoogleBusinessLocations = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const rawConn = await db.googleBusinessConnections.getByShopId(shop.id);
    if (!rawConn || (!rawConn.encrypted_refresh_token && !rawConn.encrypted_access_token)) {
      throw new AppError('Please connect your Google Account first.', 400, 'GBP_NOT_CONNECTED');
    }

    const locations = await listAuthorizedBusinessLocations(shop.id);
    await db.googleBusinessConnections.upsertByShopId(shop.id, {
      available_locations: locations,
      last_error: null,
      last_error_code: null,
    });

    res.json({
      success: true,
      data: {
        locations,
        selected_location_resource_name: rawConn.location_resource_name || null,
      },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_LOCATIONS_ERROR'));
    next(err);
  }
};

export const selectGoogleBusinessLocation = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const parsed = selectLocationSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError('Valid location_resource_name is required.', 400, 'VALIDATION_ERROR');
    }

    const rawConn = await db.googleBusinessConnections.getByShopId(shop.id);
    if (!rawConn || (!rawConn.encrypted_refresh_token && !rawConn.encrypted_access_token)) {
      throw new AppError('Google Account is not connected.', 400, 'GBP_NOT_CONNECTED');
    }

    let available = Array.isArray(rawConn.available_locations) ? rawConn.available_locations : [];
    if (!available.some((l) => l.location_resource_name === parsed.data.location_resource_name)) {
      available = await listAuthorizedBusinessLocations(shop.id);
    }

    const match = available.find((l) => l.location_resource_name === parsed.data.location_resource_name);
    if (!match) {
      throw new AppError(
        'Selected location is not in the authorized Google Business Profile locations for this account.',
        403,
        'UNAUTHORIZED_LOCATION'
      );
    }

    await db.googleBusinessConnections.upsertByShopId(shop.id, {
      available_locations: available,
      google_account_id: match.account_id,
      google_account_name: match.account_name,
      location_id: match.location_id,
      location_resource_name: match.location_resource_name,
      business_name: match.business_name,
      location_address: match.address || '',
      maps_uri: match.maps_uri || null,
      new_review_uri: match.new_review_uri || null,
      connection_status: 'CONNECTED',
      last_error: null,
      last_error_code: null,
    });

    const publicConn = await db.googleBusinessConnections.getPublicByShopId(shop.id);
    logGbpEvent('info', 'location_selected', { shopId: shop.id, location: match.location_resource_name });

    res.json({
      success: true,
      message: `Selected business location "${match.business_name}".`,
      data: { connection: publicConn },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_SELECT_ERROR'));
    next(err);
  }
};

export const updateGoogleBusinessSettings = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const parsed = updateSettingsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError(
        parsed.error.issues[0]?.message || 'Invalid auto-reply configuration payload.',
        400,
        'VALIDATION_ERROR'
      );
    }

    const rawConn = await db.googleBusinessConnections.getByShopId(shop.id);
    if (parsed.data.auto_reply_enabled === true) {
      if (rawConn.connection_status !== 'CONNECTED' || !rawConn.location_resource_name) {
        throw new AppError(
          'Connect a Google Account and select a Business Profile location before enabling automatic replies.',
          400,
          'LOCATION_REQUIRED_FOR_AUTO_REPLY'
        );
      }
    }

    const updates = {};
    if (parsed.data.auto_reply_enabled !== undefined) updates.auto_reply_enabled = parsed.data.auto_reply_enabled;
    if (parsed.data.reply_language !== undefined) updates.reply_language = parsed.data.reply_language;
    if (parsed.data.reply_tone !== undefined) updates.reply_tone = parsed.data.reply_tone;
    if (parsed.data.custom_instructions !== undefined) {
      updates.custom_instructions = parsed.data.custom_instructions.trim();
    }
    if (parsed.data.require_negative_approval !== undefined) {
      updates.require_negative_approval = parsed.data.require_negative_approval;
    }
    if (parsed.data.negative_rating_threshold !== undefined) {
      updates.negative_rating_threshold = parsed.data.negative_rating_threshold;
    }

    await db.googleBusinessConnections.upsertByShopId(shop.id, updates);
    const publicConn = await db.googleBusinessConnections.getPublicByShopId(shop.id);

    res.json({
      success: true,
      message: 'Google Review auto-reply settings saved.',
      data: { connection: publicConn },
    });
  } catch (err) {
    next(err);
  }
};

export const disconnectGoogleBusiness = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const rawConn = await db.googleBusinessConnections.getByShopId(shop.id);

    // Best-effort revoke at Google before wiping stored encrypted tokens
    if (rawConn?.encrypted_refresh_token) {
      try {
        const plainRefresh = decryptOAuthToken(rawConn.encrypted_refresh_token);
        await revokeGoogleTokenBestEffort(plainRefresh);
      } catch (_) {}
    } else if (rawConn?.encrypted_access_token) {
      try {
        const plainAccess = decryptOAuthToken(rawConn.encrypted_access_token);
        await revokeGoogleTokenBestEffort(plainAccess);
      } catch (_) {}
    }

    await db.googleBusinessConnections.upsertByShopId(shop.id, {
      connection_status: 'DISCONNECTED',
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      token_expiry_at: null,
      oauth_scopes: null,
      oauth_state_hash: null,
      oauth_state_expires_at: null,
      google_account_email: null,
      google_account_id: null,
      google_account_name: null,
      location_id: null,
      location_resource_name: null,
      business_name: null,
      location_address: null,
      maps_uri: null,
      new_review_uri: null,
      available_locations: [],
      auto_reply_enabled: false,
      sync_status: 'IDLE',
      sync_lock_until: null,
      last_error: null,
      last_error_code: null,
      disconnected_at: new Date().toISOString(),
    });

    const publicConn = await db.googleBusinessConnections.getPublicByShopId(shop.id);
    logGbpEvent('info', 'oauth_disconnected', { shopId: shop.id, userId: req.user.id });

    res.json({
      success: true,
      message: 'Google Business Profile disconnected and automatic replies stopped.',
      data: { connection: publicConn },
    });
  } catch (err) {
    next(err);
  }
};

export const getGoogleBusinessReviews = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { page = 1, limit = 20, status = 'ALL', rating = 'ALL', search = '' } = req.query;

    const result = await db.googleBusinessReviews.listByShop(shop.id, {
      page: parseInt(page, 10) || 1,
      limit: parseInt(limit, 10) || 20,
      status: String(status),
      rating: String(rating),
      search: String(search),
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
};

export const triggerManualGoogleReviewSync = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const conn = await db.googleBusinessConnections.getByShopId(shop.id);
    if (!conn || conn.connection_status !== 'CONNECTED' || !conn.location_resource_name) {
      throw new AppError(
        'Please connect your Google Account and select a Business Profile location before synchronizing.',
        400,
        'GBP_NOT_READY'
      );
    }

    const summary = await syncShopGoogleReviews(shop.id, { trigger: 'MANUAL' });
    if (summary.skipped) {
      return res.status(409).json({
        success: false,
        message: summary.reason || 'A synchronization is already in progress for this shop.',
        code: 'SYNC_IN_PROGRESS',
      });
    }

    const publicConn = await db.googleBusinessConnections.getPublicByShopId(shop.id);
    const stats = await db.googleBusinessReviews.getStatsByShop(shop.id);

    res.json({
      success: true,
      message: `Synchronized ${summary.fetched} review(s). Auto-published: ${summary.published}, Needs approval: ${summary.needsApproval}.`,
      data: {
        summary,
        connection: publicConn,
        stats,
      },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_SYNC_ERROR'));
    next(err);
  }
};

export const retryGoogleBusinessReviewReply = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { id } = req.params;
    const updated = await retryFailedReviewReply({ shopId: shop.id, reviewId: id });
    const succeeded = updated?.reply_status === 'PUBLISHED';

    res.json({
      success: true,
      message: succeeded
        ? 'Reply published to Google Business Profile!'
        : `Reply status: ${updated?.reply_status}${updated?.last_error ? ` (${updated.last_error})` : ''}`,
      data: { review: updated },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_RETRY_ERROR'));
    next(err);
  }
};

export const regenerateGoogleBusinessReviewDraft = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { id } = req.params;
    const updated = await regenerateReviewReplyDraft({ shopId: shop.id, reviewId: id });

    res.json({
      success: true,
      message: 'Generated a fresh AI reply draft.',
      data: { review: updated },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_DRAFT_ERROR'));
    next(err);
  }
};

export const approveGoogleBusinessReviewReply = async (req, res, next) => {
  try {
    const shop = await resolveAuthorizedShop(req);
    const { id } = req.params;
    const parsed = approveReplySchema.safeParse(req.body || {});
    if (!parsed.success) {
      throw new AppError(
        parsed.error.issues[0]?.message || 'Reply text must be between 5 and 3500 characters.',
        400,
        'VALIDATION_ERROR'
      );
    }

    const updated = await approveAndPublishReview({
      shopId: shop.id,
      reviewId: id,
      replyText: parsed.data.reply_text,
      userId: req.user.id,
    });

    res.json({
      success: true,
      message: 'Reply approved and published to Google Business Profile!',
      data: { review: updated },
    });
  } catch (err) {
    if (err.statusCode) return next(new AppError(err.message, err.statusCode, err.code || 'GBP_APPROVE_ERROR'));
    next(err);
  }
};

/**
 * Optional Google Cloud Pub/Sub Push Notification Webhook for real-time NEW_REVIEW / UPDATED_REVIEW events.
 */
export const handleGooglePubSubWebhook = async (req, res, next) => {
  try {
    const expectedToken = env.GOOGLE_PUBSUB_VERIFICATION_TOKEN;
    if (!expectedToken) {
      return res.status(503).json({
        success: false,
        message: 'Google Pub/Sub webhook token is not configured.',
      });
    }

    const providedToken = String(req.query?.token || req.headers['x-goog-pubsub-token'] || '');
    if (!timingSafeTokenEqual(providedToken, expectedToken)) {
      return res.status(401).json({ success: false, message: 'Invalid webhook verification token.' });
    }

    const rawData = req.body?.message?.data;
    if (!rawData || typeof rawData !== 'string') {
      return res.status(200).json({ success: true, ignored: true });
    }

    let notification = null;
    try {
      notification = JSON.parse(Buffer.from(rawData, 'base64').toString('utf8'));
    } catch (_) {
      return res.status(400).json({ success: false, message: 'Malformed Pub/Sub base64 payload.' });
    }

    const locationName = notification?.locationName || notification?.review?.split('/reviews/')[0] || '';
    if (locationName) {
      const activeConns = await db.googleBusinessConnections.listActiveForSync();
      for (const conn of activeConns) {
        if (
          conn.location_resource_name === locationName ||
          (conn.location_id && locationName.endsWith(conn.location_id))
        ) {
          syncShopGoogleReviews(conn.shop_id, { trigger: 'PUBSUB_WEBHOOK' }).catch((err) => {
            logGbpEvent('warn', 'pubsub_sync_error', { shopId: conn.shop_id, error: err.message });
          });
        }
      }
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
};
