import {
  QR_TTL_SECONDS,
  generateRandomToken,
  parseQrPayload,
  sha256Hex,
  validateMembershipForCheckin,
  validateQrTokenState
} from "../worker/src/qr.js";
import {
  computeNextMembershipDates,
  computeOrderAmount,
  hmacSha256Hex
} from "../worker/src/razorpay.js";
import {
  dispatchWhatsAppNotification,
  runGymReminderSchedule
} from "../worker/src/whatsapp.js";
import {
  DEFAULT_AI_DAILY_LIMIT,
  checkSafetyInput,
  generateContextualFallbackReply
} from "../worker/src/ai.js";
import { collections, escapeHtml, loadRazorpayCheckout, today } from "../modules/utils.js";

const MOCK_QR_KEY = "gymflow.mock.qr_tokens";
const MOCK_ORDERS_KEY = "gymflow.mock.payment_orders";

export function getWorkerUrl() {
  const url = typeof window !== "undefined" ? window.GYM_CONFIG?.workerUrl : "";
  return String(url || "").trim().replace(/\/+$/, "");
}

export function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

async function callWorker(context, path, body = {}, method = "POST") {
  const baseUrl = getWorkerUrl();
  if (!baseUrl) return null; // caller handles mock fallback

  if (!isOnline()) {
    throw new Error("You are offline. Reconnect to complete this action.");
  }

  const token = await context?.services?.auth?.getIdToken?.();
  if (!token) {
    throw new Error("Authentication required. Please sign in again.");
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: method === "POST" ? JSON.stringify(body) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return { mode: "worker", ...data };
}

function readMockQrTokens() {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(MOCK_QR_KEY) || "[]");
  } catch {
    return [];
  }
}

function writeMockQrTokens(list) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(MOCK_QR_KEY, JSON.stringify(list.slice(-50)));
}

export async function issueQrPass(context) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/qr/issue", {});
  }

  const me = context.myMember;
  if (!me) throw new Error("No member profile linked to this account.");

  const check = validateMembershipForCheckin(me, today());
  if (!check.ok) throw new Error(check.error);

  const gymId = me.gymId || context.profile?.gymId || "local-gym";
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + QR_TTL_SECONDS * 1000).toISOString();
  const rawToken = generateRandomToken();
  const tokenHash = await sha256Hex(rawToken);

  const tokens = readMockQrTokens().map((t) =>
    t.memberId === me.id && !t.revoked ? { ...t, revoked: true, revokedAt: nowIso } : t
  );
  tokens.push({
    id: tokenHash,
    tokenHash,
    gymId,
    memberId: me.id,
    uid: context.profile?.uid || me.uid || "",
    revoked: false,
    issuedAt: nowIso,
    expiresAt
  });
  writeMockQrTokens(tokens);

  return {
    mode: "mock",
    qrPayload: `GFQR1:${gymId}:${rawToken}`,
    token: rawToken,
    memberId: me.id,
    issuedAt: nowIso,
    expiresAt,
    ttlSeconds: QR_TTL_SECONDS
  };
}

export async function revokeQrPass(context) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/qr/revoke", {});
  }

  const me = context.myMember;
  if (!me) throw new Error("Member profile not found.");

  const nowIso = new Date().toISOString();
  let revokedCount = 0;
  const tokens = readMockQrTokens().map((t) => {
    if (t.memberId === me.id && !t.revoked) {
      revokedCount += 1;
      return { ...t, revoked: true, revokedAt: nowIso };
    }
    return t;
  });
  writeMockQrTokens(tokens);
  return { mode: "mock", ok: true, revokedCount };
}

