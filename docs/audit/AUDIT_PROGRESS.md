# Optimization audit and fixes

The audit baseline is commit `886ca4d`. The user approved implementation of the 11 recorded findings. The file inventory and observations below describe the baseline. The current changes and verification are recorded here.

## Implemented and checked locally

| Finding | Change | Verification |
| --- | --- | --- |
| PAY-01 | Single and bulk payment deletes update existing invoices using their issued totals. Invoice numbers, line items and terms stay associated with the original invoice. | The ₹25 deletion case now shows ₹100 due on both job and invoice. Offline tests cover bulk deletion, missing invoices and a job total that changed after issuance. |
| UI-01 | Inventory mutations refresh the catalog and affected category summaries. Latest-request checks protect category results. | Visible stock test showed the part move from 34 to 39 and the category increase from 306 to 311 before reloading. |
| UI-02 | Both job search fields follow navigation URLs and submit only user edits. | Visible tests covered search, reload and browser history across both inputs. |
| UI-03 | Job List renders its paging controls and moves to an existing page after deletion. | Visible test clicked Next page and loaded a different batch from 36 synthetic jobs. |
| DATA-01 | Dashboard aggregates all available jobs and sales for the date range and hydrates just the 10 recent jobs. | 10,001 fixture jobs now report 10,001, compared with 5,000 before. The test also covers more than 5,000 sales. |
| DATA-02 | CSV and print request the full filtered snapshot. Manual expense loading reads all store pages. The frontend can page through results from an older backend. | Visible Chrome downloaded a CSV of 2,102 rows and built a print view with 2,102 rows. The test captured the print view before the system dialog. Mocked storage verified pagination and shop isolation. |
| FETCH-01 | Job detail opens inventory on demand. The picker can search and page through matching inventory. | Headed tests confirmed zero parts calls during payment refresh and selection beyond the first inventory page. |
| SYNC-01 | Common reads refresh the tables they depend on. Concurrent readers share a refresh per table and background refresh remains in place. | A stale job list went from 33 table requests to 6 in the transport fixture. |
| SYNC-02 | Sales number previews reuse the scoped mirror. Final assignment and collision handling still run at save time. | The same invoice fixture went from 6 requests to 0 with a fresh mirror and from 43 to 7 when stale. Both returned sequence 1301 after considering archived and legacy formats. |
| START-01 | Startup imports the repository used for cleanup and keeps active locks in place. | Offline tests verify stale backup and expired Google lock cleanup alongside current entries. Normal worker startup and integrations remain unverified. |
| DURABILITY-01 | Part creation publishes the local row only after a configured database acknowledges insertion. | A simulated constraint rejection returned 503 and produced no part in inventory. |

The frontend production build passed. Lint reported 172 warnings and zero errors. The final headed Chrome suite passed 16 tests, with the settings test that covers WhatsApp excluded. The offline backend suite passed 17 tests. The repair lifecycle probe passed 12 checks and the payment and invoice probe passed 2 checks. Separate headed Chrome checks passed for job search and pagination (5), stock totals (3) and CSV and print (2). These runs use isolated fixtures. Existing stale invoice amounts require a separate data review. Database failure between separate payment, job and invoice writes can still require reconciliation.

Visible Chrome retests passed all six sign-in, expense access and sign-out checks for staff and technician fixtures, and all five customer validation, create, edit, archive and restore checks. The actual invoice download generated a one-page PDF showing ₹75.00 due before deletion and ₹100.00 due after deletion, with the same invoice number.

One initial test run loaded the workspace's configured Supabase connection because a controller was imported before the test mock. The logged fixture inserts and updates were rejected for invalid UUIDs. The payment delete request was scoped to newly generated fixture IDs. The run was stopped, the imports were reordered, and the corrected tests verified the mock before running and passed. No production mutation has been confirmed. External messaging was excluded.

## Paired browser measurements

The baseline and fixed builds used the same isolated backend, 35 requested fixture jobs, browser configuration and readiness conditions. Each number is the mean of two runs per build. All 32 samples passed their readiness assertions. The throttled profile uses 4× CPU slowdown and 150 ms network latency.

