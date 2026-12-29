import { safeErrorDetails, developmentLog } from '../utils/operationalLog.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import pkg from 'pg';
const { Client: PgClient } = pkg;
import { env } from '../config/env.js';
import { db } from '../db/db.js';
import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';
// Encryption has been removed — backups are stored as plaintext SQL archives.
import {
  uploadBackupToDrive,
  listBackupsFromDrive,
  deleteBackupFile,
} from './googleDriveService.js';
import { appendStorageAssetsToDump } from './assetBackupService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BACKUP_FILENAME_REGEX_NEW = /^backup-(\d{2})-(\d{2})-(\d{4})-(\d{2})-(\d{2})-(\d{2})\.(sql|enc)$/;
const BACKUP_FILENAME_REGEX_LEGACY = /^supabase-backup-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})\.(sql|enc)$/;

/**
 * Generates standardized timestamped filename: backup-DD-MM-YYYY-HH-mm-ss.sql
 * (The legacy "supabase-backup-YYYY-MM-DD-HH-mm-ss.sql" format remains supported for parsing/restore.)
 */
export function generateBackupFilename(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const MM = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const HH = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `backup-${dd}-${MM}-${yyyy}-${HH}-${mm}-${ss}.sql`;
}

/**
 * Parses timestamp from a backup filename (new DD-MM-YYYY or legacy YYYY-MM-DD).
 */
export function parseDateFromBackupFilename(fileName) {
  let match = fileName.match(BACKUP_FILENAME_REGEX_NEW);
  if (match) {
    const [, dd, MM, yyyy, HH, mm, ss] = match;
    return new Date(`${yyyy}-${MM}-${dd}T${HH}:${mm}:${ss}`);
  }

  match = fileName.match(BACKUP_FILENAME_REGEX_LEGACY);
  if (match) {
    const [, yyyy, MM, dd, HH, mm, ss] = match;
    return new Date(`${yyyy}-${MM}-${dd}T${HH}:${mm}:${ss}`);
  }

  return null;
}

/**
 * Checks if the pg_dump command-line binary is available on the host system.
 */
export async function isPgDumpAvailable() {
  return new Promise((resolve) => {
    const proc = spawn('pg_dump', ['--version'], { stdio: 'ignore', shell: false });
    proc.on('error', () => resolve(false));
    proc.on('close', (code) => resolve(code === 0));
  });
}

/**
 * Exports logical PostgreSQL dump using native pg_dump CLI utility.
 * Dumps public schema with --clean --if-exists --no-owner --no-privileges to ensure clean restore on Supabase.
 */
async function dumpUsingPgDump(connectionUrl, outputPath, timeoutMs) {
  return new Promise((resolve, reject) => {
    const writeStream = fs.createWriteStream(outputPath);
    const args = [
      '--clean',
      '--if-exists',
      '--no-owner',
      '--no-privileges',
      '--schema=public',
      `--dbname=${connectionUrl}`,
    ];

    const child = spawn('pg_dump', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });

    child.stdout.pipe(writeStream);

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`pg_dump timed out after ${timeoutMs}ms.`));
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn pg_dump: ${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      writeStream.close();
      if (code !== 0) {
        // Sanitize database password from stderr if present
        const sanitizedErr = stderr.replace(/:[^@:]*@/, ':****@');
        return reject(new Error(`pg_dump exited with error code ${code}: ${sanitizedErr.slice(0, 500)}`));
      }
      resolve();
    });
  });
}

/**
 * Fallback logical SQL dumper using the pg library when pg_dump is not available.
 * Queries all tables in the public schema and generates standard SQL DDL and INSERT statements.
 */
