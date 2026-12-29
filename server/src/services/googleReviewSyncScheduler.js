import { developmentLog } from '../utils/operationalLog.js';
/**
 * Background Google Business Profile Review Synchronization Scheduler
 * --------------------------------------------------------------------
 * Compatible with Render Web Service deployment (follows birthdayService.js & backupSchedulerService.js).
 * - Polls connected Google Business Profile locations on a regular interval (default: every 10 minutes).
 * - Isolates each shop's synchronization so a failure in one shop never blocks another.
 * - Does not depend on any browser tab being open.
 * - Can be disabled via GOOGLE_REVIEWS_SYNC_ENABLED=false.
 */
import { db } from '../db/db.js';
import { env } from '../config/env.js';
import { syncShopGoogleReviews } from './googleReviewSyncService.js';
import { logGbpEvent } from './googleBusinessApiService.js';

const FIRST_TICK_DELAY_MS = 75 * 1000; // Staggered after birthday (45s) and backup (60s)

let schedulerStarted = false;
let tickInProgress = false;
let intervalHandle = null;
let lastGlobalTickAt = null;

export async function runScheduledGoogleReviewSyncTick() {
  if (tickInProgress) {
    return { skipped: true, reason: 'Global Google review sync tick already running.' };
  }

  const enabled = String(process.env.GOOGLE_REVIEWS_SYNC_ENABLED ?? env.GOOGLE_REVIEWS_SYNC_ENABLED ?? 'true').toLowerCase() !== 'false';
  if (!enabled) {
    return { skipped: true, reason: 'GOOGLE_REVIEWS_SYNC_ENABLED is false.' };
  }

  tickInProgress = true;
  lastGlobalTickAt = new Date().toISOString();

  try {
    const activeConnections = await db.googleBusinessConnections.listActiveForSync();
    if (!activeConnections || activeConnections.length === 0) {
      return { skipped: false, shopsProcessed: 0, results: [] };
    }

    const results = [];
    for (const conn of activeConnections) {
      try {
        const res = await syncShopGoogleReviews(conn.shop_id, { trigger: 'SCHEDULED' });
        results.push({ shopId: conn.shop_id, ok: true, ...res });
      } catch (shopErr) {
        results.push({
          shopId: conn.shop_id,
          ok: false,
          error: shopErr.message,
        });
      }
    }

    return {
      skipped: false,
      shopsProcessed: activeConnections.length,
      results,
    };
  } catch (err) {
    logGbpEvent('warn', 'scheduler_tick_error', { error: err.message });
    return { skipped: false, error: err.message };
  } finally {
    tickInProgress = false;
  }
}

export function getGoogleReviewSchedulerInfo() {
  const intervalMinutes = Math.max(
    2,
    parseInt(process.env.GOOGLE_REVIEWS_SYNC_INTERVAL_MINUTES ?? env.GOOGLE_REVIEWS_SYNC_INTERVAL_MINUTES ?? '10', 10) || 10
  );
  const enabled =
    String(process.env.GOOGLE_REVIEWS_SYNC_ENABLED ?? env.GOOGLE_REVIEWS_SYNC_ENABLED ?? 'true').toLowerCase() !== 'false';

  return {
    enabled,
    active: schedulerStarted && enabled,
    intervalMinutes,
    lastTickAt: lastGlobalTickAt,
  };
}

export function startGoogleReviewSyncScheduler() {
  if (schedulerStarted) return;
  const info = getGoogleReviewSchedulerInfo();
  if (!info.enabled) {
    developmentLog("⭐ Google Business Profile review sync scheduler disabled (GOOGLE_REVIEWS_SYNC_ENABLED=false)");
    return;
  }
  if (env.NODE_ENV === 'test') return;

  schedulerStarted = true;
  const intervalMs = info.intervalMinutes * 60 * 1000;

  const tick = () => {
    runScheduledGoogleReviewSyncTick().catch((err) => {
      logGbpEvent('warn', 'scheduler_unhandled_tick_error', { error: err.message });
    });
  };

  setTimeout(tick, FIRST_TICK_DELAY_MS);
  intervalHandle = setInterval(tick, intervalMs);
  if (intervalHandle.unref) intervalHandle.unref();

  developmentLog("[GBP] Review sync scheduler started");
}
