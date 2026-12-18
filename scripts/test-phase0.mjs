import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  addDays,
  dateLabel,
  getAugmentedPayments,
  renderBadgeIcon,
  today
} from "../modules/utils.js";

const ROOT = process.cwd();

function testFirestoreRulesInvariants() {
  console.log("1. Checking firestore.rules security invariants...");
  const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");

  // Default deny catch-all
  assert.match(
    rules,
    /match \/\{collection\}\/\{docId\}\s*\{\s*allow read, write: if false;\s*\}/,
    "Catch-all rule must deny read/write by default"
  );

  // Users rule locks role, gymId, uid, id and owner delete is sameGym
  assert.match(rules, /request\.resource\.data\.role == resource\.data\.role/);
  assert.match(rules, /request\.resource\.data\.gymId == resource\.data\.gymId/);
  assert.match(rules, /allow delete: if owner\(\) && sameGym\(\);/);

  // Members rule restricts member self-update to safe fields via affectedKeys().hasOnly
  const membersBlock = rules.match(/match \/members\/\{docId\}[\s\S]*?\n    \}/)?.[0] || "";
  assert.ok(membersBlock.length > 0, "members match block must exist");
  assert.match(membersBlock, /affectedKeys\(\)\.hasOnly\(/);
  assert.doesNotMatch(
    membersBlock,
    /allow read: if sameGym\(\);/,
    "Members read must not be open to entire gym"
  );

  // Payments and reminders locked down
  assert.match(
    rules,
    /match \/payments\/\{docId\}[\s\S]*?allow create: if owner\(\) && incomingSameGym\(\);/
  );
  assert.match(
    rules,
    /match \/reminders\/\{docId\}[\s\S]*?allow read: if owner\(\) && sameGym\(\);/
  );

  // Trainers self-update allowed only for safe fields with unchanged status
  assert.match(
    rules,
    /match \/trainers\/\{docId\}[\s\S]*?request\.resource\.data\.status == resource\.data\.status[\s\S]*?affectedKeys\(\)\.hasOnly\(/
  );

  // Attendance requires Active member doc on member self check-in
  assert.match(
    rules,
    /match \/attendance\/\{docId\}[\s\S]*?isActiveMemberDoc\(request\.resource\.data\.memberId\)/
  );
  console.log("   ✅ firestore.rules invariants passed.");
}

function testUtilsFixes() {
  console.log("2. Checking utils.js date, payment, and SVG badge fixes...");
  // Date formatting and fallback
  assert.equal(dateLabel(""), "-");
  assert.equal(dateLabel("not-a-date"), "not-a-date");
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(addDays("2026-01-10", 5), "2026-01-15");

  // Unique SVG gradient IDs across badge icons
  const svg1 = renderBadgeIcon("streak-starter", true);
  const svg2 = renderBadgeIcon("unstoppable", true);
  const id1 = svg1.match(/id="(badge-bg-[^"]+)"/)?.[1];
  const id2 = svg2.match(/id="(badge-bg-[^"]+)"/)?.[1];
  assert.ok(id1 && id2 && id1 !== id2, "Badge SVGs must use unique gradient IDs");

  // Pending / unpaid members must not have synthetic Paid payments fabricated
  const augmented = getAugmentedPayments({
    data: {
      payments: [],
      membership_plans: [{ id: "p1", planName: "Monthly", price: 1999 }],
      members: [
        { id: "m1", planId: "p1", status: "Pending", fullName: "Pending Member" },
        { id: "m2", planId: "p1", status: "Active", paymentStatus: "Pending", fullName: "Unpaid Active" },
        { id: "m3", planId: "p1", status: "Active", paymentStatus: "Paid", startDate: "2026-01-01", fullName: "Legacy Paid" }
      ]
    }
  });
  assert.equal(augmented.length, 1);
  assert.equal(augmented[0].memberId, "m3");
  console.log("   ✅ utils.js fixes passed.");
}

function testAppAndSwConsistency() {
  console.log("3. Checking app.js, sw.js, and module fixes...");
  const appJs = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  const swJs = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const settingsJs = fs.readFileSync(path.join(ROOT, "modules/settings.js"), "utf8");
  const membersJs = fs.readFileSync(path.join(ROOT, "modules/members.js"), "utf8");
  const reportsJs = fs.readFileSync(path.join(ROOT, "modules/reports.js"), "utf8");
  const firebaseInit = fs.readFileSync(path.join(ROOT, "lib/firebase-init.js"), "utf8");

  assert.match(appJs, /ROLE_BLOCKED_COLLECTIONS/);
  assert.match(appJs, /if \(nextRoute !== "renewals"\)/);
  assert.match(appJs, /forceSettings/);
  assert.match(swJs, /"\.\/modules\/profile\.js"/);
  assert.match(swJs, /"\.\/modules\/leaderboard\.js"/);
  assert.match(settingsJs, /class="settings-grid"/);
  assert.doesNotMatch(settingsJs, /context\.navigate\("auth"\)/);
  const pauseFieldsHtml = membersJs.match(/id="pause-fields"[\s\S]*?<\/div>/)?.[0] || "";
  assert.ok(pauseFieldsHtml.length > 0);
  assert.doesNotMatch(pauseFieldsHtml, /\brequired\b/);
  assert.match(reportsJs, /member\.whatsappNumber/);
  assert.match(firebaseInit, /async getIdToken\(\)/);
  assert.match(firebaseInit, /"attendance"/);
  console.log("   ✅ app.js, sw.js, and module checks passed.");
}

testFirestoreRulesInvariants();
testUtilsFixes();
testAppAndSwConsistency();
console.log("🎉 All Phase 0 verification checks passed!");