async function dumpUsingPgClient(connectionUrl, outputPath) {
  developmentLog("🔄 pg_dump binary not found. Generating logical SQL dump via direct PostgreSQL connection...");
  const client = new PgClient({ connectionString: connectionUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  const writeStream = fs.createWriteStream(outputPath, { encoding: 'utf-8' });

  try {
    writeStream.write(`-- ========================================================\n`);
    writeStream.write(`-- SUPABASE DATABASE LOGICAL BACKUP (DIRECT PG DUMP)\n`);
    writeStream.write(`-- Generated at: ${new Date().toISOString()}\n`);
    writeStream.write(`-- ========================================================\n\n`);
    writeStream.write(`BEGIN;\nSET statement_timeout = 0;\nSET lock_timeout = 0;\nSET session_replication_role = 'replica';\n\n`);

    // Get list of tables in public schema
    const tablesRes = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `);

    const availableTables = new Set(tablesRes.rows.map((r) => r.table_name));

    // Desired dependency order to ensure parent tables come before foreign-key dependents
    const preferredOrder = [
      'shops', 'roles', 'users', 'customers', 'devices', 'parts', 'vendors',
      'repair_jobs', 'job_status_history', 'diagnoses', 'repair_estimates',
      'repair_estimate_items', 'repair_job_parts', 'repair_job_labor', 'repair_tests',
      'part_stock_movements', 'invoices', 'invoice_items', 'sales', 'payments',
      'vendor_transactions', 'vendor_mobiles', 'vendor_status_history', 'vendor_ledger',
      'vendor_payments', 'attachments', 'notifications', 'notification_logs',
      'recycle_bin', 'settings', 'backup_logs',
    ];

    const orderedTables = [
      ...preferredOrder.filter(t => availableTables.has(t)),
      ...[...availableTables].filter(t => !preferredOrder.includes(t)),
    ];


    const JSONB_COLUMNS = new Set([
      'device_condition',
      'accessories_received',
      'warranty_history',
      'provider_response',
      'value',
      'items',
      'bank_details',
      'terms_conditions',
      'data',
    ]);

    for (const table of orderedTables) {
      writeStream.write(`\n-- Table: public."${table}"\n`);
      const rowsRes = await client.query(`SELECT * FROM public."${table}"`);
      if (rowsRes.rows.length === 0) continue;

      const columns = Object.keys(rowsRes.rows[0]);
      const colList = columns.map((c) => `"${c}"`).join(', ');

      for (const row of rowsRes.rows) {
        const values = columns.map((c) => {
          const val = row[c];
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
          if (typeof val === 'number') return String(val);
          if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
          if (JSONB_COLUMNS.has(c)) {
            try {
              JSON.parse(val);
              return `'${String(val).replace(/'/g, "''")}'::jsonb`;
            } catch (_) {
              return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
            }
          }
          return `'${String(val).replace(/'/g, "''")}'`;
        }).join(', ');

        writeStream.write(`INSERT INTO public."${table}" (${colList}) VALUES (${values}) ON CONFLICT DO NOTHING;\n`);
      }
    }

    writeStream.write(`\nSET session_replication_role = 'origin';\nCOMMIT;\n`);
    await new Promise((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });
  } finally {
    await client.end();
  }
}

/**
 * Fallback logical dump using Supabase JavaScript client when direct connection string is not provided.
 */
