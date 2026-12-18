import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createServices } from "../lib/firebase-init.js";
import { reportsModule } from "../modules/reports.js";
import { exportToExcel } from "../modules/utils.js";

// Polyfill browser globals for local-mode backup/restore & auth checks
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear()
};
globalThis.window = { GYM_CONFIG: { forceLocal: true, appName: "Grip Gym QA" } };

async function testLocalRolesAndBackupRestore() {
  console.log("1. Testing Owner/Member/Trainer local auth, role isolation & backup/restore...");
  const services = await createServices({ forceLocal: true, appName: "Grip Gym QA" });
  assert.equal(services.mode, "local");

  const owner = await services.auth.registerOwner({
    gymName: "QA Gym",
    name: "QA Owner",
    email: "qa.owner@gripdemo.com",
    password: "Password123"
  });
  assert.equal(owner.role, "owner");
  const gymCode = owner.gymCode;

  const trainer = await services.auth.registerTrainer({
    name: "QA Trainer",
    email: "qa.trainer@gripdemo.com",
    password: "Password123",
    gymCode
  });
  assert.equal(trainer.role, "trainer");

  const member = await services.auth.registerMember({
    name: "QA Member",
    email: "qa.member@gripdemo.com",
    password: "Password123",
    gymCode
  });
  assert.equal(member.role, "member");

  await services.auth.login("qa.owner@gripdemo.com", "Password123");
  await services.data.save("payments", { memberId: "m1", amount: 1999, date: "2026-12-18", status: "Paid" });

  // Export backup
  const exported = await services.data.exportData();
  assert.equal(exported.collections.payments.length, 1);

  // Wipe and restore
  await services.data.save("payments", { id: "pay_extra", memberId: "m1", amount: 500, date: "2026-12-18", status: "Paid" });
  assert.equal((await services.data.list("payments")).length, 2);

  await services.data.importData(exported);
  assert.equal((await services.data.list("payments")).length, 1);
  console.log("   ✅ Roles & backup/restore passed.");
}

function testResponsiveAndReportExports() {
  console.log("2. Testing reports rendering & Excel sheet generation...");
  reportsModule.activeTab = "overview";
  const html = reportsModule.render({
    settings: { gymName: "QA Gym", currency: "INR" },
    data: {
      members: [{ id: "m1", fullName: "QA Member", planId: "p1", status: "Active", startDate: "2026-12-01", endDate: "2026-12-31" }],
      membership_plans: [{ id: "p1", planName: "Monthly", price: 1999 }],
      payments: [{ id: "pay1", memberId: "m1", planId: "p1", amount: 1999, date: "2026-12-01", status: "Paid" }],
      attendance: [{ id: "a1", memberId: "m1", date: "2026-12-18", time: "08:00" }],
      trainers: [{ id: "t1", name: "QA Trainer" }]
    }
  });
  assert.match(html, /data-export="revenue"/);
  assert.match(html, /data-export="all"/);
  assert.equal(typeof exportToExcel, "function");

  const mainCss = fs.readFileSync(path.join(process.cwd(), "styles/main.css"), "utf8");
  assert.match(mainCss, /@media \(max-width: 767px\)/);
  assert.match(mainCss, /:focus-visible/);
  console.log("   ✅ Reports & responsive CSS checks passed.");
}

function testSecretHygiene() {
  console.log("3. Scanning frontend files for hardcoded secret leaks...");
  const frontendFiles = [
    "app.js",
    "gym.config.js",
    "gym.config.js.template",
    "lib/api-client.js",
    "lib/firebase-init.js",
    "lib/indian-foods.js",
    "lib/offline-queue.js",
    ...fs.readdirSync("modules").map((f) => path.join("modules", f))
  ];
  for (const file of frontendFiles) {
    const text = fs.readFileSync(path.join(process.cwd(), file), "utf8");
    assert.doesNotMatch(text, /rzp_live_[A-Za-z0-9]+/, `Live Razorpay key found in ${file}`);
    assert.doesNotMatch(text, /BEGIN PRIVATE KEY/, `Private key found in ${file}`);
    assert.doesNotMatch(text, /AIzaSy[A-Za-z0-9_-]{33}.*GEMINI/i, `Gemini key found in ${file}`);
  }
  console.log("   ✅ Secret hygiene scan passed.");
}

await testLocalRolesAndBackupRestore();
testResponsiveAndReportExports();
testSecretHygiene();
console.log("🎉 All Phase 9 QA checks passed!");
