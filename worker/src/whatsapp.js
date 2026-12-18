// Official Meta WhatsApp Cloud API integration, notification scheduler,
// consent/opt-out enforcement, duplicate suppression, and webhook status tracking.

import { constantTimeEqual, hmacSha256Hex } from "./razorpay.js";

export const NOTIFICATION_TYPES = [
  "welcome",
  "expiry_reminder",
  "expiry_7d",
  "expiry_3d",
  "expired",
  "payment_success",
  "payment_pending",
  "renewal_confirm",
  "birthday"
];

export const TEMPLATE_MAP = {
  welcome: "gymflow_welcome",
  expiry_reminder: "gymflow_expiry_reminder",
  expiry_7d: "gymflow_expiry_7d",
  expiry_3d: "gymflow_expiry_3d",
  expired: "gymflow_expired",
  payment_success: "gymflow_payment_success",
  payment_pending: "gymflow_payment_pending",
  renewal_confirm: "gymflow_renewal_confirm",
  birthday: "gymflow_birthday"
};

export function normalizeE164(phone, defaultCountryCode = "91") {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `${defaultCountryCode}${digits.slice(1)}`;
  return digits;
}

export function isNotificationEnabled(settings, type) {
  const toggles = settings?.notifications;
  if (!toggles || typeof toggles !== "object") return true;
  if (type in toggles) return Boolean(toggles[type]);
  return true;
}

export function buildTemplateComponents({ type, member, gymName, extra = {} }) {
  const name = member?.fullName || "Member";
  const expiry = member?.endDate || "-";
  const amount = extra.amount != null ? String(extra.amount) : "";
  const params = [name, gymName || "Grip Gym"];
  if (["expiry_reminder", "expiry_7d", "expiry_3d", "expired", "renewal_confirm"].includes(type)) {
    params.push(expiry);
  }
  if (["payment_success", "payment_pending", "renewal_confirm"].includes(type) && amount) {
    params.push(amount);
  }
  return [
    {
      type: "body",
      parameters: params.map((text) => ({ type: "text", text: String(text) }))
    }
  ];
}

export function buildFallbackMessage({ type, member, gymName, extra = {} }) {
  const name = member?.fullName || "Member";
  const gym = gymName || "your gym";
  const expiry = member?.endDate || "-";
  switch (type) {
    case "welcome":
      return `Welcome to ${gym}, ${name}! Your fitness journey starts today.`;
    case "expiry_7d":
      return `Hi ${name}, your ${gym} membership expires in 7 days (${expiry}). Renew early to keep your streak active!`;
    case "expiry_3d":
      return `Reminder: Hi ${name}, your ${gym} membership expires in 3 days (${expiry}).`;
    case "expired":
      return `Hi ${name}, your ${gym} membership expired on ${expiry}. Renew to resume check-ins.`;
    case "payment_success":
      return `Thank you ${name}! Payment of ₹${extra.amount || ""} received by ${gym}.`;
    case "payment_pending":
      return `Hi ${name}, you have a pending payment at ${gym}. Please settle it at your convenience.`;
    case "renewal_confirm":
      return `Renewed! Hi ${name}, your ${gym} membership is active until ${expiry}.`;
    case "birthday":
      return `Happy Birthday ${name}! Wishing you strength and great health from ${gym}!`;
    default:
      return `Hi ${name}, your ${gym} membership expires on ${expiry}. Please renew to continue.`;
  }
}

async function sendMetaTemplateRequest({ env, to, templateName, components, fetchImpl = fetch }) {
  const url = `https://graph.facebook.com/v20.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const payload = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: env.WHATSAPP_TEMPLATE_LANG || "en" },
      components
    }
  };

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.messages?.[0]?.id) {
        return {
          ok: true,
          status: "sent", // Sent to Meta API; real delivery comes via webhook
          providerMessageId: data.messages[0].id,
          attempts: attempt
        };
      }
      lastError = data?.error?.message || `Meta API HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429) {
        return { ok: false, status: "failed", error: lastError, attempts: attempt };
      }
    } catch (err) {
      lastError = err?.message || "Network error calling Meta API";
    }
  }
  return { ok: false, status: "failed", error: lastError || "Meta API request failed", attempts: 3 };
}