export async function verifyAndRecordQrCheckin(context, qrPayload) {
  const now = new Date();
  const todayStr = today();
  const timeStr = now.toTimeString().slice(0, 5);

  if (getWorkerUrl()) {
    return callWorker(context, "/api/qr/checkin", {
      qrPayload,
      clientDate: todayStr,
      clientTime: timeStr
    });
  }

  if (context.services?.mode === "firebase" && !isOnline()) {
    throw new Error("Offline: QR check-ins cannot be verified without internet access.");
  }

  const role = context.profile?.role;
  if (role !== "owner" && role !== "trainer") {
    throw new Error("Only gym owners or trainers can verify QR check-ins.");
  }

  const parsed = parseQrPayload(qrPayload);
  if (!parsed) throw new Error("Invalid QR code format.");

  const gymId = context.profile?.gymId || context.settings?.gymId || "local-gym";
  if (parsed.gymId && parsed.gymId !== gymId) {
    throw new Error("QR code belongs to another gym.");
  }

  const tokenHash = await sha256Hex(parsed.token);
  const tokens = readMockQrTokens();
  const tokenDoc = tokens.find((t) => t.tokenHash === tokenHash);
  const tokenCheck = validateQrTokenState(tokenDoc, gymId);
  if (!tokenCheck.ok) throw new Error(tokenCheck.error);

  const member = (context.data.members || []).find((m) => m.id === tokenDoc.memberId);
  const memberCheck = validateMembershipForCheckin(member, todayStr);
  if (!memberCheck.ok) {
    const err = new Error(memberCheck.error);
    err.payload = {
      memberName: member?.fullName || "Member",
      membershipStatus: member?.status || "Expired",
      endDate: member?.endDate || ""
    };
    throw err;
  }

  const existingToday = (context.data.attendance || []).some(
    (a) => a.memberId === member.id && a.date === todayStr
  );
  if (existingToday) {
    const err = new Error(`${member.fullName} has already checked in today (${todayStr}).`);
    err.payload = {
      duplicate: true,
      memberName: member.fullName,
      membershipStatus: memberCheck.status,
      endDate: member.endDate || ""
    };
    throw err;
  }

  const saved = await context.services.data.save(collections.attendance, {
    memberId: member.id,
    uid: member.uid || "",
    date: todayStr,
    time: timeStr,
    trainerId: member.assignedTrainer || "",
    method: "qr",
    verifiedBy: context.profile?.uid || ""
  });

  const nowIso = now.toISOString();
  writeMockQrTokens(
    tokens.map((t) => (t.id === tokenDoc.id ? { ...t, revoked: true, lastUsedAt: nowIso } : t))
  );

  return {
    mode: "mock",
    ok: true,
    memberId: member.id,
    memberName: member.fullName,
    membershipStatus: memberCheck.status,
    endDate: member.endDate || "",
    attendance: saved
  };
}

// ── Razorpay Payments (Worker + Mock Test Mode Fallback) ────────────────────

function readMockOrders() {
  if (typeof localStorage === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(MOCK_ORDERS_KEY) || "[]");
  } catch {
    return [];
  }
}

function writeMockOrders(list) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(MOCK_ORDERS_KEY, JSON.stringify(list.slice(-50)));
}

