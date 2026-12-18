// Razorpay payment order creation, HMAC-SHA256 signature verification,
// and idempotent webhook handling (test & live modes).

const RAZORPAY_API = "https://api.razorpay.com/v1";

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(message)));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i += 1) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

export function addDaysIso(startIso, days) {
  const base = startIso ? new Date(`${startIso}T12:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return new Date().toISOString().slice(0, 10);
  base.setUTCDate(base.getUTCDate() + Number(days || 0));
  return base.toISOString().slice(0, 10);
}

export function computeOrderAmount({ plan, paymentType, customAmount }) {
  const planPrice = Number(plan?.price || 0);
  if (paymentType === "partial_payment" || paymentType === "pending_payment") {
    const amt = Number(customAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new Error("Enter a valid positive payment amount.");
    }
    return Math.round(amt * 100) / 100;
  }
  if (!plan || !Number.isFinite(planPrice) || planPrice <= 0) {
    throw new Error("Selected membership plan does not have a valid price.");
  }
  return Math.round(planPrice * 100) / 100;
}

export function computeNextMembershipDates(member, plan, paymentType, todayStr) {
  if (paymentType === "partial_payment") {
    return {
      planId: member.planId || plan?.id || "",
      planName: member.planName || plan?.planName || "",
      startDate: member.startDate || todayStr,
      endDate: member.endDate || todayStr,
      status: member.status === "Pending" ? "Pending" : (member.status || "Active")
    };
  }

  const duration = Number(plan?.durationDays || 30);
  const currentEnd = member.endDate || "";
  const isActiveFuture = currentEnd && currentEnd > todayStr && (paymentType === "renewal" || paymentType === "upgrade");
  const startDate = paymentType === "renewal" && isActiveFuture ? member.startDate || todayStr : todayStr;
  const baseDate = paymentType === "renewal" && isActiveFuture ? currentEnd : todayStr;
  const endDate = addDaysIso(baseDate, duration);

  return {
    planId: plan?.id || member.planId || "",
    planName: plan?.planName || member.planName || "",
    startDate,
    endDate,
    status: "Active"
  };
}

export async function finalizeVerifiedPayment({ fs, order, paymentId, method = "Razorpay", verifiedBy = "razorpay" }) {
  const existingOrder = await fs.getDoc("payment_orders", order.id);
  if (existingOrder?.status === "paid") {
    const existingPay = await fs.getDoc("payments", existingOrder.paymentId || paymentId);
    const member = await fs.getDoc("members", order.memberId);
    return { idempotent: true, payment: existingPay, member, order: existingOrder };
  }

  const member = await fs.getDoc("members", order.memberId);
  if (!member) throw new Error("Member record not found for payment order.");
  const plan = order.planId ? await fs.getDoc("membership_plans", order.planId) : null;

  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);
  const paymentStatus = order.paymentType === "partial_payment" ? "Partial" : "Paid";
  const paymentDocId = paymentId;

  const paymentDoc = {
    id: paymentDocId,
    gymId: order.gymId,
    uid: member.uid || order.uid || "",
    memberId: member.id,
    memberName: member.fullName || "",
    planId: order.planId || member.planId || "",
    planName: plan?.planName || member.planName || "",
    orderId: order.id,
    razorpayPaymentId: paymentId,
    paymentType: order.paymentType || "renewal",
    amount: Number(order.amount),
    originalPrice: Number(plan?.price || order.amount),
    date: todayStr,
    method,
    collectedBy: "Razorpay Online",
    status: paymentStatus,
    verifiedBy,
    receiptNumber: `RCPT-${paymentId.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase()}`,
    notes: `Verified online payment (${order.paymentType || "membership"})`,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await fs.setDoc("payments", paymentDocId, paymentDoc);

  let updatedMember = member;
  if (order.paymentType !== "partial_payment") {
    const nextDates = computeNextMembershipDates(member, plan, order.paymentType, todayStr);
    updatedMember = {
      ...member,
      ...nextDates,
      paymentStatus: "Paid",
      paymentMethod: method,
      updatedAt: nowIso
    };
    await fs.setDoc("members", member.id, updatedMember);
  }

  const updatedOrder = {
    ...order,
    status: "paid",
    paymentId,
    paidAt: nowIso,
    updatedAt: nowIso
  };
  await fs.setDoc("payment_orders", order.id, updatedOrder);

  return { idempotent: false, payment: paymentDoc, member: updatedMember, order: updatedOrder };
}

export async function handleCreateOrder({ fs, env, userDoc, body }) {
  const allowedTypes = new Set(["new_membership", "renewal", "pending_payment", "partial_payment", "upgrade"]);
  const paymentType = allowedTypes.has(body?.paymentType) ? body.paymentType : "renewal";

  let member = null;
  if (userDoc.role === "owner") {
    if (!body?.memberId) return { status: 400, body: { error: "memberId is required." } };
    member = await fs.getDoc("members", body.memberId);
  } else if (userDoc.role === "member") {
    const list = await fs.query("members", [
      { field: "gymId", value: userDoc.gymId },
      { field: "uid", value: userDoc.uid }
    ], 2);
    member = list[0] || null;
  } else {
    return { status: 403, body: { error: "Trainers cannot initiate membership payments." } };
  }

  if (!member || member.gymId !== userDoc.gymId) {
    return { status: 404, body: { error: "Member not found in this gym." } };
  }

  const planId = body?.planId || member.planId || "";
  const plan = planId ? await fs.getDoc("membership_plans", planId) : null;
  if (plan && plan.gymId !== userDoc.gymId) {
    return { status: 403, body: { error: "Plan does not belong to this gym." } };
  }

  let amountInr;
  try {
    amountInr = computeOrderAmount({ plan, paymentType, customAmount: body?.amount });
  } catch (err) {
    return { status: 400, body: { error: err.message } };
  }

  const amountPaise = Math.round(amountInr * 100);
  const nowIso = new Date().toISOString();
  const receipt = `gf_${member.id.slice(-6)}_${Date.now().toString(36)}`;
  const hasRazorpayKeys = Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);

  let orderId;
  let mode = "mock";
  if (hasRazorpayKeys) {
    const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
    const rzpRes = await fetch(`${RAZORPAY_API}/orders`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt,
        notes: {
          gymId: userDoc.gymId,
          memberId: member.id,
          planId,
          paymentType
        }
      })
    });
    const rzpData = await rzpRes.json();
    if (!rzpRes.ok || !rzpData.id) {
      return { status: 502, body: { error: rzpData?.error?.description || "Failed to create Razorpay order." } };
    }
    orderId = rzpData.id;
    mode = "razorpay";
  } else {
    orderId = `order_mock_${crypto.randomUUID().slice(0, 12)}`;
  }

  const orderDoc = {
    id: orderId,
    orderId,
    gymId: userDoc.gymId,
    memberId: member.id,
    uid: member.uid || userDoc.uid,
    planId,
    paymentType,
    amount: amountInr,
    amountPaise,
    currency: "INR",
    receipt,
    mode,
    status: "created",
    initiatedBy: userDoc.uid,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  await fs.setDoc("payment_orders", orderId, orderDoc);

  return {
    status: 200,
    body: {
      orderId,
      amount: amountInr,
      amountPaise,
      currency: "INR",
      keyId: env.RAZORPAY_KEY_ID || "",
      testMode: !hasRazorpayKeys,
      memberName: member.fullName || "",
      memberEmail: member.email || "",
      memberPhone: member.mobile || "",
      planName: plan?.planName || ""
    }
  };
}

export async function handleVerifyPayment({ fs, env, userDoc, body }) {
  const orderId = String(body?.orderId || "").trim();
  const paymentId = String(body?.paymentId || "").trim();
  const signature = String(body?.signature || "").trim();
  if (!orderId || !paymentId || !signature) {
    return { status: 400, body: { error: "orderId, paymentId, and signature are required." } };
  }

  const order = await fs.getDoc("payment_orders", orderId);
  if (!order || order.gymId !== userDoc.gymId) {
    return { status: 404, body: { error: "Payment order not found." } };
  }
  if (userDoc.role === "member" && order.uid !== userDoc.uid) {
    return { status: 403, body: { error: "You cannot verify another member's order." } };
  }

  if (order.mode === "razorpay") {
    if (!env.RAZORPAY_KEY_SECRET) {
      return { status: 500, body: { error: "Missing RAZORPAY_KEY_SECRET on server." } };
    }
    const expected = await hmacSha256Hex(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`);
    if (!constantTimeEqual(expected, signature)) {
      await fs.setDoc("payment_orders", order.id, {
        ...order,
        status: "failed",
        failureReason: "Invalid payment signature",
        updatedAt: new Date().toISOString()
      });
      return { status: 400, body: { error: "Invalid Razorpay payment signature." } };
    }
  } else {
    const expectedMock = await hmacSha256Hex("gymflow-mock-secret", `${orderId}|${paymentId}`);
    if (!constantTimeEqual(expectedMock, signature)) {
      return { status: 400, body: { error: "Invalid test payment signature." } };
    }
  }

  const result = await finalizeVerifiedPayment({
    fs,
    order,
    paymentId,
    method: body?.method || "Razorpay",
    verifiedBy: order.mode === "razorpay" ? "razorpay_signature" : "mock_signature"
  });

  return { status: 200, body: { ok: true, ...result } };
}

