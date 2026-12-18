// Zero-dependency Firebase Auth ID token verifier & Firestore Service Account REST client.

const JWK_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let cachedJwks = { keys: [], expiresAt: 0 };
let cachedSaToken = { token: "", expiresAt: 0 };

function base64UrlToUint8Array(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function uint8ArrayToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function strToBase64Url(str) {
  return uint8ArrayToBase64Url(new TextEncoder().encode(str));
}

async function getFirebaseJwks() {
  const now = Date.now();
  if (cachedJwks.keys.length && now < cachedJwks.expiresAt) {
    return cachedJwks.keys;
  }
  const res = await fetch(JWK_URL);
  if (!res.ok) throw new Error("Failed to fetch Firebase public JWKs.");
  const cc = res.headers.get("cache-control") || "";
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  const data = await res.json();
  cachedJwks = { keys: data.keys || [], expiresAt: now + ttlMs };
  return cachedJwks.keys;
}

export async function verifyFirebaseIdToken(idToken, projectId) {
  if (!idToken || typeof idToken !== "string") {
    throw new Error("Missing authentication token.");
  }
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed ID token.");

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(headerB64)));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(payloadB64)));

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported token algorithm.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) throw new Error("Authentication token expired.");
  if (!payload.iat || payload.iat > nowSec + 300) throw new Error("Invalid token issued-at time.");
  if (projectId) {
    if (payload.aud !== projectId) throw new Error("Token audience mismatch.");
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Token issuer mismatch.");
  }
  if (!payload.sub || typeof payload.sub !== "string") throw new Error("Invalid token subject.");

  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("Unable to find matching Firebase signing key.");

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBytes = base64UrlToUint8Array(sigB64);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sigBytes, signedBytes);
  if (!valid) throw new Error("Invalid authentication token signature.");

  return {
    uid: payload.sub,
    email: payload.email || "",
    emailVerified: Boolean(payload.email_verified),
    name: payload.name || ""
  };
}

function pemToArrayBuffer(pem) {
  const clean = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function getGoogleAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedSaToken.token && now < cachedSaToken.expiresAt - 60) {
    return cachedSaToken.token;
  }
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) {
    throw new Error("Missing FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY Worker secret.");
  }

  const header = strToBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = strToBase64Url(JSON.stringify({
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));

  const signingKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(env.FIREBASE_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    new TextEncoder().encode(`${header}.${claim}`)
  );
  const jwt = `${header}.${claim}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(jwt)}`
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`Service account auth failed: ${tokenData.error_description || tokenRes.status}`);
  }
  cachedSaToken = { token: tokenData.access_token, expiresAt: now + Number(tokenData.expires_in || 3600) };
  return cachedSaToken.token;
}

export function fromFsValue(v) {
  if (!v || "nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return Boolean(v.booleanValue);
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFsValue);
  if ("mapValue" in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      out[k] = fromFsValue(val);
    }
    return out;
  }
  return null;
}

export function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "string") return { stringValue: val };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFsValue) } };
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFsDoc(doc) {
  if (!doc || !doc.fields) return null;
  const id = doc.name ? doc.name.split("/").pop() : "";
  const out = { id };
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

export function createFirestoreClient(env) {
  const projectId = env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error("Missing FIREBASE_PROJECT_ID configuration.");
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

  async function headers() {
    const token = await getGoogleAccessToken(env);
    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };
  }

  return {
    async getDoc(collection, id) {
      const res = await fetch(`${base}/${collection}/${encodeURIComponent(id)}`, {
        headers: await headers()
      });
      if (res.status === 404) return null;
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Firestore GET ${collection}/${id} failed`);
      return fromFsDoc(data);
    },

    async setDoc(collection, id, obj) {
      const fields = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) fields[k] = toFsValue(v);
      }
      const res = await fetch(`${base}/${collection}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: await headers(),
        body: JSON.stringify({ fields })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Firestore PATCH ${collection}/${id} failed`);
      return fromFsDoc(data);
    },

    async query(collection, filters = [], limit = 100) {
      const structuredQuery = {
        from: [{ collectionId: collection }],
        limit
      };
      if (filters.length === 1) {
        const [f] = filters;
        structuredQuery.where = {
          fieldFilter: {
            field: { fieldPath: f.field },
            op: f.op || "EQUAL",
            value: toFsValue(f.value)
          }
        };
      } else if (filters.length > 1) {
        structuredQuery.where = {
          compositeFilter: {
            op: "AND",
            filters: filters.map((f) => ({
              fieldFilter: {
                field: { fieldPath: f.field },
                op: f.op || "EQUAL",
                value: toFsValue(f.value)
              }
            }))
          }
        };
      }
      const res = await fetch(`${base}:runQuery`, {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ structuredQuery })
      });
      const rows = await res.json();
      if (!res.ok) throw new Error(rows?.[0]?.error?.message || "Firestore runQuery failed");
      return (rows || []).filter((r) => r.document).map((r) => fromFsDoc(r.document));
    }
  };
}
