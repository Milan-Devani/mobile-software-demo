// Mobile Repair Management Server - Supabase Connected
import express from 'express';

// Prevent transient background socket/network errors (e.g. Baileys WS, SMTP, DNS) from crashing the HTTP server
process.on('uncaughtException', (err) => {
  console.error('⚠️ [Uncaught Exception] Server kept alive:', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ [Unhandled Rejection] Server kept alive:', reason?.message || reason);
});
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from './config/env.js';
import { db, initDb } from './db/db.js';
import { hydrateDriveTokensFromDb } from './services/driveTokenStore.js';
import { errorHandler, AppError } from './middleware/errorHandler.js';
import { apiRateLimiter } from './middleware/rateLimiter.js';
import { responseCompression } from './middleware/responseCompression.js';

import authRoutes from './routes/authRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import jobRoutes from './routes/jobRoutes.js';
import partsRoutes from './routes/partsRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import invoiceRoutes from './routes/invoiceRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import whatsappRoutes from './routes/whatsappRoutes.js';
import backupRoutes from './routes/backupRoutes.js';
import salesRoutes from './routes/salesRoutes.js';
import vendorRoutes from './routes/vendorRoutes.js';
import deviceBridgeRoutes from './routes/deviceBridgeRoutes.js';
import recycleBinRoutes from './routes/recycleBinRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import googleBusinessRoutes from './routes/googleBusinessRoutes.js';
import expenseRoutes from './routes/expenseRoutes.js';
import repairIntakeRoutes from './routes/repairIntakeRoutes.js';
import { warmPdfBrowser } from './services/pdfBrowser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_DIR = path.resolve(__dirname, '../uploads');

const app = express();
app.use(responseCompression);

// Security Headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS Configuration
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  env.CLIENT_URL,
  env.APP_URL,
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps, curl, postman)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin) || origin.startsWith('http://localhost:')) {
      return callback(null, true);
    }
    return callback(null, true); // Permissive in development
  },
  credentials: true,
}));

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Logging
if (env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// Serve uploaded static files
app.use('/uploads', express.static(UPLOADS_DIR));

// Track DB initialization promise so the HTTP port can bind immediately on startup/restart
// without refusing connections while initial Supabase sync completes
let dbInitPromise = null;

// Rate limiting on API routes
app.use('/api', apiRateLimiter);

// Ensure database initialization has completed before handling API requests
app.use('/api', async (req, res, next) => {
  try {
    if (dbInitPromise) {
      await dbInitPromise;
    }
    next();
  } catch (err) {
    next(err);
  }
});

// Root endpoint (prevents 404 if external cron service or uptime monitor pings base URL)
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    name: 'Mobile Repair Management API',
    status: 'online',
    timestamp: new Date().toISOString(),
  });
});

// Root Health check (for external cron services, uptime monitors, and Render health checks)
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Backend is running',
    timestamp: new Date().toISOString(),
  });
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Mobile Repair Management System API is healthy.',
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
  });
});

// Mount Routes
app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/parts', partsRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/vendors', vendorRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/backups', backupRoutes);
app.use('/api/device-bridge', deviceBridgeRoutes);
app.use('/api/recycle-bin', recycleBinRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/google-business', googleBusinessRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/intake', repairIntakeRoutes);
app.use('/api/public/reviews', (req, res, next) => {
  req.url = '/public' + req.url;
  reviewRoutes(req, res, next);
});

// Catch-all for undefined routes
app.all('*', (req, res, next) => {
  next(new AppError(`Cannot ${req.method} ${req.originalUrl} - Route not found.`, 404, 'NOT_FOUND'));
});

// Centralized error handler
app.use(errorHandler);

// Initialize DB and start server
const startServer = async () => {
  try {
    // Start DB initialization immediately and bind HTTP port right away so clients never get ERR_CONNECTION_REFUSED during startup sync
    dbInitPromise = initDb();

    const server = app.listen(env.PORT, () => {
      console.log(`====================================================`);
      console.log(`🚀 REPAIR SYSTEM SERVER RUNNING ON PORT ${env.PORT}`);
      console.log(`   API Endpoint: ${env.API_URL}/api`);
      console.log(`   Client URL:   ${env.CLIENT_URL}`);
      console.log(`====================================================`);
    });

    await dbInitPromise;
    dbInitPromise = null;
    warmPdfBrowser()?.catch(error => console.warn('[PDF] Warm-up failed, will retry on demand:', error.name));

    // Load Google Drive refresh tokens persisted in the database into runtime
    // env, so re-linking from any machine stays permanent across restarts.
    await hydrateDriveTokensFromDb();

    // Auto-clear any interrupted backup jobs from prior process lifecycles so UI never starts up locked
    try {
      await db.backup_logs.clearStaleJobs(10);
    } catch (_) {}

    // Auto-clear any interrupted Google Business sync locks from prior process lifecycles
    try {
      await db.googleBusinessConnections.clearStaleSyncLocks();
    } catch (_) {}

    // Daily birthday wishes (WhatsApp + Email) — checks every 10 min, sends 09:00–21:00 IST
    try {
      const { startBirthdayScheduler } = await import('./services/birthdayService.js');
      startBirthdayScheduler();
    } catch (err) {
      console.warn('Birthday scheduler start warning:', err.message);
    }

    // Daily automatic database backup (Google Drive Account 1 & 2) — checks every 5 min, runs at 3:00 PM IST
    try {
      const { startBackupScheduler } = await import('./services/backupSchedulerService.js');
      startBackupScheduler();
    } catch (err) {
      console.warn('Backup scheduler start warning:', err.message);
    }

    // Google Business Profile automatic review synchronization & Gemini auto-reply worker
    try {
      const { startGoogleReviewSyncScheduler } = await import('./services/googleReviewSyncScheduler.js');
      startGoogleReviewSyncScheduler();
    } catch (err) {
      console.warn('Google Business review scheduler start warning:', err.message);
    }

    // Auto-connect Baileys WhatsApp session if saved auth credentials exist
    try {
      const { initBaileys } = await import('./services/baileysService.js');
      initBaileys(false).catch((err) => console.warn('Background Baileys auto-start warning:', err.message));
    } catch (_) {}

    // Self-Keep-Alive Engine: Pings external URL every 9 minutes to prevent Render idle sleep
    const selfUrl = process.env.RENDER_EXTERNAL_URL || (env.API_URL && !env.API_URL.includes('localhost') ? env.API_URL : null);
    if (selfUrl) {
      console.log(`📡 Auto-keep-alive worker initialized for ${selfUrl}/health (every 9m)`);
      setInterval(async () => {
        try {
          const pingTarget = `${selfUrl.replace(/\/+$/, '')}/health`;
          const res = await fetch(pingTarget, { signal: AbortSignal.timeout(30000) });
          if (res.ok) {
            console.log(`[Keep-Alive] 🟢 Backend pinged itself successfully at ${new Date().toISOString()}`);
          }
        } catch (pingErr) {
          console.warn(`[Keep-Alive] ⚠️ Background ping note: ${pingErr.message}`);
        }
      }, 9 * 60 * 1000); // 9 minutes interval (safely below Render 15-minute shutdown)
    }

    return server;
  } catch (err) {
    console.error('❌ Failed to start server:', err);
    process.exit(1);
  }
};

startServer();

export default app;