| Route | Desktop baseline → fixed | Throttled baseline → fixed | API requests per load |
| --- | ---: | ---: | ---: |
| Dashboard | 1,059 → 567 ms | 3,101 → 3,133 ms | 3 → 3 |
| Repair Jobs | 693 → 676 ms | 3,530 → 3,144 ms | 3 → 3 |
| Parts | 589 → 506 ms | 3,348 → 3,619 ms | 3 → 3 |
| Expenses | 657 → 582 ms | 3,500 → 3,465 ms | 2 → 2 |

Two samples per build give a limited timing comparison. The request counts for mirror sync and invoice preview come from transport fixtures and measure requests avoided inside the API. Production response times depend on database and network conditions.

Local evidence is under `tmp/build/audit-886ca4d/`. See `page-paired.json` for timing samples, `frontend-tests-fixed-final.json` and `server-tests-fixed.log` for suite results, and `jobs-pagination-fixed.png`, `search-after-reload-fixed.png`, `stock-category-after-reload-fixed.png` and `expense-export-fixed.png` for visible browser outcomes. The role and customer recordings are in `visible-auth-fixed.json` and `visible-customer-fixed.json`. Synthetic invoice evidence is in `invoice-before-delete-fixed.pdf` and `invoice-after-delete-fixed.pdf`.

## Scope and coverage

The inventory contains 265 first-party source, configuration, test and SQL files (89,452 lines). **145 have been read in full, 8 partially, and 112 have metadata only.** See [FILE_REVIEW.csv](FILE_REVIEW.csv) for individual scope, hashes, findings and runtime coverage.

Generated assets, dependencies, backups, binary assets, environment values and lockfiles are excluded from line-by-line review; exclusions are recorded in [excluded-files.json](excluded-files.json). Lockfile resolution, binary sizes, migration ordering, integration implementations, and operational scripts still need further review. Markdown documentation is reference material; several descriptions disagree with current code and must not be treated as authoritative behavior.

The dependency inventory is a regex-assisted navigation aid, not proof that every dynamic dependency was traced. The schema inventory contains declarations from overlapping SQL files; its 45 distinct table spellings are **not** a verified table count in either database.

## Architecture established so far

```mermaid
flowchart TD
  UI[React pages and forms] --> Local[Local React state and URL parameters]
  UI --> Shared[Redux auth/jobs/settings and ThemeContext]
  UI --> Service[Frontend services and Axios]
  Service --> Routes[Express routes]
  Routes --> Auth[JWT authentication and role middleware]
  Auth --> Controller[Controllers: validation, workflows and side effects]
  Controller --> Repo[Repositories: calculations and data access]
  Repo --> Mirror[Process-local table mirror]
  Repo --> DB[Supabase database]
  DB --> Mirror
  Controller --> External[Email, WhatsApp, PDFs, Google and backup services]
```

React 19/Vite renders lazy-loaded routes. Most list/detail data belongs to the page's `useState`; this is not a Redux-backed application-wide entity cache. Axios services call Express controllers. Repositories combine a process-local mirror of Supabase tables with some direct Supabase operations. Asynchronous notification calls and scheduled integration workers are separate from displaying a successful response.

Normal backend startup can start backup, birthday, Google and messaging workers. The audit harness deliberately imports isolated repositories/controllers with mocked transports instead of starting those workers.

### State management and mutations

| Mechanism | Current responsibility | Compatibility requirement |
| --- | --- | --- |
| Redux Toolkit `authSlice` | Current identity/authentication, with browser storage | Keep login/logout/session behavior and role checks consistent |
| Redux `jobSlice` | Search/filter/refresh fields | JobList currently also uses URL parameters and page-local rows; do not assume the slice owns displayed jobs |
| Redux `settingsSlice` | Shared settings state | Follow actual consumers before moving ownership |
| React state | Fetched rows, dialogs, inputs, selection, loading/errors | Keep draft state and correct data after mutations |
| React Hook Form | Some form state and validation | Preserve validation and field behavior; a lint warning is not proof a rewrite is needed |
| URL search parameters | Job-list search/filter/navigation state | Preserve reload, back/forward and linked views |
| ThemeContext/browser storage | Theme, style and motion preferences | Keep preference persistence and system-theme behavior |
| `settingsService` pending-read map | Deduplicates simultaneous reads by token | Not a completed-response cache; preserve session separation and failure recovery |
| `useLatestRequest` / `usePagedQuery` | Guards against old responses replacing newer state | Guards do not necessarily cancel network work |

