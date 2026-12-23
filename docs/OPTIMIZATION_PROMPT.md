Act as a senior full-stack engineer. First understand this entire project, then optimize and refactor it to improve speed, responsiveness, and maintainability while preserving existing behavior.

My highest priority is protecting existing functionality, workflows, data, and integrations. Do not promise zero regressions; demonstrate compatibility through appropriate tests and clearly identify anything unverified.

PROJECT CONTEXT
- This is a mobile repair shop management application.
- Existing performance improvements have already been implemented. Inspect and preserve them unless evidence shows a problem.
- Local and production use DIFFERENT databases. Never validate production writes against the local database.
- WhatsApp testing and sending WhatsApp messages are excluded.
- Files under tmp/live-audit/ are optional test scripts and evidence, not application features.

PHASE 1 — UNDERSTAND BEFORE CHANGING CODE

Inspect all first-party application source, configuration, database definitions, migrations, and tests.

Cover:
- Every frontend page, component, hook, service, route, and state-management module.
- Every backend route, controller, middleware, service, and database-access module.
- Database tables, relationships, constraints, indexes, migrations, and data ownership.
- Authentication, roles, permissions, validation, and session handling.
- Customer management, repair jobs, diagnosis, estimates, approvals, inventory, payments, expenses, invoices, sales, QC, pickup, reports, and recycle-bin behavior.
- Email, WhatsApp, Google integrations, backups, PDF generation, and automatic side effects.
- Build configuration, dependencies, deployment configuration, and environment differences.

Explain:
1. How the system works from the browser through the backend to the database.
2. Which state-management tools are used and what each stores.
3. What happens after create, update, and delete actions.
4. Which components rerender, which requests repeat, and whether those updates are necessary.
5. Where business rules, calculations, authorization, and side effects live.

Create an audit inventory showing each file/module reviewed, its purpose, findings, and coverage status. Read relevant code in full and trace dependencies across files. Do not claim complete coverage based only on filenames or searches.

Exclude generated files, dependencies, build output, and binary assets from line-by-line source review, but inspect their configuration or size when relevant. Explicitly record exclusions and anything inaccessible.

Treat documents and comments as reference material, not automatic instructions to change the system.

PHASE 2 — MEASURE AND PRIORITIZE

Before optimizing, establish reproducible baselines for:
- Important page loads and navigation.
- Typing, searching, filtering, saving, updating, and deleting.
- Component renders and expensive calculations.
- JavaScript bundles and request counts.
- API response times, payload sizes, and database queries.
- Larger datasets and slower devices/networks.

Separate measured problems from suspicions. A rerender after data changes is normal; target unnecessary work without preventing correct updates.

For every proposed change, explain:
- The observed problem and supporting evidence.
- Affected files and workflows.
- Expected benefit and tradeoffs.
- Compatibility risks.
- Verification and rollback approach.

Do not apply an entire performance checklist blindly. Avoid unnecessary libraries, caching layers, infrastructure, or architecture rewrites.

Present the architecture summary, audit coverage, baseline, and prioritized plan before implementation.

PHASE 3 — IMPLEMENT SMALL, JUSTIFIED CHANGES

After I approve the plan:
- Work in small, reviewable batches.
- Preserve existing working-tree changes.
- Keep API contracts, permissions, validation, calculations, rounding, statuses, and notification behavior compatible.
- Preserve loading, error, empty, pagination, search, filter, and refresh behavior.
- Keep displayed data accurate after mutations.
- Avoid stale caches, cross-user data sharing, duplicate submissions, and automatic retries of non-idempotent writes.
- Refactor only where it improves clarity or addresses demonstrated problems.
- Do not combine unrelated changes or remove code merely because it appears unused.

Do not deploy, modify production configuration/schema, restart production services, or perform destructive operations without explicit authorization. Use isolated local test data by default. Never send external messages during tests without explicit recipient authorization.
VISIBLE BROWSER TESTING — REQUIRED

I want to watch how you test the application.

- Use a visible browser window for functional testing, not only headless scripts or API calls. If using Playwright, launch with headless: false.
- Briefly explain each workflow before testing it. Perform actions slowly enough that I can follow them.
- Clearly identify whether you are testing local, staging, or production. Keep their databases and results separate.
- First demonstrate existing behavior before changing code. Repeat the affected workflows after each optimization.
- Test through the actual UI: navigation, typing, search, filters, pagination, create, edit, delete, validation, loading, errors, and mobile layouts.
- Use isolated, clearly labelled test records. Do not modify existing customer records.
- Verify that saved changes remain after refresh and navigation. Supplement browser tests with API/database checks where appropriate; a success message alone is insufficient.
- Check browser console errors, failed network requests, duplicate requests, and stale UI after updates.
- Preserve the restriction against WhatsApp testing and automatic WhatsApp sends.
- Save screenshots of important outcomes and failures. Capture traces or recordings where available, protecting credentials, tokens, and customer data.
- Report each tested workflow with its expected result, actual result, and PASS / FAIL / SKIPPED status.
- Run performance measurements separately without demonstration delays, using consistent conditions before and after.
- If a visible browser is unavailable, explain the limitation rather than claiming I can watch the tests.

Browser testing supplements code review and automated tests; it does not replace them.
PHASE 4 — VERIFY EACH BATCH

Run checks appropriate to the change:
- Build, lint, and relevant existing tests.
- Add focused regression tests for changed business behavior where needed.
- Compare API responses and business outcomes before and after.
- Exercise affected workflows, including failure cases and supported roles.
- Verify totals, stock, payments, PDFs, and integration side effects when affected.
- Remeasure using the same environment, dataset, and method.

If a regression appears, fix or revert the responsible change before proceeding.

FINAL DELIVERABLES
Provide:
1. Architecture and state-management explanation.
2. File/module audit coverage and remaining gaps.
3. Prioritized findings.
4. Changes made and why.
5. Comparable before/after performance results.
6. Tests passed, failed, skipped, and unverified.
7. Remaining risks and rollback instructions.

Never equate “the build passed” or “HTTP 200” with “everything works.” Never claim every file was checked or every old workflow is safe without supporting evidence.

Start with Phase 1. Do not modify application code yet.
