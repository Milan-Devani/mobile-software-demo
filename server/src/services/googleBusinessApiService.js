import { google } from 'googleapis';
import axios from 'axios';
import { env } from '../config/env.js';
import { db } from '../db/db.js';
import { encryptOAuthToken, decryptOAuthToken } from './googleTokenCrypto.js';

// Minimum required official Google OAuth 2.0 scopes:
// - business.manage: list Business Profile accounts/locations, read reviews, post replies
// - userinfo.email: display which Google account is connected (read-only identity)
export const GBP_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/business.manage',
  'https://www.googleapis.com/auth/userinfo.email',
];

const GOOGLE_API_TIMEOUT_MS = 20000;
const TOKEN_EXPIRY_BUFFER_MS = 2 * 60 * 1000; // Refresh 2 min before expiry

const STAR_RATING_MAP = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
  STAR_RATING_UNSPECIFIED: 5,
};

let testGoogleApiMock = null;
export const __setTestGoogleApiMock = (mockObj) => {
  testGoogleApiMock = mockObj || null;
};

/**
 * Structured logger for Google Business Profile operations (never logs tokens or secrets).
 */
export const logGbpEvent = (level, event, details = {}) => {
  const safeDetails = { ...details };
  delete safeDetails.accessToken;
  delete safeDetails.refreshToken;
  delete safeDetails.code;
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    service: 'google-business-profile',
    event,
    ...safeDetails,
  });
  if (level === 'error') console.error(`❌ [GBP] ${payload}`);
  else if (level === 'warn') console.warn(`⚠️ [GBP] ${payload}`);
  else console.log(`🌐 [GBP] ${payload}`);
};

/**
 * Resolves Google OAuth 2.0 client credentials and callback URL.
 */
export function getGoogleBusinessOAuthConfig(apiBaseOverride = null) {
  const clientId = (env.GOOGLE_BUSINESS_CLIENT_ID || env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (env.GOOGLE_BUSINESS_CLIENT_SECRET || env.GOOGLE_CLIENT_SECRET || '').trim();
  const baseApi = (apiBaseOverride || env.API_URL || `http://localhost:${env.PORT || 5000}`).replace(/\/+$/, '');
  const redirectUri =
    (env.GOOGLE_BUSINESS_REDIRECT_URI || '').trim() ||
    `${baseApi}/api/google-business/oauth/callback`;

  return {
    clientId,
    clientSecret,
    redirectUri,
    isConfigured: Boolean(clientId && clientSecret),
  };
}

/**
 * Bounded exponential-backoff retry wrapper for transient Google API errors (429, 5xx, network timeout).
 */
async function withGoogleApiRetry(fn, { maxRetries = 3, initialDelayMs = 1000, context = 'google_api' } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      const status = err.response?.status || err.status || err.code;
      const isRetryable =
        status === 429 ||
        (typeof status === 'number' && status >= 500 && status < 600) ||
        err.code === 'ECONNABORTED' ||
        err.code === 'ETIMEDOUT' ||
        err.code === 'ECONNRESET';

      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }

      const retryAfterSec = parseInt(err.response?.headers?.['retry-after'] || '0', 10);
      const delayMs = retryAfterSec > 0 ? retryAfterSec * 1000 : initialDelayMs * Math.pow(2, attempt - 1);
      logGbpEvent('warn', 'transient_retry', { context, attempt, status, delayMs });
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

export function buildGoogleBusinessAuthUrl({ state, apiBaseOverride = null }) {
  const { clientId, clientSecret, redirectUri, isConfigured } = getGoogleBusinessOAuthConfig(apiBaseOverride);
  if (!isConfigured) {
    const err = new Error(
      'Google Business OAuth Client ID and Secret are not configured on the server. Set GOOGLE_BUSINESS_CLIENT_ID and GOOGLE_BUSINESS_CLIENT_SECRET.'
    );
    err.statusCode = 503;
    err.code = 'GBP_OAUTH_NOT_CONFIGURED';
    throw err;
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  return {
    authUrl: oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: false,
      scope: GBP_OAUTH_SCOPES,
      state,
    }),
    redirectUri,
  };
}

export async function exchangeGoogleBusinessCode({ code, apiBaseOverride = null }) {
  if (testGoogleApiMock?.exchangeCode) {
    return testGoogleApiMock.exchangeCode({ code, apiBaseOverride });
  }
  const { clientId, clientSecret, redirectUri, isConfigured } = getGoogleBusinessOAuthConfig(apiBaseOverride);
  if (!isConfigured) {
    throw new Error('Google Business OAuth credentials are not configured.');
  }
  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  const { tokens } = await oauth2Client.getToken(code);
  return tokens;
}

