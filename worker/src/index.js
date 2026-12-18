import { createFirestoreClient, verifyFirebaseIdToken } from "./auth.js";
import { enforceRateLimit } from "./rate-limit.js";
import { handleQrCheckin, handleQrIssue, handleQrRevoke } from "./qr.js";
import { handleCreateOrder, handleRazorpayWebhook, handleVerifyPayment } from "./razorpay.js";
import { dispatchWhatsAppNotification, handleWhatsAppWebhook, runGymReminderSchedule } from "./whatsapp.js";
import { handleAiChat, handleDietSuggest } from "./ai.js";

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "*";
  const allowed = env.ALLOWED_ORIGIN ? env.ALLOWED_ORIGIN.split(",").map((s) => s.trim()) : ["*"];
  const allowOrigin = allowed.includes("*") || allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Razorpay-Signature",
    "Vary": "Origin"
  };
}

function jsonResponse(data, status, request, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(request, env)
    }
  });
}

async function authenticateRequest(request, env, fs) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) throw Object.assign(new Error("Missing Bearer token."), { status: 401 });

  const claims = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID);
  const userDoc = await fs.getDoc("users", claims.uid);
  if (!userDoc) throw Object.assign(new Error("User profile not found."), { status: 403 });
  return { claims, userDoc };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && path === "/health") {
      return jsonResponse({ ok: true, service: "gymflow-api", timestamp: new Date().toISOString() }, 200, request, env);
    }

    // Meta WhatsApp Webhook Verification Challenge
    if (request.method === "GET" && path === "/api/whatsapp/webhook") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge") || "";
      if (mode === "subscribe" && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response("Forbidden", { status: 403 });
    }

    try {
      const fs = createFirestoreClient(env);

      // Public webhook endpoints verified via provider HMAC signatures
      if (request.method === "POST" && path === "/api/payments/webhook") {
        const rawBody = await request.text();
        const sig = request.headers.get("X-Razorpay-Signature") || "";
        const result = await handleRazorpayWebhook({ fs, env, rawBody, signature: sig });
        return jsonResponse(result.body, result.status, request, env);
      }

      if (request.method === "POST" && path === "/api/whatsapp/webhook") {
        const rawBody = await request.text();
        const sig = request.headers.get("X-Hub-Signature-256") || "";
        const result = await handleWhatsAppWebhook({ fs, env, rawBody, signatureHeader: sig });
        return jsonResponse(result.body, result.status, request, env);
      }

      const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};

      // Authenticated routes
      const { userDoc } = await authenticateRequest(request, env, fs);
      const rl = await enforceRateLimit(env, `${userDoc.uid}:${path}`, { limit: 40, windowSeconds: 60 });
      if (!rl.allowed) {
        return jsonResponse({ error: "Too many requests. Please slow down.", resetIn: rl.resetIn }, 429, request, env);
      }

      if (request.method === "POST" && path === "/api/qr/issue") {
        const result = await handleQrIssue({ fs, userDoc });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/qr/revoke") {
        const result = await handleQrRevoke({ fs, userDoc });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/qr/checkin") {
        const result = await handleQrCheckin({ fs, userDoc, body });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/payments/create-order") {
        const result = await handleCreateOrder({ fs, env, userDoc, body });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/payments/verify") {
        const result = await handleVerifyPayment({ fs, env, userDoc, body });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/whatsapp/send") {
        if (userDoc.role !== "owner") {
          return jsonResponse({ error: "Only gym owners can trigger WhatsApp notifications." }, 403, request, env);
        }
        const settings = await fs.getDoc("gym_settings", userDoc.gymId);
        const member = await fs.getDoc("members", body?.memberId || "");
        const result = await dispatchWhatsAppNotification({
          fs,
          env,
          gymId: userDoc.gymId,
          settings,
          member,
          type: body?.type || "expiry_reminder",
          dedupKey: body?.dedupKey || "",
          extra: body?.extra || {}
        });
        return jsonResponse(result, result.ok || result.skipped || result.duplicate ? 200 : 400, request, env);
      }
      if (request.method === "POST" && path === "/api/whatsapp/run-scheduler") {
        if (userDoc.role !== "owner") {
          return jsonResponse({ error: "Only gym owners can run the notification scheduler." }, 403, request, env);
        }
        const todayStr = String(body?.date || "").match(/^\d{4}-\d{2}-\d{2}$/)
          ? body.date
          : new Date().toISOString().slice(0, 10);
        const summary = await runGymReminderSchedule({ fs, env, gymId: userDoc.gymId, todayStr });
        return jsonResponse(summary, 200, request, env);
      }
      if (request.method === "POST" && path === "/api/ai/chat") {
        const result = await handleAiChat({ fs, env, userDoc, body });
        return jsonResponse(result.body, result.status, request, env);
      }
      if (request.method === "POST" && path === "/api/ai/diet-suggest") {
        const result = await handleDietSuggest({ fs, env, userDoc, body });
        return jsonResponse(result.body, result.status, request, env);
      }

      return jsonResponse({ error: "Route not found." }, 404, request, env);
    } catch (error) {
      const status = Number(error?.status) || 500;
      const message = status >= 500 ? "Internal server error." : (error?.message || "Request failed.");
      console.error("Worker error:", path, status, error?.message);
      return jsonResponse({ error: message }, status, request, env);
    }
  },

  async scheduled(event, env) {
    try {
      const fs = createFirestoreClient(env);
      const todayStr = new Date().toISOString().slice(0, 10);
      const gyms = await fs.query("gym_settings", [], 20);
      for (const gym of gyms) {
        await runGymReminderSchedule({ fs, env, gymId: gym.gymId || gym.id, todayStr });
      }
    } catch (err) {
      console.error("Scheduled reminder cron error:", err?.message);
    }
  }
};
