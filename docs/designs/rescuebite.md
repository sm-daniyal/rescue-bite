# RescueBite — Design Document

- **Author:** sm-daniyal
- **Status:** Ready for Stage B Execution (Goldfish Reviewed & Resolved)
- **Updated:** 2026-12-03
- **Codebase Baseline:** `main` @ `69bc494`
- **Historical Context:** Supersedes the `2026-11-25` legacy `Swiggy Campus Rescue` brief (see Section 11).

---

## 1. Overview

RescueBite is a standalone campus surplus-food pickup application. Partner kitchens (campus canteens, darshinis, and local restaurants within `5.0 km` of the college campus) publish unsold portions ahead of closing windows at `25%–65%` discounts, and students reserve meals for in-person counter pickup without delivery rider fees or aggregator commissions.

In `Stage A` (`69bc494`), the application ships three routes (`/`, `/partner`, `/demo`) backed by FastAPI, SQLAlchemy, SQLite, Server-Sent Events (SSE), Gemini-assisted discount recommendations (with deterministic fallback), and Haversine campus-to-kitchen distance estimates. `Stage B` resolves the live app defects identified during manual testing (polluted test rows marking `Idli Vada` non-veg, hardcoded lunch break slots/categories, missing restaurant names on pending student holds) and hardens authentication, atomic inventory, Razorpay UPI prepaid checkout, UTC timestamps, and PostgreSQL persistence for live campus deployment.

### 1.1 Domain Glossary
- **Break Window (`BreakWindow`):** Recurring campus break intervals (`start_time` to `end_time` in `Asia/Kolkata`, e.g., Morning Break `10:30–10:45`, Lunch Break `13:00–14:00`, Evening Break `16:30–16:45`) used to group live surplus feeds dynamically against the current clock.
- **Surplus Event (`SurplusEvent`) & Flash Deal (`FlashDeal`):** Kitchen-triggered or break-bell-triggered availability window publishing discounted portions (`discount_pct` in `[25, 65]`) between `deal_window_start` and `deal_window_end`.
- **Reservation (`Reservation` / Partner UI "Ticket"):** A student's claim on `1–3` portions of a `FlashDeal`. In backend contracts and state machines this entity is always a `Reservation`; the Partner portal renders active `Reservation` rows as counter fulfillment tickets.
- **3-Step Pickup Stepper:** Consumer UI progress indicator (`Hold Placed` -> `Kitchen Confirmed` -> `Picked Up`) mapped from `Reservation.status` (`pending`/`confirmed`/`completed`).
- **Campus Haversine Origin:** Hardcoded JNNCE campus gate coordinates (`src/lib/geo.ts`) used to calculate walking/pickup distance (`km`) and saved travel cost (`INR`) per `FlashDeal`.
- **`SurplusPublishIn` & `StudentSessionIn`:** Stage A API request schemas for partner deal creation (`item_id`, `quantity`, `window_minutes`, `discount_pct`) and student entry (`name`, `department`, `is_vegetarian`).
- **Break-Bell Drop (`SSEBreakBell`):** Server-Sent Event pushed to connected clients when kitchens or dev simulator triggers publish new surplus deals.

---

## 2. Problem Statement

### 2.1 Domain Problem
1. **Kitchen Surplus Spoilage:** Campus eateries face end-of-service demand drop-offs and discard cooked food because delivery aggregators deduct 25%–30% commission plus delivery fees, leaving negative unit margins on discounted meals.
2. **Student Cost & Discovery Friction:** Students skip ordering `INR 60–150` meals between classes when delivery charges and wait times make low-ticket orders uneconomical, and they cannot see in real time which nearby kitchen has surplus dishes ready for counter pickup.

### 2.2 Verified Bugs in Current Stage A Codebase (`69bc494`)
Manual verification of the codebase and `rescuebite_dev.db` confirmed three active product bugs plus practical payment flaws:
1. **`Idli Vada` Appearing Under Non-Veg:** In [menu_items.json](../../backend/seed/menu_items.json), `Idli Vada Combo` is vegetarian (`is_vegetarian: true`). However, `tests/test_routers.py` ran against `rescuebite_dev.db`, inserting duplicated restaurants (`9–28`) and `'Idli Vada'` menu items with `is_vegetarian = 0` (`False`). Startup deal refreshing (`_ensure_live_dev_deals` in [main.py](../../backend/app/main.py)) keeps surfacing those corrupted non-veg `Idli Vada` deals.
2. **Out-of-Sync Meal Time Windows & Dish Categories:** `BREAK_SLOTS`, the mobile live pill (`Lunch Break 13:00 to 14:00`), and `ScheduleTab` in [StudentApp.tsx](../../frontend/src/pages/StudentApp.tsx) are hardcoded regardless of wall-clock time. Column sorting forces keyword matches (`idli`, `dosa`, `vada`) into `Morning Tiffin` at 7 PM instead of reading real-time active windows, and category filters omit `Rice`, `Beverages`, `Starters`, and `Traditional` from [menu_items.json](../../backend/seed/menu_items.json). `ImpactTab` (`38` meals) and `FALLBACK_RESTAURANTS` are likewise static.
3. **Missing Hotel / Restaurant Name on Pending Student Holds:** Immediately after booking (`status === 'pending'`), `ReservationBanner` in [StudentApp.tsx](../../frontend/src/pages/StudentApp.tsx) renders only `Hold #RB {id} · {item_name}` and omits `restaurant_name` until partner confirmation. `HoldsTab` also omits `restaurant_name` from its header line.
4. **Counter-Only No-Show Hazard:** Allowing students to reserve limited stock with zero upfront payment enables costless no-shows (`no_show` hoarding locks finite portions while kitchens suffer unpaid spoilage) and creates cash queues during 15-minute breaks.

### 2.3 Operational Status Today
`Stage A` (`69bc494`) is not production-safe: it lacks authentication on HTTP/SSE routes, lacks tenant checks on reservation mutations, allows partner terminals to read student pickup PINs, lacks atomic `portions_remaining` locking, stores reservations only in React memory on `/`, uses timezone-naive timestamps, defaults `environment` fail-open to `"development"`, and couples `tests/` to the dev SQLite file.

---

## 3. Goals & Non-Goals

