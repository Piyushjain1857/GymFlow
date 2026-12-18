import assert from "node:assert/strict";
import {
  dispatchWhatsAppNotification,
  handleWhatsAppWebhook,
  normalizeE164,
  runGymReminderSchedule
} from "../worker/src/whatsapp.js";

function makeMockFs(seed = {}) {
  const store = {
    gym_settings: { ...(seed.gym_settings || {}) },
    members: { ...(seed.members || {}) },
    payments: { ...(seed.payments || {}) },
    message_logs: { ...(seed.message_logs || {}) }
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
  console.log("1. Testing phone normalization, opt-out, toggles & duplicate prevention...");
  assert.equal(normalizeE164("9876543210"), "919876543210");
  assert.equal(normalizeE164("+91 98765-43210"), "919876543210");

  const fs = makeMockFs({
    gym_settings: {
      g1: {
        id: "g1",
        gymId: "g1",
        gymName: "Grip Gym Demo",
        notifications: { birthday: false, expiry_7d: true, expiry_3d: true, expired: true, payment_pending: true }
      }
    },
    members: {
      m_optout: { id: "m_optout", gymId: "g1", fullName: "Opt Out", mobile: "9876543201", endDate: "2026-12-25", whatsappOptIn: false },
      m_7d: { id: "m_7d", gymId: "g1", uid: "u_7d", fullName: "Seven Day", mobile: "9876543202", endDate: "2026-12-25", dateOfBirth: "1995-12-18", whatsappOptIn: true },
      m_3d: { id: "m_3d", gymId: "g1", uid: "u_3d", fullName: "Three Day", mobile: "9876543203", endDate: "2026-12-21", whatsappOptIn: true }
    },
    payments: {
      p1: { id: "p1", gymId: "g1", memberId: "m_3d", status: "Pending", amount: 1999 }
    }
  });

  // Opted-out member is skipped
  const optRes = await dispatchWhatsAppNotification({
    fs, gymId: "g1", settings: fs.store.gym_settings.g1, member: fs.store.members.m_optout, type: "expiry_7d"
  });
  assert.equal(optRes.status, "skipped_opt_out");

  // Disabled notification type (birthday) is skipped
  const disRes = await dispatchWhatsAppNotification({
    fs, gymId: "g1", settings: fs.store.gym_settings.g1, member: fs.store.members.m_7d, type: "birthday"
  });
  assert.equal(disRes.status, "skipped_disabled");

  // Scheduler triggers expiry_7d, expiry_3d, payment_pending (skips birthday because disabled & m_optout)
  const sched1 = await runGymReminderSchedule({ fs, gymId: "g1", todayStr: "2026-12-18" });
  assert.equal(sched1.sent, 3); // m_7d expiry_7d, m_3d expiry_3d, m_3d payment_pending

  // Re-running scheduler same day prevents duplicates
  const sched2 = await runGymReminderSchedule({ fs, gymId: "g1", todayStr: "2026-12-18" });
  assert.equal(sched2.sent, 0);
  assert.ok(sched2.skipped >= 3);
  console.log("   ✅ Opt-out, toggles, scheduler, and duplicate suppression passed.");

  console.log("2. Testing Meta API retry/failure logging & webhook status updates...");
  let calls = 0;
  const failFetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: "Temporary Meta outage" } }), { status: 500 });
  };
  const failRes = await dispatchWhatsAppNotification({
    fs,
    env: { WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_ACCESS_TOKEN: "tok" },
    gymId: "g1",
    settings: fs.store.gym_settings.g1,
    member: fs.store.members.m_7d,
    type: "welcome",
    dedupKey: "welcome_fail_test",
    fetchImpl: failFetch
  });
  assert.equal(calls, 3); // retried 3 times
  assert.equal(failRes.ok, false);
  assert.equal(failRes.status, "failed");

  const okFetch = async () =>
    new Response(JSON.stringify({ messages: [{ id: "wamid.live.abc123" }] }), { status: 200 });
  const liveRes = await dispatchWhatsAppNotification({
    fs,
    env: { WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_ACCESS_TOKEN: "tok" },
    gymId: "g1",
    settings: fs.store.gym_settings.g1,
    member: fs.store.members.m_7d,
    type: "payment_success",
    dedupKey: "pay_ok_1",
    extra: { amount: 1999 },
    fetchImpl: okFetch
  });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.status, "sent");

  // Webhook updates status from sent -> delivered
  const whRes = await handleWhatsAppWebhook({
    fs,
    env: {},
    rawBody: JSON.stringify({
      entry: [{ changes: [{ value: { statuses: [{ id: "wamid.live.abc123", status: "delivered" }] } }] }]
    })
  });
  assert.equal(whRes.status, 200);
  assert.equal(whRes.body.updated, 1);
  assert.equal((await fs.getDoc("message_logs", liveRes.log.id)).status, "delivered");
  console.log("   ✅ Meta API retries, failure logging & webhook status tracking passed.");
}

await runTests();
console.log("🎉 All Phase 3 WhatsApp tests passed!");
