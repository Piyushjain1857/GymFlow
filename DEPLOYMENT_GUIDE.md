# GymFlow 2.0 — Deployment & Operations Guide

This guide covers deploying **GymFlow 2.0** (Frontend on GitHub Pages + Firebase Auth/Firestore + Cloudflare Worker Backend) with zero-cost / free-tier defaults and optional paid production integrations.

---

## 1. Architecture Overview

| Layer | Host | Purpose |
|---|---|---|
| **Static Frontend (PWA)** | GitHub Pages | Vanilla JS ES Modules (`index.html`, `app.js`, `modules/*`, `styles/main.css`, `sw.js`) |
| **Database & Auth** | Firebase (Spark Free Tier) | Email/Password + Phone Auth, Cloud Firestore, IndexedDB offline cache |
| **Serverless API** | Cloudflare Workers (Free Tier) | Firebase ID token verification, QR check-ins, Razorpay orders/webhooks, Meta WhatsApp Cloud API, Gemini AI proxy |

---

## 2. Step-by-Step Deployment

### A. Firebase Setup & Security Rules
1. Create a Firebase project in [Firebase Console](https://console.firebase.google.com/).
2. Enable **Authentication → Sign-in method → Email/Password**.
3. Enable **Cloud Firestore** in production mode.
4. Create a Web App in Project Settings and copy the public config into `gym.config.js` (starting from `gym.config.js.template`).
5. Deploy hardened security rules from the repo root:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use <YOUR_FIREBASE_PROJECT_ID>
   firebase deploy --only firestore:rules
   ```
6. Create a **Service Account** in Firebase Console → Project Settings → Service Accounts → Generate New Private Key (used ONLY in Cloudflare Worker secrets, never in frontend code).

### B. Cloudflare Worker Setup (`worker/`)
1. Install Wrangler CLI and authenticate:
   ```bash
   npm install -g wrangler
   wrangler login
   ```
2. (Optional, recommended for distributed rate limiting) Create a KV namespace and add its ID to `worker/wrangler.toml`:
   ```bash
   wrangler kv namespace create GYMFLOW_KV
   ```
3. Configure required Worker secrets (see `ENVIRONMENT_VARIABLES.md` for all variable names):
   ```bash
   cd worker
   wrangler secret put FIREBASE_PROJECT_ID
   wrangler secret put FIREBASE_CLIENT_EMAIL
   wrangler secret put FIREBASE_PRIVATE_KEY
   ```
4. Deploy the Worker:
   ```bash
   wrangler deploy
   ```
5. Copy the printed Worker URL (e.g. `https://gymflow-api.<subdomain>.workers.dev`) into `gym.config.js`:
   ```js
   workerUrl: "https://gymflow-api.<subdomain>.workers.dev"
   ```
6. Set `ALLOWED_ORIGIN` secret to your GitHub Pages origin (e.g. `https://<username>.github.io`).

### C. GitHub Pages Deployment
1. Push your repository to GitHub with `gym.config.js` containing ONLY public Firebase Web keys and `workerUrl` (never secrets).
2. Go to **Repository → Settings → Pages**.
3. Set Source to **Deploy from a branch**, Branch: `main`, Folder: `/ (root)`.
4. Open the published HTTPS URL (HTTPS is required for Service Worker caching and mobile camera QR scanning).

---

## 3. Switching Razorpay from Test Mode to Live Mode

1. **Develop & Test in Test Mode:**
   - Generate Test API Keys in Razorpay Dashboard (Test Mode).
   - Set `RAZORPAY_KEY_ID` (`rzp_test_...`), `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` via `wrangler secret put`.
   - Note: While `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` are unset, GymFlow automatically uses a simulated Test Checkout modal so end-to-end flows can be tested without keys.
2. **Complete Business KYC:** Submit business/bank documents in Razorpay Dashboard to activate Live Mode.
3. **Switch Secrets to Live:**
   ```bash
   cd worker
   wrangler secret put RAZORPAY_KEY_ID        # rzp_live_...
   wrangler secret put RAZORPAY_KEY_SECRET    # live secret
   wrangler secret put RAZORPAY_WEBHOOK_SECRET
   ```
4. **Configure Live Webhook:**
   - In Razorpay Dashboard → **Settings → Webhooks → Add New Webhook**:
   - URL: `https://<your-worker-url>/api/payments/webhook`
   - Events: `payment.captured`, `payment.failed`, `refund.created`
   - Secret: identical to `RAZORPAY_WEBHOOK_SECRET`.
5. **Verify:** Run a small ₹1 live test transaction and confirm `payment_orders` → `paid`, `payments` receipt creation, and idempotent webhook handling.

---

## 4. Meta WhatsApp Cloud API Setup

1. Create a Meta App in [Meta for Developers](https://developers.facebook.com/) and add the **WhatsApp** product.
2. Connect a Meta Business Portfolio and verify a dedicated business phone number.
3. Create & submit approved message templates matching `TEMPLATE_MAP` in `worker/src/whatsapp.js` (`gymflow_welcome`, `gymflow_expiry_reminder`, `gymflow_expiry_7d`, `gymflow_expiry_3d`, `gymflow_expired`, `gymflow_payment_success`, `gymflow_payment_pending`, `gymflow_renewal_confirm`, `gymflow_birthday`).
4. Set Worker secrets:
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_ACCESS_TOKEN` (System User permanent token)
   - `WHATSAPP_VERIFY_TOKEN`
   - `WHATSAPP_APP_SECRET`
5. Configure Meta Webhook URL: `https://<your-worker-url>/api/whatsapp/webhook` (subscribe to `messages` status updates).
6. **Fallback:** If Meta credentials are not configured, GymFlow records simulated `mock_sent` logs and keeps manual `wa.me` links available in Reminders and Receipts.

---

## 5. Gemini AI Setup

1. Create an API key in [Google AI Studio](https://aistudio.google.com/).
2. Set `GEMINI_API_KEY` via `wrangler secret put GEMINI_API_KEY` (never place it in `gym.config.js`).
3. Optionally set `AI_DAILY_LIMIT` (default `20` requests/user/day) and `GEMINI_MODEL` (default `gemini-2.5-flash`).

---

## 6. Cost Breakdown & Known Limitations

| Component | Free Tier | Paid / Production Notes |
|---|---|---|
| GitHub Pages | Free | Static files only |
| Firebase Spark | 50k MAU, 50k reads / 20k writes / day | Upgrade to Blaze if exceeding daily quota |
| Cloudflare Workers | 100k req/day, 5 Cron Triggers | Paid plan ($5/mo) only if exceeding 100k req/day |
| Gemini API | Flash free tier (RPM/RPD limits) | Paid tier removes free-tier rate limits & prompt retention |
| Razorpay | Free in Test Mode | ~2% standard fee per live INR transaction |
| Meta WhatsApp Cloud API | Free service window replies | Business-initiated template messages billed per message by Meta |

### Known Limitations
- **QR Replay Window:** Issued QR tokens expire in 5 minutes and are single-use on check-in; however, a live screenshot forwarded remotely within that 5-minute window before scanning can still represent the member unless the desk attendant checks the displayed member name/status.
- **Offline Operations:** Workout logs, schedules, diet plans, and progress records queue safely offline and sync on reconnect; online-only actions (Razorpay payments, QR verification, WhatsApp Cloud API, Gemini AI) are explicitly blocked offline.
- **Firestore Rules Emulator:** Automated `firestore.rules` runtime tests require `firebase-tools` emulator in CI/local environments; static rule invariant checks run in Node without emulator.