### 3.1 Stage A Goals — Satisfied in `69bc494`
- **G1. Standalone Identity & Unified Visual System:** Removed external delivery-brand references and UI emojis across `/`, `/partner`, `/demo`, manifests, [BrandLogo.tsx](../../frontend/src/components/BrandLogo.tsx), and FastAPI metadata; applied unified high-contrast mint/cobalt light styling (`#F4FAF8` surface, `#1E3A8A` borders/offset shadows, `#FC8019` food-orange CTAs, `#FFFFFF` cards, `Manrope` typography).
- **G2. Isolated Consumer `/` Route & Session Entry:** Removed `/partner` and `/demo` navigation links from `/` and persisted student profile data in `localStorage`.
- **G3. Checkout & Pickup PIN Prototype:** Added [CheckoutModal.tsx](../../frontend/src/components/CheckoutModal.tsx) with 4-digit `pickup_code` generation and a 3-step pickup stepper.
- **G4. Live Kitchen Surplus Publisher (`/partner`):** Implemented menu selection, discount suggestions, deal publishing (`POST /restaurants/{id}/surplus`), and SSE broadcast to `/`.
- **G5. Dynamic Distance Savings & LAN Testing:** Added Haversine calculations ([geo.ts](../../frontend/src/lib/geo.ts)) and Vite `/api` proxying ([vite.config.ts](../../frontend/vite.config.ts)) for phone testing on Wi-Fi.

### 3.2 Stage B Goals — Immediate Fixes & Production Hardening
- **G6. Live Clock Sync, Dish Classification, Restaurant Visibility & Clean DB:** Isolate `pytest` databases, purge polluted `Idli Vada` non-veg rows, drive break windows/status pills from live clock + API `BreakWindow` records, expose all food categories dynamically, render `restaurant_name` prominently on student holds from initial checkout, and replace hardcoded UI metrics/kitchens with API data.
- **G7. Authenticated Boundaries, SSE Privacy & Reload Recovery:** Implement email OTP login for students and per-kitchen hashed passcodes for `/partner`; enforce JWT cookie checks on HTTP and SSE endpoints; withhold `pickup_code` from partner read payloads; enforce `restaurant_id` ownership on `PATCH /reservations/{id}/*`; add `GET /reservations/active` for page reload recovery; route Vercel `/api/*` same-origin proxy.
- **G8. Atomic Portion Inventory, Razorpay UPI Prepaid & Verified Pickup Handoff:** Lock finite `FlashDeal.portions_remaining` transactionally; implement Razorpay UPI Orders (`5`-minute `awaiting_payment` lease) + HMAC-verified webhooks + automated refunds on partner rejection; enforce matching 4-digit `pickup_code` entry on counter completion.
- **G9. Production Database, UTC Timekeeping & Full-App CI Gate:** Migrate from SQLite to single-worker PostgreSQL + Alembic with UTC `TIMESTAMPTZ`, default `environment` fail-closed to `"production"`, offload synchronous Gemini calls off the event loop, harden `GET /` DB readiness check, and ship separated full-application `pytest` (`>= 240` cases) and full-stack CI (`>= 240` assertions/checks) + measured concurrency benchmarks.

### 3.3 Non-Goals
- **NG1. Delivery Rider Dispatch:** RescueBite remains counter-pickup only to keep low-ticket food margins viable.
- **NG2. Native Mobile App Store Builds (Stage A–B):** Mobile access runs via responsive web PWA over HTTPS.
- **NG3. Redis Multi-Worker Pub/Sub (Deferred to Stage C):** Single-worker async FastAPI + PostgreSQL handles campus launch scale without an external Redis broker.
- **NG4. GST Invoicing & Automated Bank Ledger Settlement:** Handled via merchant Razorpay settlement reports outside custom app billing tables.

---

## 4. Risks, Failure Modes & Mitigations

| Risk / Failure Mode | Root Cause in Codebase | Production Mitigation (`Stage B`) |
| :--- | :--- | :--- |
| **Test DB Pollution (`Idli Vada` Non-Veg Bug)** | `tests/test_routers.py` shares `rescuebite_dev.db`, leaking `is_vegetarian = 0` test items and duplicated restaurants (`9–28`). | Use ephemeral per-test schemas/transactions in `tests/conftest.py`; purge polluted dev DB rows. |
| **SSE PII/PIN Leak & Partner PIN Theater** | `sse.py` streams unauthenticated events; `format_reservation_out` exposes `pickup_code` to `/partner` read & SSE payloads. | Gate `/api/sse/*` via `HttpOnly` JWT cookie; strip `pickup_code` from `PartnerReservationOut` & partner SSE; validate submitted PIN on `PATCH /reservations/{id}/complete`. |
| **Cross-Tenant Reservation IDOR & Name Takeover** | `PATCH /reservations/{id}/*` checks no `restaurant_id`; `students.py` overwrites profiles matching case-insensitive `Student.name`. | Verify `reservation.flash_deal.surplus_event.restaurant_id == partner.restaurant_id`; key student identity on verified unique email. |
| **CORS `*` Cookie Rejection & Reload `409` Deadlock** | `main.py` sets `allow_origins=["*"]` + `allow_credentials=True`; `StudentApp` holds active reservation only in `useState`. | Add Vercel `/api/:path*` proxy rewrite (same-origin `SameSite=Lax; HttpOnly; Secure`) + explicit `ALLOWED_ORIGINS`; add `GET /reservations/active` hydration on mount & SSE reconnect. |
| **Unpaid Lease Starvation vs. Razorpay Oversell** | `FlashDeal` lacks `portions_remaining`; partner `reject` and lazy `no_show` do not restock. | Add `FlashDeal.portions_remaining`; decrement atomically on reservation create with `5`-min `awaiting_payment` Razorpay lease; restock active deals on payment expiry, `reject`, or `15`-min `no_show`; issue Razorpay auto-refund on rejection. |
| **UTC / IST `5.5`-Hour Window Drift** | Routers store/compare naive `datetime.now()` against browser local time. | Use `DateTime(timezone=True)` (`TIMESTAMPTZ`), `datetime.now(timezone.utc)`, and ISO `Z` timestamps; map `BreakWindow` clock matching explicitly via `Asia/Kolkata`. |
| **Worker Loop Freeze & Event Buffer Loss** | `publish_surplus_deal` runs blocking Gemini SDK I/O on async loop; `sse_dispatcher.py` drops messages at `QueueFull (maxsize=50)`. | Run `gemini_client.recommend_discount_for_event` via `asyncio.wait_for(asyncio.to_thread(...), timeout=3.0)` with fallback; close full SSE queues so clients reconnect and re-fetch active state. |
| **Fail-Open Production Environment** | `config.py` defaults `environment = "development"`, exposing `_ensure_live_dev_deals` and `/demo` if env var is omitted. | Default `config.py` `environment` to `"production"`; allow seeding and `/demo` mutations only when `ENVIRONMENT=development` is set explicitly. |

---

