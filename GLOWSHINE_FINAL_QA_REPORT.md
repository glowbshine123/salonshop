# GLOWSHINE Final Live & Browser QA Report

**QA date:** 2026-12-05
**Last rerun:** 2026-12-05 16:37

**Final statuses used:**
- PASS: tested and passed
- FAIL: tested and failed
- BLOCKED: environment or access prevented testing
- NOT TESTED: not attempted

## 1. Environment and deployment status

| Check | Status | Evidence |
|---|---|---|
| Frontend reachable | PASS | `https://www.glowbshine.com/` returned HTTP 200 and rendered the homepage. |
| Backend health reachable | PASS | `https://api.glowbshine.com/api/v1/health` returned HTTP 200 with JSON. |
| Public settings reachable | PASS | `https://api.glowbshine.com/api/v1/settings` returned HTTP 200 with JSON. |
| Public product API reachable | PASS | `https://api.glowbshine.com/api/v1/products` returned HTTP 200 with JSON. |
| Public stats API reachable | PASS | `https://api.glowbshine.com/api/v1/stats` returned HTTP 200 with JSON. |
| Rewards API without authentication | PASS | Wallet endpoint returned HTTP 401. |
| Order API without authentication | PASS | Order endpoint returned HTTP 401. |
| Admin API without authentication | PASS | Commission Slabs endpoint returned HTTP 401. |
| Live deployed frontend bundle | PASS/BLOCKED | The deployed bundle contains the Order Success route, but it does not contain the tested reward balance labels or homepage slider-management implementation strings. |

## 2. Database inspection result

Status: **BLOCKED**

The MongoDB MCP connection has no active database connection. The available connection requires selection in the MongoDB VS Code sidebar.

No database inspection or write operation was performed. Therefore:
- Existing reward, commission, slider, order, and role data could not be read.
- Database schema presence could not be live-inspected.
- Database record state is unknown.

## 3. Reward policy test results

| Scenario | Status | Result |
|---|---|---|
| First order below 1000, prepaid | NOT TESTED | Controlled customer account and successful order data unavailable. |
| First order below 1000, COD | NOT TESTED | Controlled customer account unavailable. |
| First order above 1000 | NOT TESTED | Controlled customer account unavailable. |
| Second order below 1000 | NOT TESTED | No controlled order history or database access. |
| Second order above 1000, COD | NOT TESTED | No controlled order history or database access. |
| Second order above 1000, prepaid | NOT TESTED | No controlled order history or database access. |
| 3% product reward | NOT TESTED | Database/product records could not be inspected. |
| 5% product reward | NOT TESTED | Database/product records could not be inspected. |
| 10% product reward | NOT TESTED | Database/product records could not be inspected. |
| Multi-product product-wise calculation | NOT TESTED | Controlled order unavailable. |
| Three-order redemption unlock | NOT TESTED | Customer account and database access unavailable. |
| Three-order redemption lock | NOT TESTED | Customer account and database access unavailable. |
| Four-month expiry | NOT TESTED | Database access unavailable. |
| Cancelled/failed/unpaid order exclusion | NOT TESTED | Controlled order history unavailable. |
| Duplicate reward credit prevention | NOT TESTED | Payment callbacks could not be repeated in production. |
| Reward balance/history/expired display | NOT TESTED | Authenticated reward page unavailable. |

## 4. Order flow test results

| Test | Status | Result |
|---|---|---|
| Guest checkout access | PASS | Direct `/checkout` navigation redirected to `/auth/signin`. |
| Prepaid successful order | NOT TESTED | No approved test account or test payment environment. |
| COD successful order | NOT TESTED | No controlled customer account; real order prohibited. |
| Failed payment | NOT TESTED | No approved test payment environment. |
| Pending payment | NOT TESTED | No approved test payment environment. |
| Confirmation page | NOT TESTED | Live authenticated order placement prohibited. |
| View Order action | NOT TESTED | Requires a real controlled order result. |
| Continue Shopping action | NOT TESTED | Requires confirmation-page runtime testing. |
| Duplicate submission | NOT TESTED | Requires controlled checkout submission. |
| Refresh/Back re-submission | NOT TESTED | Requires controlled checkout submission. |

## 5. Commission slab test results