async function dumpUsingSupabaseClient(outputPath) {
  developmentLog("ℹ️ DATABASE_URL not configured. Exporting logical table records via Supabase API...");
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase client is not configured.');

  const writeStream = fs.createWriteStream(outputPath, { encoding: 'utf-8' });
  writeStream.write(`-- ========================================================\n`);
  writeStream.write(`-- SUPABASE LOGICAL DATABASE EXPORT (SUPABASE API DUMP)\n`);
  writeStream.write(`-- Generated at: ${new Date().toISOString()}\n`);
  writeStream.write(`-- ========================================================\n\nBEGIN;\nSET session_replication_role = 'replica';\n\n`);

  const tables = [
    'shops',
    'roles',
    'users',
    'customers',
    'devices',
    'parts',
    'vendors',
    'repair_jobs',
    'job_status_history',
    'diagnoses',
    'repair_estimates',
    'repair_estimate_items',
    'repair_job_parts',
    'repair_job_labor',
    'repair_tests',
    'part_stock_movements',
    'invoices',
    'invoice_items',
    'sales',
    'payments',
    'vendor_transactions',
    'vendor_mobiles',
    'vendor_status_history',
    'vendor_ledger',
    'vendor_payments',
    'attachments',
    'recycle_bin',
    'notification_logs',
    'settings',
    'backup_logs',
  ];

  for (const table of tables) {
    try {
      const { data, error } = await supabase.from(table).select('*');
      if (error || !data || data.length === 0) continue;

      writeStream.write(`\n-- Table: public."${table}" (${data.length} records)\n`);
      const columns = Object.keys(data[0]);
      const colList = columns.map((c) => `"${c}"`).join(', ');

      const JSONB_COLUMNS = new Set([
        'device_condition',
        'accessories_received',
        'warranty_history',
        'provider_response',
        'value',
        'items',
        'bank_details',
        'terms_conditions',
        'data',
      ]);

      for (const row of data) {
        const values = columns.map((c) => {
          const val = row[c];
          if (val === null || val === undefined) return 'NULL';
          if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
          if (typeof val === 'number') return String(val);
          if (typeof val === 'object') return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
          if (JSONB_COLUMNS.has(c)) {
            try {
              JSON.parse(val);
              return `'${String(val).replace(/'/g, "''")}'::jsonb`;
            } catch (_) {
              return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
            }
          }
          return `'${String(val).replace(/'/g, "''")}'`;
        }).join(', ');

        writeStream.write(`INSERT INTO public."${table}" (${colList}) VALUES (${values}) ON CONFLICT DO NOTHING;\n`);
      }
    } catch (_) {}
  }

  writeStream.write(`\nSET session_replication_role = 'origin';\nCOMMIT;\n`);
  await new Promise((resolve, reject) => {
    writeStream.end(() => resolve());
    writeStream.on('error', reject);
  });
}

/**
 * Creates a raw logical database dump file on disk.
 */
async function generateDatabaseDump(outputSqlPath, timeoutMs) {
  if (env.DATABASE_URL) {
    const hasPgDump = await isPgDumpAvailable();
    if (hasPgDump) {
      await dumpUsingPgDump(env.DATABASE_URL, outputSqlPath, timeoutMs);
      return 'pg_dump';
    }
    await dumpUsingPgClient(env.DATABASE_URL, outputSqlPath);
    return 'pg_client';
  }

  if (isSupabaseConfigured()) {
    await dumpUsingSupabaseClient(outputSqlPath);
    return 'supabase_client';
  }

  throw new Error('Neither DATABASE_URL nor Supabase credentials are configured for database dump.');
}

/**
 * Executes retention pruning of old backups in Google Drive (Account 1 or 2).
 * Safeguard: Never deletes if total valid backups <= 1 (always preserves at least the latest backup).
 */
export async function cleanupExpiredBackups(retentionDays = env.BACKUP_RETENTION_DAYS, accountIndex = 1) {
  try {
    const backups = await listBackupsFromDrive(accountIndex);
    if (backups.length <= 1) {
      return { deletedCount: 0, preservedCount: backups.length };
    }

    const now = Date.now();
    const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;
    let deletedCount = 0;

    // Sort descending by parsed date
    const sorted = backups
      .map((b) => ({ ...b, parsedDate: parseDateFromBackupFilename(b.name) || new Date(b.createdTime) }))
      .sort((a, b) => b.parsedDate - a.parsedDate);

    // Keep the latest 2 backups regardless of age as a safety guarantee
    const candidatesForPruning = sorted.slice(2);

    for (const b of candidatesForPruning) {
      const ageMs = now - b.parsedDate.getTime();
      if (ageMs > maxAgeMs) {
        try {
          await deleteBackupFile(b.id, accountIndex);
          deletedCount++;
        } catch (err) {
          console.warn("[Backup] Expired backup deletion failed", safeErrorDetails(err));
        }
      }
    }

    developmentLog("[Backup] Retention cleanup completed");
    return { deletedCount, preservedCount: sorted.length - deletedCount };
  } catch (err) {
    console.warn("[Backup] Retention cleanup failed", safeErrorDetails(err));
    return { deletedCount: 0, error: err.message };
  }
}