## 5. Resolved Stage B Architecture Decisions

All architectural questions from prior drafts are locked for Stage B implementation:

1. **Pilot Payment Mode (Razorpay UPI Prepaid First):** Stage B removes client-simulated UPI `"paid"` status and replaces flaky counter-only holds with **Razorpay UPI Prepaid** (`Orders API + HMAC Webhook + Automated Refund`). Unpaid checkout reservations hold stock under a strict `5`-minute `awaiting_payment` TTL; Razorpay test-mode keys validate the full payment and webhook path immediately prior to live KYC cutover.
2. **Authentication Mechanisms:**
   - **Students:** Email OTP verification (`POST /api/auth/student/request-otp`, `POST /api/auth/student/verify-otp`) via configurable provider (`Resend` / SMTP in production; console/test sink in dev/CI) setting an `HttpOnly` JWT cookie (`rescuebite_student_token`).
   - **Partners:** Per-outlet hashed 6-digit passcode (`Restaurant.partner_passcode_hash` checked via `POST /api/auth/partner/login`) setting an `HttpOnly` JWT cookie scoped to a single `restaurant_id`, removing the unauthenticated cross-restaurant dropdown outside `ENVIRONMENT=development`.
3. **Production Deployment Topology:** **Single-Worker Async FastAPI (`--workers 1`) + Managed PostgreSQL + Alembic**, served behind a **Vercel `/api/:path*` same-origin rewrite** in [vercel.json](../../frontend/vercel.json). Keeping `--workers 1` preserves `SSEDispatcher` in-memory async fan-out cleanly without operating a Redis cluster in Stage B (`Redis Pub/Sub` remains reserved for Stage C multi-worker scaling).
4. **Repository Documentation Target:** Legacy `docs/designs/swiggy-campus-rescue.md` has been removed and replaced by this document (`docs/designs/rescuebite.md`).

---

## 6. Critical User Journeys (CUJs)

### 6.1 CUJ-1: Student OTP Entry, Live Time-Synced Feed & Razorpay Checkout (`/`)
1. **Authenticated Onboarding:** Student opens `/`. Without a valid `rescuebite_student_token` cookie, `StudentApp` displays `StudentEntryScreen` (no deals/SSE network calls run as `studentId = 1`, and `Quick Demo Sign In` renders only under dev build flags). Student enters email, name, department, and dietary flag, verifies the 6-digit OTP, and receives an `HttpOnly` JWT cookie plus synced profile state.
2. **Live Clock & Category Feed:** `StudentApp` loads `GET /api/deals` and `GET /api/deals/windows` (returning `BreakWindow` states computed dynamically against current `Asia/Kolkata` time). Cards filter accurately by `Veg Only`, full food-type category pills (`All`, `Breakfast`, `Meals`, `Biryani`, `Snacks`, `Combos`, `Rice`, `Beverages`, `Starters`, `Traditional`), and dynamic time-window tabs (`Active Now` / `Upcoming` / `All Today`) rather than forcing breakfast foods into morning slots at night. Real-time kitchen posts arrive live over `GET /api/sse/student`.
3. **Razorpay UPI Checkout & Hotel Visibility:** Student selects `1–3` portions in `CheckoutModal`. Calling `POST /api/reservations` atomically decrements `FlashDeal.portions_remaining`, snapshots prices, creates a Razorpay Order (`awaiting_payment`, `5`-min lease), and opens Razorpay UPI Checkout. Once `POST /api/payments/razorpay/webhook` verifies `X-Razorpay-Signature`, `Reservation` advances to `status = "pending"`, `payment_status = "paid"`, generating a 4-digit `pickup_code`. Immediately—even before partner confirmation—both `ReservationBanner` and `HoldsTab` prominently render the ordered dish **and restaurant/hotel name** (`from {restaurant_name}`), surviving browser reloads via `GET /api/reservations/active`.

### 6.2 CUJ-2: Partner Live Surplus Publishing & PIN Handoff (`/partner`)
1. **Outlet-Scoped Auth:** Kitchen staff authenticate via outlet selector + 6-digit passcode (`POST /api/auth/partner/login`), receiving an outlet-scoped JWT cookie.
2. **Live Surplus Broadcast:** Operator opens `Post Surplus`, selects a dish from `GET /api/restaurants/{id}/menu`, optionally fetches a non-blocking AI discount suggestion, and posts `POST /api/restaurants/{id}/surplus` (`discount_pct` in `25–65`, `portions_remaining = quantity`). Backend broadcasts `new_deal` over `/api/sse/student`.
3. **Privacy-Preserving Counter Fulfillment:** Partner dashboard (`GET /api/restaurants/{id}/dashboard`) and `GET /api/sse/restaurant` list paid incoming reservations **without** `pickup_code`. Staff tap **Confirm** (`pending -> confirmed`) or **Reject** (`pending -> rejected`, atomically restocking active deal portions and triggering Razorpay refund). At counter arrival, student presents their 4-digit PIN; partner enters `pickup_code` into **Complete Pickup** (`PATCH /api/reservations/{id}/complete`), transitioning to `completed` only on server match (locked after 5 failed attempts).

### 6.3 CUJ-3: Competition & Simulator Console (`/demo`)
1. Available strictly when `ENVIRONMENT=development` (`demo.py` returns `403` otherwise). Presenter triggers break-bell scenarios via [demo.py](../../backend/app/routers/demo.py) across non-active demo deals (preserving any deals holding live reservations) to demonstrate real-time SSE drops on `/` and `/partner`.

---

## 7. Technical Architecture & Stage B API Contracts

### 7.1 Target Stage B System Topology

```text
+----------------------------------+        +------------------------------------+
| Student Browser / PWA (/)        |        | Partner Tablet (/partner)          |
| - Email OTP Login                |        | - Scoped Outlet Passcode Login     |
| - Live Break Windows & All Cats  |        | - Surplus Publish + Menu           |
| - Razorpay UPI + Prominent Hotel |        | - Masked Queue + 4-Digit PIN Input |
| - GET /reservations/active Sync  |        +-----------------+------------------+
+----------------+-----------------+                          |
                 |  Same-Origin /api/* (Vercel Rewrite or Vite Proxy)
                 +----------------------+---------------------+
                                        | HTTP Cookies + SSE
                                        v
+------------------------------------------------------------------------------+
| FastAPI Single-Worker Server (app/main.py — ENVIRONMENT=production default)  |
| - Auth Middleware: Student + Partner HTTP-only JWT Cookies                   |
| - Routers: auth, deals, reservations, payments, restaurants, sse, demo (dev) |
| - Lifecycle: Lifespan Asyncio 15m/5m Expiry Sweep + GET / DB Probe           |
| - AI Worker: gemini_client (asyncio.to_thread + 3s timeout -> deterministic) |
+--------------------------+-------------------------------+-------------------+
                           |                               |
                           v                               v
             +---------------------------+   +---------------------------+
             | PostgreSQL + Alembic      |   | SSEDispatcher (1 Worker)  |
             | - TIMESTAMPTZ UTC         |   | - Asyncio Queue Sets      |
             | - FlashDeal portions lock |   | - Drop Full Queue -> Re-  |
             | - Razorpay & Ledger cols  |   |   connect + GET Sync      |
             +---------------------------+   +---------------------------+
```