export async function fetchGoogleUserEmail(accessToken) {
  if (testGoogleApiMock?.fetchUserEmail) {
    return testGoogleApiMock.fetchUserEmail(accessToken);
  }
  try {
    const res = await axios.get('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10000,
    });
    return res.data?.email || null;
  } catch (_) {
    return null;
  }
}

export async function revokeGoogleTokenBestEffort(token) {
  if (!token) return;
  if (testGoogleApiMock?.revokeToken) {
    await testGoogleApiMock.revokeToken(token);
    return;
  }
  try {
    await axios.post(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`,
      null,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 8000 }
    );
  } catch (_) {
    // Non-blocking best-effort revocation
  }
}

/**
 * Obtains a valid OAuth access token for a shop, refreshing automatically via encrypted refresh_token when expired.
 * Marks connection as REAUTH_REQUIRED on permanent 'invalid_grant' / revoked credentials.
 */
export async function getValidAccessTokenForShop(shopId) {
  const conn = await db.googleBusinessConnections.getByShopId(shopId);
  if (!conn || (!conn.encrypted_refresh_token && !conn.encrypted_access_token)) {
    const err = new Error('Google Business Profile is not connected for this shop.');
    err.statusCode = 400;
    err.code = 'GBP_NOT_CONNECTED';
    throw err;
  }

  let accessToken = null;
  let refreshToken = null;
  try {
    accessToken = conn.encrypted_access_token ? decryptOAuthToken(conn.encrypted_access_token) : null;
    refreshToken = conn.encrypted_refresh_token ? decryptOAuthToken(conn.encrypted_refresh_token) : null;
  } catch (decErr) {
    const err = new Error('Stored Google OAuth credentials could not be decrypted. Please reconnect Google Account.');
    err.statusCode = 401;
    err.code = 'TOKEN_DECRYPT_FAILED';
    err.isPermanentAuthError = true;
    throw err;
  }

  const expiryMs = conn.token_expiry_at ? new Date(conn.token_expiry_at).getTime() : 0;
  if (accessToken && expiryMs && expiryMs - Date.now() > TOKEN_EXPIRY_BUFFER_MS) {
    return accessToken;
  }

  if (!refreshToken) {
    await db.googleBusinessConnections.upsertByShopId(shopId, {
      connection_status: 'REAUTH_REQUIRED',
      last_error_code: 'TOKEN_REVOKED_OR_EXPIRED',
      last_error: 'Google session expired and no refresh token is available. Please reconnect your Google Account.',
      last_error_at: new Date().toISOString(),
    });
    const err = new Error('Google authorization expired. Please reconnect your Google Account.');
    err.statusCode = 401;
    err.code = 'TOKEN_REVOKED_OR_EXPIRED';
    err.isPermanentAuthError = true;
    throw err;
  }

  try {
    let refreshed;
    if (testGoogleApiMock?.refreshAccessToken) {
      refreshed = await testGoogleApiMock.refreshAccessToken({ shopId, refreshToken });
    } else {
      const { clientId, clientSecret, isConfigured } = getGoogleBusinessOAuthConfig();
      if (!isConfigured) {
        throw new Error('Google Business OAuth client credentials are not configured on the server.');
      }
      const res = await axios.post(
        'https://oauth2.googleapis.com/token',
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: GOOGLE_API_TIMEOUT_MS,
        }
      );
      refreshed = res.data;
    }

    if (!refreshed?.access_token) {
      throw new Error('Google OAuth token endpoint did not return an access_token.');
    }

    const newExpiryIso = refreshed.expiry_date
      ? new Date(refreshed.expiry_date).toISOString()
      : new Date(Date.now() + Number(refreshed.expires_in || 3500) * 1000).toISOString();

    const tokenUpdates = {
      encrypted_access_token: encryptOAuthToken(refreshed.access_token),
      token_expiry_at: newExpiryIso,
    };
    if (refreshed.refresh_token) {
      tokenUpdates.encrypted_refresh_token = encryptOAuthToken(refreshed.refresh_token);
    }
    if (conn.connection_status === 'REAUTH_REQUIRED' || conn.connection_status === 'ERROR') {
      tokenUpdates.connection_status = conn.location_resource_name ? 'CONNECTED' : 'CONNECTED_SELECT_LOCATION';
      tokenUpdates.last_error = null;
      tokenUpdates.last_error_code = null;
    }

    await db.googleBusinessConnections.upsertByShopId(shopId, tokenUpdates);
    logGbpEvent('info', 'oauth_token_refreshed', { shopId });
    return refreshed.access_token;
  } catch (err) {
    const apiErr = err.response?.data?.error || err.code || '';
    const status = err.response?.status;
    if (apiErr === 'invalid_grant' || status === 400 || status === 401) {
      await db.googleBusinessConnections.upsertByShopId(shopId, {
        connection_status: 'REAUTH_REQUIRED',
        auto_reply_enabled: false,
        last_error_code: 'TOKEN_REVOKED_OR_EXPIRED',
        last_error: 'Google authorization expired or permissions were revoked. Please reconnect your Google Business Profile.',
        last_error_at: new Date().toISOString(),
      });
      logGbpEvent('warn', 'oauth_token_revoked_or_expired', { shopId, apiErr });
      const authErr = new Error(
        'Google authorization expired or permissions were revoked. Please reconnect your Google Business Profile.'
      );
      authErr.statusCode = 401;
      authErr.code = 'TOKEN_REVOKED_OR_EXPIRED';
      authErr.isPermanentAuthError = true;
      throw authErr;
    }
    throw err;
  }
}

const formatStorefrontAddress = (addr) => {
  if (!addr || typeof addr !== 'object') return '';
  const parts = [
    ...(Array.isArray(addr.addressLines) ? addr.addressLines : []),
    addr.locality,
    addr.administrativeArea,
    addr.postalCode,
    addr.regionCode,
  ]
    .map((x) => (x ? String(x).trim() : ''))
    .filter(Boolean);
  return parts.join(', ');
};

export async function listAuthorizedBusinessLocations(shopId) {
  const accessToken = await getValidAccessTokenForShop(shopId);
  if (testGoogleApiMock?.listLocations) {
    return testGoogleApiMock.listLocations(shopId, accessToken);
  }
  const headers = { Authorization: `Bearer ${accessToken}` };

  const accounts = [];
  let accPageToken = null;
  do {
    const res = await withGoogleApiRetry(
      () =>
        axios.get('https://mybusinessaccountmanagement.googleapis.com/v1/accounts', {
          headers,
          params: accPageToken ? { pageToken: accPageToken } : {},
          timeout: GOOGLE_API_TIMEOUT_MS,
        }),
      { context: 'list_accounts' }
    );
    if (Array.isArray(res.data?.accounts)) {
      accounts.push(...res.data.accounts);
    }
    accPageToken = res.data?.nextPageToken || null;
  } while (accPageToken);

  const locations = [];
  const readMask = 'name,title,storeCode,storefrontAddress,websiteUri,phoneNumbers,metadata';

  for (const account of accounts) {
    if (!account?.name) continue;
    let locPageToken = null;
    do {
      const res = await withGoogleApiRetry(
        () =>
          axios.get(`https://mybusinessbusinessinformation.googleapis.com/v1/${account.name}/locations`, {
            headers,
            params: {
              readMask,
              pageSize: 100,
              ...(locPageToken ? { pageToken: locPageToken } : {}),
            },
            timeout: GOOGLE_API_TIMEOUT_MS,
          }),
        { context: 'list_locations' }
      );

      for (const loc of res.data?.locations || []) {
        if (!loc?.name) continue;
        locations.push({
          account_id: account.name,
          account_name: account.accountName || account.name,
          location_id: loc.name,
          location_resource_name: `${account.name}/${loc.name}`,
          business_name: loc.title || account.accountName || 'Business Location',
          address: formatStorefrontAddress(loc.storefrontAddress),
          phone: loc.phoneNumbers?.primaryPhone || '',
          website_uri: loc.websiteUri || '',
          maps_uri: loc.metadata?.mapsUri || null,
          new_review_uri: loc.metadata?.newReviewUri || null,
        });
      }
      locPageToken = res.data?.nextPageToken || null;
    } while (locPageToken);
  }

  return locations;
}

