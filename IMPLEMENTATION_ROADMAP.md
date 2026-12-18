# GymFlow 2.0 — Phase-by-Phase Implementation Roadmap

This roadmap sequences all work from security hardening through deployment and verification, preserving the Vanilla JS ES Modules + Firebase + GitHub Pages stack and introducing a Cloudflare Worker backend for all secret-dependent operations.

---

## Phase 0 — Security Hardening, Core Bug Fixes & Test Baseline
**Goal:** Eliminate critical Firestore privilege escalations, fix observed high-impact bugs, and establish automated security + regression testing.
- **Work Items:**
  - Overhaul `firestore.rules`:
    - Lock `users/{uid}` `role` and `gymId` against self-modification; restrict owner cross-gym access (`resource.data.gymId == myGymId()`).
    - Lock `members/{docId}` sensitive fields (`planId`, `startDate`, `endDate`, `status`, `points`, `currentStreak`, `unlockedBadges`, `personalRecords`, `assignedTrainer`) so members can only edit safe contact/profile fields (`mobile`, `whatsappNumber`, `address`, `dateOfBirth`, `emergencyName`, `emergencyPhone`, `avatarUrl`, `privateLeaderboard`, `whatsappOptIn`).
    - Tighten catch-all rule (`allow read, write: if false;` or explicit per-collection rules); restrict `payments`, `reminders`, `membership_pauses`, `progress_records`, `workout_logs`, `workout_schedules`, `attendance` reads to `owner()` / assigned `trainer` / owning `uid` (`resource.data.uid == uid()`).
    - Allow trainers to update their own `trainers/{docId}` profile fields safely without changing `status` or `gymId`.
  - Fix high-priority frontend bugs found in audit:
    - `app.js`: fix `ROUTE_SCOPES` (`members` scope for `membership_pauses`, `progress_records`, `workout_logs`, `workout_schedules`, `badges`), fix `renewalsModule` prefill reset on `hashchange`, refresh `state.settings` after save, add missing modules to `sw.js`.
    - `modules/settings.js`: make `#settings-form` accessible on `<1280px` mobile/tablet, fix `deleteGym` order/route (`#/` instead of `#/auth`), surface import errors safely.
    - `modules/members.js` & `modules/profile.js`: include `uid` on member `progress_records`, fix hidden `required` inputs on `#pause-form`, fix detached DOM calls after `applyChange`.
    - `modules/utils.js` & modules: fix local vs UTC date bugs, `escapeHtml` XSS gaps, duplicate SVG gradient IDs, `reports.js` heatmap time crash, `leaderboard.js` champion bug, `getAugmentedPayments` false `"Paid"` synthesis.
  - Add automated Firestore rules test suite (and Playwright/unit test checks).
- **Exit Gate:** All security rules tests and smoke/unit tests pass; no critical privilege escalation remains.

---

## Phase 1 — Backend Scaffolding & QR Code Attendance System
**Goal:** Stand up the Cloudflare Worker API gateway and deliver replay-safe QR attendance.
- **Work Items:**
  - Create `worker/` (Cloudflare Worker) with Firebase ID token verification, CORS, structured logging, and rate limiting.
  - Add `lib/api-client.js` in frontend with automatic fallback/mock mode when `workerUrl` is unconfigured.
  - Implement QR token lifecycle (`qr_tokens` collection):
    - Member dashboard / Check-ins displays a rotating/revocable random token QR (`qrcode` library) containing only opaque `{ t, gid }` (no PII).
    - Refresh/revoke button issues a new token and invalidates prior tokens.
  - Implement Owner QR Scanner (`html5-qrcode`) in `modules/attendance.js` / dashboard:
    - Camera scan + manual token fallback, calls Worker `/api/qr/checkin` (or local/mock verification in demo mode).
    - Backend validates token authenticity, revocation, expiry/TTL, active membership (`endDate >= today`, `status === "Active"`), and prevents duplicate same-day/window check-ins.
    - Displays member name, membership status, and clear success/error feedback.
- **Exit Gate:** Member QR generation/revocation and owner scan/validation/duplicate/expired rejection verified.

---

