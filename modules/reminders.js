import { collections, dateLabel, daysUntil, emptyState, escapeHtml, memberStatus, nameCell, pageHeader, statusClass, today, whatsappUrl, withButtonLoading } from "./utils.js";
import { renewalsModule } from "./renewals.js";
import { getWorkerUrl, runWhatsAppScheduler, sendWhatsAppNotification } from "../lib/api-client.js";

export const remindersModule = {
  render({ data, settings }) {
    const members = (data.members || [])
      .map((member) => ({ ...member, remaining: daysUntil(member.endDate), computedStatus: memberStatus(member) }))
      .filter((member) => member.computedStatus !== "Pending" && member.remaining <= 30)
      .sort((a, b) => a.remaining - b.remaining);

    const logs = [...(data.message_logs || [])]
      .sort((a, b) => String(b.sentAt || b.createdAt || "").localeCompare(String(a.sentAt || a.createdAt || "")))
      .slice(0, 25);

    const hasWorker = Boolean(getWorkerUrl());

    return `
      ${pageHeader(
        "Payment Reminders",
        `<button class="primary-button" id="run-wa-scheduler-btn" type="button" style="display:inline-flex; align-items:center; gap:6px;">
          <span class="material-symbols-outlined" style="font-size:1.15rem;">schedule_send</span> Run Auto-Reminders
        </button>`
      )}
      <section class="panel">
        <div class="panel-heading">
          <h2>Reminder Dashboard</h2>
          <span>${members.length} due · ${hasWorker ? "WhatsApp Cloud API" : "Mock + wa.me Fallback"}</span>
        </div>
        ${
          members.length
            ? `<div class="data-table reminder-table">
                <div class="table-head"><span>Member</span><span>Expiry</span><span>Status</span><span></span></div>
                ${members.map((member) => row(member, settings)).join("")}
              </div>`
            : emptyState("No reminders due", "Upcoming renewals and expired memberships will appear here.")
        }
      </section>

      <section class="panel" style="margin-top: 18px;">
        <div class="panel-heading">
          <h2>WhatsApp Delivery Logs</h2>
          <span>${logs.length} recent</span>
        </div>
        ${
          logs.length
            ? `<div class="data-table">
                <div class="table-head"><span>Member</span><span>Type</span><span>Status</span><span>Sent</span><span></span></div>
                ${logs.map((log) => logRow(log)).join("")}
              </div>`
            : emptyState("No automated messages sent yet", "Cloud API deliveries, test dispatches, and failures appear here.")
        }
      </section>
    `;
  },
  bind(root, context) {
    root.querySelector("#run-wa-scheduler-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      await withButtonLoading(btn, async () => {
        try {
          const summary = await runWhatsAppScheduler(context);
          context.toast(`Scheduler done: ${summary.sent} sent, ${summary.skipped} skipped, ${summary.failed} failed.`);
          await context.refreshView();
        } catch (err) {
          context.toast(err.message || "Failed to run reminder scheduler.");
        }
      }, "Running...");
    });

    root.querySelectorAll("[data-wa-cloud-send]").forEach((button) => {
      button.addEventListener("click", async () => {
        const member = (context.data.members || []).find((item) => item.id === button.dataset.waCloudSend);
        if (!member) return;
        const days = daysUntil(member.endDate);
        const type = days < 0 ? "expired" : days <= 3 ? "expiry_3d" : days <= 7 ? "expiry_7d" : "expiry_reminder";
        const dedupKey = `${member.gymId || context.profile?.gymId}:${member.id}:${type}:${today()}`;

        await withButtonLoading(button, async () => {
          try {
            const res = await sendWhatsAppNotification(context, { memberId: member.id, type, dedupKey });
            if (res.ok) {
              context.toast(`WhatsApp notification (${res.status}) for ${member.fullName}.`);
            } else {
              context.toast(res.error || `Skipped (${res.status}).`);
            }
          } catch (err) {
            context.toast(err.message || "WhatsApp send failed.");
          }
        }, "Sending...");
      });
    });

    root.querySelectorAll("[data-wa-retry]").forEach((button) => {
      button.addEventListener("click", async () => {
        const log = (context.data.message_logs || []).find((l) => l.id === button.dataset.waRetry);
        if (!log) return;
        await withButtonLoading(button, async () => {
          try {
            const res = await sendWhatsAppNotification(context, {
              memberId: log.memberId,
              type: log.type,
              dedupKey: `${log.dedupKey}:retry:${Date.now()}`
            });
            context.toast(res.ok ? `Retry status: ${res.status}` : (res.error || "Retry failed."));
          } catch (err) {
            context.toast(err.message || "Retry failed.");
          }
        }, "Retrying...");
      });
    });

    root.querySelectorAll("[data-reminder-sent]").forEach((button) => {
      button.addEventListener("click", async () => {
        const member = context.data.members.find((item) => item.id === button.dataset.reminderSent);
        if (!member) return;
        const saved = await context.services.data.save(collections.reminders, {
          memberId: member.id,
          channel: "WhatsApp",
          state: "Sent",
          sentAt: new Date().toISOString(),
          message: buildMessage(member, context.settings)
        });
        context.toast("Reminder marked as sent.");
        context.applyChange(collections.reminders, saved);
      });
    });

    root.querySelectorAll("[data-action='quick-renew']").forEach((button) => {
      button.addEventListener("click", () => {
        renewalsModule.activeView = "add";
        renewalsModule.prefilledMemberId = button.dataset.memberId;
        context.navigate("renewals");
      });
    });
  }
};