export function normalizeGoogleReviewPayload(rawReview, locationResourceName) {
  if (!rawReview) return null;
  const rawStar = rawReview.starRating;
  const starRating =
    typeof rawStar === 'number'
      ? Math.min(5, Math.max(1, Math.round(rawStar)))
      : STAR_RATING_MAP[String(rawStar || '').toUpperCase()] || 5;

  const extractedId =
    rawReview.reviewId ||
    (typeof rawReview.name === 'string' ? rawReview.name.split('/').pop() : null);

  if (!extractedId) return null;

  return {
    googleReviewId: String(extractedId),
    googleReviewName: rawReview.name || `${locationResourceName}/reviews/${extractedId}`,
    locationResourceName,
    reviewerDisplayName: rawReview.reviewer?.displayName || 'Google User',
    starRating,
    comment: rawReview.comment || '',
    createTime: rawReview.createTime || new Date().toISOString(),
    updateTime: rawReview.updateTime || rawReview.createTime || new Date().toISOString(),
    existingReply: rawReview.reviewReply?.comment || null,
    existingReplyTime: rawReview.reviewReply?.updateTime || null,
  };
}

export async function listLocationReviewsFromGoogle(shopId, locationResourceName, maxPages = 4) {
  const conn = await db.googleBusinessConnections.getByShopId(shopId);
  if (!conn?.location_resource_name || conn.location_resource_name !== locationResourceName) {
    const err = new Error('Location mismatch: requested location is not authorized for this shop.');
    err.statusCode = 403;
    err.code = 'GBP_LOCATION_MISMATCH';
    throw err;
  }

  const accessToken = await getValidAccessTokenForShop(shopId);
  if (testGoogleApiMock?.listReviews) {
    const rawList = await testGoogleApiMock.listReviews({ shopId, locationResourceName, accessToken });
    return (rawList || [])
      .map((r) => normalizeGoogleReviewPayload(r, locationResourceName))
      .filter(Boolean);
  }
  const headers = { Authorization: `Bearer ${accessToken}` };

  const collected = [];
  let pageToken = null;
  let pagesFetched = 0;

  do {
    const res = await withGoogleApiRetry(
      () =>
        axios.get(`https://mybusiness.googleapis.com/v4/${locationResourceName}/reviews`, {
          headers,
          params: {
            pageSize: 50,
            orderBy: 'updateTime desc',
            ...(pageToken ? { pageToken } : {}),
          },
          timeout: GOOGLE_API_TIMEOUT_MS,
        }),
      { context: 'list_reviews' }
    );

    for (const r of res.data?.reviews || []) {
      const norm = normalizeGoogleReviewPayload(r, locationResourceName);
      if (norm) collected.push(norm);
    }

    pageToken = res.data?.nextPageToken || null;
    pagesFetched += 1;
  } while (pageToken && pagesFetched < maxPages);

  return collected;
}

