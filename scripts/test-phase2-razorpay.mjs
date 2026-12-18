import assert from "node:assert/strict";
import {
  computeOrderAmount,
  handleCreateOrder,
  handleRazorpayWebhook,
  handleVerifyPayment,
  hmacSha256Hex
} from "../worker/src/razorpay.js";

function makeMockFs(seed = {}) {
  const store = {
    members: { ...(seed.members || {}) },
    membership_plans: { ...(seed.membership_plans || {}) },
    payment_orders: { ...(seed.payment_orders || {}) },
    payments: { ...(seed.payments || {}) }
  };
  return {
    store,
    async getDoc(col, id) {
      return store[col]?.[id] ? { ...store[col][id] } : null;
    },
    async setDoc(col, id, obj) {
      store[col] ||= {};
      store[col][id] = { ...obj, id };
      return store[col][id];
    },
    async query(col, filters = []) {
      return Object.values(store[col] || {}).filter((item) =>
        filters.every((f) => item[f.field] === f.value)
      );
    }
  };
}

async function runTests() {
  console.log("1. Testing order amount validation...");
  assert.equal(computeOrderAmount({ plan: { price: 1999 }, paymentType: "renewal" }), 1999);
  assert.equal(computeOrderAmount({ plan: { price: 1999 }, paymentType: "partial_payment", customAmount: 500 }), 500);
  assert.throws(() => computeOrderAmount({ plan: { price: 1999 }, paymentType: "partial_payment", customAmount: 0 }));
  assert.throws(() => computeOrderAmount({ plan: null, paymentType: "new_membership" }));
  console.log("   ✅ Order amount validation passed.");

  console.log("2. Testing order creation, signature verification & idempotency...");
  const fs = makeMockFs({
    membership_plans: {
      p_monthly: { id: "p_monthly", gymId: "g1", planName: "Monthly", durationDays: 30, price: 1999 },
      p_quarter: { id: "p_quarter", gymId: "g1", planName: "Quarterly", durationDays: 90, price: 5399 }
    },
    members: {
      m1: {
        id: "m1",
        gymId: "g1",
        uid: "u_m1",
        fullName: "Ravi Kumar",
        email: "ravi@gripdemo.com",
        planId: "p_monthly",
        status: "Expired",
        endDate: "2026-01-01"
      }
    }
  });

  const memberUser = { uid: "u_m1", gymId: "g1", role: "member" };
  const trainerUser = { uid: "u_t1", gymId: "g1", role: "trainer" };
  const env = { RAZORPAY_WEBHOOK_SECRET: "whsec_test_123" };

  // Trainers blocked from creating orders
  const trainerAttempt = await handleCreateOrder({
    fs,
    env,
    userDoc: trainerUser,
    body: { memberId: "m1", planId: "p_monthly", paymentType: "renewal" }
  });
  assert.equal(trainerAttempt.status, 403);

  // Member creates upgrade order
  const orderRes = await handleCreateOrder({
    fs,
    env,
    userDoc: memberUser,
    body: { planId: "p_quarter", paymentType: "upgrade" }
  });
  assert.equal(orderRes.status, 200);
  assert.equal(orderRes.body.amount, 5399);
  const { orderId } = orderRes.body;

  // Invalid signature rejected & membership stays Expired
  const badVerify = await handleVerifyPayment({
    fs,
    env,
    userDoc: memberUser,
    body: { orderId, paymentId: "pay_1", signature: "tampered_sig" }
  });
  assert.equal(badVerify.status, 400);
  assert.equal((await fs.getDoc("members", "m1")).status, "Expired");

  // Valid mock signature verifies & activates membership
  const validSig = await hmacSha256Hex("gymflow-mock-secret", `${orderId}|pay_valid_1`);
  const verifyRes = await handleVerifyPayment({
    fs,
    env,
    userDoc: memberUser,
    body: { orderId, paymentId: "pay_valid_1", signature: validSig, method: "UPI" }
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.body.idempotent, false);
  const updatedMember = await fs.getDoc("members", "m1");
  assert.equal(updatedMember.status, "Active");
  assert.equal(updatedMember.planId, "p_quarter");
  const firstEndDate = updatedMember.endDate;

  // Duplicate verify call is idempotent
  const verifyDup = await handleVerifyPayment({
    fs,
    env,
    userDoc: memberUser,
    body: { orderId, paymentId: "pay_valid_1", signature: validSig }
  });
  assert.equal(verifyDup.status, 200);
  assert.equal(verifyDup.body.idempotent, true);
  assert.equal((await fs.getDoc("members", "m1")).endDate, firstEndDate);
  console.log("   ✅ Signature verification & verify idempotency passed.");

  console.log("3. Testing Razorpay webhooks (captured idempotency, failed, refund)...");
  const capBody = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_valid_1", order_id: orderId, method: "upi" } } }
  });
  const badWh = await handleRazorpayWebhook({ fs, env, rawBody: capBody, signature: "bad" });
  assert.equal(badWh.status, 401);

  const capSig = await hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, capBody);
  const whCap = await handleRazorpayWebhook({ fs, env, rawBody: capBody, signature: capSig });
  assert.equal(whCap.status, 200);
  assert.equal(whCap.body.idempotent, true);

  // Payment failed webhook
  const order2 = await handleCreateOrder({
    fs,
    env,
    userDoc: memberUser,
    body: { planId: "p_monthly", paymentType: "partial_payment", amount: 500 }
  });
  const failBody = JSON.stringify({
    event: "payment.failed",
    payload: { payment: { entity: { id: "pay_fail_1", order_id: order2.body.orderId, error_description: "Insufficient funds" } } }
  });
  const failSig = await hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, failBody);
  const whFail = await handleRazorpayWebhook({ fs, env, rawBody: failBody, signature: failSig });
  assert.equal(whFail.status, 200);
  assert.equal((await fs.getDoc("payment_orders", order2.body.orderId)).status, "failed");

  // Refund webhook
  const refBody = JSON.stringify({
    event: "refund.created",
    payload: { refund: { entity: { id: "rfnd_1", payment_id: "pay_valid_1" } } }
  });
  const refSig = await hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, refBody);
  const whRef = await handleRazorpayWebhook({ fs, env, rawBody: refBody, signature: refSig });
  assert.equal(whRef.status, 200);
  assert.equal((await fs.getDoc("payments", "pay_valid_1")).status, "Refunded");
  console.log("   ✅ Razorpay webhooks passed.");
}

await runTests();
console.log("🎉 All Phase 2 Razorpay tests passed!");