| Test | Status | Result |
|---|---|---|
| Open Commission Slabs | BLOCKED | Authorized admin account unavailable. |
| Create bracket | BLOCKED | Authorized admin account unavailable. |
| Edit bracket | BLOCKED | Authorized admin account unavailable. |
| Delete bracket | BLOCKED | Authorized admin account unavailable. |
| Missing-value validation | NOT TESTED | Admin UI unavailable without authentication. |
| Invalid range validation | NOT TESTED | Admin UI unavailable without authentication. |
| Overlap/duplicate validation | NOT TESTED | Database/admin access unavailable. |
| Persistence after refresh | NOT TESTED | No safe test bracket could be created. |
| Commission calculation use | NOT TESTED | No controlled order or agent transaction. |

## 6. Homepage image slider test results

| Test | Status | Result |
|---|---|---|
| Public homepage slider | PASS | Desktop browser rendering showed the existing coffee slider and static homepage images. |
| Public slider API | FAIL | `GET /api/v1/settings/sliders` returned HTTP 404 on the live backend. |
| Live deployed slider admin implementation | FAIL/BLOCKED | The deployed frontend bundle did not contain the Homepage Slider settings implementation. |
| Add/upload image | BLOCKED | No authorized admin account or live slider API route. |
| Preview | BLOCKED | Admin slider UI is not present in the deployed bundle. |
| Edit/enable-disable/order | BLOCKED | Admin slider UI/API unavailable. |
| Delete | BLOCKED | Admin slider UI/API unavailable. |
| Mobile layout | NOT TESTED | Browser automation viewport testing was not available. |
| Invalid image type/size | NOT TESTED | Requires upload UI/API that is not live. |

## 7. Role permission and API security results

| Test | Status | Result |
|---|---|---|
| Guest checkout frontend redirect | PASS | `/checkout` redirects to `/auth/signin`. |
| Guest order API | PASS | `POST /api/v1/orders` returned HTTP 401. |
| Guest payment API | BLOCKED | No approved test credentials. |
| Guest rewards API | PASS | `GET /api/v1/rewards/wallet` returned HTTP 401. |
| Guest admin API | PASS | Admin Commission Slabs endpoint returned HTTP 401. |
| Customer frontend order flow | NOT TESTED | Customer test account unavailable. |
| Admin direct order creation rejection | NOT TESTED | Admin test authentication unavailable. |
| Agent direct order creation rejection | NOT TESTED | Agent test authentication unavailable. |
| Admin order management | BLOCKED | Admin test account unavailable. |
| Agent assigned-order management | BLOCKED | Agent test account unavailable. |

## 8. Mobile and desktop results

| Test | Status | Result |
|---|---|---|
| Desktop homepage layout | PASS | Homepage loaded and rendered at desktop viewport. |
| Desktop navigation and public content | PASS | Header, category, latest-arrivals, benefits, stats, footer, and WhatsApp elements rendered. |
| Mobile layout | NOT TESTED | No viewport-resize automation or mobile device session was available. |
| Browser console | NOT TESTED | Browser console capture was not exposed by the available QA session. |
| Network failed-request inspection | BLOCKED | Page/network trace tooling was not available. |

## 9. Login, navigation, and regression

| Test | Status | Result |
|---|---|---|
| Login page rendering | PASS | `/auth/signin` rendered email, password, forgot-password, sign-in, and registration controls. |
| Direct unauthenticated admin route | PASS | `/admin/settings` redirected to `/auth/signin`. |
| Direct unauthenticated checkout route | PASS | `/checkout` redirected to `/auth/signin`. |
| Homepage/public regression | PASS | Public homepage and public footer navigation rendered successfully. |
| Login/logout with real account | NOT TESTED | Test credentials unavailable. |
| Registration/profile/cart/checkout | NOT TESTED | Account-dependent controlled testing unavailable. |
| Existing admin/agent dashboards | NOT TESTED | Test accounts unavailable. |

## 10. Existing versus newly introduced lint issues

Frontend lint reported 89 repository-wide problems: 70 errors and 19 warnings.

The major categories are pre-existing unused variables/imports, React Fast Refresh export warnings, React hook dependency warnings, and an existing impure `Math.random()` use in the sidebar skeleton.

The two new QA verification files and the new live-facing code components were not identified as separate lint-specific failures during the existing lint run. A clean lint baseline could not be established because the repository already contains the 89 reported problems.

## 11. Bugs and recommended fixes

### BUG-1: Live slider API is missing