After an expense is created, updated or deleted, the page triggers a new list request and applies the returned rows/totals. This rerender is necessary to show the saved state. Existing improvements keep rows mounted during refresh and block stale actions. Diagnosis typing is already isolated in its child form: the passing browser fixture measured **zero parent `JobDetail` calls while typing**, while retaining cancelled drafts.

Job-detail actions still refresh the job and parts; settings are reused within that page. Route changes remount the keyed page layout. These behaviors should be measured before introducing more memoization or caches. Avoid preventing legitimate refreshes just to lower render counts.

### Business rules and database ownership

Validation and transitions are divided between controllers, repository methods, frontend forms and shared helpers. Job controllers create devices, create jobs, attach images, change statuses and dispatch notifications. Payment handling includes an in-process duplicate guard, invoice generation and notification side effects. An invoice GET can create a missing invoice, so HTTP GET does not guarantee absence of business writes in this application.

The base SQL describes customers, devices, jobs, diagnosis, estimates, parts, payments, invoices, sales, vendors, expenses and settings. Customer and device references from repair jobs are required in the base definition. Job history, diagnoses, and tests are tied to their job. Parts and sales affect inventory movements, while the expense ledger derives rows from repair payments and sales alongside manual entries. The application stores archive snapshots by entity type and uses them to restore selected related records.

Several setup files declare different versions of the same table. For example, `supabase/schema.sql` defines diagnosis fields such as `technician_notes` and test fields such as `test_type` and `status`. The November 1 master migration defines `recommended_solution`, `test_key` and `result`, matching the current repository writes more closely. Its `CREATE TABLE IF NOT EXISTS` statements leave an existing table definition intact. Confirm each environment's applied columns, defaults, constraints and migration history before proposing schema changes.

Expense entries are scoped to an authorized shop. Automatic ledger rows with no shop association fall back to the primary shop. Other repositories include both first-shop defaults and explicit shop filters. Trace those boundaries independently before introducing shared caches. Applied local and production schemas remain unverified.

| Access checked | Browser behavior | Backend rule |
| --- | --- | --- |
| Expenses for staff | Visible and usable in fixture | Staff, admin and developer can list, create and edit. Delete requires admin or developer. |
| Expenses for technician | Redirects to dashboard in fixture | Read returned 403 with a valid synthetic technician session. |
| Diagnosis and repair stages | Selected fixture tests covered control visibility and status locks | Dedicated diagnosis, repair, QC and ready actions allow technician, admin and developer. |
| Pickup and owner override | Role-specific controls require additional UI coverage | Staff, admin and developer are allowed by the route guard. |
| Recycle Bin | Customer restore passed. Permanent delete controls are rendered on the page across roles. | Listed employee roles can list and restore. Permanent deletion and emptying require admin or developer. |
| Settings | Route checks admin or developer | Settings changes use their own backend role guard. |

The review invitation runs after eligible delivery and has its own send path. A pickup request with no receipt channels does not by itself suppress that invitation. The local repair harness substitutes both receipt notification and review invitation services. The backup scheduler can update tracker and stale-job state before reaching its dry-run branch, so its dry-run flag alone is insufficient for a strictly read-only production check.

## Findings at the baseline

