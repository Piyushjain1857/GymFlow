// Safe offline action queue & reconnection reconciler.
// Only safe member-owned wellness/log collections may be queued offline.
// Online-only operations (Razorpay payments, QR check-in verification, WhatsApp Cloud API,
// and Gemini AI requests) are NEVER queued or faked offline.

const SAFE_OFFLINE_COLLECTIONS = new Set([
  "workout_logs",
  "workout_schedules",
  "diet_plans",
  "progress_records"
]);

function queueKey(uid) {
  return `gymflow.offline_queue.${uid || "anon"}`;
}

export function isSafeOfflineCollection(collectionName) {
  return SAFE_OFFLINE_COLLECTIONS.has(collectionName);
}

export function getOfflineQueue(uid) {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(queueKey(uid));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(uid, list) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(queueKey(uid), JSON.stringify(list.slice(-100)));
}

export function enqueueSafeOperation(uid, { collection, action = "save", payload }) {
  if (!isSafeOfflineCollection(collection)) {
    throw new Error(`'${collection}' cannot be modified offline. Please reconnect and try again.`);
  }
  const queue = getOfflineQueue(uid);
  const entry = {
    queueId: `oq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    collection,
    action,
    payload,
    queuedAt: new Date().toISOString()
  };
  queue.push(entry);
  saveOfflineQueue(uid, queue);
  return entry;
}

export async function reconcileOfflineQueue({ uid, dataService, onSynced }) {
  const queue = getOfflineQueue(uid);
  if (!queue.length) return { synced: 0, remaining: 0 };

  const remaining = [];
  let synced = 0;

  for (const item of queue) {
    if (!isSafeOfflineCollection(item.collection)) continue;
    try {
      if (item.action === "remove" && item.payload?.id) {
        await dataService.remove(item.collection, item.payload.id);
      } else {
        const saved = await dataService.save(item.collection, item.payload);
        onSynced?.(item.collection, saved);
      }
      synced += 1;
    } catch (err) {
      console.warn("Offline queue item deferred:", item.collection, err?.message);
      remaining.push(item);
    }
  }

  saveOfflineQueue(uid, remaining);
  return { synced, remaining: remaining.length };
}
