# Dynamic Shop Profile implementation

Reference: `E:\projects\sai repair\mobile-software-demo branch-1` (read-only).
Target: this workspace. Comparison used the reference's on-disk source, including its new helpers and uncommitted changes, and its application file list.

## Behavior

- Central frontend/backend profile helpers provide display-only Demo Mobile Repair defaults. Blank saved fields remain blank.
- Branding is used on login, navigation, public pages, document previews, PDFs, WhatsApp messages, email signatures, review invitations and AI prompts.
- Browser title, description and favicon refresh with the saved profile. Light/dark logos and alternate-logo fallback are supported.
- Shop Profile stores social links, both logos, Instagram QR, bank details and Google review URL through existing settings, without schema changes. Missing optional links are hidden. Public branding uses an explicit allowlist and excludes bank details, private settings and credentials.
- Current shop-name slugs prefix new jobs and repair/sales invoices. Existing identities, legacy formats and recycled document numbers remain readable; updates retain issued numbers.
- Number reservations use unique keys in the existing `settings` table, shared by repair and sales invoices. Reservations are retained to prevent reuse after deletion. Allocation fails closed if storage is unavailable. Worker-local reservations also protect offline fixtures.
- New job/invoice inserts retry number collisions; failed new-document saves are not published as successful local records. Concurrent regeneration of a repair invoice is serialized within the worker.
- Failed profile writes preserve the cache; if an extra-settings write fails after core fields save, the core fields are rolled back. A rollback failure is reported explicitly as a partial save requiring refresh.
- Email uses the saved shop display name and support reply-to while preserving the explicitly configured sender mailbox and provider credentials.
- Generic fresh-demo addresses keep guarded aliases for the original seeded IDs and roles. Existing accounts, hashes and authentication tokens are not migrated or rewritten.
- Selected money displays and all document PDF currency symbols follow the saved profile, without changing regional tax or number-to-words workflows.

## Verification

Baseline before edits: 50 backend tests passed; frontend production build passed.
Final backend regression suite: 95 tests passed, zero failures (`tmp/shop-profile-port/backend-verified.txt`).
Browser coverage: all nine Shop Profile scenarios verified. Eight passed in the full run and the sales scenario passed on its focused rerun after waiting for its mocked next-number response (`browser-verified.txt` and `browser-sales-verified.txt` in the same local directory).
Frontend production build passed (`tmp/shop-profile-port/build-verified.txt`).
Three real Chromium PDF fixtures passed: job sheet, repair invoice and sales invoice, each one A4 page without detected overflow. The repair invoice screenshot was also visually inspected.
Backend syntax verification: 38 changed/new server JavaScript files passed `node --check`.
All automated checks use local fixtures and mocked external providers; no production database writes or customer messages were performed.

The three real Chromium PDF fixtures are under `tmp/shop-profile-checks/documents/`. These are generated evidence, not deployment files.
The sandbox browser/PDF runs encountered Windows resource/launch restrictions; browser and PDF verification was repeated outside the sandbox using an isolated fixture server port. Multi-reload and lazy sales-route tests were synchronized for cold page loads.

## Compatibility boundaries and remaining issues

- No `.env`, credentials, databases, sessions, uploads, stored customer records or historical SQL migrations were copied from the reference.
- Existing permissions, authentication identifiers, JWT configuration, encryption salts, theme/storage keys and legacy QR/geofence rules are retained.
- Actual production login, provider delivery, database permissions and client-specific data must still be checked in staging with the correct configuration. Fixture results are not a claim of 100% live compatibility.
- Production `APP_URL` / `CLIENT_URL` must be configured: old business-specific production-domain fallbacks have been removed.
- Shared number reservations require the existing `settings` table and the backend's privileged database key. Reservations intentionally consume one small settings row per issued number and may leave gaps on failed issuance. Do not delete these reservation keys.
- Profile core fields and extra settings are stored in two existing tables. Rollback covers a failed second write, but a fully transactional multi-table update would require a database RPC/migration; concurrent administrators and rollback failures need a refresh.
- A separate unique database constraint on `invoices.job_id` would be needed to guarantee one invoice identity for simultaneous first issuance of the same job from different server workers. Existing issued identities are retained and same-worker concurrency is covered.
- Lint completed with warnings, including unused variables and React hook dependency warnings in existing components. A lint baseline was not captured before edits, so this report does not assert that the warning count is unchanged. There were no failing backend tests or production-build errors in the recorded baseline.
- Remaining old-brand strings are compatibility aliases, theme/storage keys, crypto/verification identifiers, OS device profile identifiers, internal backup user-agent, comments, historical migrations and optional legacy QA scripts. They are not substituted globally. The legacy QR location policy is preserved.