- Status: FAIL
- Evidence: `GET https://api.glowbshine.com/api/v1/settings/sliders` returned HTTP 404.
- Impact: Homepage slider upload/manage APIs are not reachable in the live backend.
- Small safe fix: Deploy the updated backend build containing the slider routes and controller exports. Re-run the route after deployment.

### BUG-2: Live frontend does not expose slider administration

- Status: FAIL/BLOCKED
- Evidence: The deployed frontend JavaScript did not contain `Homepage Slider`, `settings/sliders`, or the slider preview/upload implementation.
- Impact: Admin cannot manage dynamic slider images in the live deployment.
- Small safe fix: Deploy the updated frontend build and confirm `/admin/settings?tab=slider` renders the slider settings component.

### BUG-3: Reward UI additions not present in the inspected live bundle

- Status: BLOCKED/FAIL for live verification
- Evidence: The deployed bundle did not contain `Pending Rewards`, `Redeemed Points`, or `Expired Points`.
- Impact: Live reward UI additions could not be verified.
- Small safe fix: Deploy the latest frontend build, then test an authenticated customer reward account.

## 12. Tests not performed and reasons

1. Reward-policy scenarios requiring successful order history were blocked by unavailable controlled accounts and database access.
2. COD, prepaid, pending, failed, and duplicate-order browser tests were blocked to avoid real production transactions.
3. Commission create/edit/delete testing was blocked by unavailable authorized admin authentication.
4. Dynamic slider upload/edit/delete testing was blocked because the live backend route is missing and no admin account is available.
5. Database record inspection was blocked because no MongoDB MCP connection is active.
6. Authenticated Admin/Agent direct API testing was blocked because separate test credentials were unavailable.
7. Mobile, console, and network trace testing were blocked by unavailable viewport/network QA tooling.

## 13. Final verification status

### Rerun results

The verification suite was rerun on 2026-12-05:

- Backend `node --test`: PASS — 13 tests passed, 0 failed.
- Backend JavaScript syntax validation: PASS.
- Frontend production build: PASS.
- Frontend lint: FAIL — 89 existing repository-wide problems (70 errors, 19 warnings).
- Backend health, settings, products, and stats: PASS.
- Unauthenticated reward and order APIs: PASS — returned HTTP 401.
- Live slider API: FAIL — returned HTTP 404.
- Login page browser rendering: PASS.

**FINAL STATUS: BLOCKED**

Only public reachability, unauthenticated API guards, guest checkout redirect, public homepage rendering, and build/backend test status could be verified. The required end-to-end and data-dependent scenarios could not be conclusively verified.

The implementation must not be reported as fully verified until:
- The frontend and backend updated builds are deployed.
- The slider API returns and persists correctly.
- Controlled Customer, Admin, and Agent accounts are available.
- MongoDB is read-only inspected or policy scenarios are tested through an isolated staging environment.

## Explicit confirmations

- **Database schema unchanged:** Confirmed in the repository diff; no schema or migration files were modified.
- **Production data unchanged:** No database, order, reward, commission, slider, or user data was modified.
- **No destructive operations performed:** No reset, seed, migration, truncate, delete, or rollback was executed.
- **No unapproved production transactions created:** No live customer order, payment, refund, or reward transaction was created.

## 14. Deployment and 2026-12-06 verification update

### GitHub

- **PASSED:** Repository is reachable and `main` contains the latest implementation commit.
- The live repository is configured for the `glowbshine123/salonshop` repository.
- No GitHub Actions workflows are configured.

### Backend on Render

- **PASSED:** `https://api.glowbshine.com/api/v1/health` is reachable and identifies the Render origin.
- **PASSED:** Public settings, products, categories, and stats endpoints are reachable.
- **FAILED:** `GET /api/v1/settings/sliders` still returned HTTP 404 on the live backend.
- **BLOCKED:** Render dashboard/build logs could not be inspected because browser authentication did not load in the available session.
- This indicates the latest backend commit has not yet been deployed or the service is connected to another branch/build.

### Frontend on Vercel

- **PASSED:** `https://www.glowbshine.com/` and public SPA routes return successfully.
- **FAILED/BLOCKED:** The inspected live bundle did not contain the latest Homepage Slider, Order Success, or reward UI strings.
- **BLOCKED:** Vercel dashboard/build logs could not be inspected because browser authentication did not load in the available session.
- This indicates the latest frontend commit has not yet been deployed or the wrong project branch/root directory is configured.