### 7.2 Stage A Codebase Baseline Discrepancies Resolved in Stage B
- **Inventory & Status Model ([models.py](../../backend/app/models.py)):** Stage A `FlashDeal` had no quantity column (`quantity_available` lived only on unused `InventorySnapshot`), and `Reservation.status` allowed `'pending' | 'confirmed' | 'rejected' | 'completed' | 'no_show'`, while `payment_status` used lowercase `'paid'` and `'pay_at_counter'`.
- **Service Attribution ([restaurants.py](../../backend/app/routers/restaurants.py), [gemini_client.py](../../backend/app/services/gemini_client.py)):** `recommend_discount_for_event` lives in `gemini_client.py` (not `surplus_engine.py`, whose `run_engine_tick` is unwired).
- **SSE Dispatcher ([sse_dispatcher.py](../../backend/app/services/sse_dispatcher.py)):** In-memory `asyncio.Queue` sets reside in `services/sse_dispatcher.py`, not `routers/sse.py`.

### 7.3 Stage B Schema, Endpoint & State Contracts

#### Database Schema Upgrades (PostgreSQL + Alembic, All Timestamps `DateTime(timezone=True)` UTC)
- **`restaurants`:** Add `partner_passcode_hash: String(255) NOT NULL`.
- **`students`:** Add `email: String(255) UNIQUE NOT NULL`, `email_verified: Boolean DEFAULT FALSE`.
- **`flash_deals`:** Add `portions_total: Integer NOT NULL CHECK (portions_total > 0)` and `portions_remaining: Integer NOT NULL CHECK (portions_remaining >= 0)`.
- **`reservations`:**
  - `status`: `CheckConstraint("status IN ('awaiting_payment','pending','confirmed','rejected','completed','no_show','payment_expired')")`
  - `payment_method`: `Literal["razorpay_upi"]` (Stage B prepaid)
  - `payment_status`: `CheckConstraint("payment_status IN ('pending','paid','expired','refund_pending','refunded')")`
  - `razorpay_order_id: String(64) UNIQUE NULL`, `razorpay_payment_id: String(64) UNIQUE NULL`, `razorpay_refund_id: String(64) NULL`
  - `unit_price_snapshot: Integer NOT NULL`, `total_price_snapshot: Integer NOT NULL`
  - `payment_expires_at: DateTime(timezone=True) NULL`, `pin_attempts: Integer NOT NULL DEFAULT 0`
- **`otp_challenges` [Planned]:** `id`, `email`, `code_hash`, `expires_at`, `attempts`, `consumed_at`.

#### Concrete Stage B API Contracts
| Method & Path | Auth | Request / Behavior | Response & Error Codes |
| :--- | :--- | :--- | :--- |
| `GET /` | Public | Probes DB via `SELECT 1`. | `200 {"status":"ok","db":"ok"}` or `503` if DB unreachable. |
| `POST /api/auth/student/request-otp` | Public (Rate-limited) | `{"email": str}` -> generates 6-digit OTP (`10` min TTL), sends via provider / test hook. | `200 {"sent": true}`; `429` if throttled. |
| `POST /api/auth/student/verify-otp` | Public | `{"email", "code", "name", "department", "is_vegetarian"}` -> upserts by `email`, sets `rescuebite_student_token` (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, HS256 JWT `sub, role="student"`). | `200 StudentOut`; `401` invalid/expired OTP. |
| `POST /api/auth/partner/login` | Public (Rate-limited) | `{"restaurant_id": int, "passcode": str}` -> verifies `partner_passcode_hash`, sets `rescuebite_partner_token` (`restaurant_id, role="partner"`). | `200 PartnerSessionOut`; `401`/`429` on failure. |
| `POST /api/auth/logout` | Any | Clears auth cookie(s). | `204`. |
| `GET /api/deals` & `/api/deals/windows` | Authenticated Student (or Public Deals Feed in `GET /api/deals`) | Filters `SurplusEvent.status == "active"`, `deal_window_end > utcnow()`, `portions_remaining > 0`; `windows` returns live `Asia/Kolkata` break slot states (`completed`/`active`/`upcoming`) + dish category list. | `200 List[FlashDealOut]` (`portions_remaining`, UTC ISO `Z` timestamps), `200 BreakScheduleOut`. |
| `GET /api/restaurants/{id}/dashboard` | Partner (`id == token.restaurant_id`) | Uses `PartnerReservationOut` (explicitly omits `pickup_code`); includes `portions_remaining` on active deals. | `200 DashboardOut`; `401`/`403` on mismatch. |
| `POST /api/restaurants/{id}/surplus` | Partner (`id == token.restaurant_id`) | Validates `discount_pct` (`25..65`), runs Gemini via `asyncio.wait_for(asyncio.to_thread(...), timeout=3.0)`, creates deal with `portions_remaining = quantity`. | `201 FlashDealOut`; `401`/`403`. |
| `POST /api/reservations` | Student | `{"flash_deal_id": int, "quantity": 1..3}` -> checks active duplicate (`409`), runs atomic `UPDATE flash_deals SET portions_remaining = portions_remaining - :qty WHERE id = :id AND portions_remaining >= :qty AND deal_window_end > :now`, creates `awaiting_payment` row (`5` min `payment_expires_at`), calls Razorpay Orders API. | `201 ReservationCheckoutOut` (`reservation_id`, `razorpay_order_id`, `amount_paise`, `razorpay_key_id`, `payment_expires_at`); `409` sold out / duplicate. |
| `POST /api/payments/razorpay/webhook` | Razorpay HMAC | Verifies `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET`. Idempotently checks `razorpay_payment_id`; if `awaiting_payment` and unexpired -> sets `status="pending"`, `payment_status="paid"`, generates `pickup_code`, notifies student + partner (masked) over SSE. If expired (`payment_expired`), triggers automated refund. | `200 {"ok": true}`; `400` bad signature. |
| `GET /api/reservations/active` | Student | Returns caller's latest non-terminal reservation (or recent terminal awaiting dismiss) including `restaurant_name` and `pickup_code` (only when `payment_status == "paid"`). | `200 Optional[ReservationOut]`. |
| `PATCH /api/reservations/{id}/confirm` | Partner (Tenant Check) | Verifies `restaurant_id == partner.restaurant_id` and `status == "pending"`. | `200 ReservationOut` (masked for partner; PIN preserved on student SSE). |
| `PATCH /api/reservations/{id}/reject` | Partner (Tenant Check) | Sets `rejected`, restocks `portions_remaining` iff `deal_window_end > utcnow()`, initiates Razorpay refund (`payment_status = "refund_pending"`). | `200 PartnerReservationOut`. |
| `PATCH /api/reservations/{id}/complete` | Partner (Tenant Check) | Request body `{"pickup_code": str}` (`4`-digit). Enforces max 5 attempts; requires `status in ("pending","confirmed")` and `payment_status == "paid"`. Transitions to `completed`. | `200 PartnerReservationOut`; `403` wrong PIN; `423` locked after 5 wrong tries. |
| `GET /api/sse/student` & `/api/sse/restaurant` | Student / Partner Cookie | Reads ID from verified JWT cookie rather than untrusted path params; emits SSE; closes saturated `QueueFull` streams cleanly. | `200 text/event-stream`; `401`. |