export async function handleRazorpayWebhook({ fs, env, rawBody, signature }) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    return { status: 503, body: { error: "RAZORPAY_WEBHOOK_SECRET is not configured." } };
  }
  const expected = await hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, rawBody);
  if (!constantTimeEqual(expected, signature)) {
    return { status: 401, body: { error: "Invalid webhook signature." } };
  }

  const payload = JSON.parse(rawBody || "{}");
  const event = payload?.event || "";
  const paymentEntity = payload?.payload?.payment?.entity || {};
  const refundEntity = payload?.payload?.refund?.entity || {};
  const orderId = paymentEntity.order_id || "";
  const paymentId = paymentEntity.id || refundEntity.payment_id || "";
  const nowIso = new Date().toISOString();

  if (event === "payment.captured" && orderId && paymentId) {
    const order = await fs.getDoc("payment_orders", orderId);
    if (!order) return { status: 404, body: { error: "Order not found." } };
    const result = await finalizeVerifiedPayment({
      fs,
      order,
      paymentId,
      method: paymentEntity.method ? String(paymentEntity.method).toUpperCase() : "Razorpay",
      verifiedBy: "razorpay_webhook"
    });
    return { status: 200, body: { ok: true, event, idempotent: result.idempotent } };
  }

  if (event === "payment.failed" && orderId) {
    const order = await fs.getDoc("payment_orders", orderId);
    if (order && order.status !== "paid") {
      await fs.setDoc("payment_orders", order.id, {
        ...order,
        status: "failed",
        failureReason: paymentEntity.error_description || "Payment failed",
        updatedAt: nowIso
      });
    }
    return { status: 200, body: { ok: true, event } };
  }

  if (event === "refund.created" && paymentId) {
    const payment = await fs.getDoc("payments", paymentId);
    if (payment && payment.status !== "Refunded") {
      await fs.setDoc("payments", paymentId, {
        ...payment,
        status: "Refunded",
        refundId: refundEntity.id || "",
        refundedAt: nowIso,
        updatedAt: nowIso
      });
    }
    return { status: 200, body: { ok: true, event } };
  }

  return { status: 200, body: { ok: true, ignored: true, event } };
}