export async function getSingleReviewFromGoogle(shopId, locationResourceName, googleReviewId) {
  const conn = await db.googleBusinessConnections.getByShopId(shopId);
  if (!conn?.location_resource_name || conn.location_resource_name !== locationResourceName) {
    const err = new Error('Location mismatch: review does not belong to shop connected location.');
    err.statusCode = 403;
    err.code = 'GBP_LOCATION_MISMATCH';
    throw err;
  }

  const accessToken = await getValidAccessTokenForShop(shopId);
  if (testGoogleApiMock?.getReview) {
    const raw = await testGoogleApiMock.getReview({ shopId, locationResourceName, googleReviewId, accessToken });
    if (!raw) return { deleted: true, review: null };
    return { deleted: false, review: normalizeGoogleReviewPayload(raw, locationResourceName) };
  }
  try {
    const res = await withGoogleApiRetry(
      () =>
        axios.get(
          `https://mybusiness.googleapis.com/v4/${locationResourceName}/reviews/${encodeURIComponent(googleReviewId)}`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
            timeout: GOOGLE_API_TIMEOUT_MS,
          }
        ),
      { context: 'get_single_review' }
    );
    return {
      deleted: false,
      review: normalizeGoogleReviewPayload(res.data, locationResourceName),
    };
  } catch (err) {
    const status = err.response?.status;
    if (status === 404 || status === 410) {
      return { deleted: true, review: null };
    }
    throw err;
  }
}

export async function publishReviewReplyToGoogle(shopId, locationResourceName, googleReviewId, replyComment) {
  const conn = await db.googleBusinessConnections.getByShopId(shopId);
  if (!conn?.location_resource_name || conn.location_resource_name !== locationResourceName) {
    const err = new Error('Security check failed: target review location does not match shop location.');
    err.statusCode = 403;
    err.code = 'GBP_LOCATION_MISMATCH';
    throw err;
  }

  const accessToken = await getValidAccessTokenForShop(shopId);
  if (testGoogleApiMock?.publishReply) {
    return testGoogleApiMock.publishReply({ shopId, locationResourceName, googleReviewId, comment: replyComment, accessToken });
  }
  const res = await withGoogleApiRetry(
    () =>
      axios.put(
        `https://mybusiness.googleapis.com/v4/${locationResourceName}/reviews/${encodeURIComponent(googleReviewId)}/reply`,
        { comment: replyComment },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          timeout: GOOGLE_API_TIMEOUT_MS,
        }
      ),
    { maxRetries: 2, context: 'publish_reply' }
  );

  return res.data;
}