#### Expiry & Restock Worker (Lifespan `asyncio` Loop + Lazy Inline Check)
- Single-worker lifespan coroutine runs every `30s` (plus lazy inline expiration inside `POST /reservations` & `PATCH /confirm`):
  1. Unpaid Razorpay leases (`status == 'awaiting_payment'` and `payment_expires_at < utcnow()`) -> transition to `payment_expired` / `payment_status = 'expired'` and atomically add `quantity` back to `FlashDeal.portions_remaining` iff `deal_window_end > utcnow()`.
  2. Uncollected confirmed/pending holds (`status in ('pending','confirmed')` and `pickup_deadline < utcnow()`, unified `15`-minute pickup SLA) -> transition to `no_show` and restock `portions_remaining` iff `deal_window_end > utcnow()`.

---

## 8. Alternatives Considered

### 8.1 Visual System Freeze Through Stage B
- **Chosen (Stage A & B):** Retain the existing high-contrast mint/cobalt light UI (`#F4FAF8` surface, `#1E3A8A` borders/shadows, `#FC8019` food-orange CTAs, `Manrope`) and fix functional UI bugs (`restaurant_name` display, real-time break windows, all food categories, API-backed metrics) without redesigning layout structure.
- **Rejected & Technical Rationale:** Concurrently redesigning UI themes alongside security/DB migrations risks regression noise and delays Stage B stabilization; legacy `Swiggy` co-branding creates trademark collisions; dark partner surfaces reduce kitchen tablet readability in bright kitchens.
- **Stage B -> Stage C Path:** Minor layout spacing refinements occur only prior to the final Stage B CI verification run.

### 8.2 Student & Partner Authentication
- **Chosen (Stage B):** Student email 6-digit OTP + unique `email` identity in `students`, paired with hashed 6-digit per-kitchen passcodes (`partner_passcode_hash`) issuing `HttpOnly` JWT cookies.
- **Rejected & Technical Rationale:** Stage A `POST /students/session` name matching enabled profile overwrite attacks and cross-tenant partner dropdown switching. Indian SMS OTP requires days-long TRAI DLT entity/template approval before delivering messages, whereas email OTP works immediately in dev and production with zero telecom registration blockers.
- **Stage B -> Stage C Path:** Phone/SMS OTP or campus Google OAuth can be added alongside `email` inside `auth.py` later without changing downstream schemas.

### 8.3 Payment Settlement: Razorpay UPI Prepaid vs. Counter-Only
- **Chosen (Stage B):** Mandatory **Razorpay UPI Prepaid** (`Orders + 5-min Lease + HMAC Webhook + Auto-Refund on Reject`).
- **Rejected & Technical Rationale:** Stage A's client-trusted simulated UPI (`"paid"` from frontend body) is trivially spoofed; `Pay at Counter` only allows costless student hoarding (`no_show` losses on finite kitchen stock) and slows break-rush counter lines with cash collection. Short `5`-minute unpaid checkout leases bound stock locking while prepaid settlement aligns buyer show-up incentives.
- **Stage B -> Stage C Path:** Razorpay Test keys run immediately; live payouts activate upon merchant KYC approval with zero code rewrite.

### 8.4 Origin Routing & Cookies: Same-Origin `/api` Rewrite vs. Cross-Origin CORS
- **Chosen (Stage B):** Relative `/api` requests routed via Vite proxy in dev and Vercel `/api/:path*` rewrites ([vercel.json](../../frontend/vercel.json)) in production, keeping explicit `ALLOWED_ORIGINS` in [main.py](../../backend/app/main.py) as defense-in-depth.
- **Rejected & Technical Rationale:** `allow_origins=["*"]` with `allow_credentials=True` breaks browser cookie storage completely; cross-origin `SameSite=None` cookies also complicate native `EventSource` SSE connections and Safari ITP tracking protections.
- **Stage B -> Stage C Path:** Same-origin routing simplifies cookies and SSE natively with zero extra dependencies.

### 8.5 Persistence & Real-Time Bus: Single-Worker PostgreSQL vs. Redis Pub/Sub
- **Chosen (Stage B):** Single-worker async FastAPI (`--workers 1`) + PostgreSQL (`asyncpg` / SQLAlchemy + Alembic) keeping in-process `SSEDispatcher`.
- **Rejected & Technical Rationale:** SQLite serializes writes (`database is locked`) and skips true row constraints; moving directly to Redis Pub/Sub across multi-worker processes adds external broker ops, distributed expiry locks, and failure surface before one async Uvicorn worker is even saturated (~1k+ concurrent SSE sockets for one campus).
- **Stage B -> Stage C Path:** When scaling across multiple cities/campuses exceeds 1 Uvicorn worker, swap `SSEDispatcher` internals to Postgres `LISTEN/NOTIFY` or Redis Pub/Sub behind the existing dispatcher interface.

---

## 9. Non-Functional Requirements & Verification Targets

