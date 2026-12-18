// Zero-dependency rate limiter (uses KV if bound, with in-memory fallback per isolate).

const memoryBuckets = new Map();

export async function enforceRateLimit(env, key, { limit = 30, windowSeconds = 60 } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const windowKey = `rl:${key}:${Math.floor(now / windowSeconds)}`;

  if (env.GYMFLOW_KV) {
    const raw = await env.GYMFLOW_KV.get(windowKey);
    const count = raw ? Number(raw) : 0;
    if (count >= limit) {
      return { allowed: false, remaining: 0, resetIn: windowSeconds - (now % windowSeconds) };
    }
    await env.GYMFLOW_KV.put(windowKey, String(count + 1), { expirationTtl: windowSeconds + 5 });
    return { allowed: true, remaining: limit - count - 1, resetIn: windowSeconds - (now % windowSeconds) };
  }

  // Prune old keys occasionally to keep isolate memory bounded
  if (memoryBuckets.size > 500) {
    for (const [k, entry] of memoryBuckets.entries()) {
      if (entry.expiresAt <= now) memoryBuckets.delete(k);
    }
  }

  const current = memoryBuckets.get(windowKey);
  if (current && current.count >= limit) {
    return { allowed: false, remaining: 0, resetIn: current.expiresAt - now };
  }

  const nextCount = (current?.count || 0) + 1;
  memoryBuckets.set(windowKey, { count: nextCount, expiresAt: now + windowSeconds });
  return { allowed: true, remaining: Math.max(0, limit - nextCount), resetIn: windowSeconds - (now % windowSeconds) };
}
