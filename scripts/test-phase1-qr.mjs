import assert from "node:assert/strict";
import {
  handleQrCheckin,
  handleQrIssue,
  handleQrRevoke,
  parseQrPayload,
  sha256Hex,
  validateMembershipForCheckin,
  validateQrTokenState
} from "../worker/src/qr.js";

function makeMockFs(seed = {}) {
  const store = {
    members: { ...(seed.members || {}) },
    qr_tokens: { ...(seed.qr_tokens || {}) },
    attendance: { ...(seed.attendance || {}) }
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
      const items = Object.values(store[col] || {});
      return items.filter((item) => filters.every((f) => item[f.field] === f.value));
    }
  };
}

async function runTests() {
  console.log("1. Testing QR payload parsing & token/membership validators...");
  assert.equal(parseQrPayload(""), null);
  assert.equal(parseQrPayload("short"), null);
  assert.deepEqual(
    parseQrPayload("GFQR1:gym_1:abcdefghijklmnop1234"),
    { gymId: "gym_1", token: "abcdefghijklmnop1234" }
  );

  const hashA = await sha256Hex("sample-token");
  assert.equal(hashA.length, 64);

  const future = new Date(Date.now() + 60000).toISOString();
  const past = new Date(Date.now() - 60000).toISOString();
  assert.equal(validateQrTokenState(null, "g1").ok, false);
  assert.equal(validateQrTokenState({ gymId: "g2", expiresAt: future }, "g1").code, 403);
  assert.equal(validateQrTokenState({ gymId: "g1", revoked: true, expiresAt: future }, "g1").code, 401);
  assert.equal(validateQrTokenState({ gymId: "g1", revoked: false, expiresAt: past }, "g1").code, 401);
  assert.equal(validateQrTokenState({ gymId: "g1", revoked: false, expiresAt: future }, "g1").ok, true);

  assert.equal(validateMembershipForCheckin({ status: "Pending" }, "2026-12-18").code, 403);
  assert.equal(validateMembershipForCheckin({ status: "Paused" }, "2026-12-18").code, 403);
  assert.equal(validateMembershipForCheckin({ status: "Suspended" }, "2026-12-18").code, 403);
  assert.equal(validateMembershipForCheckin({ status: "Active", endDate: "2026-12-01" }, "2026-12-18").code, 403);
  assert.equal(validateMembershipForCheckin({ status: "Active", endDate: "2026-12-30" }, "2026-12-18").ok, true);
  console.log("   ✅ Validators passed.");

  console.log("2. Testing end-to-end QR issue, check-in, replay protection & duplicate block...");
  const fs = makeMockFs({
    members: {
      m1: {
        id: "m1",
        gymId: "gym_1",
        uid: "u_member1",
        fullName: "Ravi Kumar",
        email: "ravi@gripdemo.com",
        mobile: "9876543201",
        status: "Active",
        endDate: "2099-12-31",
        assignedTrainer: "t1"
      },
      m_exp: {
        id: "m_exp",
        gymId: "gym_1",
        uid: "u_expired",
        fullName: "Expired Member",
        status: "Active",
        endDate: "2020-01-01"
      }
    }
  });

  const memberUser = { uid: "u_member1", gymId: "gym_1", role: "member" };
  const ownerUser = { uid: "u_owner", gymId: "gym_1", role: "owner" };
  const expiredUser = { uid: "u_expired", gymId: "gym_1", role: "member" };

  // Expired member cannot even mint a check-in pass
  const expRes = await handleQrIssue({ fs, userDoc: expiredUser });
  assert.equal(expRes.status, 403);

  // Active member mints QR pass (contains zero PII)
  const issueRes = await handleQrIssue({ fs, userDoc: memberUser });
  assert.equal(issueRes.status, 200);
  const qrPayload = issueRes.body.qrPayload;
  assert.ok(qrPayload.startsWith("GFQR1:gym_1:"));
  assert.ok(!qrPayload.includes("Ravi"));
  assert.ok(!qrPayload.includes("9876543201"));
  assert.ok(!qrPayload.includes("u_member1"));

  // Member cannot scan/record check-ins as verifier
  const unauthScan = await handleQrCheckin({ fs, userDoc: memberUser, body: { qrPayload } });
  assert.equal(unauthScan.status, 403);

  // Owner scans valid QR -> 200 + attendance written + token single-use revoked
  const scanRes = await handleQrCheckin({
    fs,
    userDoc: ownerUser,
    body: { qrPayload, clientDate: "2026-12-18", clientTime: "10:15" }
  });
  assert.equal(scanRes.status, 200);
  assert.equal(scanRes.body.memberName, "Ravi Kumar");
  assert.equal(scanRes.body.attendance.method, "qr");
  assert.equal(scanRes.body.attendance.uid, "u_member1");

  // Replaying same QR token -> 401 revoked
  const replayRes = await handleQrCheckin({
    fs,
    userDoc: ownerUser,
    body: { qrPayload, clientDate: "2026-12-18", clientTime: "10:16" }
  });
  assert.equal(replayRes.status, 401);

  // Issuing another QR on same day -> 409 duplicate check-in blocked
  const issue2 = await handleQrIssue({ fs, userDoc: memberUser });
  assert.equal(issue2.status, 200);
  const dupRes = await handleQrCheckin({
    fs,
    userDoc: ownerUser,
    body: { qrPayload: issue2.body.qrPayload, clientDate: "2026-12-18", clientTime: "11:00" }
  });
  assert.equal(dupRes.status, 409);

  // Revoking QR pass invalidates active token
  const issue3 = await handleQrIssue({ fs, userDoc: memberUser });
  const revRes = await handleQrRevoke({ fs, userDoc: memberUser });
  assert.equal(revRes.status, 200);
  assert.equal(revRes.body.revokedCount, 1);
  const postRevoke = await handleQrCheckin({
    fs,
    userDoc: ownerUser,
    body: { qrPayload: issue3.body.qrPayload, clientDate: "2026-12-19", clientTime: "08:00" }
  });
  assert.equal(postRevoke.status, 401);
  console.log("   ✅ End-to-end QR flows passed.");
}

await runTests();
console.log("🎉 All Phase 1 QR tests passed!");