### 9.1 Observed Stage A Baseline vs. Stage B Exit Gates
- **Stage A Verified Baseline (`69bc494`):** Backend `pytest` `22/22` (`5.09s`), `ruff check app tests` `0` errors; Frontend `tsc -b` `0` errors, `pnpm run lint` (`oxlint`) `0` errors (`5` hook warnings), `pnpm run build` clean; zero UI emojis and zero external brand strings in `frontend/` and `demo_scenarios.yaml`.
- **Stage B Full-Application Testing & CI Budget (Non-Overlapping Tiers):**
  1. **Tier 1 — Full-Application Backend Pytest Suite (`>= 240` distinct parameterized/scenario cases in isolated Postgres + SQLite-unit CI containers):** Auth/OTP/passcode boundaries, IDOR rejection (`403`), SSE session/privacy redaction, atomic `portions_remaining` concurrent oversell checks (`409`), `5`-min Razorpay lease + `15`-min `no_show` restock sweeps, HMAC webhook signature/idempotency/auto-refund, 4-digit PIN mismatch & 5-attempt lockout, UTC window math, `config.py` fail-closed boot checks, live break-window categorization, and Gemini fallback timeouts.
  2. **Tier 2 — Full-Stack CI Checks (`>= 240` assertions/checks excluding Tier 1 `pytest` counts):** Backend `ruff check` (`0` errors) + Alembic upgrade/downgrade test + Frontend Vitest component/hook specs (`StudentApp`, `DealCard`, `CheckoutModal`, `PartnerTerminal`, `geo.ts`, time-window filters, hold rehydration) + `tsc -b` (`0` errors) + `oxlint` (`0` errors, `0` warnings) + Vite production build + Playwright E2E browser journeys across `/`, `/partner`, `/demo`.
- **Stage B Latency & Concurrency Benchmark Gate:** Pre-declared benchmark script (`backend/tests/bench_concurrency.py`) executed against PostgreSQL with **`n >= 50` parallel reservation requests** targeting a deal with `portions_remaining = 1` (using `asyncio.gather` / concurrent HTTP workers). Pass criteria: **`0` oversells** (strictly `1` `201` + `49` `409`), **`P50 <= 100 ms`**, **`P99 <= 300 ms`**.

### 9.2 Security, Data Integrity & Accessibility Constraints
- **Route Isolation:** Production `/` exposes zero links to `/partner` or `/demo`, and `/demo` mutations return `403` unless `ENVIRONMENT=development`.
- **Accessibility & UI Rules:** Maintain zero UI emojis across all components/emails and preserve `prefers-reduced-motion` media rules in [index.css](../../frontend/src/index.css).
- **Scalability Limits Explicitly Monitored:** Single Uvicorn worker target (`<= 500` concurrent SSE streams per campus instance); `geo.ts` distance savings apply within configured `5.0 km` `campus_radius_km` enforced consistently in backend queries and UI copy; max `3` portions per hold (`CheckoutModal` & `ReservationCreate`).

---

## 10. Detailed Implementation & Verification Plan

### 10.1 Verified Stage A File Inventory (`69bc494`)

#### Backend (`backend/`)
- **App, Config & DB:** [main.py](../../backend/app/main.py) (lifespan, dev seeder, CORS), [config.py](../../backend/app/config.py) (`Settings`), [database.py](../../backend/app/database.py) (`AsyncSessionLocal`, runtime `ALTER TABLE`), [models.py](../../backend/app/models.py), [schemas.py](../../backend/app/schemas.py).
- **Routers:** [deals.py](../../backend/app/routers/deals.py), [students.py](../../backend/app/routers/students.py), [reservations.py](../../backend/app/routers/reservations.py), [restaurants.py](../../backend/app/routers/restaurants.py), [demo.py](../../backend/app/routers/demo.py), [sse.py](../../backend/app/routers/sse.py).
- **Services:** [gemini_client.py](../../backend/app/services/gemini_client.py) (`recommend_discount_for_event`), [sse_dispatcher.py](../../backend/app/services/sse_dispatcher.py) (SSE queue sets), [surplus_engine.py](../../backend/app/services/surplus_engine.py) (`run_engine_tick`, currently unwired).
- **Seed Data:** [seed.py](../../backend/seed/seed.py), [demo_scenarios.yaml](../../backend/seed/demo_scenarios.yaml), [restaurants.json](../../backend/seed/restaurants.json), [menu_items.json](../../backend/seed/menu_items.json), [break_windows.json](../../backend/seed/break_windows.json), [students.json](../../backend/seed/students.json).
- **Config & Deploy:** [pyproject.toml](../../backend/pyproject.toml), [railway.toml](../../backend/railway.toml), [Procfile](../../backend/Procfile).
- **Tests (`22` total):** [test_routers.py](../../backend/tests/test_routers.py) (`3`), [test_demo.py](../../backend/tests/test_demo.py) (`4`), [test_gemini_client.py](../../backend/tests/test_gemini_client.py) (`6`), [test_surplus_engine.py](../../backend/tests/test_surplus_engine.py) (`8`), [test_health.py](../../backend/tests/test_health.py) (`1`).

#### Frontend (`frontend/`)
- **Shell, Manifest & Routing:** [index.html](../../frontend/index.html), [package.json](../../frontend/package.json), [tsconfig.json](../../frontend/tsconfig.json), [vite.config.ts](../../frontend/vite.config.ts), [vercel.json](../../frontend/vercel.json), [main.tsx](../../frontend/src/main.tsx), [index.css](../../frontend/src/index.css), [manifest.json](../../frontend/public/manifest.json), [favicon.svg](../../frontend/public/favicon.svg), `frontend/public/icon-192.png`, `frontend/public/icon-512.png`.
- **Pages:** [StudentApp.tsx](../../frontend/src/pages/StudentApp.tsx) (contains `StudentEntryScreen`, `DealsTab`, `ScheduleTab`, `HoldsTab`, `ImpactTab`), [PartnerTerminal.tsx](../../frontend/src/pages/PartnerTerminal.tsx), [DemoConsole.tsx](../../frontend/src/pages/DemoConsole.tsx).
- **Components, Hooks & Libs:** [BrandLogo.tsx](../../frontend/src/components/BrandLogo.tsx), [DealCard.tsx](../../frontend/src/components/DealCard.tsx), [CheckoutModal.tsx](../../frontend/src/components/CheckoutModal.tsx), [BreakBellToast.tsx](../../frontend/src/components/BreakBellToast.tsx), [TaglineReveal.tsx](../../frontend/src/components/TaglineReveal.tsx) (`IntersectionObserver` scroll-reveal footer banner), [useDeals.ts](../../frontend/src/hooks/useDeals.ts), [useSSE.ts](../../frontend/src/hooks/useSSE.ts), [api.ts](../../frontend/src/lib/api.ts), [geo.ts](../../frontend/src/lib/geo.ts) (campus Haversine distance & fuel cost), [foodImages.ts](../../frontend/src/lib/foodImages.ts) (curated HTTPS dish photography mapper), [constants.ts](../../frontend/src/lib/constants.ts).

