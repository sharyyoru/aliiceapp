import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

/**
 * Admin portal sessions.
 *
 * The admin_session cookie is <payload>.<signature>: payload is base64url
 * JSON { e: email, i: admin id, iat, exp }, signature is HMAC-SHA256 over it.
 * The old unsigned cookies (base64 "admin:<email>:<time>") are rejected.
 *
 * Every check also confirms in admin_users that the admin is still active
 * and has not changed their password since the session was issued.
 */

export const ADMIN_SESSION_COOKIE = "admin_session";
export const ADMIN_SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

type SessionPayload = { e: string; i: string; iat: number; exp: number };

function sessionSecret(): Buffer {
  const explicit = process.env.ADMIN_SESSION_SECRET;
  if (explicit && explicit.length >= 32) return Buffer.from(explicit);
  // Fallback: derive a separate key from the service role key, which is
  // already a server-only secret. Setting ADMIN_SESSION_SECRET is preferred.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error("No secret available for admin sessions");
  return createHmac("sha256", serviceKey).update("aliice-admin-session-v1").digest();
}

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function createAdminSessionToken(admin: { id: string; email: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    e: admin.email.toLowerCase(),
    i: admin.id,
    iat: now,
    exp: now + ADMIN_SESSION_MAX_AGE,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

function readToken(token: string): SessionPayload | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = Buffer.from(sign(encoded), "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString()) as SessionPayload;
    if (typeof payload.e !== "string" || typeof payload.i !== "string") return null;
    if (typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<{ email: string; id: string } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE);
  if (!token?.value) return null;

  let payload: SessionPayload | null;
  try {
    payload = readToken(token.value);
  } catch {
    return null;
  }
  if (!payload) return null;

  const { data: admin, error } = await supabaseAdmin
    .from("admin_users")
    .select("id, email, is_active, password_changed_at")
    .eq("id", payload.i)
    .maybeSingle();
  if (error || !admin || !admin.is_active) return null;
  if (admin.password_changed_at) {
    const changed = Math.floor(new Date(admin.password_changed_at).getTime() / 1000);
    if (payload.iat < changed) return null;
  }
  return { email: String(admin.email).toLowerCase(), id: admin.id };
}

export async function verifyAdmin(): Promise<boolean> {
  return (await getAdminSession()) !== null;
}

export async function setAdminSessionCookie(admin: { id: string; email: string }) {
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_SESSION_COOKIE, createAdminSessionToken(admin), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ADMIN_SESSION_MAX_AGE,
    path: "/",
  });
}

export async function clearAdminSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_SESSION_COOKIE);
}
