/**
 * Argon2id in pure JavaScript (@noble/hashes, independently audited), producing and verifying the
 * standard PHC strings the old Node `argon2` package wrote. Existing users' hashes in Neon therefore
 * keep working unchanged: nothing is re-hashed or migrated.
 *
 *   $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
 *
 * Parameters match the previous server exactly (19 MiB, 2 passes, 1 lane). This is CPU heavy
 * (~0.3 s), which is why it only ever runs inside HasherDO: Workers Free allows 10 ms CPU per
 * request, a Durable Object allows 30 s.
 */
import { argon2id } from "@noble/hashes/argon2.js";

export const ARGON2_PARAMS = Object.freeze({ m: 19_456, t: 2, p: 1, version: 0x13, saltBytes: 16, hashBytes: 32 });

// Verification refuses hashes asking for more work than we would ever have created.
const MAX_MEMORY_KIB = 64 * 1024;
const MAX_PASSES = 6;
const MAX_LANES = 4;

const encoder = new TextEncoder();

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=+$/, "");
}

function b64decode(text: string): Uint8Array {
  const padded = text + "=".repeat((4 - (text.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const secretKey = (secret?: string) => (secret ? encoder.encode(secret) : undefined);

export function hashPassword(password: string, secret?: string): string {
  const salt = crypto.getRandomValues(new Uint8Array(ARGON2_PARAMS.saltBytes));
  const { m, t, p, version, hashBytes } = ARGON2_PARAMS;
  const tag = argon2id(encoder.encode(password), salt, { t, m, p, version, dkLen: hashBytes, key: secretKey(secret) });
  return `$argon2id$v=${version}$m=${m},t=${t},p=${p}$${b64encode(salt)}$${b64encode(tag)}`;
}

/** Never throws: malformed or unsupported hashes simply don't verify. */
export function verifyPassword(phc: string, password: string, secret?: string): boolean {
  try {
    const [empty, alg, v, params, salt, tag] = phc.split("$");
    if (empty !== "" || alg !== "argon2id" || !params || !salt || !tag) return false;
    const version = Number(v?.replace("v=", ""));
    const map = Object.fromEntries(params.split(",").map((kv) => kv.split("=")));
    const m = Number(map.m);
    const t = Number(map.t);
    const p = Number(map.p);
    if (![version, m, t, p].every(Number.isInteger)) return false;
    if (m > MAX_MEMORY_KIB || t > MAX_PASSES || p > MAX_LANES || m < 8 || t < 1 || p < 1) return false;
    const expected = b64decode(tag);
    const actual = argon2id(encoder.encode(password), b64decode(salt), {
      t,
      m,
      p,
      version,
      dkLen: expected.length,
      key: secretKey(secret),
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