### 10.2 Explicit Stage B File Change Manifest (Write Allowlist)

| Action | File Path (Repo-Relative) | Scope Summary |
| :--- | :--- | :--- |
| **Create** | `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/versions/*` | PostgreSQL schema migrations (`TIMESTAMPTZ`, OTP, Razorpay, `portions_remaining`, passcodes). |
| **Create** | `backend/app/routers/auth.py` | Student email OTP, Partner outlet passcode login, logout, JWT cookie dependencies (`get_current_student`, `get_current_partner`). |
| **Create** | `backend/app/routers/payments.py` | Razorpay Orders client helper, HMAC webhook endpoint (`/api/payments/razorpay/webhook`), and refund trigger. |
| **Create** | `backend/app/services/email_service.py` | Email OTP sender (SMTP / Resend HTTP API + dev/CI memory sink). |
| **Create** | `backend/.env.example` | Documented production & dev env variables (`ENVIRONMENT`, `DATABASE_URL`, `JWT_SECRET`, `ALLOWED_ORIGINS`, `RAZORPAY_*`, `EMAIL_*`). |
| **Create** | `backend/tests/conftest.py` + `test_auth_flows.py`, `test_concurrency_oversell.py`, `test_payment_webhooks.py`, `test_pin_handoff.py`, `test_time_windows_and_feeds.py`, `test_full_lifecycle.py`, `bench_concurrency.py` | Isolated test DB fixtures (`>= 240` full-app `pytest` cases) + PostgreSQL concurrency benchmark (`n >= 50`). |
| **Create** | `frontend/vitest.config.ts`, `frontend/playwright.config.ts`, `frontend/src/__tests__/*`, `frontend/e2e/*` | Vitest unit/integration suite + Playwright E2E flows across `/`, `/partner`, `/demo`. |
| **Create** | `.github/workflows/ci.yml` | Full-stack CI running Tier 1 `pytest` (`>= 240`) + Tier 2 `ruff`, Alembic migration check, Vitest, `tsc -b`, `oxlint`, Vite build, Playwright E2E (`>= 240` CI checks). |
| **Modify** | `backend/pyproject.toml`, `backend/requirements.txt` (if present/needed) | Add `asyncpg`, `psycopg[binary]`, `alembic`, `PyJWT`, `passlib[argon2]`, `razorpay`, `slowapi`. |
| **Modify** | `backend/app/config.py` | Default `environment = "production"`; add `jwt_secret`, `allowed_origins`, `razorpay_*`, `otp_*`, align `campus_radius_km = 5.0`, `reservation_hold_minutes = 15`. |
| **Modify** | `backend/app/database.py`, `backend/app/models.py`, `backend/app/schemas.py` | UTC `DateTime(timezone=True)`, remove runtime SQLite `ALTER TABLE` hack in prod, add `portions_remaining`, `PartnerReservationOut` (no PIN), price snapshots, Razorpay & OTP tables. |
| **Modify** | `backend/app/main.py` | Explicit `ALLOWED_ORIGINS` CORS, mount `/api/auth` + `/api/payments` + clean `/api` prefix consistency, lifespan expiry/restock loop, enhance `GET /` with DB `SELECT 1`. |
| **Modify** | `backend/app/routers/deals.py`, `students.py`, `reservations.py`, `restaurants.py`, `sse.py`, `demo.py` | `GET /api/deals/windows`, `/api/reservations/active`, atomic decrement/restock, PIN check + lockout, tenant IDOR checks, session-derived SSE auth, `demo.py` active-deal guard, UTC `now`. |
| **Modify** | `backend/app/services/gemini_client.py`, `sse_dispatcher.py`, `backend/seed/seed.py` | Offload Gemini via `asyncio.to_thread` + `3s` timeout, drop overflowing SSE queues cleanly, seed UTC timestamps + `portions_remaining` + hashed dev partner passcodes (`123456` dev only). |
| **Modify** | `backend/rescuebite_dev.db` (cleanup), `backend/tests/test_routers.py` | Purge test-polluted non-veg `'Idli Vada'` / duplicated `9–28` rows from `rescuebite_dev.db` and migrate existing tests onto isolated DB fixtures. |
| **Modify** | `frontend/package.json`, `frontend/vercel.json`, `frontend/src/lib/constants.ts`, `api.ts`, `hooks/useSSE.ts`, `hooks/useDeals.ts` | Add `vitest`, `@testing-library/react`, `@playwright/test`; add `/api/:path*` proxy rewrite in `vercel.json`; handle `401` redirects, active-hold fetches, and SSE reconnect hydration. |
| **Modify** | `frontend/src/pages/StudentApp.tsx`, `PartnerTerminal.tsx`, `DemoConsole.tsx`, `CheckoutModal.tsx`, `DealCard.tsx` | Fix live break-window sync & full categories, prominent `restaurant_name` on pending/active holds, remove duplicate `useSSE` + static `BREAK_SLOTS`/`38` meals/`FALLBACK_RESTAURANTS`, wire OTP + Razorpay checkout + partner PIN input + `portions_remaining` badge. |

### 10.3 Ordered Stage B Execution Sequence (`B1–B6`, Checkpoints After Every Step)

1. **Step B1 — Immediate Live Bug Fixes & Test DB Isolation:**
   - Isolate `tests/conftest.py` (never touch `rescuebite_dev.db`); purge polluted non-veg `'Idli Vada'` rows (`id=2, 4, 34...`) and test duplicate restaurants (`9–28`) from `rescuebite_dev.db`.
   - Implement `GET /api/deals/windows` + real-time clock syncing in `StudentApp.tsx` (retiring hardcoded `BREAK_SLOTS`, mobile static `Lunch Break LIVE`, and evening/breakfast keyword mis-bucketing); expose full dish categories (`Rice`, `Beverages`, `Starters`, `Traditional` alongside existing pills).
   - Display `restaurant_name` prominently in both pending/active `ReservationBanner` and `HoldsTab` headers; remove hardcoded `ImpactTab` `38` meals and `FALLBACK_RESTAURANTS`; remove duplicate student `useSSE` call and fix `5` `oxlint` warnings (`0` errors, `0` warnings).
   - **Checkpoint B1:** Existing backend `pytest`, `ruff check`, `tsc -b`, `oxlint`, and `vite build` exit `0`; manual verification shows `Idli Vada Combo` strictly Veg, 7 PM clock shows real active/upcoming slots, and student holds show hotel name immediately after creation.

