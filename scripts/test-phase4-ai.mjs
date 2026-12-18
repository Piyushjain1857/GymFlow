import assert from "node:assert/strict";
import {
  buildMemberContextSummary,
  checkSafetyInput,
  handleAiChat
} from "../worker/src/ai.js";
import { aiAssistantModule } from "../modules/ai-assistant.js";

function makeMockFs() {
  const store = { ai_usage: {} };
  return {
    store,
    async getDoc(col, id) {
      return store[col]?.[id] ? { ...store[col][id] } : null;
    },
    async setDoc(col, id, obj) {
      store[col] ||= {};
      store[col][id] = { ...obj, id };
      return store[col][id];
    }
  };
}

async function runTests() {
  console.log("1. Testing AI safety guardrails & consented context summary...");
  assert.equal(checkSafetyInput("").safe, false);
  assert.ok(checkSafetyInput("Can I take steroids for faster muscle?").interceptReply);
  assert.ok(checkSafetyInput("Should I do a 400 kcal starvation diet?").interceptReply);
  assert.ok(checkSafetyInput("Diagnose my chest pain after bench press").interceptReply);
  assert.equal(checkSafetyInput("How should I structure a 3-day beginner workout?").interceptReply, undefined);

  const withoutProgress = buildMemberContextSummary({
    goal: "Fat Loss",
    shareProgress: false,
    progressSummary: "Weight 78kg"
  });
  assert.ok(!withoutProgress.includes("Weight 78kg"));

  const withProgress = buildMemberContextSummary({
    goal: "Fat Loss",
    shareProgress: true,
    progressSummary: "Weight 78kg"
  });
  assert.ok(withProgress.includes("Weight 78kg"));
  console.log("   ✅ Safety & consent checks passed.");

  console.log("2. Testing AI chat handler, quota exhaustion & module render...");
  const fs = makeMockFs();
  const userDoc = { uid: "u_mem1", gymId: "g1", role: "member" };
  const env = { AI_DAILY_LIMIT: "2" };

  const r1 = await handleAiChat({
    fs,
    env,
    userDoc,
    body: { message: "Explain squat form tips", memberContext: { goal: "Strength", equipment: "Barbell" } }
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.quotaRemaining, 1);
  assert.match(r1.body.reply, /Strength/i);

  const r2 = await handleAiChat({
    fs,
    env,
    userDoc,
    body: { message: "What about recovery?" }
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.quotaRemaining, 0);

  // Quota exhausted -> 429
  const r3 = await handleAiChat({
    fs,
    env,
    userDoc,
    body: { message: "One more question" }
  });
  assert.equal(r3.status, 429);

  // Module render smoke check
  const html = aiAssistantModule.render({
    profile: { uid: "u_mem1", role: "member", name: "Ravi" },
    myMember: { id: "m1", gymGoal: "Muscle Gain" },
    data: {
      fitness_chats: [
        { id: "c1", uid: "u_mem1", role: "user", text: "Hi Coach", createdAt: "2026-12-18T10:00:00Z" },
        { id: "c2", uid: "u_mem1", role: "assistant", text: "Hello! Ready to train?", provider: "mock", createdAt: "2026-12-18T10:00:05Z" }
      ]
    }
  });
  assert.match(html, /AI Fitness Coach/);
  assert.match(html, /Hi Coach/);
  console.log("   ✅ AI chat handler, quota exhaustion & render passed.");
}

await runTests();
console.log("🎉 All Phase 4 AI Assistant tests passed!");
