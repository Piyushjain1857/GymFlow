# GymFlow 2.0 — Complete Architecture & Security Audit

**Audit Date:** 2026-12-18  
**Target Codebase:** `/Users/piyush/Piyush/temp/GymFlow` (Vanilla JS ES Modules + Firebase Auth/Firestore + PWA)  
**Goal:** Transform GymFlow into **GymFlow 2.0**, a secure, production-ready, single-gym management platform.

---

## 1. Current Architecture

### 1.1 Application Shell & Runtime Model
- **Zero-bundler frontend:** [index.html](index.html) loads `./gym.config.js` (classic script setting `window.GYM_CONFIG`), `canvas-confetti` CDN script, Google Fonts (`Inter`, `Montserrat`, `Material Symbols Outlined`), [styles/main.css](styles/main.css), and [app.js](app.js) (`type="module"`).
- **Hash-based SPA router & state engine:** [app.js](app.js) manages global `state` (`route`, `profile`, `services`, `settings`, `data`, `loading`, `authReady`, `error`, `toast`), enforces client-side role routing (`nav` + `roleAllows`), preloads `GLOBAL_COLLECTIONS` (`members`, `trainers`, `membership_plans`), and lazily loads per-route collections via `ROUTE_SCOPES`.
- **Module contract:** Every screen in `modules/` exports an object with `render(context)` (returning HTML) and optional `bind(root, context)` (attaching DOM listeners). State updates use `applyChange(collection, doc)` and `applyRemoval(collection, id)` to mutate `state.data` in memory without re-reading Firestore.
- **Backend abstraction layer:** [lib/firebase-init.js](lib/firebase-init.js) exports `createServices(config)` which returns `{ mode: "firebase" | "local", auth, data }`:
  - **Firebase mode:** Dynamically imports Firebase SDK `10.12.5` (`firebase-app.js`, `firebase-auth.js`, `firebase-firestore.js`) from `gstatic.com`, enables IndexedDB offline persistence, and scopes Firestore queries by `where("gymId", "==", userProfile.gymId)` (plus `where("uid", "==", userProfile.uid)` on 5 collections when `role === "member"`).
  - **Local demo mode:** Activated when Firebase keys are missing/placeholder, `window.GYM_CONFIG.forceLocal` is true, or `?local` is in the URL. Persists all collections in `localStorage` under `gymflow.local.v1`.
  - **Guest mode:** Handled inside [app.js](app.js) (`onGuestLogin`), persisting subset collections in `localStorage` under `gymflow.guest.*`.
