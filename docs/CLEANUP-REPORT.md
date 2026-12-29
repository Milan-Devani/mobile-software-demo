# Cleanup report

Verified locally on 2026-12-29 against target commit `f3d6ae5`. The cleanup used a read-only comparison of reference commits `f5d1c9b..865b6e9`.

## Results

- Removed 16 tracked files and 198 confirmed pre-existing unused/generated files in total.
- Those pre-existing files occupied 4,886,554 bytes (4.66 MiB). This is gross removed storage, not net free-disk gain: new ignored verification evidence is retained locally.
- Existing application JS/JSX/CSS diff: 1,125 lines deleted, 343 added including the new logging helper, net 782 fewer lines. Tests and this report are excluded from this application-code metric.
- Runtime source `console.log` call sites: 93 before, zero after (development scripts excluded). Routine events use a development-only helper where useful. Operational errors/warnings and concise startup/backup/connection notices remain.
- Removed free-form error/provider payloads from 43 browser console calls. Browser error messages shown to users remain unchanged.
- All 10 public assets have identical SHA-256 hashes before and after cleanup.

## Verification

| Check | Before | Final |
|---|---|---|
| Frontend production build | Passed | Passed; 2,194 modules transformed |
| Frontend lint | Exit 0; 172 warnings | Exit 0; 150 warnings; no new warning signatures |
| Offline backend tests | 95 passed | 100 passed; zero failed/skipped |
| Existing browser suite | 48 passed | All 48 passed, plus one new print-preview regression: 49 passed |
| Source parsing | Reference/source review | All 234 frontend/backend JS/JSX files parsed |
| Backend syntax | Baseline offline suite passed | All 113 backend JS files pass `node --check` |
| Job sheet PDF | One A4 page | One A4 page; no clipped page content |
| Repair invoice PDF | One A4 page | One A4 page; no clipped page content |
| Sales invoice PDF | One A4 page | One A4 page; no clipped page content |
| PDF template / visual comparison | Saved fixture baseline | All three HTML files and rendered PNGs are byte-identical |
| Git whitespace check | Clean starting worktree | `git diff --check` passed |

PDFs were rendered with the installed Chromium, inspected visually, and checked for page count and overflow. Saved shop branding, logos, links, terms and full document numbers remain present. The PDF fixture now uses a deterministic invoice issue date and configurable output directory so before/after comparisons are reproducible. PDF binary equality is not required because PDF metadata can vary.

The browser suite covers login branding, Shop Profile save/reload and failures, themes and logos, roles, repair intake/creation, diagnosis/status conflicts, payments, inventory selection, sales document numbers and review branding. The new print-preview check verifies a historical job/invoice number, assigned technician, active custom terms and the retained intake terms. Backend coverage includes authentication/roles, numbering reservations and historical numbers, notification histories, failures/retries, assets, reviews and synchronization.

New backend checks verify raw vendor transaction return shape, ID-only lookup, mocked Supabase lookup, missing IDs, local fallback on absent remote rows/errors/exceptions, production logging gates, console metadata redaction and the four-argument Express error handler. A Brevo API/SMTP failure test injects fixture customer data, tokens and URLs and confirms none appear in console output while delivery still fails normally.

All provider/browser/PDF verification used local fixtures or mocked external services. No test sent real emails or WhatsApp messages or changed a production database.

## Changes made