export async function dispatchWhatsAppNotification({
  fs,
  env = {},
  gymId,
  settings,
  member,
  type,
  dedupKey,
  extra = {},
  fetchImpl = fetch
}) {
  if (!NOTIFICATION_TYPES.includes(type)) {
    return { ok: false, status: "invalid_type", error: `Unknown notification type: ${type}` };
  }
  if (!member || member.gymId !== gymId) {
    return { ok: false, status: "not_found", error: "Member not found." };
  }
  if (member.whatsappOptIn === false) {
    return { ok: false, skipped: true, status: "skipped_opt_out", error: "Member opted out of WhatsApp notifications." };
  }
  if (!isNotificationEnabled(settings, type)) {
    return { ok: false, skipped: true, status: "skipped_disabled", error: `Notification type '${type}' is disabled.` };
  }

  const phone = normalizeE164(member.whatsappNumber || member.mobile);
  if (!phone || phone.length < 10) {
    return { ok: false, status: "invalid_phone", error: "Member has no valid WhatsApp phone number." };
  }

  if (dedupKey) {
    const existing = await fs.query("message_logs", [
      { field: "gymId", value: gymId },
      { field: "dedupKey", value: dedupKey }
    ], 5);
    if (existing.some((log) => log.status !== "failed")) {
      return { ok: false, duplicate: true, status: "skipped_duplicate", error: "Duplicate reminder prevented." };
    }
  }

  const templateName = TEMPLATE_MAP[type];
  const previewText = buildFallbackMessage({ type, member, gymName: settings?.gymName, extra });
  const nowIso = new Date().toISOString();
  const hasMetaCreds = Boolean(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN);

  let sendResult;
  if (hasMetaCreds) {
    const components = buildTemplateComponents({ type, member, gymName: settings?.gymName, extra });
    sendResult = await sendMetaTemplateRequest({ env, to: phone, templateName, components, fetchImpl });
  } else {
    sendResult = {
      ok: true,
      status: "mock_sent",
      providerMessageId: `wamid.mock_${crypto.randomUUID().slice(0, 10)}`,
      attempts: 1
    };
  }

  const logId = `msg_${crypto.randomUUID().slice(0, 10)}`;
  const logDoc = {
    id: logId,
    gymId,
    uid: member.uid || "",
    memberId: member.id,
    memberName: member.fullName || "",
    phone,
    type,
    templateName,
    channel: "whatsapp_cloud",
    dedupKey: dedupKey || "",
    status: sendResult.status,
    providerMessageId: sendResult.providerMessageId || "",
    retryCount: (sendResult.attempts || 1) - 1,
    errorMessage: sendResult.error || "",
    previewText,
    sentAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await fs.setDoc("message_logs", logId, logDoc);
  return { ok: sendResult.ok, log: logDoc, status: sendResult.status, error: sendResult.error || "" };
}

export function diffDaysIso(endDateStr, todayStr) {
  if (!endDateStr) return null;
  const end = Date.parse(`${endDateStr}T00:00:00Z`);
  const now = Date.parse(`${todayStr}T00:00:00Z`);
  if (Number.isNaN(end) || Number.isNaN(now)) return null;
  return Math.round((end - now) / 86400000);
}

export async function runGymReminderSchedule({ fs, env = {}, gymId, todayStr, fetchImpl = fetch }) {
  const settings = await fs.getDoc("gym_settings", gymId);
  const members = await fs.query("members", [{ field: "gymId", value: gymId }], 500);
  const payments = await fs.query("payments", [{ field: "gymId", value: gymId }], 500);

  const pendingMemberIds = new Set(
    payments.filter((p) => p.status === "Pending" || p.status === "Partial").map((p) => p.memberId)
  );
  const mmdd = todayStr.slice(5, 10);
  const results = [];

  for (const member of members) {
    if (member.status === "Pending" || member.status === "Paused" || member.status === "Suspended") continue;
    const days = diffDaysIso(member.endDate, todayStr);

    if (days === 7) {
      results.push(await dispatchWhatsAppNotification({
        fs, env, gymId, settings, member,
        type: "expiry_7d",
        dedupKey: `${gymId}:${member.id}:expiry_7d:${member.endDate}`,
        fetchImpl
      }));
    } else if (days === 3) {
      results.push(await dispatchWhatsAppNotification({
        fs, env, gymId, settings, member,
        type: "expiry_3d",
        dedupKey: `${gymId}:${member.id}:expiry_3d:${member.endDate}`,
        fetchImpl
      }));
    } else if (days === 0 || days === -1) {
      results.push(await dispatchWhatsAppNotification({
        fs, env, gymId, settings, member,
        type: "expired",
        dedupKey: `${gymId}:${member.id}:expired:${member.endDate}`,
        fetchImpl
      }));
    }

    if (pendingMemberIds.has(member.id)) {
      results.push(await dispatchWhatsAppNotification({
        fs, env, gymId, settings, member,
        type: "payment_pending",
        dedupKey: `${gymId}:${member.id}:payment_pending:${todayStr.slice(0, 7)}`,
        fetchImpl
      }));
    }

    if (member.dateOfBirth && String(member.dateOfBirth).slice(5, 10) === mmdd) {
      results.push(await dispatchWhatsAppNotification({
        fs, env, gymId, settings, member,
        type: "birthday",
        dedupKey: `${gymId}:${member.id}:birthday:${todayStr.slice(0, 4)}`,
        fetchImpl
      }));
    }
  }

  return {
    gymId,
    date: todayStr,
    processed: results.length,
    sent: results.filter((r) => r.ok).length,
    skipped: results.filter((r) => r.skipped || r.duplicate).length,
    failed: results.filter((r) => !r.ok && !r.skipped && !r.duplicate).length,
    results
  };
}

export async function handleWhatsAppWebhook({ fs, env, rawBody, signatureHeader }) {
  if (env.WHATSAPP_APP_SECRET) {
    const provided = String(signatureHeader || "").replace(/^sha256=/, "");
    const expected = await hmacSha256Hex(env.WHATSAPP_APP_SECRET, rawBody);
    if (!constantTimeEqual(expected, provided)) {
      return { status: 401, body: { error: "Invalid Meta webhook signature." } };
    }
  }

  const payload = JSON.parse(rawBody || "{}");
  let updated = 0;

  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const statuses = change?.value?.statuses || [];
      for (const st of statuses) {
        const msgId = st?.id;
        const status = st?.status; // sent | delivered | read | failed
        if (!msgId || !status) continue;
        const logs = await fs.query("message_logs", [{ field: "providerMessageId", value: msgId }], 2);
        for (const log of logs) {
          await fs.setDoc("message_logs", log.id, {
            ...log,
            status,
            errorMessage: st?.errors?.[0]?.message || log.errorMessage || "",
            updatedAt: new Date().toISOString()
          });
          updated += 1;
        }
      }
    }
  }

  return { status: 200, body: { ok: true, updated } };
}