| ID | Evidence and implication | Baseline verification |
| --- | --- | --- |
| SYNC-01 | With actual mirror/list code and a stub Supabase transport, initialization read 33 tables; a fresh job list read none; a list after a simulated 6-second gap read all 33 again. Concurrent sync sharing already exists. | Reproduced query fan-out; actual database/network latency not measured |
| DATA-01 | Actual dashboard controller returned `total_jobs: 5000` for 10,001 synthetic jobs. Its aggregate source is a capped list. | Reproduced correctness limit; not a newly introduced regression |
| DATA-02 | Expense CSV/print requests page 1 with limit 2,000 and no continuation. A synthetic matching ledger with 10,002 rows returned only 2,000 for that request. | Source plus repository boundary reproduction; full UI export boundary test pending |
| FETCH-01 | Payment refresh requests parts again; current test explicitly checks this. Job detail's ordinary parts request defaults to 50 results. | Extra request confirmed; picker completeness and selective-refresh design pending |
| UI-01 | A visible stock adjustment changed a fixture part from 34 to 39. The category card still showed 306 while a fresh API read returned 311. Reload displayed 311. | Reproduced in the local browser. The adjustment handler refreshes the catalog but leaves the category state untouched. |
| UI-02 | Searching for “Screen 34” displayed one job. Reload cleared the URL filter and displayed ten jobs. The topbar initializes its local search to an empty string and its mount effect can overwrite the URL owned by JobList. | Reproduced in the local browser. Test direct links, back/forward and both search inputs before changing ownership. |
| UI-03 | Repair Jobs showed 10 of 36 fixture jobs and “Showing page 1 of 4” without a Next page control. Navigating directly to page 2 displayed a different batch. | Reproduced in the local browser. The page imports the pagination component and defines handlers but does not render it. |
| PAY-01 | A ₹25 payment on a ₹100 job updated the job and invoice to ₹75 due. Deletion recalculated the job to ₹100 due. Reading the same invoice ID still returned ₹75 due. | Reproduced with the actual payment and invoice controllers. PDF and live database effects remain unverified. |
| SYNC-02 | The sales form waits for the invoice-number preview alongside its other initial requests. With 1,201 sales and 1,202 invoices in the stubbed database, the preview made 6 transport calls with a fresh mirror and 43 with a stale one. Both runs retained the archived sequence and suggested 1301. | Reproduced request counts with paged transport stub. Actual latency remains unverified. |
| START-01 | Startup cleanup references `db` while the entry module imports only `initDb`; caught startup errors may skip cleanup. | Source observation; worker startup intentionally not executed |
| DURABILITY-01 | A simulated database constraint rejection during part creation still returned the new part from the repository. It appeared in the process-local mirror and vanished after a later synchronization. | Reproduced with the actual repository and a stubbed transport. Other writes and real persistence remain unverified. |

Do not apply a blanket performance checklist. In particular, indexes alone do not speed up filtering of arrays already loaded into Node, and caching authentication reads could delay account disablement or role changes.

## Completed verification and baseline

All new observations below use local fixtures, not production or the local Supabase database. The two real databases remain separate and unverified by this batch.

| Check | Result | What it establishes / limitation |
| --- | --- | --- |
| Vite production build | PASS | Bundle can be built; not proof of functional compatibility |
| Frontend lint | PASS exit status; 177 warnings, 0 errors | Existing warnings remain; no blanket automated fixes applied |
| Headed frontend fixtures | 15 PASS, 0 failed, 0 flaky | Diagnosis draft/validation/failure, canonical job ID, payment refresh, QC refresh, selected role/UI restrictions, ledger refresh/error/race/pagination, mobile fonts and retry policy |
| Settings/messaging fixture | EXCLUDED (1 test) | Skipped because this combined test opens messaging tools; no WhatsApp verification claimed |
| Backend offline suite | 9 PASS | Existing repository/list/controller/compression contracts with stub data |
| Visible local expense demonstration | 5 PASS | Actual UI plus expense controller/repository, synthetic identity/data; described below |
| Visible local sign-in and role checks | 6 PASS | Actual login, JWT handling, expense route guard and sign-out with synthetic staff and technician accounts |
| Visible local customer and recycle workflow | 5 PASS | Actual controllers and repository for required email, create, edit/reload, archive and restore |
| Visible stock, search and pagination checks | 4 PASS, 3 FAIL | Reproduced stale category stock, job search lost after reload and missing Job List pagination controls |
| Repair and sales controller probes | 12 PASS | Actual controllers and repositories for selected fixture outcomes; messaging and PDF services substituted |
| Payment deletion and invoice consistency | 1 PASS, 1 FAIL | Payment recording passed. Invoice balance remained stale after deletion. |
| Production login, Supabase durability and external delivery | UNVERIFIED in this batch | Synthetic accounts and mocked database transport |
| WhatsApp | EXCLUDED | No external WhatsApp tests/sends |

