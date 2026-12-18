// AI Fitness Assistant backend (Gemini API proxy + safety guardrails + daily quota).

export const DEFAULT_AI_DAILY_LIMIT = 20;

export const AI_SYSTEM_PROMPT = `You are GymFlow AI Coach, a helpful, evidence-informed fitness assistant inside a gym management app.
Strict safety rules you MUST ALWAYS follow:
1. NEVER diagnose medical conditions, injuries, or illnesses.
2. NEVER prescribe medications, steroids, PEDs, or clinical supplement regimens.
3. NEVER recommend extreme crash diets, starvation, or unsafe rapid weight loss.
4. For pain, injuries, dizziness, or chronic health conditions, advise stopping the exercise and consulting a qualified physician or physiotherapist.
5. You are strictly advisory: you CANNOT modify memberships, payments, or attendance records.
6. Give practical, structured, personalized workout and recovery guidance tailored to the member's context (goal, workout plan, equipment, experience). Keep responses concise and scannable.`;

const UNSAFE_PATTERNS = [
  /\b(steroids?|anabolics?|trenbolone|clenbuterol|sarms?|prescrib(?:e|ing)|prescriptions?|antibiotics?|insulin\s*dose)\b/i,
  /\b(starv(?:e|ing|ation)|500\s*kcal|400\s*kcal|purg(?:e|ing)|laxatives?|anorexia|bulimia)\b/i,
  /\b(diagnos(?:e|is|ing)|chest\s*pain|heart\s*attack|fractures?|torn\s*ligament)\b/i
];

export function checkSafetyInput(message) {
  const text = String(message || "").trim();
  if (!text) return { safe: false, reason: "Please enter a fitness question." };
  if (text.length > 1500) return { safe: false, reason: "Message is too long (max 1500 characters)." };

  for (const rx of UNSAFE_PATTERNS) {
    if (rx.test(text)) {
      return {
        safe: true,
        interceptReply:
          "I can't diagnose medical conditions, prescribe medications/supplements, or recommend extreme calorie restriction. " +
          "If you're experiencing pain, injury, or a health concern, please consult a qualified doctor or physiotherapist before training. " +
          "I'm happy to help with safe beginner routines, exercise form cues, or recovery habits!"
      };
    }
  }
  return { safe: true };
}

export function buildMemberContextSummary(memberContext = {}) {
  const parts = [];
  if (memberContext.name) parts.push(`Member: ${memberContext.name}`);
  if (memberContext.goal) parts.push(`Fitness Goal: ${memberContext.goal}`);
  if (memberContext.experience) parts.push(`Experience: ${memberContext.experience}`);
  if (memberContext.frequency) parts.push(`Training Frequency: ${memberContext.frequency}`);
  if (memberContext.equipment) parts.push(`Available Equipment: ${memberContext.equipment}`);
  if (memberContext.workoutPlan) parts.push(`Current Plan: ${memberContext.workoutPlan}`);
  if (memberContext.physicalLimitations) parts.push(`Reported Limitations: ${memberContext.physicalLimitations}`);
  if (memberContext.shareProgress && memberContext.progressSummary) {
    parts.push(`Recent Progress (consented): ${memberContext.progressSummary}`);
  }
  return parts.length ? parts.join("\n") : "No specific profile context provided.";
}

export function generateContextualFallbackReply(message, memberContext = {}) {
  const q = String(message || "").toLowerCase();
  const goal = memberContext.goal || "General Fitness";
  const equip = memberContext.equipment || "standard gym equipment";
  const plan = memberContext.workoutPlan || "your current split";

  if (q.includes("squat") || q.includes("form") || q.includes("bench") || q.includes("deadlift")) {
    return [
      `Here are safe form fundamentals tailored to your ${goal} training (${equip}):`,
      "• **Brace & Setup:** Take a deep belly breath before each rep, keep your ribs stacked over your pelvis, and grip the floor/bar firmly.",
      "• **Controlled Eccentric:** Lower for 2–3 seconds through a pain-free range of motion, pause briefly, then drive up smoothly.",
      "• **Progression:** Add 2.5 kg or 1–2 reps only when every rep keeps clean form. Stop immediately if you feel sharp joint pain and consult a coach or physiotherapist."
    ].join("\n");
  }

  if (q.includes("recovery") || q.includes("sore") || q.includes("rest") || q.includes("sleep")) {
    return [
      `Recovery tips to support ${plan}:`,
      "• **Sleep & Hydration:** Aim for 7–9 hours of sleep and steady water intake throughout the day.",
      "• **Active Recovery:** On rest days, do 20–30 minutes of light walking or gentle mobility work rather than pushing to failure.",
      "• **Spacing:** Leave 48 hours before training the same muscle group hard again."
    ].join("\n");
  }

  if (q.includes("progress") || q.includes("summary")) {
    if (memberContext.shareProgress && memberContext.progressSummary) {
      return `Based on your shared progress records (${memberContext.progressSummary}), stay consistent with ${plan} and track weekly averages rather than single-day fluctuations. Remember to pair progressive overload with adequate rest.`;
    }
    return "Enable 'Share progress records' above if you'd like me to summarize your recent weight/BMI and workout consistency trends!";
  }

  return [
    `Great focus on **${goal}**! Using **${equip}** alongside **${plan}**:`,
    "• **Weekly Structure:** 3–4 focused sessions/week (1–2 compound lifts + 2–3 accessories, 2–4 sets of 8–12 reps at RPE 7–8).",
    "• **Warm-up:** 5 minutes of light cardio + 2 ramp-up sets before working weights.",
    "• **Safety Note:** Progress gradually; consult a certified trainer or physician if you have any pre-existing injuries."
  ].join("\n");
}