2. **Step B2 — PostgreSQL, Alembic, UTC Migration & Fail-Closed Boot (`G9`):**
   - Add Alembic migrations converting schema to PostgreSQL UTC `TIMESTAMPTZ`; convert all `datetime.now()` calls to `datetime.now(timezone.utc)`; default `config.py` `environment = "production"`; enhance `GET /` with DB `SELECT 1` probe (`503` on failure); offload Gemini SDK via `asyncio.wait_for(asyncio.to_thread(...), timeout=3.0)`; disconnect overflowing SSE queues cleanly in `sse_dispatcher.py`.
   - **Checkpoint B2:** `alembic upgrade head` & `downgrade` succeed on Postgres, `GET /` probe tests pass, and `pytest` + frontend checks exit `0`.

3. **Step B3 — Auth, SSE Privacy, IDOR Protection & Reload Recovery (`G7`):**
   - Build `auth.py` (Student email OTP + Partner outlet passcode JWT cookies), derive IDs from cookies on `/api/sse/student` & `/api/sse/restaurant`, strip `pickup_code` from `PartnerReservationOut` & partner SSE, enforce `restaurant_id` ownership on `PATCH /reservations/{id}/*`, add `GET /api/reservations/active` hydration, configure `vercel.json` `/api/:path*` rewrite + explicit `ALLOWED_ORIGINS`, and gate `Quick Demo Sign In` / pre-auth `studentId = 1` fetches.
   - **Checkpoint B3:** Unauthenticated/IDOR `401`/`403` tests and PIN-leak negative tests pass with exit code `0`.

4. **Step B4 — Atomic Portion Inventory, Razorpay UPI Prepaid & PIN Handoff (`G8`):**
   - Add `FlashDeal.portions_remaining` atomic decrement + `5`-min `awaiting_payment` Razorpay lease; integrate Razorpay Orders + HMAC webhook + automated refund on rejection/late-webhook; add single-worker lifespan `asyncio` `30s` sweep (`5`-min unpaid lease & `15`-min `no_show` active-window restock) + lazy inline checks; enforce 4-digit PIN entry & 5-try lockout on `PATCH /reservations/{id}/complete`; guard `demo.py` against mutating deals with active holds.
   - **Checkpoint B4:** Full payment-lease, HMAC-webhook, refund, and PIN-verification integration tests pass cleanly (`exit 0`).

5. **Step B5 — Full-App Pytest (`>= 240`), Full-Stack CI (`>= 240` Checks) & Benchmark:**
   - Implement Tier 1 `>= 240` full-app backend `pytest` scenarios across the 7 test suites (`test_auth_flows.py` `40`, `test_concurrency_oversell.py` `35`, `test_payment_webhooks.py` `45`, `test_pin_handoff.py` `35`, `test_time_windows_and_feeds.py` `35`, `test_full_lifecycle.py` `30`, existing `routers/demo/gemini/surplus/health` expanded to `>= 20`).
   - Implement Tier 2 CI assertions (`>= 240` combined checks across `ruff`, Alembic, Vitest unit/UI tests, `tsc -b`, `oxlint`, Vite production build, and Playwright E2E user flows in `.github/workflows/ci.yml`).
   - Run `bench_concurrency.py` (`n >= 50` concurrent claims on `portions_remaining = 1`) and verify `0` oversells and `P99 <= 300ms`.
   - **Checkpoint B5 (Final Gate):** Zero code edits allowed afterward; full Tier 1 (`>= 240`), Tier 2 (`>= 240`), and benchmark exit `0`.

### 10.4 Verification Matrix

| Layer | Stage A Verified (`69bc494`) | Stage B Required Exit Gate |
| :--- | :--- | :--- |
| **Tier 1: Backend Full-App Pytest** | `22/22` (`5.09s`) on dev SQLite | `>= 240` scenarios passing against isolated Postgres + SQLite-unit fixtures (`exit 0`, `0` skipped) |
| **Tier 2: Full-Stack CI Suite** | Local `ruff` (`0`), `tsc -b` (`0`), `oxlint` (`0` err, `5` warn), Vite build | `.github/workflows/ci.yml` passing `>= 240` combined assertions (`ruff` `0`, Alembic, Vitest, `tsc -b`, `oxlint` `0` err/`0` warn, Vite build, Playwright E2E) |
| **Concurrency Benchmark** | Not run | `bench_concurrency.py` (`n >= 50`, `portions_remaining = 1`): `0` oversells, `P50 <= 100ms`, `P99 <= 300ms` |
| **Live Bug & Privacy Regression** | Polluted `Idli Vada` non-veg; hardcoded lunch UI; pending holds missing hotel; PIN exposed to partner | `Idli Vada` strictly Veg; clock-synced break windows & full category set; prominent hotel name on student holds; `pickup_code` absent from partner read/SSE responses |

---

## 11. Divergence Reconciliation vs. Predecessor Brief (`2026-11-25`)

Reconciled against historical `2026-11-25` brief (`Swiggy Campus Rescue` v1.0):

| Dimension | `2026-11-25` Brief | Shipped Stage A (`69bc494`) | Resolved Stage B Target (`rescuebite.md`) |
| :--- | :--- | :--- | :--- |
| **Brand & UI** | `Swiggy Campus Rescue`; mixed card/dark terminal themes | Standalone `RescueBite`, zero external brands/emojis, frozen mint/cobalt/food-orange UI | Visual design frozen; fixed live clock break windows, all dish categories, prominent hotel names, API metrics |
| **Identity & Auth** | Hardcoded `STUDENT_ID = 1` | `StudentEntryScreen` name upsert + `localStorage`; open `/partner` switcher | Student email OTP + Partner 6-digit outlet passcode (`HttpOnly` JWT cookies via same-origin `/api` proxy), SSE auth & IDOR enforcement |
| **Payment & Handoff** | 1-tap blind hold | Client-simulated `UPI Instant Pay` vs. `Pay at Counter`, PIN exposed on `/partner` | **Razorpay UPI Prepaid** (`Orders + 5m Lease + HMAC Webhook + Auto-Refund`), `pickup_code` withheld from `/partner` until student presents it at handoff |
| **Inventory & Infra** | Static counts, `21/21` pytest, vague Postgres deferral | Unused `InventorySnapshot` qty, naive IST timestamps, `22/22` pytest on dev SQLite | Single-worker async FastAPI + PostgreSQL + Alembic + UTC `TIMESTAMPTZ`, atomic `FlashDeal.portions_remaining`, `>= 240` full-app `pytest` + `>= 240` CI checks + `n >= 50` oversell benchmark |