- **PWA & Offline:** [manifest.json](manifest.json) + [sw.js](sw.js) (`CACHE_NAME = "gymflow-v22"`), using network-first for same-origin app assets and cache-first for cross-origin assets. Note: `registerServiceWorker()` in [app.js](app.js#L1217-L1235) intentionally unregisters service workers on `localhost` / `127.0.0.1`.

### 1.2 Firestore Collections Currently in Use
Declared in [lib/firebase-init.js](lib/firebase-init.js#L3-L21), [app.js](app.js#L88-L105), and [modules/utils.js](modules/utils.js#L1-L18):
- Core tenant/auth collections: `users`, `gym_settings`, `gym_codes`, `public_gyms`
- Operational collections: `members`, `trainers`, `membership_plans`, `payments`, `attendance`, `trainer_attendance`, `membership_pauses`, `reminders`
- Fitness & gamification collections: `workout_templates`, `workout_assignments`, `workout_sessions`, `workout_logs`, `workout_schedules`, `exercise_library`, `progress_records`, `badges`

---

## 2. Existing Working Features

- **Authentication & Onboarding ([modules/auth.js](modules/auth.js)):** Owner gym registration, Member/Trainer self-registration via `gymCode`, email/password and 10-digit synthetic phone login (`<digits>@gymflow.app`), password reset, Guest Explorer mode, and Local Demo Workspace.
- **Role-Aware Dashboards ([modules/dashboard.js](modules/dashboard.js)):**
  - *Owner:* KPI grid (Total/Active/Expiring/Expired/Paused members, Revenue Month/Today, Attendance Today, Pending Payments), Renewal Watch, SVG Revenue Trend (6-month), Plan Popularity bars, 7-day Attendance Trend, Community Feed, and Leaderboard summary.
  - *Member:* Billing status banner, 5-step onboarding completeness checklist, membership KPIs, Today check-in prompt, Community Feed, Leaderboard.
  - *Trainer:* Trainers-in-today KPI, personal check-in prompt, Community Feed, Leaderboard.
- **Member Lifecycle ([modules/members.js](modules/members.js)):** Add/edit/delete members, discount/custom fee calculator, duplicate phone/email detection, Pending member approval, pause/resume workflow with `membership_pauses`, status lifecycle (`Active`, `Expiring Soon`, `Expired`, `Paused`, `Suspended`, `Pending`), search/filter/sort, and tabbed member detail view.
- **Plans, Payments & Renewals ([modules/memberships.js](modules/memberships.js), [modules/payments.js](modules/payments.js), [modules/renewals.js](modules/renewals.js)):** Plan CRUD, payment recording with discount rules, HTML5 Canvas PNG receipt generation with Code-39 barcode and WhatsApp share text, 7-day renewal queue, and member self-views ([modules/my-membership.js](modules/my-membership.js), [modules/my-payments.js](modules/my-payments.js)).
- **Attendance & Trainers ([modules/attendance.js](modules/attendance.js), [modules/trainers.js](modules/trainers.js), [modules/trainer-checkin.js](modules/trainer-checkin.js), [modules/trainer-members.js](modules/trainer-members.js)):** Manual owner check-in with member autocomplete, member/trainer self check-in, date filters (`Today`/`Yesterday`/`This Week`/`All`), inactive member alerts (7/14/30d), trainer roster, client assignment, daily workout session authoring, and bulk module assignment.
- **Workouts, Progress, Gamification & Reports ([modules/workouts.js](modules/workouts.js), [modules/my-workout.js](modules/my-workout.js), [modules/progress.js](modules/progress.js), [modules/leaderboard.js](modules/leaderboard.js), [modules/reports.js](modules/reports.js)):** Exercise library (`lib/exercises-pruned.json`), structured workout templates (BRO/PPL splits), active workout logger with PR/streak/points/badge celebration modal, SVG progress trend charts, 3-tab reports with 7x4 attendance heatmap and SheetJS `.xlsx` export.
- **WhatsApp Manual Reminders & Settings ([modules/reminders.js](modules/reminders.js), [modules/settings.js](modules/settings.js), [modules/profile.js](modules/profile.js)):** `wa.me` deep-link reminders + manual send log, gym profile/VIP/pause-limit settings, JSON backup/restore (local mode), 2-step gym deletion, emoji/gradient avatar builder, and 10 CSS color themes + dark/light mode ([styles/main.css](styles/main.css)).

---

## 3. Security Vulnerabilities (Critical & High Priority)

### Critical Firestore Security Rule Flaws (`firestore.rules`)
1. **Privilege Escalation on `users/{userId}` ([firestore.rules](firestore.rules#L57-L82)):**
   - `allow update: if signedIn() && (uid() == userId || owner());` allows any signed-in member or trainer to modify their own `users` doc and set `role: "owner"` or overwrite `gymId` to join/hijack another gym.
   - `owner()` ([firestore.rules](firestore.rules#L24-L28)) only checks `myRole() == "owner"`, NOT `resource.data.gymId == myGymId()`. Combined with `allow read` and `allow delete: if owner();` at line 81, any gym owner can read, alter, or delete user documents belonging to *other* gyms.
2. **Unauthorized Self-Mutation on `members/{docId}` ([firestore.rules](firestore.rules#L106-L114)):**
   - Member self-update only locks `status` and `uid == uid()`, allowing a member to tamper with `endDate`, `startDate`, `planId`, `points`, `currentStreak`, `unlockedBadges`, `personalRecords`, or `assignedTrainer` via direct Firestore calls.
   - Matching by `resource.data.email == request.auth.token.email` does not verify `email_verified` or ensure `resource.data.uid` is currently empty.
3. **Catch-All Rule Exposes Sensitive Gym Collections ([firestore.rules](firestore.rules#L348-L352)):**
   - `match /{collection}/{docId}` allows `read: if sameGym()` for *all* collections not explicitly matched — including `payments`, `reminders`, `membership_pauses`, and `trainer_attendance`. Any authenticated member can read all members' payment records, amounts, discounts, and notes directly from Firestore, bypassing client-side filtering in [lib/firebase-init.js](lib/firebase-init.js#L463-L468).
4. **Member PII & Health Data Exposure Across Same Gym:**
   - `members` ([firestore.rules](firestore.rules#L97)), `attendance` ([firestore.rules](firestore.rules#L121)), `workout_logs` ([firestore.rules](firestore.rules#L257)), `workout_schedules` ([firestore.rules](firestore.rules#L285)), and `progress_records` ([firestore.rules](firestore.rules#L313)) all permit `allow read: if sameGym()`, exposing every member's phone, email, DOB, address, emergency contact, body measurements, and attendance logs to every other member.
5. **Unrestricted Client-Side Check-ins & Gamification:**
   - `attendance` ([firestore.rules](firestore.rules#L122-L130)) lets members create check-in docs directly with client-supplied `date`/`time` without checking membership expiry (`endDate`) or active status.
   - `awardPointsAndBadges` ([modules/utils.js](modules/utils.js#L1013-L1109)) writes points, streaks, and badges from client JS, and can be bypassed via past-dated logs or log deletion/re-creation.
6. **Trainer & Workout Permission Inconsistencies:**
   - `trainers/{docId}` ([firestore.rules](firestore.rules#L146)) only allows `owner()` to update, causing `profile.js` trainer self-edits (`profile.js:405` and `lib/firebase-init.js:439`) to fail with `permission-denied`.
   - `workout_assignments` update ([firestore.rules](firestore.rules#L235)) allows any trainer in the gym to modify any other trainer's assignments without checking `trainerId` ownership.

### Client-Side Security & Hygiene Issues
7. **XSS / Unescaped HTML Interpolation:** Unescaped dynamic values appear in `modules/my-workout.js` (IDs, `exercisesStructured` fields, `localStorage` active workout fields), `modules/members.js` (IDs, dates, streak/points), `modules/leaderboard.js` (`member.gender`), `modules/reports.js` (SVG labels/values), `modules/utils.js` (`gifUrl`, `avatarUrl`, `pr.weight`, `ex.reps`), `modules/profile.js` (`role`, measurements), `modules/renewals.js` (`m.id`, `p.id`), and `modules/workouts.js` (`imageUrl`/`gifUrl`).
8. **Cross-Account `localStorage` Leak:** `gymflow.active_workout` ([modules/my-workout.js](modules/my-workout.js#L1282)) is not keyed by `uid`.
9. **External Script Without SRI:** `loadSheetJs()` ([modules/utils.js](modules/utils.js#L128-L146)) and `canvas-confetti` ([index.html](index.html#L29)) lack `integrity` attributes.
10. **Service Worker Asset List Drift:** [sw.js](sw.js#L2-L34) omits `modules/profile.js` and `modules/leaderboard.js` from the precache `ASSETS` array.
11. **`gym.config.js` Tracking:** While Firebase Web config keys (`apiKey`, `projectId`) are public identifiers, `.gitignore` does not ignore `gym.config.js` despite `README.md` stating it is gitignored; secret keys (Razorpay, WhatsApp, Gemini) must never be added to `gym.config.js` or any frontend file.

---

## 4. Bugs, Broken Routes, Schema Drift & Missing Features

### Observed Bugs & Broken Flows
1. **Gym Profile Settings Form Hidden on Mobile & Tablet (`<= 1279px`):** [modules/settings.js](modules/settings.js#L10) places `#settings-form` directly inside `.work-grid`, which [styles/main.css](styles/main.css#L2118-L2120) hides via `display: none !important`, with no `[data-scroll-to-form]` toggle button.
2. **Settings UI Shows Stale Values After Save:** [app.js](app.js#L394-L396) only fetches settings `if (!state.settings)`, so `refreshView()` after saving in [modules/settings.js](modules/settings.js#L176,L212) does not reload updated settings.
3. **Quick-Renew Link from Reminders Broken:** [modules/reminders.js](modules/reminders.js#L45-L47) sets `renewalsModule.activeView = "add"` and `prefilledMemberId`, then navigates to `#/renewals`, where `hashchange` in [app.js](app.js#L203-L204) immediately resets both properties to `"list"` / `null`.
4. **Pause/Resume Fails on Direct Navigation & Hidden `required` Fields:** [app.js](app.js#L316-L334) has no `members` key in `ROUTE_SCOPES`, leaving `membership_pauses` undefined when visiting `#/members` directly; `#pause-fields` has `required` attributes ([modules/members.js](modules/members.js#L291-L292)) that block Resume submission when hidden; `applyChange` detaches the form before `.reset()`.
5. **`deleteGym` Fails Mid-Way in Firebase Mode:** [lib/firebase-init.js](lib/firebase-init.js#L373-L399) deletes `users` at index 11 of `COLLECTIONS`, invalidating `owner()` (`exists(users/$(uid))`) for the remaining 5 collections, and attempts to delete `gym_settings`/`public_gyms`/`gym_codes` where rules specify `allow delete: if false`. Post-delete navigation targets nonexistent `#/auth` ([modules/settings.js](modules/settings.js#L276)).
6. **`progress_records` Missing `uid`:** Owner-created initial measurements ([modules/members.js](modules/members.js#L538-L550)) and member profile edits ([modules/profile.js](modules/profile.js#L371-L390)) omit `uid`, making those records invisible to members in Firebase mode ([lib/firebase-init.js](lib/firebase-init.js#L466)).
7. **Reports Heatmap & Date/Timezone Bugs:** [modules/reports.js](modules/reports.js#L137) crashes with `NaN` index if `record.time` is non-24h (`"7:45"`), Sunday weekly calculation jumps forward ([reports.js](modules/reports.js#L78)), month-stepping skips Feb/shorter months on days 29–31 ([reports.js](modules/reports.js#L97)), and Inactive Alerts reads `member.whatsapp` instead of `member.whatsappNumber`.
8. **UTC vs Local Date Mismatch:** `today()` ([modules/utils.js](modules/utils.js#L42)) uses UTC ISO date while `dateLabel()` and `time` inputs use local timezone.
9. **Workouts & Active Logger Issues:** Broken `[data-scroll-to-form]` in [modules/workouts.js](modules/workouts.js#L77); `document` click listener leak on every `bind()`; uncaught `JSON.parse` on `exercisesStructured`; dead timer code and missing `refreshView()` on finish workout in [modules/my-workout.js](modules/my-workout.js#L1014-L1015); custom `exercise_library` items excluded from search; trainer `trainer-members.js` dropdown empty if `workouts` wasn't visited first.
10. **Synthetic Payments & Misleading CTAs:** `getAugmentedPayments` ([modules/utils.js](modules/utils.js#L1641-L1679)) fabricates `"Paid"`/`"Expired"` payments for unpaid members with a `planId`; [modules/my-membership.js](modules/my-membership.js#L50,L76) links Upgrade/Select Plan buttons to `#/profile` with no action.
11. **Leaderboard Bugs:** `champion` ([modules/leaderboard.js](modules/leaderboard.js#L138)) shows wrong member on Streak/Check-in tabs; members without `progress_records` default to `0 kg` (`Under 65kg`).

### Missing GymFlow 2.0 Features
- **Single-Gym Enforcement & Hardening:** Current app is multi-tenant (`gymCode`, `public_gyms`); needs clean single-gym mode / hardening while preserving compatibility with existing data.
- **QR Code Attendance System:** Member rotating/revocable QR token generation, owner camera QR scanner (`html5-qrcode`), server-side validation, replay protection, duplicate prevention.
- **Razorpay Integration:** Order creation, Checkout modal, HMAC signature verification, idempotent webhook handler, online renewal/upgrade/pending payment flows.
- **Meta WhatsApp Cloud API Automation:** Backend template messaging, delivery status logs, opt-out enforcement, notification toggles, duplicate suppression, scheduled reminders (7d, 3d, expiry, welcome, payment, birthday).
- **AI Fitness Assistant:** Gemini-backed chat in member dashboard with context awareness, safety guardrails, rate/quota limits, chat history (`fitness_chats`).
- **Indian AI Diet Planner:** Deterministic BMR/TDEE/macro calculator, curated Indian nutrition database (`nutrition_foods`), weekly meal planner, water tracker, saved/editable `diet_plans`, allergy guards.
- **Cloudflare Worker Backend:** Serverless API gateway verifying Firebase ID tokens for all secret-dependent operations (`qr`, `payments`, `whatsapp`, `ai`, `diet`).
- **UI/UX SaaS Polish:** Cohesive Linear/Stripe/Raycast-inspired design system without visual clutter, fixing mobile layout gaps and duplicate inline styles.

---

## 5. Proposed File Changes

### Backend (New Cloudflare Worker Directory)
- `worker/wrangler.toml` — Cloudflare Worker config (KV/rate-limit bindings, cron triggers, compatibility date).
- `worker/src/index.js` — Router, CORS, Firebase ID token verification (via Google public JWKS / SecureToken), rate limiting.
- `worker/src/auth.js` — Firebase Auth JWT verification & Firestore REST helper (using Worker secrets / service account OAuth2).
- `worker/src/qr.js` — QR token minting, rotation/revocation, server-side check-in validation & replay protection.
- `worker/src/razorpay.js` — Order creation, checkout signature verification, idempotent webhook handler.
- `worker/src/whatsapp.js` — Meta WhatsApp Cloud API sender, template mapper, delivery log writer, scheduled reminder job.
- `worker/src/ai.js` — Gemini API proxy with member context assembly, safety prompt, and per-user daily quota enforcement.

### Frontend & Security Updates (Existing Repository)
- `firestore.rules` — Complete security overhaul (lock `role`/`gymId`, scope PII, enforce server-side payment/QR/attendance integrity, restrict catch-all).
- `gym.config.js.template` & `gym.config.js` — Add `workerUrl` (non-secret API base URL) and `singleGym` options.
- `index.html`, `sw.js`, `manifest.json` — Add QR/scanner library support (`qrcode`, `html5-qrcode`), SRI hashes where applicable, complete precache list, offline queue safety.
- `app.js` — Fix `ROUTE_SCOPES`, `renewalsModule` navigation reset, `refreshData` settings reload, register new routes (`qr-checkin` / `ai-coach` / `diet-planner`), offline sync queue for safe actions.
- `lib/firebase-init.js` — Enforce single-gym / scoped reads, fix `deleteGym` order, expose helper for Firebase ID token retrieval (`getIdToken()`).
- `lib/api-client.js` *(new)* — Frontend client calling Cloudflare Worker endpoints with Firebase ID token + graceful test/mock fallback when `workerUrl` is unconfigured.
- `lib/indian-foods.js` *(new)* — Verified Indian food nutrition dataset & deterministic calorie/macro calculation engine.
- `modules/utils.js` — Fix UTC/local date helpers, `escapeHtml` gaps, SVG gradient ID collisions, `getAugmentedPayments`, shared badge/chart helpers.
- `modules/attendance.js` — Integrate member QR pass + owner `html5-qrcode` camera scanner + verification feedback.
- `modules/payments.js`, `modules/my-payments.js`, `modules/my-membership.js`, `modules/renewals.js` — Integrate Razorpay Checkout flow (new, renewal, upgrade, pending/partial), server-verified receipts, fix queue/navigation bugs.
- `modules/reminders.js`, `modules/settings.js` — Add WhatsApp Cloud API notification toggles, delivery logs, test send, fix mobile `#settings-form` visibility and stale settings bug.
- `modules/ai-assistant.js` *(new)* — Member AI Fitness Assistant chat UI (`fitness_chats`).
- `modules/diet-planner.js` *(new)* — Indian Diet Planner UI, water tracker, weekly planner (`diet_plans`, `nutrition_foods`).
- `modules/members.js`, `modules/memberships.js`, `modules/trainers.js`, `modules/trainer-checkin.js`, `modules/trainer-members.js`, `modules/workouts.js`, `modules/my-workout.js`, `modules/progress.js`, `modules/leaderboard.js`, `modules/reports.js`, `modules/dashboard.js`, `modules/profile.js`, `modules/auth.js` — Security, bug fixes, schema alignment, and UI/UX polish.
- `styles/main.css` — Cohesive SaaS design system overhaul, responsive fixes, QR/Chat/Diet UI styles.
- `tests/` & `scripts/` — Security rules test suite, unit tests (diet math, QR validation, payment idempotency), and Playwright E2E regression tests.
- Docs: `ARCHITECTURE_AUDIT.md`, `IMPLEMENTATION_ROADMAP.md`, `DEPLOYMENT_GUIDE.md`, `ENVIRONMENT_VARIABLES.md`.

---

## 6. Free vs Paid Service Requirements

| Service | Tier | Limits / Quotas | Cost & Verification Notes |
|---|---|---|---|
| **Firebase Auth & Firestore** | Spark (Free) | 50k MAU; 1 GiB storage; 50k reads, 20k writes, 20k deletes/day | Sufficient for 1 independent gym (~100–500 members) with scoped queries. Blaze (pay-as-you-go) only needed if exceeding daily quotas. |
| **GitHub Pages** | Free | 1 GB site size, 100 GB bandwidth/mo | Zero cost for static ES Module hosting. |
| **Cloudflare Workers** | Free | 100,000 requests/day, 10ms CPU/request, 5 Cron Triggers | Handles QR verification, Razorpay webhooks, WhatsApp & Gemini proxies at zero cost for a single gym. |
| **Google Gemini API** | Free / Paid | Free tier on Flash models (RPM/RPD capped, e.g., `gemini-2.5-flash`) | Free tier works for moderate member chat usage; prompts may be used per Google AI Studio free-tier terms unless upgraded to paid tier. |
| **Razorpay** | Test Free / Live Paid | Test mode: ₹0; Live mode: ~2% standard fee/transaction (India) | Requires Indian business KYC/bank verification for Live keys. Mock/test mode works immediately. |
| **Meta WhatsApp Cloud API** | Free + Paid | Service replies free within allowance; business-initiated utility/marketing templates billed per message/conversation by Meta | Requires Meta Business Portfolio + approved message templates + dedicated phone number. Falls back gracefully to existing `wa.me` links if unconfigured. |
| **JS Libraries** (`qrcode`, `html5-qrcode`, `SheetJS`) | Free (Open Source) | N/A | Loaded cleanly via version-pinned bundles/CDN with SRI or local vendor files. |

---

## 7. Remaining Gaps / Verification Baseline

- Baseline unit/smoke scripts currently pass (`node scripts/smoke-test.mjs`, `node scripts/test-phone-auth.mjs`, `node scripts/test-gamification.mjs`), while Playwright E2E tests (`tests/*.spec.js`) cannot run locally yet until Playwright is installed (`playwright not found` in environment).
- Firestore rules have no automated emulator test suite yet (`firebase` CLI not installed in current shell); Phase 0 will add a security test suite and verify rules before proceeding.
