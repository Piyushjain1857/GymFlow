import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  enqueueSafeOperation,
  getOfflineQueue,
  isSafeOfflineCollection,
  reconcileOfflineQueue
} from "../lib/offline-queue.js";

// Minimal localStorage polyfill for Node
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k)
};

async function runTests() {
  console.log("1. Testing offline queue safety guards...");
  assert.equal(isSafeOfflineCollection("workout_logs"), true);
  assert.equal(isSafeOfflineCollection("diet_plans"), true);
  assert.equal(isSafeOfflineCollection("payments"), false);
  assert.equal(isSafeOfflineCollection("payment_orders"), false);
  assert.equal(isSafeOfflineCollection("qr_tokens"), false);
  assert.equal(isSafeOfflineCollection("message_logs"), false);

  assert.throws(() => enqueueSafeOperation("u1", { collection: "payments", payload: { amount: 1999 } }));

  enqueueSafeOperation("u1", { collection: "workout_logs", payload: { id: "wl1", routineName: "Push" } });
  enqueueSafeOperation("u1", { collection: "diet_plans", payload: { id: "dp1", name: "Veg Cut" } });
  assert.equal(getOfflineQueue("u1").length, 2);

  const syncedDocs = [];
  const res = await reconcileOfflineQueue({
    uid: "u1",
    dataService: {
      async save(col, doc) {
        return { ...doc, synced: true };
      }
    },
    onSynced(col, doc) {
      syncedDocs.push({ col, doc });
    }
  });
  assert.equal(res.synced, 2);
  assert.equal(res.remaining, 0);
  assert.equal(getOfflineQueue("u1").length, 0);
  assert.equal(syncedDocs.length, 2);
  console.log("   ✅ Offline queue safety & reconciliation passed.");

  console.log("2. Testing sw.js precache completeness...");
  const swText = fs.readFileSync(path.join(process.cwd(), "sw.js"), "utf8");
  const modFiles = fs.readdirSync(path.join(process.cwd(), "modules")).filter((f) => f.endsWith(".js"));
  for (const mod of modFiles) {
    assert.ok(swText.includes(`./modules/${mod}`), `sw.js missing module in ASSETS: ${mod}`);
  }
  console.log("   ✅ sw.js precaches all modules.");
}

await runTests();
console.log("🎉 All Phase 8 offline & PWA tests passed!");