- Removed unimported starter CSS and source images after checking imports and asset hashes. Eight source logo PNGs duplicate preserved public logo files.
- Removed unused checklist/dashboard calculations, an unused layout-context value, unused import and warranty local, category pagination state with no rendered consumer, and three date formatter exports with no callers.
- Removed the permanently disabled second invoice page, constant page-view state, unused print props/state/tracking calculations and obsolete commented markup. The active invoice page, print styles and terms remain. Corrected the invoice heading and replaced the hardcoded technician fallback with the assigned technician when present.
- Removed only the overridden `vendor_transactions.findById`. The active ID-based implementation, raw row format and local fallback are preserved.
- Removed unreachable notification message branches and decorative/progress/success logs without removing notification delivery/history writes, retry handling, backup/restore history or error responses.
- Restricted Morgan to development. Sanitized active backend console errors to retain event labels and bounded error name/code/status instead of raw messages, response bodies, customer details, paths or URLs. PDF failure logs retain attempt, stage and elapsed time.
- Kept useful routine development logging behind `NODE_ENV=development`. WhatsApp pairing QR data stays available through the existing UI and is no longer requested in terminal output.
- Extended `.gitignore` for cleanup evidence, generated demo PDFs, old comparison output and generated build/browser results. Existing server Docker exclusions already omit local dependencies, Chrome downloads, environments, data, uploads, backups and tests from build context.
- Removed stale comparison output but kept its Python development tool. Regenerated frontend build/test output was cleared again after verification.

## Compatibility and protected files

- Preserved `client/public/icons.svg`, favicon and every public logo. Public files can be referenced by saved records or external URLs even without imports.
- Preserved the hidden demo-login feature in `Login.jsx`, legacy compatibility helpers, required callback signatures, Express's fourth error-handler argument and sensitive-field exclusion destructuring.
- Preserved dynamic Shop Profile branding, bank/social/review links, light/dark logos, QR codes, numbering and existing document IDs.
- No schema, migrations, SQL backups, environment/credential files, package manifests/locks, deployment configuration, dependencies, browser installations, uploads, developer tools or existing documentation were deleted.
- Existing regression tests were retained. Changes to the provider test only add a configurable mocked failure and one redaction regression; existing expectations remain.
- Kept unrelated media/build work under `tmp/build/` and development scripts because their ownership or continued use was not certain.
- Metadata check covered 10,236 protected files. Two WhatsApp runtime-session JSON files had changed metadata during the work. Cleanup scripts did not edit or delete them; existing local Node processes were present. These runtime files were preserved rather than rolled back. Other protected-file metadata matched the baseline. This observation does not establish which process updated them.

## Existing warnings and limits

No failing application test was present in the recorded baseline, and no final regression remains in the executed suites. The 150 remaining frontend lint warnings are existing warnings, including React effects/refs and compatibility-related unused values; uncertain code was retained. Development/test tooling emits existing Node experimental-module-mock and terminal-color warnings. Vite emits bundle/plugin timing advisories. These do not fail their commands.

The new print test initially selected a disabled edit button; its selector was corrected to the existing Service Order Sheet button. New vendor/provider tests also needed fixture-interface/expected-error corrections during authoring. Final suites pass without changing application behavior to satisfy those tests.

Production integrations and live customer data were not exercised. Offline regression success is evidence for the covered workflows, not a guarantee for every possible production state.

## Removed tracked files

- `client/src/App.css`
- `client/src/assets/hero.png`
- `client/src/assets/logo-white-contrast.png`
- `client/src/assets/logo-white-cutout.png`
- `client/src/assets/logo-white-flat.png`
- `client/src/assets/logo-white-outline.png`
- `client/src/assets/mobotech-logo-white-contrast.png`
- `client/src/assets/mobotech-logo-white-cutout.png`
- `client/src/assets/mobotech-logo-white-flat.png`
- `client/src/assets/mobotech-logo-white.png`
- `client/src/assets/react.svg`
- `client/src/assets/vite.svg`
- `output/pdf/demo-final-repair-invoice.pdf`
- `output/pdf/demo-service-order.pdf`
- `review-diff.txt`
- `tmp/pdfs/toolkit-rerenders.png`

## Other removed artifacts

- `client/dist/`: 102 files.
- `individually reviewed files`: 16 files.
- `client/test-results/`: 4 files.
- `tmp/shop-profile-port/`: 66 files.
- `tmp/shop-profile-checks/`: 10 files.

The local file `tmp/cleanup-review/removed-files.json` lists each removed file and its size. The storage figure excludes regenerated build and test output listed separately in `tmp/cleanup-review/final-generated-removal.json`.

## Modified existing files