### Confirmed code fixes added after the previous push

- Admin and Agent cart routes are now server-authorized for `SALON_OWNER` only.
- Frontend cart, checkout, my-orders, and order-success routes are restricted to customers.
- Header and mobile navigation no longer show customer ordering controls to Admin or Agent.
- Production API fallback now uses `https://api.glowbshine.com/api/v1` instead of a frontend-relative `/api/v1` route.
- Socket fallback now uses the production backend in production deployments.
- Production database startup now requires `MONGO_URI`.
- Added role and commission validation tests.

## 15. 2026-12-06 Deployment Recovery and Final Live Smoke

### Deployment root cause

The Render service was configured to build `sandeshlawhale/salonshop` while the production source is `glowbshine123/salonshop`. This caused the live service to remain on commit `6ea9f93`.

The Render source was corrected to `glowbshine123/salonshop`, branch `main`, and a manual production deploy was started for commit `27736d1`.

### Deployment verification

| Component | Status | Evidence |
|---|---|---|
| Vercel project | PASSED | Project `salonshop` is linked to `www.glowbshine.com`; latest commit `27736d1` is Ready in production. |
| Vercel build | PASSED | Build log confirmed commit `27736d1`, branch `main`, successful Vite build, and production deployment. |
| Vercel API environment | PASSED | `VITE_API_BASE_URL` and `VITE_SOCKET_URL` are configured for Production, Preview, and Development. |
| Render source repository | PASSED | Render service now points to `glowbshine123/salonshop` on `main`. |
| Render deploy | PASSED | Manual deploy for commit `27736d1` reported `Deploy succeeded` with a 45.1-second duration. |
| Render service health | PASSED | `/api/v1/health` returned HTTP 200 after redeploy. |
| Live slider API | PASSED | `/api/v1/settings/sliders` returned HTTP 200 after redeploy. |
| Live protected APIs | PASSED | `/api/v1/orders`, `/api/v1/cart`, `/api/v1/rewards/wallet`, and `/api/v1/auth/me` returned HTTP 401 without credentials. |
| Live CORS | PASSED | Preflight requests for `https://www.glowbshine.com` returned HTTP 200 with matching allowed origin and credentials. |
| Live public database-backed APIs | PASSED | Settings, products, categories, and stats returned real HTTP 200 JSON responses. |
| Browser guest checkout | PASSED | Direct `/checkout` navigation redirected to `/auth/signin`. |
| Invalid login | PASSED | Invalid credentials returned HTTP 401 and did not create or modify data. |
| Login page | PASSED | Browser rendered the login form and its registration/forgot-password controls. |

### Still blocked

- Customer, Admin, and Agent authenticated browser/E2E scenarios remain blocked by unavailable test credentials.
- Reward order-history scenarios remain blocked by unavailable controlled successful-order data.
- Commission create/edit/delete E2E remains blocked by unavailable authorized admin testing credentials.
- Slider admin upload/edit/delete E2E remains blocked by unavailable authorized admin testing credentials.
- Mobile viewport automation and authenticated console/network traces remain blocked.
- MongoDB MCP database records remain blocked because no database connection is selected in the MCP sidebar.

### Updated overall status

**FINAL STATUS: BLOCKED**

Deployment and public live functionality are now substantially verified. Full end-to-end completion remains blocked by controlled test-account credentials and database-session access.

## 16. 2026-12-06 Authenticated and Role Testing Update

### Public and unauthenticated test results

| Test | Status | Evidence |
|---|---|---|
| Public Admin role registration bypass | PASSED | `POST /api/v1/auth/register` with `role=ADMIN` returned HTTP 400. |
| Public Agent role registration bypass | PASSED | `POST /api/v1/auth/register` with `role=AGENT` returned HTTP 400. |
| Direct unauthenticated order creation | PASSED | `POST /api/v1/orders` returned HTTP 401. |
| Direct unauthenticated cart access | PASSED | `GET /api/v1/cart` returned HTTP 401. |
| Direct unauthenticated reward access | PASSED | `GET /api/v1/rewards/wallet` returned HTTP 401. |
| Direct unauthenticated commission Slab access | PASSED | `GET /api/v1/admin/commission-slabs` returned HTTP 401. |
| Direct unauthenticated Agent dashboard access | PASSED | `GET /api/v1/agent/dashboard` returned HTTP 401. |
| Direct unauthenticated slider admin action | PASSED | `POST /api/v1/settings/sliders` returned HTTP 401. |
| Protected route CORS | PASSED | OPTIONS preflight returned HTTP 200 and allowed `https://www.glowbshine.com` with credentials. |
| Customer signup page | PASSED | Public signup form rendered all registration fields. |
| Guest checkout redirect | PASSED | `/checkout` redirected to `/auth/signin`. |