/**
 * Executes retention pruning of local backup files on the server disk.
 * Safeguard: Always preserves at least the latest 2 backups.
 */
export async function cleanupLocalBackups(backupsDir, retentionDays = env.BACKUP_RETENTION_DAYS) {
  try {
    if (!fs.existsSync(backupsDir)) return { deletedCount: 0 };
    const files = await fs.promises.readdir(backupsDir);
    const backupFiles = [];
    for (const file of files) {
      if (file.endsWith('.sql') || file.endsWith('.enc')) {
        const filePath = path.join(backupsDir, file);
        const stats = await fs.promises.stat(filePath);
        const parsedDate = parseDateFromBackupFilename(file) || stats.mtime;
        backupFiles.push({ file, filePath, date: parsedDate });
      }
    }

    if (backupFiles.length <= 2) {
      return { deletedCount: 0, preservedCount: backupFiles.length };
    }

    backupFiles.sort((a, b) => b.date - a.date);
    const toPrune = backupFiles.slice(2);
    const now = Date.now();
    const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;
    let deletedCount = 0;

    for (const b of toPrune) {
      const ageMs = now - b.date.getTime();
      if (ageMs > maxAgeMs) {
        try {
          await fs.promises.unlink(b.filePath);
          deletedCount++;
        } catch (_) {}
      }
    }
    return { deletedCount, preservedCount: backupFiles.length - deletedCount };
  } catch (err) {
    console.warn("⚠️ Local backup retention cleanup error:", safeErrorDetails(err));
    return { deletedCount: 0 };
  }
}

/**
 * Master Backup Execution Function.
 * Orchestrates dump, AES-256-GCM encryption, local disk preservation, Google Drive upload, retention pruning, and logging.
 */