export async function createPaymentOrder(context, { memberId, planId, paymentType = "renewal", amount }) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/payments/create-order", { memberId, planId, paymentType, amount });
  }

  if (context.services?.mode === "firebase" && !isOnline()) {
    throw new Error("Offline: Online payments require an active internet connection.");
  }

  const member = (context.data.members || []).find((m) => m.id === memberId) || context.myMember;
  if (!member) throw new Error("Member profile not found.");

  const plan = (context.data.membership_plans || []).find((p) => p.id === (planId || member.planId));
  const amountInr = computeOrderAmount({ plan, paymentType, customAmount: amount });
  const orderId = `order_mock_${generateRandomToken().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  const orderDoc = {
    id: orderId,
    orderId,
    gymId: member.gymId || context.profile?.gymId || "local-gym",
    memberId: member.id,
    uid: member.uid || context.profile?.uid || "",
    planId: plan?.id || "",
    paymentType,
    amount: amountInr,
    amountPaise: Math.round(amountInr * 100),
    currency: "INR",
    mode: "mock",
    status: "created",
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const orders = readMockOrders();
  orders.push(orderDoc);
  writeMockOrders(orders);

  return {
    mode: "mock",
    orderId,
    amount: amountInr,
    amountPaise: orderDoc.amountPaise,
    currency: "INR",
    keyId: "",
    testMode: true,
    memberName: member.fullName || "",
    memberEmail: member.email || "",
    memberPhone: member.mobile || "",
    planName: plan?.planName || "Membership"
  };
}

export async function verifyPaymentSignature(context, { orderId, paymentId, signature, method = "UPI" }) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/payments/verify", { orderId, paymentId, signature, method });
  }

  const orders = readMockOrders();
  const order = orders.find((o) => o.id === orderId);
  if (!order) throw new Error("Payment order not found.");

  if (order.status === "paid") {
    return {
      mode: "mock",
      ok: true,
      idempotent: true,
      payment: (context.data.payments || []).find((p) => p.id === order.paymentId) || null,
      member: (context.data.members || []).find((m) => m.id === order.memberId) || null
    };
  }

  const expected = await hmacSha256Hex("gymflow-mock-secret", `${orderId}|${paymentId}`);
  if (expected !== signature) {
    throw new Error("Invalid payment signature. Membership was not activated.");
  }

  const member = (context.data.members || []).find((m) => m.id === order.memberId);
  const plan = (context.data.membership_plans || []).find((p) => p.id === order.planId);
  const todayStr = today();

  let savedPayment = null;
  let savedMember = member;

  if (context.services?.mode === "local" || context.profile?.role === "owner") {
    savedPayment = await context.services.data.save(collections.payments, {
      id: paymentId,
      uid: member?.uid || order.uid || "",
      memberId: order.memberId,
      planId: order.planId,
      orderId: order.id,
      razorpayPaymentId: paymentId,
      paymentType: order.paymentType,
      amount: order.amount,
      originalPrice: Number(plan?.price || order.amount),
      date: todayStr,
      method,
      collectedBy: "Razorpay Test",
      status: order.paymentType === "partial_payment" ? "Partial" : "Paid",
      receiptNumber: `RCPT-${paymentId.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase()}`,
      notes: `Verified test payment (${order.paymentType})`
    });

    if (order.paymentType !== "partial_payment" && member) {
      const nextDates = computeNextMembershipDates(member, plan, order.paymentType, todayStr);
      savedMember = await context.services.data.save(collections.members, {
        ...member,
        ...nextDates,
        paymentStatus: "Paid",
        paymentMethod: method
      });
    }
  } else {
    throw new Error("Live Firebase member payments require deploying the Cloudflare Worker (workerUrl).");
  }

  writeMockOrders(orders.map((o) => (o.id === orderId ? { ...o, status: "paid", paymentId } : o)));
  return { mode: "mock", ok: true, idempotent: false, payment: savedPayment, member: savedMember };
}

// ── WhatsApp Cloud API (Worker + Mock Fallback) ─────────────────────────────

function makeContextFsAdapter(context) {
  return {
    async getDoc(col, id) {
      if (col === "gym_settings") return context.settings || null;
      return (context.data?.[col] || []).find((d) => d.id === id) || null;
    },
    async setDoc(col, id, obj) {
      const saved = await context.services.data.save(col, { ...obj, id });
      context.applyChange?.(col, saved);
      return saved;
    },
    async query(col, filters = []) {
      const list = context.data?.[col] || [];
      return list.filter((item) => filters.every((f) => item[f.field] === f.value));
    }
  };
}

export async function sendWhatsAppNotification(context, { memberId, type = "expiry_reminder", dedupKey = "", extra = {} }) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/whatsapp/send", { memberId, type, dedupKey, extra });
  }
  if (context.services?.mode === "firebase" && !isOnline()) {
    throw new Error("Offline: WhatsApp notifications cannot be sent without internet.");
  }
  const gymId = context.profile?.gymId || context.settings?.gymId || "local-gym";
  const member = (context.data.members || []).find((m) => m.id === memberId);
  const fs = makeContextFsAdapter(context);
  return dispatchWhatsAppNotification({
    fs,
    env: {},
    gymId,
    settings: context.settings,
    member,
    type,
    dedupKey,
    extra
  });
}

export async function runWhatsAppScheduler(context) {
  const todayStr = today();
  if (getWorkerUrl()) {
    return callWorker(context, "/api/whatsapp/run-scheduler", { date: todayStr });
  }
  const gymId = context.profile?.gymId || context.settings?.gymId || "local-gym";
  const fs = makeContextFsAdapter(context);
  return runGymReminderSchedule({ fs, env: {}, gymId, todayStr });
}

// ── AI Fitness Assistant (Worker + Safe Mock Fallback) ──────────────────────

const MOCK_AI_USAGE_KEY = "gymflow.mock.ai_usage";

export async function askAiFitnessAssistant(context, { message, memberContext = {}, history = [] }) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/ai/chat", { message, memberContext, history });
  }
  if (context.services?.mode === "firebase" && !isOnline()) {
    throw new Error("Offline: Live AI Coach requires an active internet connection.");
  }

  const safety = checkSafetyInput(message);
  if (!safety.safe) throw new Error(safety.reason);

  const uid = context.profile?.uid || "guest-user";
  const todayStr = today();
  let usage = {};
  if (typeof localStorage !== "undefined") {
    try { usage = JSON.parse(localStorage.getItem(MOCK_AI_USAGE_KEY) || "{}"); } catch {}
  }
  const key = `${uid}_${todayStr}`;
  const used = Number(usage[key] || 0);
  if (used >= DEFAULT_AI_DAILY_LIMIT) {
    throw new Error(`Daily AI Coach limit reached (${DEFAULT_AI_DAILY_LIMIT}/${DEFAULT_AI_DAILY_LIMIT}). Resets tomorrow.`);
  }

  const reply = safety.interceptReply || generateContextualFallbackReply(message, memberContext);
  const provider = safety.interceptReply ? "safety_guard" : "mock";
  const nextCount = used + 1;
  usage[key] = nextCount;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(MOCK_AI_USAGE_KEY, JSON.stringify(usage));
  }

  return {
    mode: "mock",
    ok: true,
    reply,
    provider,
    quotaRemaining: Math.max(0, DEFAULT_AI_DAILY_LIMIT - nextCount),
    dailyLimit: DEFAULT_AI_DAILY_LIMIT
  };
}

export async function askAiDietSuggestions(context, { targets, dietType, allergies = [], goal }) {
  if (getWorkerUrl()) {
    return callWorker(context, "/api/ai/diet-suggest", { targets, dietType, allergies, goal });
  }
  const allergyText = allergies.length ? ` strictly avoiding ${allergies.join(", ")}` : "";
  return {
    mode: "mock",
    ok: true,
    provider: "mock",
    suggestion: [
      `• Meal Timing (${String(dietType).toUpperCase()}, ${String(goal).replace("_", " ")}): Distribute your ${targets.protein}g protein across 3–4 meals${allergyText}.`,
      "• Indian Swaps: Pair Dal + Rice/Roti for complete amino acids, or swap Paneer ↔ Soya Chunks / Boiled Eggs depending on dietary preference.",
      "• Hydration & Disclaimer: Sip water steadily around workouts. Consult a registered dietitian for diabetes, PCOS, or clinical needs."
    ].join("\n")
  };
}

export function openMockRazorpayModal(order) {
  return new Promise((resolve, reject) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" style="max-width:420px; width:100%;">
        <div class="panel-heading" style="border-bottom:1px solid var(--line); padding-bottom:10px; margin-bottom:12px;">
          <h2 style="margin:0; font-size:1.15rem;">Razorpay Test Checkout</h2>
          <span class="badge">Test Mode</span>
        </div>
        <p style="margin:0 0 10px 0; font-size:0.9rem; color:var(--text-muted);">
          Order <code>${escapeHtml(order.orderId)}</code> · <strong>${escapeHtml(order.planName || "Gym Plan")}</strong>
        </p>
        <div style="padding:14px; border-radius:var(--r-md); background:var(--surface-strong); margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:0.85rem; color:var(--text-muted);">Amount Payable</span>
          <strong style="font-size:1.35rem;">₹${Number(order.amount).toLocaleString("en-IN")}</strong>
        </div>
        <label style="display:block; margin-bottom:14px; font-size:0.85rem;">
          Simulated Method
          <select id="mock-rzp-method" style="width:100%; margin-top:4px;">
            <option value="UPI">UPI (GPay / PhonePe)</option>
            <option value="Card">Debit / Credit Card</option>
            <option value="Netbanking">Netbanking</option>
          </select>
        </label>
        <div class="button-row" style="justify-content:flex-end;">
          <button type="button" class="ghost-button" data-mock-fail style="color:var(--danger);">Simulate Failure</button>
          <button type="button" class="ghost-button" data-mock-cancel>Cancel</button>
          <button type="button" class="primary-button" data-mock-pay>Pay ₹${Number(order.amount).toLocaleString("en-IN")}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const close = () => overlay.remove();
    overlay.querySelector("[data-mock-cancel]")?.addEventListener("click", () => {
      close();
      reject(new Error("Payment cancelled."));
    });
    overlay.querySelector("[data-mock-fail]")?.addEventListener("click", () => {
      close();
      reject(new Error("Payment failed at gateway (simulated). Membership unchanged."));
    });
    overlay.querySelector("[data-mock-pay]")?.addEventListener("click", async () => {
      const method = overlay.querySelector("#mock-rzp-method")?.value || "UPI";
      const paymentId = `pay_mock_${generateRandomToken().slice(0, 10)}`;
      const signature = await hmacSha256Hex("gymflow-mock-secret", `${order.orderId}|${paymentId}`);
      close();
      resolve({ razorpay_order_id: order.orderId, razorpay_payment_id: paymentId, razorpay_signature: signature, method });
    });
  });
}

export async function runRazorpayCheckout(context, orderParams) {
  const order = await createPaymentOrder(context, orderParams);

  let response;
  if (order.testMode || !order.keyId) {
    response = await openMockRazorpayModal(order);
  } else {
    const Razorpay = await loadRazorpayCheckout();
    response = await new Promise((resolve, reject) => {
      const rzp = new Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency || "INR",
        name: context.settings?.gymName || "GymFlow",
        description: order.planName || "Gym Membership",
        order_id: order.orderId,
        prefill: {
          name: order.memberName || "",
          email: order.memberEmail || "",
          contact: order.memberPhone || ""
        },
        handler: (res) => resolve(res),
        modal: {
          ondismiss: () => reject(new Error("Payment cancelled."))
        }
      });
      rzp.on("payment.failed", (failRes) => {
        reject(new Error(failRes?.error?.description || "Payment failed."));
      });
      rzp.open();
    });
  }

  return verifyPaymentSignature(context, {
    orderId: response.razorpay_order_id,
    paymentId: response.razorpay_payment_id,
    signature: response.razorpay_signature,
    method: response.method || "Razorpay"
  });
}
