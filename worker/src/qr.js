// QR Attendance backend handlers with SHA-256 hashed revocable tokens,
// replay/duplicate protection, and server-side membership validation.

export const QR_TTL_SECONDS = 300; // 5 minutes

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generateRandomToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function parseQrPayload(raw) {
  const str = String(raw || "").trim();
  if (!str) return null;
  if (str.startsWith("GFQR1:")) {
    const [, gymId, token] = str.split(":");
    if (!gymId || !token || token.length < 16) return null;
    return { gymId, token };
  }
  if (/^[A-Za-z0-9_-]{16,128}$/.test(str)) {
    return { gymId: null, token: str };
  }
  return null;
}

export function localTodayIso(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validateQrTokenState(tokenDoc, expectedGymId, nowMs = Date.now()) {
  if (!tokenDoc) return { ok: false, code: 404, error: "Invalid QR code." };
  if (expectedGymId && tokenDoc.gymId !== expectedGymId) {
    return { ok: false, code: 403, error: "QR code belongs to a different gym." };
  }
  if (tokenDoc.revoked) {
    return { ok: false, code: 401, error: "This QR pass has been revoked. Ask member to refresh." };
  }
  const expMs = Date.parse(tokenDoc.expiresAt || "");
  if (!expMs || expMs <= nowMs) {
    return { ok: false, code: 401, error: "QR pass expired. Ask member to refresh." };
  }
  return { ok: true };
}

export function validateMembershipForCheckin(member, todayStr) {
  if (!member) return { ok: false, code: 404, error: "Member record not found." };
  if (member.status === "Pending") return { ok: false, code: 403, error: "Membership is pending approval." };
  if (member.status === "Paused") return { ok: false, code: 403, error: "Membership is currently paused." };
  if (member.status === "Suspended") return { ok: false, code: 403, error: "Membership is suspended." };
  if (member.endDate && String(member.endDate) < todayStr) {
    return { ok: false, code: 403, error: `Membership expired on ${member.endDate}.` };
  }
  if (!member.endDate && member.status === "Expired") {
    return { ok: false, code: 403, error: "Membership has expired." };
  }
  return { ok: true, status: member.status || "Active" };
}

export async function handleQrIssue({ fs, userDoc }) {
  const members = await fs.query("members", [
    { field: "gymId", value: userDoc.gymId },
    { field: "uid", value: userDoc.uid }
  ], 5);
  const member = members[0];
  if (!member) {
    return { status: 404, body: { error: "No member profile linked to this account." } };
  }

  const todayStr = localTodayIso();
  const check = validateMembershipForCheckin(member, todayStr);
  if (!check.ok) {
    return { status: check.code, body: { error: check.error, membershipStatus: member.status, endDate: member.endDate || "" } };
  }

  // Revoke any existing active tokens for this member
  const existing = await fs.query("qr_tokens", [
    { field: "gymId", value: userDoc.gymId },
    { field: "memberId", value: member.id }
  ], 20);
  await Promise.all(
    existing
      .filter((t) => !t.revoked)
      .map((t) => fs.setDoc("qr_tokens", t.id, { ...t, revoked: true, revokedAt: new Date().toISOString() }))
  );

  const rawToken = generateRandomToken();
  const tokenHash = await sha256Hex(rawToken);
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + QR_TTL_SECONDS * 1000).toISOString();

  await fs.setDoc("qr_tokens", tokenHash, {
    id: tokenHash,
    tokenHash,
    gymId: userDoc.gymId,
    memberId: member.id,
    uid: userDoc.uid,
    revoked: false,
    issuedAt,
    expiresAt
  });

  return {
    status: 200,
    body: {
      qrPayload: `GFQR1:${userDoc.gymId}:${rawToken}`,
      token: rawToken,
      memberId: member.id,
      issuedAt,
      expiresAt,
      ttlSeconds: QR_TTL_SECONDS
    }
  };
}