Visible expense workflow results:

| Workflow | Expected | Observed | Status |
| --- | --- | --- | --- |
| List and pagination | Synthetic rows load; next page becomes available | Rows displayed and previous-page control enabled after navigation | PASS |
| Create | New QA expense displays amount 12.50 | Matching row displayed after save/search | PASS |
| Edit and reload | Amount 15.75 survives browser reload | Updated amount displayed after reload/search | PASS |
| Delete and reload | QA expense remains absent | Empty result after reload/search | PASS |
| Mobile 390px | Page fits viewport | No document-level horizontal overflow | PASS |

Final visible run recorded no page errors or HTTP error responses. An earlier run used an incorrect empty-state text assertion; deletion had succeeded. The corrected rerun passed. Persistence here means retention in the running fixture repository across browser refresh, **not survival of a server restart or a database commit**.

| Additional workflow | Expected | Observed | Status |
| --- | --- | --- | --- |
| Staff sign-in and sign-out | Session starts and ends | Account shown, logout returned to login and removed token | PASS |
| Staff Expenses permission | Page displayed and read allowed | Tracker shown, API 200 | PASS |
| Technician sign-in and sign-out | Session starts and ends | Account shown, logout returned to login and removed token | PASS |
| Technician Expenses permission | Denied in UI and API | Dashboard redirect, API 403 | PASS |
| Customer required email | Empty email blocks creation | Required email message displayed | PASS |
| Customer create and search | Created customer appears in results | API 201 and matching row | PASS |
| Customer edit and reload | Updated phone remains visible | UI after reload and independent API read agreed | PASS |
| Customer delete and restore | Archived customer can return with original ID and changes | Active list, Recycle Bin and API checks agreed | PASS |
| Inventory adjustment | Part 34 increases from 34 to 39 | Updated row displayed | PASS |
| Category after stock adjustment | Category shows 311 units | Card showed 306 until reload | FAIL |
| Category reload | Fresh category shows 311 units | Card showed 311 | PASS |
| Job search | Search shows one matching row | One row and search parameter displayed | PASS |
| Job search reload | Search URL and one result survive | Search removed, ten results displayed | FAIL |
| Job List next page | Browse beyond the first ten of 36 results | No next-page control | FAIL |
| Job List direct page-two URL | Different rows than page one | Second batch displayed | PASS |

The first customer run omitted the required email and timed out waiting for an API request. The corrected run explicitly checked validation before filling a synthetic email. The first inventory run assumed the fixture part was on page one. The corrected run found it through the actual catalog search.

The repair controller probe verified a 16-item intake checklist, a saved diagnosis, an estimate of ₹106.20 after discount and tax, public approval, stock decrement, failed-QC and unpaid-balance blocks, successful settlement and handover, free warranty reopening, and archive/restore with the payment and checklist intact. The sales controller probe verified the tax split, ₹106.20 total, stock decrement, generated ledger row and sale archive/restore. These scripts exercise selected paths with the process-local mirror and synthetic data.

Further evidence in `tmp/build/audit-886ca4d/` includes `visible-auth.json`, `visible-customer.json`, `repair-lifecycle-probe.json`, and `payment-invoice-probe.json`. The corresponding role and customer screenshots contain synthetic records.

Evidence and reproduction scripts live in ignored `tmp/build/audit-886ca4d/`: `visible-browser.json`, `visible-browser-initial.json`, `visible-1.png` through `visible-5.png`, `frontend-tests.json`, `lint.json`, `sync-probe.json`, `boundary-probe.json`, and `bench.json`. Keep those local artifacts if future comparisons are needed; they are not application features.

Build baseline: Vite reported 13.36 seconds, 2,186 transformed modules. Individual emitted chunks (raw/gzip kB): entry 328.67/104.85, JobDetail 243.89/51.24, schemas 117.69/35.48, Settings 53.60/12.35, Parts 45.56/9.28, JobCreate 41.32/9.43, Expense 35.18/8.89; CSS 143.55/26.26. These are chunk sizes, not total transfer per route. Manifest: `tmp/build/audit-886ca4d/web/.vite/manifest.json`.