## Files to commit

Application files: 56. Keep these together; the plain deployment list is `docs/shop-profile-application-files.txt`.
Also commit `.gitignore`, this report, the plain list, and the regression tests below. Do not push `.env` or generated evidence.

### Modified application files

- `client/index.html`
- `client/src/components/expenses/ExpenseStatementPrintable.jsx`
- `client/src/components/jobs/WarrantyClaimHistoryCard.jsx`
- `client/src/components/layout/Sidebar.jsx`
- `client/src/components/print/InvoicePrintable.jsx`
- `client/src/components/print/JobSheetPrintable.jsx`
- `client/src/components/sales/SameToSameBillPrintable.jsx`
- `client/src/components/settings/GoogleBusinessProfileTab.jsx`
- `client/src/components/vendors/VendorReceiptPrintable.jsx`
- `client/src/pages/auth/Login.jsx`
- `client/src/pages/dashboard/Dashboard.jsx`
- `client/src/pages/expenses/ExpenseTracker.jsx`
- `client/src/pages/jobs/JobDetail.jsx`
- `client/src/pages/public/CustomerApprovalPage.jsx`
- `client/src/pages/public/CustomerIntakePage.jsx`
- `client/src/pages/public/CustomerReviewPage.jsx`
- `client/src/pages/reviews/GoogleReviewsManagement.jsx`
- `client/src/pages/sales/SalesInvoiceCreate.jsx`
- `client/src/pages/sales/SalesList.jsx`
- `client/src/pages/settings/Settings.jsx`
- `client/src/pages/vendors/VendorTransactionsList.jsx`
- `client/src/services/settingsService.js`
- `client/src/store/settingsSlice.js`
- `client/src/utils/billFormatters.js`
- `server/src/config/env.js`
- `server/src/controllers/authController.js`
- `server/src/controllers/invoiceController.js`
- `server/src/controllers/jobController.js`
- `server/src/controllers/repairIntakeController.js`
- `server/src/controllers/reviewController.js`
- `server/src/controllers/salesController.js`
- `server/src/controllers/settingsController.js`
- `server/src/db/db.js`
- `server/src/db/seedData.js`
- `server/src/index.js`
- `server/src/middleware/intakeLocation.js`
- `server/src/routes/settingsRoutes.js`
- `server/src/routes/whatsappRoutes.js`
- `server/src/services/aiReview.service.js`
- `server/src/services/baileysService.js`
- `server/src/services/birthdayService.js`
- `server/src/services/brevoEmailService.js`
- `server/src/services/fast2smsService.js`
- `server/src/services/googleReviewSyncService.js`
- `server/src/services/notificationService.js`
- `server/src/services/pdfService.js`
- `server/src/services/repairIntakeService.js`
- `server/src/services/reviewInvitationService.js`

### New application files

- `client/src/components/common/ShopBankDetails.jsx`
- `client/src/components/common/ShopLinks.jsx`
- `client/src/components/common/ShopLogo.jsx`
- `client/src/utils/shopProfile.js`
- `server/src/utils/demoAccounts.js`
- `server/src/utils/documentNumbers.js`
- `server/src/utils/shopBranding.js`
- `server/src/utils/shopProfile.js`

### Regression tests

- `client/tests/shop-profile.spec.js`
- `server/tests/check-shop-documents.js`
- `server/tests/demo-login.test.js`
- `server/tests/document-notifications.test.js`
- `server/tests/document-number-storage.test.js`
- `server/tests/message-provider-errors.test.js`
- `server/tests/review-branding.test.js`
- `server/tests/shop-assets-storage.test.js`
- `server/tests/shop-numbering.test.js`
- `server/tests/shop-profile.test.js`
- `server/tests/sync-scoping.test.js`

## Exclude from commits/deployment

- `tmp/shop-profile-port/`, `tmp/shop-profile-checks/` and the task's temporary comparison/runner scripts (ignored).
- Generated PDFs, PNGs, logs, traces, audit patches and cached Playwright configuration.
- `node_modules`, `client/dist`, environment files, database backups, WhatsApp sessions and customer uploads.

No commit, push or deployment is performed by this implementation task.