### Authenticated testing status

| Area | Status | Reason |
|---|---|---|
| Customer login/profile/cart/checkout/rewards/orders | BLOCKED | Shared browser remained in guest state; no controlled Customer session was active. |
| Agent login/dashboard/assigned orders | BLOCKED | No controlled Agent session or credentials were available. |
| Admin login/dashboard/Slab/slider management | BLOCKED | No controlled Admin session or credentials were available. |
| Reward four-month and three-order scenarios | BLOCKED | Requires controlled successful order history and database access. |
| Real prepaid/COD order flows | BLOCKED | No approved test payment environment or controlled order account. |
| Mobile authenticated layout | NOT TESTED | No authenticated mobile session or viewport automation. |

### Confirmed reward edge-case fix

- Redemption validation now processes expired reward ledgers before checking the available balance.
- Repeated redemption execution is ignored once a completed `REWARD_REDEEMED` transaction exists for the order.
- Repeated redemption reversal is ignored once the redemption transaction is already cancelled.

### Overall testing status

**FINAL STATUS: BLOCKED**

Public API, authorization, CORS, frontend registration UI, build, and automated test suites are verified. Full Admin, Agent, Customer, reward, order, and database E2E scenarios require separate controlled accounts and an active read-only/staging database session.

## 18. Refund and Razorpay Configuration Verification

| Test | Status | Evidence |
|---|---|---|
| Refund amount validation | PASSED | 3 refund amount unit tests passed. |
| Partial/full refund webhook status | PASSED | Existing webhook tests passed for partial and full refund states. |
| Duplicate webhook protection | PASSED | Existing webhook tests passed for duplicate event delivery. |
| Missing Razorpay key handling | PASSED | Razorpay now returns a graceful disabled configuration state instead of crashing startup. |
| Admin refund API | IMPLEMENTED, NOT LIVE TESTED | `POST /api/v1/payments/:orderId/refund` is restricted to `ADMIN`; live browser/sandbox execution remains blocked. |
| Admin refund UI | IMPLEMENTED, NOT LIVE TESTED | Admin Orders now displays a refund action for paid or partially refunded test orders. |

## 19. Final Authenticated Access Check

| Check | Status | Evidence |
|---|---|---|
| Customer shared-browser login | BLOCKED | A fresh `/profile` navigation redirected to `/auth/signin`; no authenticated Customer session was active in the browser. |
| Agent shared-browser login | NOT TESTED | Customer login did not establish an authenticated session and no separate Agent browser session was active. |
| Admin shared-browser login | NOT TESTED | No separate authenticated Admin session was active. |
| MongoDB MCP connection | BLOCKED | The MCP reported no active database connection. |
| Razorpay browser sandbox test | BLOCKED | Live sandbox access and controlled test payment records were not available in an authenticated test session. |
| Refund browser workflow | BLOCKED | Admin refund UI was implemented but could not be exercised without an authenticated Admin and a safe paid test order. |

### 100% pass status

**NOT ACHIEVED**

No further authenticated tests should be marked PASS based on UI confirmations alone. Testing resumes only after the shared browser has a verified Customer, Agent, or Admin session and the database/payment environments are available.

### Final contradiction check

- A fresh `/profile` request returned the sign-in page, confirming no active Customer session in the browser.
- MongoDB MCP still reported no active connection and requested selection of `cluster0.g5y6oys.mongodb.net`.
- Therefore Customer, Agent, Admin, reward-history, COD/prepaid, refund, commission, and slider browser CRUD tests remain BLOCKED.

## 17. Latest Reward Fix Deployment

- Commit `71900e3` was pushed to `main`.
- Render auto-deploy reported `Deploy succeeded` for commit `71900e3`.
- Frontend code in this commit is unchanged; the latest Vercel production deployment remains the verified `27736d1` build.
- Backend reward duplicate/expiry fix is expected to be live after the successful Render deploy.