## Phase 2 — Razorpay Payment Integration
**Goal:** Support verified online payments (new membership, renewal, pending, partial, upgrade) with idempotent webhook processing.
- **Work Items:**
  - Worker endpoints:
    - `POST /api/payments/create-order`: validates authenticated user & plan/amount server-side, creates Razorpay Order in Test mode, writes `payment_orders` (`status: "created"`).
    - `POST /api/payments/verify`: verifies HMAC-SHA256 signature (`order_id|payment_id`) using Worker secret, records verified `payments` doc, updates `members` plan/dates/status atomically.
    - `POST /api/payments/webhook`: verifies `X-Razorpay-Signature`, handles `payment.captured`, `payment.failed`, `refund.created` idempotently (keyed by `paymentId`/`eventId`).
  - Frontend integration (`modules/my-membership.js`, `modules/payments.js`, `modules/renewals.js`):
    - Member "Pay / Renew / Upgrade" triggers Razorpay Checkout (with simulated Test Checkout fallback if Razorpay keys aren't configured yet).
    - Never activates membership from frontend callback alone — polls/awaits backend verification status.
    - Updates `my-payments.js` & `payments.js` with Order ID, Payment ID, and downloadable PNG/print receipts.
- **Exit Gate:** Order creation, signature verification, failed/refunded states, and duplicate webhook idempotency tests pass.

---

## Phase 3 — Official Meta WhatsApp Cloud API Automation
**Goal:** Automate lifecycle WhatsApp notifications with consent enforcement, delivery logs, and manual `wa.me` fallback.
- **Work Items:**
  - Worker endpoints & Cron Trigger (`worker/src/whatsapp.js`):
    - `POST /api/whatsapp/send`: owner-authenticated manual/triggered template send via Meta Graph API (with mock transport if Meta credentials are unset).
    - Scheduled daily cron: detects 7-day expiry, 3-day expiry, expired today, pending payments, and birthdays; suppresses duplicates via `message_logs` dedup keys; respects `member.whatsappOptIn` and owner per-type toggles in `gym_settings.notifications`.
    - `POST /api/whatsapp/webhook`: Meta delivery status callback (`sent`, `delivered`, `read`, `failed`) updating `message_logs`.
  - Frontend updates (`modules/reminders.js`, `modules/settings.js`, `modules/members.js`):
    - Notification preferences panel (enable/disable each notification type).
    - Delivery log table showing actual Meta status (`queued`, `sent`, `delivered`, `failed`) without faking delivery.
    - Preserve existing `wa.me` manual fallback links.
- **Exit Gate:** Opt-out, duplicate prevention, toggle filtering, retry/failure logging, and `wa.me` fallback verified.

---

## Phase 4 — AI Fitness Assistant (Gemini API)
**Goal:** Provide a context-aware, safe AI fitness coach inside the member dashboard.
- **Work Items:**
  - Worker endpoint `POST /api/ai/chat`:
    - Verifies Firebase ID token (member/trainer/owner), enforces daily per-user quota/rate limit.
    - Builds grounded prompt from member's workout plan, goal, frequency, and consented progress records (never allowing AI to mutate payments, attendance, or memberships).
    - Enforces system safety instructions (no medical diagnosis, no prescriptions/supplements, no unsafe weight-loss advice, injury disclaimer).
    - Calls Gemini API (`gemini-2.5-flash` via Worker secret `GEMINI_API_KEY`) with graceful fallback/error message on quota exhaustion or missing key.
  - Frontend module `modules/ai-assistant.js` + route `#/ai-coach` (member/guest):
    - Modern mobile-friendly chat UI, conversation history (`fitness_chats`), typing indicator, clear chat, quick-start prompts, remaining daily quota display, medical safety banner.
- **Exit Gate:** Context injection, safety guardrails, quota handling, and chat persistence verified.

---

## Phase 5 — Indian-Food AI Diet Planner
**Goal:** Deliver a deterministic calorie/macro planner with an Indian food database, weekly meal builder, water tracker, and AI meal suggestions.
- **Work Items:**
  - Curate `lib/indian-foods.js` (and `nutrition_foods` support) with transparent per-100g / per-serving nutrition data (Roti, Rice, Dal, Paneer, Milk, Curd, Eggs, Chicken, Soybean, Oats, Fruits, Vegetables, Nuts, etc.) sourced from standard nutritional values.
  - Implement deterministic BMR (Mifflin-St Jeor), TDEE, protein/carb/fat target calculator in `lib/indian-foods.js` (never delegated to LLM).
  - Worker endpoint `POST /api/ai/diet-suggest`: uses Gemini solely for natural-language meal explanations, Indian food swaps, and weekly variety suggestions respecting vegetarian/non-veg preference and food allergies.
  - Frontend module `modules/diet-planner.js` + route `#/diet-planner`:
    - Input wizard (diet type, goal, activity level, voluntary body measurements, allergies, meal preferences).
    - Macro summary cards, Breakfast/Lunch/Dinner/Snack builder, weekly planner, food substitution helper, daily water intake tracker, saved/editable `diet_plans`, and medical disclaimer.
- **Exit Gate:** Deterministic macro math unit tests, allergy exclusion checks, and saved meal plan CRUD verified.

---

## Phase 6 — Existing Module Enhancements & Single-Gym Polish
**Goal:** Complete functional upgrades across Dashboard, Memberships, Trainers, Progress, and Reports for a single independent gym.
- **Work Items:**
  - Dashboard (`modules/dashboard.js`): add trainer statistics card alongside existing KPIs, clean single-gym branding.
  - Memberships (`modules/memberships.js`, `modules/renewals.js`, `modules/members.js`): plan upgrade flow, plan history timeline, pause/freeze polish.
  - Trainers (`modules/trainers.js`, `modules/trainer-members.js`): trainer performance summary (assigned active clients, sessions delivered, attendance consistency).
  - Progress (`modules/progress.js`): support edit/delete, full body measurement fields (`hip`, `bicep`, `thigh`, `height`, `chest`, `waist`, `bodyFat`, `weight`, `bmi`) consistently across forms and charts.
  - Reports (`modules/reports.js`): fix all aggregation/chart bugs and ensure clean Member, Attendance, Payment, Revenue, and Renewal `.xlsx` exports.
- **Exit Gate:** All 6 module upgrade areas verified in live/local checks with zero regressions.

---

## Phase 7 — UI/UX SaaS Redesign & Mobile Optimization
**Goal:** Elevate GymFlow 2.0 to a clean, cohesive, commercial SaaS aesthetic (Linear / Stripe / Raycast inspired).
- **Work Items:**
  - Refine `styles/main.css` tokens, typography hierarchy, table/card spacing, button/input consistency, accessible contrast in light & dark themes, subtle motion, empty/loading/error states.
  - Eliminate inline style sprawl, fix mobile table collapse alignments, modal overflow, and responsive breakpoints (`375px`, `768px`, `1024px`, `1440px`).
- **Exit Gate:** Visual & responsive audit passes across desktop, tablet, and mobile viewports in light and dark modes.

---

## Phase 8 — Performance, PWA & Offline Reconciliation
**Goal:** Optimize load speed, Firestore read efficiency, and honest offline behavior.
- **Work Items:**
  - Update `sw.js` with complete asset list and clean cache versioning.
  - Add offline action queue for safe actions only (e.g. viewing cached data, drafting workout logs) while explicitly blocking/warning on online-only operations (Razorpay checkout, QR validation, WhatsApp Cloud API, Gemini AI) so offline mode never fakes completion.
  - Audit Firestore reads per route to minimize unnecessary list queries.
- **Exit Gate:** Offline/reconnection tests and PWA manifest/SW checks pass.

---

## Phase 9 — Full QA Regression, Documentation & Deployment Prep
**Goal:** Complete end-to-end testing and deliver production deployment documentation.
- **Work Items:**
  - Execute the full 18-point QA checklist (roles, isolation, QR, duplicates, expired, payments, webhooks, WhatsApp failures, AI quotas, diet math, Excel exports, mobile, offline, backup/restore).
  - Create `DEPLOYMENT_GUIDE.md` (GitHub Pages + Firebase + Cloudflare Workers + Razorpay test→live + Meta WhatsApp setup).
  - Create `ENVIRONMENT_VARIABLES.md` (names and setup commands only — zero secret values).
- **Exit Gate:** Full regression report delivered with zero unresolved critical/high bugs.