export async function runBackup({ backupType = 'MANUAL', userId = null } = {}) {
  const startTime = Date.now();

  // 1. Check distributed concurrency lock
  const runningJob = await db.backup_logs.getRunningJob();
  if (runningJob) {
    throw new Error(`A backup job is currently running (ID: ${runningJob.id}, started: ${runningJob.started_at}). Concurrent execution is prevented.`);
  }

  // 2. Validate essential configurations
  const fileName = generateBackupFilename(new Date());

  // 3. Register running job record
  const logRecord = await db.backup_logs.create({
    backup_type: backupType,
    status: 'RUNNING',
    filename: fileName,
    created_by_user_id: userId,
  });

  const tempDir = env.BACKUP_TEMP_DIR || path.join(os.tmpdir(), 'repairos-backups');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const rawSqlPath = path.join(tempDir, `dump-${logRecord.id}.sql`);

  try {
    // 4. Dump database to raw SQL
    const dumpMethod = await generateDatabaseDump(rawSqlPath, env.BACKUP_TIMEOUT_MS);
    const sqlStats = await fs.promises.stat(rawSqlPath);
    if (env.NODE_ENV === 'development') {
      console.debug('[Backup] Dump method and bytes:', dumpMethod, sqlStats.size);
    }

    // 4b. Bundle logo images, dark theme logos, QR codes, and media assets into backup
    try {
      await appendStorageAssetsToDump(rawSqlPath);
    } catch (assetErr) {
      console.warn("⚠️ Asset bundling warning (continuing with database dump):", safeErrorDetails(assetErr));
    }

    const finalStats = await fs.promises.stat(rawSqlPath);

    // 5. The SQL dump is already the final unencrypted backup archive — copy it directly to the
    //    persistent local backup directory so data is NEVER lost.
    const localBackupsDir = path.resolve(__dirname, '../../backups');
    if (!fs.existsSync(localBackupsDir)) {
      fs.mkdirSync(localBackupsDir, { recursive: true });
    }
    const persistentLocalPath = path.join(localBackupsDir, fileName);
    await fs.promises.copyFile(rawSqlPath, persistentLocalPath);

    // Prune expired local backups older than retention policy
    await cleanupLocalBackups(localBackupsDir, env.BACKUP_RETENTION_DAYS);

    // 6. Upload plain SQL archive to personal Google Drive (Account 1 - Primary)
    let uploadResult1 = null;
    let driveWarning1 = null;

    if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN) {
      try {
        uploadResult1 = await uploadBackupToDrive(rawSqlPath, fileName, 1);
      } catch (gErr) {
        if (gErr.message?.includes('invalid_grant')) {
          driveWarning1 = 'Google Drive Account 1 OAuth token expired (invalid_grant). Backup safely stored locally on server. Please reconnect Account 1 in Settings.';
        } else {
          driveWarning1 = `Google Drive Account 1 upload failed (${gErr.message}). Backup safely stored locally on server.`;
        }
        console.warn('[Backup] Primary Drive upload failed; local backup retained', safeErrorDetails(gErr));
      }
    } else {
      driveWarning1 = 'Google Drive Account 1 credentials are not configured. Backup safely stored locally on server.';
      console.warn('[Backup] Primary Drive credentials missing; local backup retained');
    }

    // 6b. Upload plain SQL archive to secondary Google Drive (Account 2 - Secondary / Redundant)
    let uploadResult2 = null;
    let driveWarning2 = null;

    if (env.GOOGLE_REFRESH_TOKEN_2) {
      try {
        uploadResult2 = await uploadBackupToDrive(rawSqlPath, fileName, 2);
      } catch (gErr2) {
        if (gErr2.message?.includes('invalid_grant')) {
          driveWarning2 = 'Google Drive Account 2 OAuth token expired (invalid_grant). Please reconnect Account 2 in Settings.';
        } else {
          driveWarning2 = `Google Drive Account 2 upload failed (${gErr2.message}).`;
        }
        console.warn('[Backup] Secondary Drive upload failed; local backup retained', safeErrorDetails(gErr2));
      }
    }

    // 7. Cleanup temporary file in os.tmpdir
    try { await fs.promises.unlink(rawSqlPath); } catch (_) {}

    // 8. Run retention policy cleanup on Google Drive if upload succeeded
    if (uploadResult1) {
      await cleanupExpiredBackups(env.BACKUP_RETENTION_DAYS, 1);
    }
    if (uploadResult2) {
      await cleanupExpiredBackups(env.BACKUP_RETENTION_DAYS, 2);
    }

    const durationMs = Date.now() - startTime;
    const combinedWarning = [driveWarning1, driveWarning2].filter(Boolean).join(' | ');

    // 9. Mark job completed in database
    const completedLog = await db.backup_logs.update(logRecord.id, {
      status: 'COMPLETED',
      drive_file_id: uploadResult1?.fileId || null,
      drive_folder_id: uploadResult1?.folderId || null,
      drive_file_id_2: uploadResult2?.fileId || null,
      drive_folder_id_2: uploadResult2?.folderId || null,
      file_size_bytes: finalStats.size,
      checksum_md5: uploadResult1?.checksumMd5 || uploadResult2?.checksumMd5 || null,
      duration_ms: durationMs,
      error_message: combinedWarning || null,
      completed_at: new Date().toISOString(),
    });

    console.info(`[Backup] Completed in ${(durationMs / 1000).toFixed(2)}s`);

    return completedLog;
  } catch (err) {
    const durationMs = Date.now() - startTime;
    console.error("[Backup] Backup failed", safeErrorDetails(err));

    // Clean up temporary files on failure
    if (fs.existsSync(rawSqlPath)) {
      try { await fs.promises.unlink(rawSqlPath); } catch (_) {}
    }

    // Sanitize error message (remove potential passwords or credentials)
    const sanitizedError = err.message.replace(/:[^@:]*@/, ':****@');

    await db.backup_logs.update(logRecord.id, {
      status: 'FAILED',
      error_message: sanitizedError,
      duration_ms: durationMs,
      completed_at: new Date().toISOString(),
    });

    throw new Error(`Backup failed: ${sanitizedError}`);
  }
}
