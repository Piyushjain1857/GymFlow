import { collections, confirmDialog, escapeHtml, pageHeader } from "./utils.js";
import { askAiFitnessAssistant, getWorkerUrl } from "../lib/api-client.js";

const QUICK_PROMPTS = [
  "Suggest a 3-day beginner workout split for my goal",
  "Explain proper form & breathing for barbell squats",
  "How should I manage muscle soreness and recovery?",
  "Summarize my workout plan and recent progress"
];

export const aiAssistantModule = {
  isSending: false,
  shareProgress: true,
  quotaRemaining: null,
  dailyLimit: 20,

  render(context) {
    const me = context.myMember;
    const myUid = context.profile?.uid || "guest-user";
    const chats = (context.data.fitness_chats || [])
      .filter((c) => !c.uid || c.uid === myUid)
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

    const goal = me?.gymGoal || "General Fitness";
    const equipment = me?.equipment || "Full Gym";
    const quotaText = this.quotaRemaining != null
      ? `${this.quotaRemaining} / ${this.dailyLimit} left today`
      : `${this.dailyLimit} / day limit`;

    return `
      ${pageHeader(
        "AI Fitness Coach",
        `<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span class="badge">${escapeHtml(quotaText)}</span>
          <button class="ghost-button compact" type="button" id="ai-clear-chat-btn">
            <span class="material-symbols-outlined" style="font-size:16px;">delete_sweep</span> Clear Chat
          </button>
        </div>`
      )}

      <div class="banner info-banner" style="padding:12px 14px; border-radius:var(--r-md); border:1px solid var(--line); background:var(--surface-soft); margin-bottom:14px; font-size:0.85rem; color:var(--text-muted); display:flex; align-items:center; gap:10px;">
        <span class="material-symbols-outlined" style="color:var(--teal); font-size:20px;">health_and_safety</span>
        <span>General fitness &amp; workout guidance only — not medical advice. Consult a physician or physiotherapist for injuries or medical conditions.</span>
      </div>

      <section class="panel stack" style="gap:12px;">
        <div class="panel-heading" style="flex-wrap:wrap; gap:8px;">
          <div>
            <h2 style="margin:0;">Coach Chat</h2>
            <small style="color:var(--text-muted);">Goal: <strong>${escapeHtml(goal)}</strong> · Equipment: <strong>${escapeHtml(equipment)}</strong> · ${getWorkerUrl() ? "Gemini Live" : "Local Coach Mode"}</small>
          </div>
          <label class="checkbox-label" style="font-size:0.82rem;">
            <input type="checkbox" id="ai-share-progress-toggle" ${this.shareProgress ? "checked" : ""} />
            Share my progress records
          </label>
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${QUICK_PROMPTS.map((p) => `
            <button type="button" class="ghost-button compact" data-ai-quick="${escapeHtml(p)}" style="font-size:0.78rem;">
              ${escapeHtml(p)}
            </button>
          `).join("")}
        </div>

        <div id="ai-chat-history" style="display:flex; flex-direction:column; gap:10px; max-height:420px; overflow-y:auto; padding:12px; border-radius:var(--r-md); background:var(--bg); border:1px solid var(--line);">
          ${
            chats.length
              ? chats.map(renderMessageBubble).join("")
              : `<div class="table-empty" style="padding:28px 12px;">
                  Ask about beginner splits, exercise form, recovery, or your workout plan.
                </div>`
          }
          ${
            this.isSending
              ? `<div class="ai-bubble ai-bubble-assistant" style="align-self:flex-start; max-width:85%; padding:10px 14px; border-radius:var(--r-md); background:var(--surface); border:1px solid var(--line); color:var(--text-muted); font-size:0.88rem;">
                  Coach is thinking...
                </div>`
              : ""
          }
        </div>

        <form id="ai-chat-form" style="display:flex; gap:8px; align-items:flex-end;">
          <textarea
            name="message"
            rows="2"
            maxlength="1500"
            placeholder="Ask your fitness coach (e.g. How do I structure push/pull/legs?)..."
            style="flex:1; resize:vertical; min-height:44px;"
            ${this.isSending ? "disabled" : ""}
            required
          ></textarea>
          <button class="primary-button" type="submit" ${this.isSending ? "disabled" : ""}>
            <span class="material-symbols-outlined">send</span> Send
          </button>
        </form>
      </section>
    `;
  },

  bind(root, context) {
    const historyBox = root.querySelector("#ai-chat-history");
    if (historyBox) historyBox.scrollTop = historyBox.scrollHeight;

    root.querySelector("#ai-share-progress-toggle")?.addEventListener("change", (e) => {
      this.shareProgress = Boolean(e.target.checked);
    });

    const form = root.querySelector("#ai-chat-form");
    const textarea = form?.querySelector("textarea[name='message']");

    const submitQuestion = async (text) => {
      const msg = String(text || "").trim();
      if (!msg || this.isSending) return;
      this.isSending = true;

      const myUid = context.profile?.uid || "guest-user";
      const memberId = context.myMemberId || context.myMember?.id || "guest-member";
      const nowIso = new Date().toISOString();

      try {
        const userMsg = await context.services.data.save(collections.fitnessChats, {
          uid: myUid,
          memberId,
          role: "user",
          text: msg,
          createdAt: nowIso
        });
        context.applyChange(collections.fitnessChats, userMsg);

        const me = context.myMember || {};
        const assignments = (context.data.workout_assignments || []).filter((a) => a.memberId === me.id);
        const latestAssign = assignments[0];
        const tpl = latestAssign ? (context.data.workout_templates || []).find((t) => t.id === latestAssign.templateId) : null;
        const progress = [...(context.data.progress_records || [])]
          .filter((p) => p.memberId === me.id)
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];

        const memberContext = {
          name: context.profile?.name || me.fullName || "",
          goal: me.gymGoal || "General Fitness",
          experience: me.fitnessExperience || "",
          frequency: me.activityLevel || "",
          equipment: "Full Gym",
          workoutPlan: tpl?.name || "",
          physicalLimitations: me.physicalLimitations || "",
          shareProgress: this.shareProgress,
          progressSummary: this.shareProgress && progress
            ? `Latest (${progress.date}): Weight ${progress.weight || "-"}kg, BMI ${progress.bmi || "-"}`
            : ""
        };

        const history = (context.data.fitness_chats || [])
          .filter((c) => !c.uid || c.uid === myUid)
          .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
          .slice(-8)
          .map((c) => ({ role: c.role, text: c.text }));

        const res = await askAiFitnessAssistant(context, {
          message: msg,
          memberContext,
          history
        });

        if (res.quotaRemaining != null) this.quotaRemaining = res.quotaRemaining;
        if (res.dailyLimit != null) this.dailyLimit = res.dailyLimit;

        const botMsg = await context.services.data.save(collections.fitnessChats, {
          uid: myUid,
          memberId,
          role: "assistant",
          text: res.reply,
          provider: res.provider || "mock",
          createdAt: new Date().toISOString()
        });
        this.isSending = false;
        context.applyChange(collections.fitnessChats, botMsg);
      } catch (err) {
        this.isSending = false;
        context.toast(err.message || "AI Coach is unavailable right now.");
        context.refreshView();
      }
    };

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = textarea?.value || "";
      if (textarea) textarea.value = "";
      await submitQuestion(val);
    });

    root.querySelectorAll("[data-ai-quick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        submitQuestion(btn.dataset.aiQuick);
      });
    });

    root.querySelector("#ai-clear-chat-btn")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "Clear AI Coach history?",
        body: "This removes your saved chat messages from this device/workspace.",
        confirmText: "Clear Chat"
      });
      if (!ok) return;
      const myUid = context.profile?.uid || "guest-user";
      const mine = (context.data.fitness_chats || []).filter((c) => !c.uid || c.uid === myUid);
      for (const item of mine) {
        try {
          await context.services.data.remove(collections.fitnessChats, item.id);
        } catch {}
      }
      context.data.fitness_chats = (context.data.fitness_chats || []).filter((c) => c.uid && c.uid !== myUid);
      context.toast("Conversation cleared.");
      context.refreshView();
    });
  }
};

function renderMessageBubble(msg) {
  const isUser = msg.role === "user";
  const formatted = escapeHtml(msg.text || "").replace(/\n/g, "<br/>");
  return `
    <div style="
      align-self: ${isUser ? "flex-end" : "flex-start"};
      max-width: min(85%, 560px);
      padding: 10px 14px;
      border-radius: var(--r-md);
      background: ${isUser ? "var(--charcoal, #121212)" : "var(--surface)"};
      color: ${isUser ? "#ffffff" : "var(--text)"};
      border: 1px solid ${isUser ? "transparent" : "var(--line)"};
      font-size: 0.9rem;
      line-height: 1.45;
      text-align: left;
    ">
      ${formatted}
      ${!isUser && msg.provider === "mock" ? `<div style="margin-top:6px; font-size:0.72rem; opacity:0.65;">Offline / Test Coach Reply</div>` : ""}
    </div>
  `;
}