- `.gitignore`
- `client/src/components/common/ErrorBoundary.jsx`
- `client/src/components/common/WhatsAppQrModal.jsx`
- `client/src/components/jobs/QualityChecklist.jsx`
- `client/src/components/layout/AppLayout.jsx`
- `client/src/components/print/InvoicePrintable.jsx`
- `client/src/components/print/JobSheetPrintable.jsx`
- `client/src/components/sales/SameToSameBillPrintable.jsx`
- `client/src/components/settings/BackupManagementTab.jsx`
- `client/src/components/vendors/ReceiveMobileModal.jsx`
- `client/src/components/vendors/SendMobileModal.jsx`
- `client/src/components/vendors/VendorModal.jsx`
- `client/src/context/ThemeContext.jsx`
- `client/src/hooks/usePagedQuery.js`
- `client/src/pages/dashboard/Dashboard.jsx`
- `client/src/pages/jobs/JobCreate.jsx`
- `client/src/pages/parts/PartsList.jsx`
- `client/src/pages/recycle/RecycleBin.jsx`
- `client/src/pages/sales/SalesInvoiceCreate.jsx`
- `client/src/pages/sales/SalesList.jsx`
- `client/src/pages/settings/Settings.jsx`
- `client/src/pages/vendors/VendorDashboard.jsx`
- `client/src/pages/vendors/VendorDetail.jsx`
- `client/src/pages/vendors/VendorLedger.jsx`
- `client/src/pages/vendors/VendorList.jsx`
- `client/src/pages/vendors/VendorPendingRepairs.jsx`
- `client/src/pages/vendors/VendorReceiveMobiles.jsx`
- `client/src/pages/vendors/VendorReports.jsx`
- `client/src/pages/vendors/VendorSendMobiles.jsx`
- `client/src/pages/vendors/VendorTransactionsList.jsx`
- `client/src/utils/dateFormatters.js`
- `client/src/utils/warrantyUtils.js`
- `server/src/config/supabase.js`
- `server/src/controllers/backupController.js`
- `server/src/controllers/jobController.js`
- `server/src/controllers/paymentController.js`
- `server/src/controllers/salesController.js`
- `server/src/controllers/uploadController.js`
- `server/src/db/db.js`
- `server/src/db/vendorRepo.js`
- `server/src/index.js`
- `server/src/middleware/errorHandler.js`
- `server/src/routes/whatsappRoutes.js`
- `server/src/services/aiReview.service.js`
- `server/src/services/assetBackupService.js`
- `server/src/services/backupSchedulerService.js`
- `server/src/services/backupService.js`
- `server/src/services/baileysService.js`
- `server/src/services/birthdayService.js`
- `server/src/services/brevoEmailService.js`
- `server/src/services/driveTokenStore.js`
- `server/src/services/fast2smsService.js`
- `server/src/services/googleBusinessApiService.js`
- `server/src/services/googleDriveService.js`
- `server/src/services/googleReviewSyncScheduler.js`
- `server/src/services/msg91SmsService.js`
- `server/src/services/notificationService.js`
- `server/src/services/pdfBrowser.js`
- `server/src/services/pdfService.js`
- `server/src/services/restoreService.js`
- `server/src/services/reviewInvitationService.js`
- `server/src/utils/warrantyUtils.js`
- `server/tests/check-shop-documents.js`
- `server/tests/message-provider-errors.test.js`

## Added reviewable files

- `server/src/utils/operationalLog.js`
- `server/tests/cleanup-compatibility.test.js`
- `client/tests/cleanup-print.spec.js`
- `docs/CLEANUP-REPORT.md`

## Local verification evidence

The ignored `tmp/cleanup-review/` directory contains the reference patch, asset hashes, protected-file metadata, deletion manifests, baseline/final logs, AST audit and rendered PDF/HTML/PNG comparisons. Relevant final logs are `backend-final.txt`, `browser-final.txt`, `build-final.txt`, `lint-current.txt` and `pdf-current.txt`. These are local review evidence and are not included in application deployment.