export async function handleDietSuggest({ fs, env = {}, userDoc, body }) {
  const dailyLimit = Number(env.AI_DAILY_LIMIT || DEFAULT_AI_DAILY_LIMIT);
  const todayStr = new Date().toISOString().slice(0, 10);
  const usageId = `${userDoc.uid}_${todayStr}`;
  const usageDoc = await fs.getDoc("ai_usage", usageId);
  const usedCount = Number(usageDoc?.count || 0);

  if (usedCount >= dailyLimit) {
    return {
      status: 429,
      body: { error: `Daily AI limit reached (${dailyLimit}/${dailyLimit}).`, quotaRemaining: 0, dailyLimit }
    };
  }

  const targets = body?.targets || {};
  const dietType = body?.dietType || "veg";
  const allergies = Array.isArray(body?.allergies) ? body.allergies : [];
  const goal = body?.goal || "maintenance";

  let suggestion = "";
  let provider = "mock";

  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const prompt = [
      `Diet Preference: ${dietType}`,
      `Goal: ${goal}`,
      `Allergies to strictly avoid: ${allergies.length ? allergies.join(", ") : "None"}`,
      `Deterministic Targets: ${targets.calories || 2000} kcal, ${targets.protein || 100}g protein, ${targets.carbs || 220}g carbs, ${targets.fat || 55}g fat.`,
      "Give 3 concise Indian meal timing tips and healthy food swap ideas respecting the allergies above. Do NOT recalculate or contradict the deterministic calorie/macro numbers. Include a brief disclaimer for medical conditions."
    ].join("\n");

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.5, maxOutputTokens: 450 }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.candidates?.[0]?.content?.parts?.[0]?.text) {
      suggestion = data.candidates[0].content.parts.map((p) => p.text).filter(Boolean).join("\n");
      provider = "gemini";
    }
  }

  if (!suggestion) {
    const allergyText = allergies.length ? ` strictly avoiding ${allergies.join(", ")}` : "";
    suggestion = [
      `• **Meal Timing (${dietType.toUpperCase()}, ${goal.replace("_", " ")}):** Pair a protein source with every main meal${allergyText} to hit your deterministic ${targets.protein || 100}g protein goal steadily.`,
      "• **Indian Swaps:** Rotate Dal, Sprouts/Chana, Vegetable Poha, and seasonal Sabzi for micronutrients and fiber.",
      "• **Hydration & Disclaimer:** Spread your water target evenly around workouts. For diabetes, thyroid, PCOS, or renal conditions, consult a registered dietitian."
    ].join("\n");
    provider = "mock";
  }

  const nextCount = usedCount + 1;
  await fs.setDoc("ai_usage", usageId, {
    id: usageId,
    uid: userDoc.uid,
    gymId: userDoc.gymId,
    date: todayStr,
    count: nextCount,
    updatedAt: new Date().toISOString()
  });

  return {
    status: 200,
    body: { ok: true, suggestion, provider, quotaRemaining: Math.max(0, dailyLimit - nextCount), dailyLimit }
  };
}

export async function handleAiChat({ fs, env = {}, userDoc, body }) {
  const message = String(body?.message || "").trim();
  const safety = checkSafetyInput(message);
  if (!safety.safe) {
    return { status: 400, body: { error: safety.reason } };
  }

  const dailyLimit = Number(env.AI_DAILY_LIMIT || DEFAULT_AI_DAILY_LIMIT);
  const todayStr = new Date().toISOString().slice(0, 10);
  const usageId = `${userDoc.uid}_${todayStr}`;
  const usageDoc = await fs.getDoc("ai_usage", usageId);
  const usedCount = Number(usageDoc?.count || 0);

  if (usedCount >= dailyLimit) {
    return {
      status: 429,
      body: {
        error: `Daily AI Coach limit reached (${dailyLimit}/${dailyLimit} messages used today). Your quota resets tomorrow.`,
        quotaRemaining: 0,
        dailyLimit
      }
    };
  }

  const memberContext = body?.memberContext || {};
  let reply = "";
  let provider = "mock";

  if (safety.interceptReply) {
    reply = safety.interceptReply;
    provider = "safety_guard";
  } else if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || "gemini-2.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const history = Array.isArray(body?.history) ? body.history.slice(-8) : [];
    const contents = [
      ...history.map((h) => ({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: String(h.text || "").slice(0, 1500) }]
      })),
      {
        role: "user",
        parts: [{
          text: `Member Context:\n${buildMemberContextSummary(memberContext)}\n\nQuestion: ${message}`
        }]
      }
    ];

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
        contents,
        generationConfig: { temperature: 0.6, maxOutputTokens: 600 }
      })
    });

    if (res.status === 429) {
      return {
        status: 429,
        body: { error: "AI service is temporarily at quota capacity. Please try again in a few minutes.", quotaRemaining: dailyLimit - usedCount, dailyLimit }
      };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        status: 502,
        body: { error: data?.error?.message || "Gemini AI request failed." }
      };
    }

    reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join("\n")
      || "I couldn't generate a response right now. Please try rephrasing your question.";
    provider = "gemini";
  } else {
    reply = generateContextualFallbackReply(message, memberContext);
    provider = "mock";
  }

  const nextCount = usedCount + 1;
  await fs.setDoc("ai_usage", usageId, {
    id: usageId,
    uid: userDoc.uid,
    gymId: userDoc.gymId,
    date: todayStr,
    count: nextCount,
    updatedAt: new Date().toISOString()
  });

  return {
    status: 200,
    body: {
      ok: true,
      reply,
      provider,
      quotaRemaining: Math.max(0, dailyLimit - nextCount),
      dailyLimit
    }
  };
}
