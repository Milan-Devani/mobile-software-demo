import { v4 as uuidv4 } from 'uuid';
import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';

const SETTINGS_FALLBACK_CONNECTIONS_KEY = 'gbp_connections_encrypted_v1';
const SETTINGS_FALLBACK_REVIEWS_KEY = 'gbp_reviews_cache_v1';

/**
 * Strips all sensitive OAuth tokens, state hashes, and internal locks before returning to controllers/UI.
 */
export const sanitizeConnectionForClient = (conn) => {
  if (!conn) return null;
  const {
    encrypted_access_token,
    encrypted_refresh_token,
    oauth_state_hash,
    oauth_state_expires_at,
    oauth_client_redirect,
    sync_lock_until,
    ...safe
  } = conn;

  const hasTokens = Boolean(encrypted_refresh_token || encrypted_access_token);
  return {
    ...safe,
    has_oauth_tokens: hasTokens,
    is_connected:
      hasTokens &&
      ['CONNECTED', 'CONNECTED_SELECT_LOCATION'].includes(conn.connection_status),
  };
};

export const createDefaultConnectionRecord = (shopId) => ({
  id: uuidv4(),
  shop_id: shopId,
  connection_status: 'DISCONNECTED',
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
  encrypted_access_token: null,
  encrypted_refresh_token: null,
  token_expiry_at: null,
  oauth_scopes: null,
  oauth_state_hash: null,
  oauth_state_expires_at: null,
  oauth_client_redirect: null,
  auto_reply_enabled: false,
  reply_language: 'AUTO',
  reply_tone: 'PROFESSIONAL',
  custom_instructions: '',
  require_negative_approval: true,
  negative_rating_threshold: 3,
  sync_status: 'IDLE',
  sync_lock_until: null,
  last_synced_at: null,
  last_successful_reply_at: null,
  last_error: null,
  last_error_code: null,
  last_error_at: null,
  connected_by_user_id: null,
  connected_at: null,
  disconnected_at: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

export const setupGoogleBusinessRepo = (getLocalDb, supabaseHelpers = {}, getSettingsRepo = null, ensureFreshSync = null) => {
  const { safeInsert, safeUpdate, safeUpsert } = supabaseHelpers;
  let hydratedFallback = false;

  const ensureCollections = async () => {
    const localDb = getLocalDb();
    if (!localDb) return;
    localDb.google_business_connections = localDb.google_business_connections || [];
    localDb.google_business_reviews = localDb.google_business_reviews || [];

    if (!hydratedFallback && getSettingsRepo) {
      hydratedFallback = true;
      try {
        const settingsRepo = getSettingsRepo();
        if (localDb.google_business_connections.length === 0) {
          const savedConns = await settingsRepo.get(SETTINGS_FALLBACK_CONNECTIONS_KEY);
          if (Array.isArray(savedConns) && savedConns.length > 0) {
            localDb.google_business_connections = savedConns;
          }
        }
        if (localDb.google_business_reviews.length === 0) {
          const savedRevs = await settingsRepo.get(SETTINGS_FALLBACK_REVIEWS_KEY);
          if (Array.isArray(savedRevs) && savedRevs.length > 0) {
            localDb.google_business_reviews = savedRevs;
          }
        }
      } catch (_) {}
    }
  };

  const persistFallbackConnections = async () => {
    try {
      const localDb = getLocalDb();
      const settingsRepo = getSettingsRepo?.();
      if (localDb && settingsRepo) {
        await settingsRepo.set(
          SETTINGS_FALLBACK_CONNECTIONS_KEY,
          localDb.google_business_connections,
          'Encrypted Google Business Profile connections backup'
        );
      }
    } catch (_) {}
  };

  const persistFallbackReviews = async () => {
    try {
      const localDb = getLocalDb();
      const settingsRepo = getSettingsRepo?.();
      if (localDb && settingsRepo) {
        await settingsRepo.set(
          SETTINGS_FALLBACK_REVIEWS_KEY,
          (localDb.google_business_reviews || []).slice(0, 1000),
          'Google Business Profile reviews cache'
        );
      }
    } catch (_) {}
  };

  const googleBusinessConnections = {
    getByShopId: async (shopId) => {
      if (!shopId) return null;
      if (ensureFreshSync) await ensureFreshSync(3000);
      await ensureCollections();
      const localDb = getLocalDb();

      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('google_business_connections')
            .select('*')
            .eq('shop_id', shopId)
            .maybeSingle();
          if (!error && data) {
            const idx = localDb.google_business_connections.findIndex((c) => c.shop_id === shopId);
            if (idx !== -1) localDb.google_business_connections[idx] = data;
            else localDb.google_business_connections.push(data);
            return { ...createDefaultConnectionRecord(shopId), ...data };
          }
        } catch (_) {}
      }

      const found = localDb.google_business_connections.find((c) => c.shop_id === shopId);
      if (found) {
        return { ...createDefaultConnectionRecord(shopId), ...found };
      }

      return createDefaultConnectionRecord(shopId);
    },

    getPublicByShopId: async (shopId) => {
      const record = await googleBusinessConnections.getByShopId(shopId);
      return sanitizeConnectionForClient(record);
    },

    upsertByShopId: async (shopId, updates = {}) => {
      if (!shopId) throw new Error('shopId is required for googleBusinessConnections.upsertByShopId');
      await ensureCollections();
      const localDb = getLocalDb();
      const current = await googleBusinessConnections.getByShopId(shopId);
      const nowIso = new Date().toISOString();

      const merged = {
        ...current,
        ...updates,
        shop_id: shopId,
        id: current?.id || uuidv4(),
        created_at: current?.created_at || nowIso,
        updated_at: nowIso,
      };

      const idx = localDb.google_business_connections.findIndex((c) => c.shop_id === shopId);
      if (idx !== -1) localDb.google_business_connections[idx] = merged;
      else localDb.google_business_connections.push(merged);

      let supabaseSaved = false;
      if (isSupabaseConfigured()) {
        try {
          const saved = await safeUpsert('google_business_connections', merged, 'shop_id');
          supabaseSaved = Boolean(saved);
        } catch (_) {}
      }
      if (!supabaseSaved) {
        await persistFallbackConnections();
      }
      return merged;
    },

    clearStaleSyncLocks: async () => {
      await ensureCollections();
      const localDb = getLocalDb();
      const now = new Date().toISOString();
      const stale = (localDb.google_business_connections || []).filter(c =>
        c.sync_lock_until && new Date(c.sync_lock_until).getTime() <= Date.parse(now)
      );
      let cleared = 0;
      for (const conn of stale) {
        const updates = {
          sync_lock_until: null,
          sync_status: conn.sync_status === 'SYNCING'
            ? (conn.last_synced_at ? 'SUCCESS' : 'IDLE')
            : conn.sync_status,
        };
        if (isSupabaseConfigured()) {
          const { data, error } = await getSupabase().from('google_business_connections')
            .update(updates)
            .eq('shop_id', conn.shop_id)
            .eq('sync_lock_until', conn.sync_lock_until)
            .lte('sync_lock_until', now)
            .select()
            .maybeSingle();
          if (error || !data) continue;
          const index = localDb.google_business_connections.findIndex(row => row.shop_id === conn.shop_id);
          if (index >= 0) localDb.google_business_connections[index] = data;
        } else {
          Object.assign(conn, updates);
        }
        cleared++;
      }
      return cleared;
    },

    listActiveForSync: async () => {
      if (ensureFreshSync) await ensureFreshSync(5000);
      await ensureCollections();
      const localDb = getLocalDb();

      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('google_business_connections')
            .select('*')
            .eq('connection_status', 'CONNECTED');
          if (!error && Array.isArray(data) && data.length > 0) {
            for (const row of data) {
              const idx = localDb.google_business_connections.findIndex((c) => c.shop_id === row.shop_id);
              if (idx !== -1) localDb.google_business_connections[idx] = row;
              else localDb.google_business_connections.push(row);
            }
          }
        } catch (_) {}
      }

      return localDb.google_business_connections.filter(
        (c) =>
          c.connection_status === 'CONNECTED' &&
          Boolean(c.location_resource_name) &&
          Boolean(c.encrypted_refresh_token || c.encrypted_access_token)
      );
    },

    acquireSyncLock: async (shopId, ttlMs = 4 * 60 * 1000) => {
      const conn = await googleBusinessConnections.getByShopId(shopId);
      if (!conn) return false;
      const now = Date.now();
      if (conn.sync_lock_until) {
        const lockTs = new Date(conn.sync_lock_until).getTime();
        if (!Number.isNaN(lockTs) && lockTs > now) {
          return false;
        }
      }
      await googleBusinessConnections.upsertByShopId(shopId, {
        sync_lock_until: new Date(now + ttlMs).toISOString(),
        sync_status: 'SYNCING',
      });
      return true;
    },

    releaseSyncLock: async (shopId, finalUpdates = {}) => {
      return googleBusinessConnections.upsertByShopId(shopId, {
        sync_lock_until: null,
        ...finalUpdates,
      });
    },
  };

  const googleBusinessReviews = {
    findByShopAndGoogleReviewId: async (shopId, googleReviewId) => {
      if (!shopId || !googleReviewId) return null;
      await ensureCollections();
      const localDb = getLocalDb();

      let found = localDb.google_business_reviews.find(
        (r) => r.shop_id === shopId && r.google_review_id === String(googleReviewId)
      );

      if (!found && isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('google_business_reviews')
            .select('*')
            .eq('shop_id', shopId)
            .eq('google_review_id', String(googleReviewId))
            .maybeSingle();
          if (!error && data) {
            found = data;
            localDb.google_business_reviews.unshift(data);
          }
        } catch (_) {}
      }

      return found || null;
    },

    findById: async (id, shopId = null) => {
      if (!id) return null;
      await ensureCollections();
      const localDb = getLocalDb();

      let found = localDb.google_business_reviews.find((r) => r.id === id);
      if (!found && isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('google_business_reviews')
            .select('*')
            .eq('id', id)
            .maybeSingle();
          if (!error && data) {
            found = data;
            localDb.google_business_reviews.unshift(data);
          }
        } catch (_) {}
      }

      if (!found) return null;
      if (shopId && found.shop_id !== shopId) return null;
      return found;
    },

    create: async (recordData) => {
      await ensureCollections();
      const localDb = getLocalDb();
      const existing = await googleBusinessReviews.findByShopAndGoogleReviewId(
        recordData.shop_id,
        recordData.google_review_id
      );
      if (existing) return existing;

      const nowIso = new Date().toISOString();
      const record = {
        id: recordData.id || uuidv4(),
        shop_id: recordData.shop_id,
        connection_id: recordData.connection_id || null,
        location_resource_name: recordData.location_resource_name,
        google_review_id: String(recordData.google_review_id),
        google_review_name: recordData.google_review_name,
        reviewer_display_name: recordData.reviewer_display_name || 'Google User',
        star_rating: Math.min(5, Math.max(1, parseInt(recordData.star_rating || 5, 10))),
        comment: recordData.comment ?? '',
        detected_language: recordData.detected_language || null,
        review_create_time: recordData.review_create_time || nowIso,
        review_update_time: recordData.review_update_time || nowIso,
        existing_google_reply: recordData.existing_google_reply || null,
        existing_google_reply_time: recordData.existing_google_reply_time || null,
        generated_reply: recordData.generated_reply || null,
        published_reply: recordData.published_reply || null,
        ai_provider: recordData.ai_provider || null,
        ai_model: recordData.ai_model || null,
        reply_status: recordData.reply_status || 'NEW',
        requires_manual_approval: Boolean(recordData.requires_manual_approval),
        approval_reason: recordData.approval_reason || null,
        approved_by_user_id: recordData.approved_by_user_id || null,
        approved_at: recordData.approved_at || null,
        published_source: recordData.published_source || null,
        retry_count: Number(recordData.retry_count || 0),
        next_retry_at: recordData.next_retry_at || null,
        last_error: recordData.last_error || null,
        last_error_code: recordData.last_error_code || null,
        published_at: recordData.published_at || null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      localDb.google_business_reviews.unshift(record);
      let supabaseSaved = false;
      if (isSupabaseConfigured()) {
        try {
          const saved = await safeInsert('google_business_reviews', record);
          supabaseSaved = Boolean(saved);
        } catch (_) {}
      }
      if (!supabaseSaved) {
        await persistFallbackReviews();
      }
      return record;
    },

    update: async (id, shopId, updates = {}) => {
      await ensureCollections();
      const localDb = getLocalDb();
      const idx = localDb.google_business_reviews.findIndex(
        (r) => r.id === id && (!shopId || r.shop_id === shopId)
      );
      if (idx === -1) return null;

      const nowIso = new Date().toISOString();
      const updated = {
        ...localDb.google_business_reviews[idx],
        ...updates,
        updated_at: nowIso,
      };
      localDb.google_business_reviews[idx] = updated;

      let supabaseSaved = false;
      if (isSupabaseConfigured()) {
        try {
          const saved = await safeUpdate('google_business_reviews', id, { ...updates, updated_at: nowIso });
          supabaseSaved = Boolean(saved);
        } catch (_) {}
      }
      if (!supabaseSaved) {
        await persistFallbackReviews();
      }
      return updated;
    },

    getStatsByShop: async (shopId) => {
      await ensureCollections();
      const localDb = getLocalDb();
      const all = (localDb.google_business_reviews || []).filter((r) => r.shop_id === shopId);
      return {
        total: all.length,
        published: all.filter((r) => r.reply_status === 'PUBLISHED').length,
        needs_approval: all.filter((r) => r.reply_status === 'NEEDS_APPROVAL').length,
        failed: all.filter((r) => r.reply_status === 'FAILED' || r.reply_status === 'FAILED_PERMANENT').length,
        retrying: all.filter((r) => r.reply_status === 'FAILED').length,
        already_replied: all.filter((r) => r.reply_status === 'ALREADY_REPLIED').length,
        skipped_disabled: all.filter((r) => r.reply_status === 'SKIPPED_DISABLED').length,
        pending: all.filter((r) => r.reply_status === 'NEW' || r.reply_status === 'PUBLISHING').length,
      };
    },

    listByShop: async (shopId, { page = 1, limit = 20, status = 'ALL', rating = 'ALL', search = '' } = {}) => {
      if (ensureFreshSync) await ensureFreshSync(3000);
      await ensureCollections();
      const localDb = getLocalDb();

      if (isSupabaseConfigured()) {
        try {
          const { data, error } = await getSupabase()
            .from('google_business_reviews')
            .select('*')
            .eq('shop_id', shopId)
            .order('review_create_time', { ascending: false })
            .limit(1000);
          if (!error && Array.isArray(data) && data.length > 0) {
            const otherShops = (localDb.google_business_reviews || []).filter((r) => r.shop_id !== shopId);
            localDb.google_business_reviews = [...data, ...otherShops];
          }
        } catch (_) {}
      }

      const shopReviews = (localDb.google_business_reviews || []).filter((r) => r.shop_id === shopId);
      const stats = await googleBusinessReviews.getStatsByShop(shopId);

      let filtered = [...shopReviews];
      if (status && status !== 'ALL') {
        if (status === 'FAILED') {
          filtered = filtered.filter(
            (r) => r.reply_status === 'FAILED' || r.reply_status === 'FAILED_PERMANENT'
          );
        } else {
          filtered = filtered.filter((r) => r.reply_status === status);
        }
      }

      if (rating && rating !== 'ALL') {
        const star = parseInt(rating, 10);
        if (!Number.isNaN(star)) {
          filtered = filtered.filter((r) => Number(r.star_rating) === star);
        }
      }

      if (search && String(search).trim()) {
        const q = String(search).toLowerCase().trim();
        filtered = filtered.filter(
          (r) =>
            (r.reviewer_display_name || '').toLowerCase().includes(q) ||
            (r.comment || '').toLowerCase().includes(q) ||
            (r.published_reply || '').toLowerCase().includes(q) ||
            (r.generated_reply || '').toLowerCase().includes(q)
        );
      }

      filtered.sort(
        (a, b) =>
          new Date(b.review_create_time || b.created_at) - new Date(a.review_create_time || a.created_at)
      );

      const safePage = Math.max(1, parseInt(page, 10) || 1);
      const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
      const total = filtered.length;
      const reviews = filtered.slice((safePage - 1) * safeLimit, safePage * safeLimit);

      return {
        reviews,
        total,
        page: safePage,
        limit: safeLimit,
        stats,
      };
    },

    listEligibleForRetry: async (shopId, maxRetries = 5) => {
      await ensureCollections();
      const localDb = getLocalDb();
      const now = Date.now();
      return (localDb.google_business_reviews || []).filter((r) => {
        if (r.shop_id !== shopId) return false;
        if (r.reply_status !== 'FAILED') return false;
        if (Number(r.retry_count || 0) >= maxRetries) return false;
        if (!r.next_retry_at) return true;
        const retryTs = new Date(r.next_retry_at).getTime();
        return Number.isNaN(retryTs) || retryTs <= now;
      });
    },
  };

  return { googleBusinessConnections, googleBusinessReviews };
};