export async function handleQrRevoke({ fs, userDoc }) {
  const members = await fs.query("members", [
    { field: "gymId", value: userDoc.gymId },
    { field: "uid", value: userDoc.uid }
  ], 5);
  const member = members[0];
  if (!member) return { status: 404, body: { error: "Member profile not found." } };

  const existing = await fs.query("qr_tokens", [
    { field: "gymId", value: userDoc.gymId },
    { field: "memberId", value: member.id }
  ], 20);

  const now = new Date().toISOString();
  let revokedCount = 0;
  for (const t of existing) {
    if (!t.revoked) {
      await fs.setDoc("qr_tokens", t.id, { ...t, revoked: true, revokedAt: now });
      revokedCount += 1;
    }
  }

  return { status: 200, body: { ok: true, revokedCount } };
}

export async function handleQrCheckin({ fs, userDoc, body }) {
  if (userDoc.role !== "owner" && userDoc.role !== "trainer") {
    return { status: 403, body: { error: "Only gym owners or trainers can scan check-ins." } };
  }

  const parsed = parseQrPayload(body?.qrPayload || body?.token);
  if (!parsed) {
    return { status: 400, body: { error: "Invalid QR payload format." } };
  }
  if (parsed.gymId && parsed.gymId !== userDoc.gymId) {
    return { status: 403, body: { error: "QR code belongs to another gym." } };
  }

  const tokenHash = await sha256Hex(parsed.token);
  const tokenDoc = await fs.getDoc("qr_tokens", tokenHash);
  const tokenCheck = validateQrTokenState(tokenDoc, userDoc.gymId);
  if (!tokenCheck.ok) {
    return { status: tokenCheck.code, body: { error: tokenCheck.error } };
  }

  const member = await fs.getDoc("members", tokenDoc.memberId);
  if (!member || member.gymId !== userDoc.gymId) {
    return { status: 404, body: { error: "Member not found in this gym." } };
  }

  const now = new Date();
  const todayStr = String(body?.clientDate || "").match(/^\d{4}-\d{2}-\d{2}$/)
    ? body.clientDate
    : localTodayIso(now);

  const membershipCheck = validateMembershipForCheckin(member, todayStr);
  if (!membershipCheck.ok) {
    return {
      status: membershipCheck.code,
      body: {
        error: membershipCheck.error,
        memberName: member.fullName || "Member",
        membershipStatus: member.status || "Expired",
        endDate: member.endDate || ""
      }
    };
  }

  // Duplicate check-in prevention (one QR check-in per member per day)
  const existingToday = await fs.query("attendance", [
    { field: "gymId", value: userDoc.gymId },
    { field: "memberId", value: member.id },
    { field: "date", value: todayStr }
  ], 5);

  if (existingToday.length > 0) {
    return {
      status: 409,
      body: {
        error: `${member.fullName} has already checked in today (${todayStr}).`,
        duplicate: true,
        memberName: member.fullName || "Member",
        membershipStatus: membershipCheck.status,
        endDate: member.endDate || ""
      }
    };
  }

  const nowIso = now.toISOString();
  const timeStr = String(body?.clientTime || "").match(/^\d{2}:\d{2}$/)
    ? body.clientTime
    : nowIso.slice(11, 16);

  const attId = `att_qr_${crypto.randomUUID().slice(0, 8)}`;
  const attendanceDoc = {
    id: attId,
    gymId: userDoc.gymId,
    memberId: member.id,
    uid: member.uid || "",
    date: todayStr,
    time: timeStr,
    trainerId: member.assignedTrainer || "",
    method: "qr",
    verifiedBy: userDoc.uid,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await fs.setDoc("attendance", attId, attendanceDoc);
  // Single-use token rotation: mark consumed after valid check-in to prevent replay
  await fs.setDoc("qr_tokens", tokenDoc.id, {
    ...tokenDoc,
    revoked: true,
    lastUsedAt: nowIso,
    usedBy: userDoc.uid
  });

  return {
    status: 200,
    body: {
      ok: true,
      memberId: member.id,
      memberName: member.fullName || "Member",
      membershipStatus: membershipCheck.status,
      endDate: member.endDate || "",
      attendance: attendanceDoc
    }
  };
}
