# GymFlow 2.0 — Environment Variables & Secrets Reference

> **SECURITY RULE:** Never commit actual secret keys, private keys, webhook secrets, or access tokens to Git or place them in frontend files (`gym.config.js`, `app.js`, `modules/*`). Store all secrets exclusively in **Cloudflare Worker Secrets** via `wrangler secret put`.

---

## 1. Frontend Public Configuration (`gym.config.js`)

These values are public client identifiers (safe in browser JS):

| Key | Required | Description |
|---|---|---|
| `appName` | Yes | Display name of the gym (e.g., `"Grip Gym"`) |
| `colorTheme` | No | One of the 10 built-in CSS themes (default `"neon-lime"`) |
| `workerUrl` | No | Deployed Cloudflare Worker base URL (e.g. `"https://gymflow-api.example.workers.dev"`). Leave `""` for local/mock mode. |
| `forceLocal` | No | Set `true` to force `localStorage` demo mode |
| `firebase.apiKey` | Yes (Live) | Firebase Web App API Key |
| `firebase.authDomain` | Yes (Live) | Firebase Auth domain (`<project>.firebaseapp.com`) |
| `firebase.projectId` | Yes (Live) | Firebase Project ID |
| `firebase.storageBucket` | No | Firebase Storage bucket |
| `firebase.messagingSenderId` | No | Firebase Messaging sender ID |
| `firebase.appId` | Yes (Live) | Firebase Web App ID |

---

## 2. Cloudflare Worker Secrets (`worker/`)

Configure every secret from inside `worker/` using:
```bash
wrangler secret put <VARIABLE_NAME>
```

### Core Firebase & CORS
| Variable Name | Required | Description |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Yes | Firebase project ID used for ID token `aud`/`iss` verification and Firestore REST URLs |
| `FIREBASE_CLIENT_EMAIL` | Yes | Firebase Service Account `client_email` |
| `FIREBASE_PRIVATE_KEY` | Yes | Firebase Service Account `private_key` (PEM string) |
| `ALLOWED_ORIGIN` | Recommended | Comma-separated allowed frontend origins (e.g., `https://<user>.github.io,http://127.0.0.1:4173`) |

### Razorpay Payments (Phase 2)
| Variable Name | Required | Description |
|---|---|---|
| `RAZORPAY_KEY_ID` | Optional (Test/Live) | `rzp_test_...` or `rzp_live_...` (if unset, Worker runs in simulated mock order mode) |
| `RAZORPAY_KEY_SECRET` | Optional (Test/Live) | Razorpay Key Secret used for Order API auth and HMAC-SHA256 signature verification |
| `RAZORPAY_WEBHOOK_SECRET` | Required for Webhooks | Webhook secret configured in Razorpay Dashboard for `X-Razorpay-Signature` verification |

### Meta WhatsApp Cloud API (Phase 3)
| Variable Name | Required | Description |
|---|---|---|
| `WHATSAPP_PHONE_NUMBER_ID` | Optional | Meta WhatsApp Cloud API Phone Number ID (if unset, logs `mock_sent`) |
| `WHATSAPP_ACCESS_TOKEN` | Optional | Meta System User permanent access token with `whatsapp_business_messaging` permission |
| `WHATSAPP_VERIFY_TOKEN` | Optional | Custom string used during Meta webhook verification (`GET /api/whatsapp/webhook`) |
| `WHATSAPP_APP_SECRET` | Recommended | Meta App Secret for verifying `X-Hub-Signature-256` webhook payloads |
| `WHATSAPP_TEMPLATE_LANG` | No | Template language code (defaults to `en`) |

### Gemini AI Fitness & Diet Assistant (Phases 4–5)
| Variable Name | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Optional | Google AI Studio / Gemini API key (if unset, deterministic fallback coach replies are used) |
| `GEMINI_MODEL` | No | Gemini model name (defaults to `gemini-2.5-flash`) |
| `AI_DAILY_LIMIT` | No | Daily per-user AI message quota (defaults to `20`) |