Synthetic repository benchmark used seven samples per case at 100, 5,000 and 10,000 records. At 10,000 fixture records, measured medians included job list 13.89 ms, payments 25.59 ms and ledger 43.95 ms. Warmup, sample order, and dashboard caps limit scaling comparisons.

### Visible browser performance baseline

Chrome loaded the production frontend build from the isolated fixture server. Each route ran three times with a fresh browser context and cache disabled under each profile. The throttled profile used 4× CPU slowdown, 150 ms network latency, 1.6 Mbps download and 0.75 Mbps upload. Readiness was measured from navigation until a populated table or category card was visible, followed by two animation frames. The timing includes browser assertions and polling. API counts represent completed requests observed at capture time.

| Route | Desktop median | Throttled median | Completed API requests | Encoded resources in first desktop run |
| --- | ---: | ---: | --- | ---: |
| Dashboard | 869 ms | 3,408 ms | 3 | 336 kB |
| Repair Jobs | 703 ms | 3,635 ms | 3 in five runs, 2 in one | 342 kB |
| Parts & Inventory | 620 ms | 3,925 ms | 3 | 332 kB |
| Expense Tracker | 663 ms | 3,918 ms | 2 | 400 kB |

All 24 samples reached their fixture readiness check. Dashboard ranged from 638–1,782 ms on desktop and Parts ranged from 3,231–5,512 ms when throttled. Compare future runs under the same conditions and use more samples where the variance is large. Settings contributes one API read to each route. Parts starts both category and catalog reads even though Categories is the default tab. The initial catalog response supplies its tab count, so a change must preserve that count.

Raw results are in `tmp/build/audit-886ca4d/page-baseline.json`. The stock and search recordings are in `visible-stock.json` and `visible-search.json` in the same directory, with screenshots before and after reload.

## Original candidate work order

1. Finish source/schema coverage and visible workflow baselines, including failure cases and roles. Add boundary checks before changing totals, exports or persistence.
2. Prioritize the payment-to-invoice consistency issue before billing performance work. Check single and bulk deletion, partial and full payments, repeated invoice reads, PDF amounts, original invoice number, and controlled database failure modes. Revert the isolated change if it changes invoice numbering or existing totals outside the deletion case.
3. Address the inventory and job-list failures in small changes with browser regression coverage. Verify both stock views after adjustment, paging controls, and search state across direct links, reload and back/forward. Check total counts and selections across pages. Revert each change independently if it alters those behaviors unexpectedly.
4. Address complete dashboard and export datasets as explicit correctness changes. Compare existing small-dataset totals exactly and test larger datasets, ordering, rounding and filters. Roll back each isolated commit if results diverge unexpectedly.
5. Measure mirror-sync and sales preview latency in an isolated database environment. Test a narrower number preview against current, legacy, archived and mixed-format invoice numbers, then check that final assignment still handles concurrent saves. Reproduce storage failure explicitly before changing acknowledgment, and preserve cross-process freshness and permission changes when reducing refresh scope.
6. Measure job-detail parts loading and complete picker access. Consider fetching inventory only when necessary and refreshing it after stock-changing actions. Test inventory changes from another session and selections beyond the first page.
7. Profile remaining large pages and PDFs. Split or memoize measured costly work. Keep numerical calculations, print layouts, empty/error states and mutation contracts compatible.

Remaining Phase 1 work includes complete job, parts, payment, sales and recycle workflows, large page bodies, common UI, printed documents, vendor modules, integration services and workers, SQL reconciliation, operational scripts and role matrices. Phase 2 still needs representative live or staging API and database latency, large-data UI timings and interaction timings beyond initial loads.

The application fixes are in the working tree. Deployment, schema changes, normal production worker startup, real persistence and external integrations are outside this verification run. For a rollback, preserve unrelated working tree edits and reverse the affected source hunks against `886ca4d`. Use the finding table to identify the affected workflow and rerun its checks after reversal. There is no migration to roll back. Existing records require separate review before any repair or backfill.
