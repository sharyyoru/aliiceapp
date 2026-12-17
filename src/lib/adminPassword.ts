import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from "crypto";

/**
 * Password hashing for the aliice admin portal (public.admin_users).
 *
 * Stored format: scrypt$<N>$<r>$<p>$<salt base64>$<hash base64>
 * Plain-text values are never accepted: anything not in this format fails.
 */

const N = 16384;
const R = 8;
const P = 1;
const KEY_LEN = 64;
const MAXMEM = 64 * 1024 * 1024;

export const MIN_ADMIN_PASSWORD_LENGTH = 12;

function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  opts: { N: number; r: number; p: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, { ...opts, maxmem: MAXMEM }, (err, key) =>
      err ? reject(err) : resolve(key)
    );
  });
}

export function validateNewAdminPassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length === 0) return "Password is required";
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > 256) return "Password is too long";
  return null;
}

export async function hashAdminPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$");
}

// Used when no admin matches, so a wrong email takes as long as a wrong password.
const DUMMY_HASH = ["scrypt", N, R, P, Buffer.alloc(16).toString("base64"), Buffer.alloc(KEY_LEN).toString("base64")].join("$");

export async function verifyAdminPassword(
  password: string,
  stored: string | null | undefined
): Promise<boolean> {
  const isHash = typeof stored === "string" && stored.startsWith("scrypt$");
  const value = isHash ? (stored as string) : DUMMY_HASH;
  const parts = value.split("$");
  if (parts.length !== 6) return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (n < 2 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4], "base64");
  const expected = Buffer.from(parts[5], "base64");
  if (expected.length === 0) return false;
  let actual: Buffer;
  try {
    actual = await scrypt(password, salt, expected.length, { N: n, r, p });
  } catch {
    return false;
  }
  const match = actual.length === expected.length && timingSafeEqual(actual, expected);
  // A plain-text or empty stored value never counts, even on a match.
  return match && isHash;
}

/** Escape LIKE wildcards so an email is matched exactly with ilike (case-insensitive). */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** One-time reset tokens: the raw token goes in the email, only its SHA-256 is stored. */
export function newResetToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashResetToken(token) };
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