function row(member, settings) {
  const message = buildMessage(member, settings);
  const days = member.remaining;
  const daysLabel = days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? "Today" : `${days}d left`;
  const daysClass = days < 0 ? "danger" : days <= 7 ? "warn" : "ok";
  const optedOut = member.whatsappOptIn === false;
  return `
    <div class="table-row">
      ${nameCell(member.fullName, optedOut ? `${member.mobile || ""} (Opted out)` : (member.mobile || ""), member.avatarUrl || "")}
      <span data-label="Expiry">
        ${dateLabel(member.endDate)}
        <small class="row-meta days-chip days-${daysClass}">${daysLabel}</small>
      </span>
      <span data-label="Status"><mark class="status ${statusClass(member.computedStatus)}">${escapeHtml(member.computedStatus)}</mark></span>
      <span class="row-actions">
        <button class="icon-btn" data-wa-cloud-send="${escapeHtml(member.id)}" title="${optedOut ? "Member opted out" : "Send via Cloud API"}" ${optedOut ? "disabled" : ""}><span class="material-symbols-outlined">bolt</span></button>
        <a class="icon-btn" href="${whatsappUrl(member, message)}" target="_blank" rel="noreferrer" title="Manual wa.me Fallback"><span class="material-symbols-outlined">send</span></a>
        <button class="icon-btn" data-reminder-sent="${escapeHtml(member.id)}" title="Mark as Sent"><span class="material-symbols-outlined">done</span></button>
        <button class="icon-btn" data-action="quick-renew" data-member-id="${escapeHtml(member.id)}" title="Renew Membership"><span class="material-symbols-outlined">autorenew</span></button>
      </span>
    </div>
  `;
}

function logRow(log) {
  const st = String(log.status || "queued");
  const badgeClass = st === "delivered" || st === "read" || st === "sent" ? "active"
    : st === "failed" ? "expired" : "expiring-soon";
  return `
    <div class="table-row">
      <span data-label="Member">
        <strong>${escapeHtml(log.memberName || log.memberId)}</strong>
        <small class="row-meta">${escapeHtml(log.phone || "")}</small>
      </span>
      <span data-label="Type">${escapeHtml(log.type || "-")}</span>
      <span data-label="Status"><mark class="status ${badgeClass}">${escapeHtml(st)}</mark>${log.errorMessage ? `<small class="row-meta">${escapeHtml(log.errorMessage)}</small>` : ""}</span>
      <span data-label="Sent">${dateLabel(log.sentAt || log.createdAt)}</span>
      <span class="row-actions">
        ${st === "failed" ? `<button class="icon-btn" data-wa-retry="${escapeHtml(log.id)}" title="Retry"><span class="material-symbols-outlined">refresh</span></button>` : ""}
      </span>
    </div>
  `;
}

function buildMessage(member, settings) {
  const expiry = dateLabel(member.endDate);
  const gymName = settings?.gymName || "your gym";
  if (daysUntil(member.endDate) < 0) {
    return `Hello ${member.fullName}, your ${gymName} membership expired on ${expiry}. Please renew to continue accessing gym facilities. Thank you.`;
  }
  return `Hello ${member.fullName}, your ${gymName} membership expires on ${expiry}. Please renew your membership to continue accessing gym facilities. Thank you.`;
}
