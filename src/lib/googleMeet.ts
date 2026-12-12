/**
 * Google Meet REST API v2 video calls for clinic appointments.
 *
 * Uses OAuth2 (defaulting to wilson@aliice.app) with scope
 * `https://www.googleapis.com/auth/meetings.space.created` and creates one
 * Meet space per appointment via `POST https://meet.googleapis.com/v2/spaces`
 * with `config.accessType = "OPEN"`, storing `meet_url` and `meet_space_name`
 * on the appointment.
 *
 * Reuses the Google OAuth client and redirect URI of `/api/admin/gmail/callback`
 * (see gmail.ts), so no extra Google Cloud redirect URI is needed.
 */

import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  GOOGLE_OAUTH_REDIRECT_URI,
  MEET_SPACE_SCOPE,
  isGmailConfigured,
  getGoogleEmail,
  getValidAccessToken,
  hasMeetSpaceScope,
} from "@/lib/gmail";

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const MEET_SPACES_API = "https://meet.googleapis.com/v2/spaces";
const STATE_TTL_MS = 15 * 60 * 1000;

export const DEFAULT_MEET_ACCOUNT_EMAIL =
  process.env.GOOGLE_MEET_ACCOUNT_EMAIL || "wilson@aliice.app";

export const MEET_SCOPES = [
  MEET_SPACE_SCOPE,
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
];

export { MEET_SPACE_SCOPE, hasMeetSpaceScope };
export const isGoogleMeetConfigured = isGmailConfigured;

// ─── Auth helpers ─────────────────────────────────────────────────────────────
export async function getRequestUserId(request: Request): Promise<string | null> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const { data } = await createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-key",
  ).auth.getUser(token);
  return data.user?.id ?? null;
}

export async function getUserOrganizationIds(userId: string): Promise<string[]> {
  const { data } = await supabaseAdmin
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("is_active", true);
  return (data || []).map((r: { organization_id: string }) => r.organization_id);
}

/** Connection owner: the user's organization, falling back to the user. */
export async function resolveOwnerKey(userId: string, organizationId?: string | null): Promise<string> {
  const orgIds = await getUserOrganizationIds(userId);
  if (organizationId && orgIds.includes(organizationId)) return `org:${organizationId}`;
  if (orgIds.length > 0) return `org:${orgIds[0]}`;
  return `user:${userId}`;
}

// ─── OAuth state (HMAC-signed so the owner can't be forged) ───────────────────
type MeetState = { k: "meet"; o: string; u: string; r: string; t: number; n: string };

/** Ties the OAuth flow to the browser that started it (blocks forwarded consent links). */
export const MEET_NONCE_COOKIE = "aliice_meet_nonce";

function sign(payload: string): string {
  return crypto.createHmac("sha256", GOOGLE_CLIENT_SECRET || "aliice").update(payload).digest("base64url");
}

export function createMeetState(ownerKey: string, userId: string, returnTo: string, nonce: string): string {
  const state: MeetState = { k: "meet", o: ownerKey, u: userId, r: returnTo, t: Date.now(), n: nonce };
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function parseMeetState(raw: string): MeetState | null {
  const [payload, signature] = raw.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  if (
    signature.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  ) {
    return null;
  }
  try {
    const state = JSON.parse(Buffer.from(payload, "base64url").toString()) as MeetState;
    if (state.k !== "meet" || Date.now() - state.t > STATE_TTL_MS) return null;
    return state;
  } catch {
    return null;
  }
}

export function getMeetAuthUrl(state: string, loginHint: string = DEFAULT_MEET_ACCOUNT_EMAIL): string {
  const url = new URL(OAUTH_AUTH_URL);
  url.searchParams.set("client_id", GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", GOOGLE_OAUTH_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", MEET_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);
  if (loginHint) url.searchParams.set("login_hint", loginHint);
  return url.toString();
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, ...params }),
  });
  return (await res.json()) as TokenResponse;
}

/** Handles the OAuth callback for a Meet connection. Returns redirect target. */
export async function handleMeetCallback(
  origin: string,
  state: MeetState,
  code: string | null,
  oauthError: string | null,
  browserNonce: string | null
): Promise<URL> {
  const target = new URL(state.r || "/settings?tab=google-meet", origin);
  if (!state.n || !browserNonce || browserNonce !== state.n) {
    target.searchParams.set("meet", "error");
    target.searchParams.set("reason", "session_mismatch");
    return target;
  }
  if (oauthError || !code) {
    target.searchParams.set("meet", "error");
    target.searchParams.set("reason", oauthError || "missing_code");
    return target;
  }

  const tokens = await tokenRequest({
    code,
    redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
    grant_type: "authorization_code",
  });
  if (!tokens.access_token) {
    target.searchParams.set("meet", "error");
    target.searchParams.set("reason", tokens.error || "token_exchange_failed");
    return target;
  }
  if (!hasMeetSpaceScope(tokens.scope)) {
    target.searchParams.set("meet", "error");
    target.searchParams.set("reason", "meet_permission_not_granted");
    return target;
  }

  const googleEmail = await getGoogleEmail(tokens.access_token);
  const record: Record<string, unknown> = {
    owner_key: state.o,
    google_email: googleEmail || DEFAULT_MEET_ACCOUNT_EMAIL,
    access_token: tokens.access_token,
    token_expiry: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
    scope: tokens.scope ?? null,
    connected_by: state.u,
    updated_at: new Date().toISOString(),
  };
  if (tokens.refresh_token) record.refresh_token = tokens.refresh_token;

  const { error } = await supabaseAdmin.from("google_meet_connections").upsert(record, { onConflict: "owner_key" });
  if (error) {
    console.error("[google-meet] failed to store connection:", error);
    target.searchParams.set("meet", "error");
    target.searchParams.set("reason", "storage_failed");
    return target;
  }
  target.searchParams.set("meet", "connected");
  return target;
}

// ─── Connection storage ───────────────────────────────────────────────────────
export type MeetConnection = {
  owner_key: string;
  google_email: string;
  access_token: string | null;
  refresh_token: string | null;
  token_expiry: string | null;
  scope: string | null;
};

export async function getMeetConnection(ownerKey: string): Promise<MeetConnection | null> {
  const { data, error } = await supabaseAdmin
    .from("google_meet_connections")
    .select("owner_key, google_email, access_token, refresh_token, token_expiry, scope")
    .eq("owner_key", ownerKey)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as MeetConnection) || null;
}

/**
 * Finds the best available Meet connection: first the caller's `ownerKey`,
 * then any `google_meet_connections` row for `wilson@aliice.app`, then an
 * `admin_gmail_accounts` row for `wilson@aliice.app`.
 */
export async function getEffectiveMeetConnection(
  ownerKey?: string | null
): Promise<{
  source: "google_meet_connections" | "admin_gmail_accounts";
  ownerKey: string;
  googleEmail: string;
  hasScope: boolean;
  connected: boolean;
  conn?: MeetConnection;
  adminEmail?: string;
} | null> {
  let scopeMissingFallback: {
    source: "google_meet_connections" | "admin_gmail_accounts";
    ownerKey: string;
    googleEmail: string;
    hasScope: boolean;
    connected: boolean;
    conn?: MeetConnection;
    adminEmail?: string;
  } | null = null;

  // 1. Direct owner connection in google_meet_connections
  if (ownerKey) {
    try {
      const direct = await getMeetConnection(ownerKey);
      if (direct?.refresh_token) {
        const hasScope = hasMeetSpaceScope(direct.scope);
        const entry = {
          source: "google_meet_connections" as const,
          ownerKey: direct.owner_key,
          googleEmail: direct.google_email,
          hasScope,
          connected: true,
          conn: direct,
        };
        if (hasScope) return entry;
        scopeMissingFallback = entry;
      }
    } catch {
      // ignore and try fallback
    }
  }

  // 2. Fallback: google_meet_connections row for DEFAULT_MEET_ACCOUNT_EMAIL (wilson@aliice.app)
  try {
    const { data: emailRows } = await supabaseAdmin
      .from("google_meet_connections")
      .select("owner_key, google_email, access_token, refresh_token, token_expiry, scope")
      .ilike("google_email", DEFAULT_MEET_ACCOUNT_EMAIL)
      .not("refresh_token", "is", null)
      .limit(5);
    for (const row of (emailRows || []) as MeetConnection[]) {
      const hasScope = hasMeetSpaceScope(row.scope);
      const entry = {
        source: "google_meet_connections" as const,
        ownerKey: row.owner_key,
        googleEmail: row.google_email,
        hasScope,
        connected: true,
        conn: row,
      };
      if (hasScope) return entry;
      if (!scopeMissingFallback) scopeMissingFallback = entry;
    }
  } catch {
    // ignore and try admin_gmail_accounts
  }

  // 3. Fallback: admin_gmail_accounts row for DEFAULT_MEET_ACCOUNT_EMAIL (wilson@aliice.app)
  try {
    const { data: adminRows } = await supabaseAdmin
      .from("admin_gmail_accounts")
      .select("admin_email, google_email, refresh_token, scope")
      .or(`google_email.ilike.${DEFAULT_MEET_ACCOUNT_EMAIL},admin_email.ilike.${DEFAULT_MEET_ACCOUNT_EMAIL}`)
      .not("refresh_token", "is", null)
      .limit(5);
    for (const row of (adminRows || []) as Array<{
      admin_email: string;
      google_email: string;
      refresh_token: string | null;
      scope: string | null;
    }>) {
      const hasScope = hasMeetSpaceScope(row.scope);
      const entry = {
        source: "admin_gmail_accounts" as const,
        ownerKey: `admin:${row.admin_email}`,
        googleEmail: row.google_email,
        hasScope,
        connected: true,
        adminEmail: row.admin_email,
      };
      if (hasScope) return entry;
      if (!scopeMissingFallback) scopeMissingFallback = entry;
    }
  } catch {
    // ignore
  }

  return scopeMissingFallback;
}

export async function deleteMeetConnection(ownerKey: string): Promise<void> {
  await supabaseAdmin.from("google_meet_connections").delete().eq("owner_key", ownerKey);
}

async function refreshMeetConnectionToken(conn: MeetConnection): Promise<string | null> {
  const now = Date.now();
  const expiry = conn.token_expiry ? new Date(conn.token_expiry).getTime() : 0;
  if (conn.access_token && expiry - 60_000 > now) return conn.access_token;
  if (!conn.refresh_token) return null;

  const refreshed = await tokenRequest({ refresh_token: conn.refresh_token, grant_type: "refresh_token" });
  if (!refreshed.access_token) {
    console.error("[google-meet] token refresh failed:", refreshed.error, refreshed.error_description);
    return null;
  }
  await supabaseAdmin
    .from("google_meet_connections")
    .update({
      access_token: refreshed.access_token,
      token_expiry: new Date(now + (refreshed.expires_in ?? 3600) * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("owner_key", conn.owner_key);
  return refreshed.access_token;
}

export async function getMeetAccessToken(
  ownerKey?: string | null
): Promise<{ accessToken: string; ownerKey: string; googleEmail: string } | null> {
  const effective = await getEffectiveMeetConnection(ownerKey);
  if (!effective || !effective.connected) return null;
  if (!effective.hasScope) {
    throw new Error("GOOGLE_MEET_SCOPE_MISSING");
  }

  if (effective.source === "google_meet_connections" && effective.conn) {
    const accessToken = await refreshMeetConnectionToken(effective.conn);
    if (!accessToken) return null;
    return { accessToken, ownerKey: effective.ownerKey, googleEmail: effective.googleEmail };
  }

  if (effective.source === "admin_gmail_accounts" && effective.adminEmail) {
    const tokenData = await getValidAccessToken(effective.adminEmail);
    if (!tokenData) return null;
    return {
      accessToken: tokenData.accessToken,
      ownerKey: effective.ownerKey,
      googleEmail: tokenData.googleEmail,
    };
  }

  return null;
}

// ─── Google Meet REST API v2 Spaces ───────────────────────────────────────────
export type GoogleMeetSpace = {
  name: string;
  meetingUri: string;
  meetingCode?: string;
  config?: {
    accessType?: string;
    entryPointAccess?: string;
  };
};

/**
 * Creates a Google Meet space with `config.accessType = "OPEN"` via
 * `POST https://meet.googleapis.com/v2/spaces` so patients can join directly
 * without signing in to a Google account.
 */
export async function createMeetSpace(accessToken: string): Promise<GoogleMeetSpace> {
  const res = await fetch(MEET_SPACES_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      config: {
        accessType: "OPEN",
      },
    }),
  });

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new Error(`Google Meet createSpace failed (${res.status}): ${text}`);
  }

  const data = JSON.parse(text) as Partial<GoogleMeetSpace>;
  if (!data.name || !data.meetingUri) {
    throw new Error(`Google Meet createSpace returned incomplete space: ${text}`);
  }

  return {
    name: data.name,
    meetingUri: data.meetingUri,
    meetingCode: data.meetingCode,
    config: data.config,
  };
}

// ─── Appointment Meet spaces ──────────────────────────────────────────────────
export type AppointmentForMeet = {
  id: string;
  start_time: string;
  end_time: string | null;
  title?: string | null;
  reason?: string | null;
  notes?: string | null;
  organization_id?: string | null;
  meet_url?: string | null;
  meet_space_name?: string | null;
  meet_link?: string | null;
  google_event_id?: string | null;
  google_event_owner?: string | null;
  patient?: { first_name: string | null; last_name: string | null; email: string | null; organization_id?: string | null } | null;
  provider?: { organization_id?: string | null } | null;
};

export type UpsertMeetResult = {
  meetUrl: string;
  meetSpaceName: string;
  meetLink: string;
  ownerKey: string;
};

/**
 * Creates a Google Meet space (with `config.accessType = OPEN`) for an
 * appointment and persists `meet_url` + `meet_space_name` (and `meet_link` for
 * backward compatibility). If the appointment already has a space, returns it.
 */
export async function upsertAppointmentMeet(
  ownerKey: string | null | undefined,
  appt: AppointmentForMeet,
): Promise<UpsertMeetResult> {
  if (appt.meet_url && appt.meet_space_name) {
    return {
      meetUrl: appt.meet_url,
      meetSpaceName: appt.meet_space_name,
      meetLink: appt.meet_url,
      ownerKey: appt.google_event_owner || ownerKey || `account:${DEFAULT_MEET_ACCOUNT_EMAIL}`,
    };
  }

  const token = await getMeetAccessToken(appt.google_event_owner || ownerKey);
  if (!token) throw new Error("GOOGLE_NOT_CONNECTED");

  const space = await createMeetSpace(token.accessToken);

  const { error } = await supabaseAdmin
    .from("appointments")
    .update({
      meet_url: space.meetingUri,
      meet_space_name: space.name,
      meet_link: space.meetingUri,
      google_event_owner: token.ownerKey,
    })
    .eq("id", appt.id);
  if (error) throw new Error(error.message);

  return {
    meetUrl: space.meetingUri,
    meetSpaceName: space.name,
    meetLink: space.meetingUri,
    ownerKey: token.ownerKey,
  };
}

/**
 * Best-effort helper to create and attach an OPEN Google Meet space to a newly
 * created appointment. Returns null (without throwing) when Google Meet is not
 * connected or creation fails, so appointment creation is never blocked.
 */
export async function ensureAppointmentMeet(
  appointmentId: string,
  ownerKey?: string | null
): Promise<{ meetUrl: string; meetSpaceName: string } | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("appointments")
      .select(APPOINTMENT_MEET_SELECT)
      .eq("id", appointmentId)
      .maybeSingle();
    if (error || !data) return null;

    const appt = data as unknown as AppointmentForMeet;
    const clinicOrgId =
      appt.organization_id ||
      appt.patient?.organization_id ||
      appt.provider?.organization_id ||
      null;
    const resolvedOwnerKey = ownerKey || (clinicOrgId ? `org:${clinicOrgId}` : null);
    const result = await upsertAppointmentMeet(resolvedOwnerKey, appt);
    return { meetUrl: result.meetUrl, meetSpaceName: result.meetSpaceName };
  } catch (err) {
    console.warn("[google-meet] auto-create space skipped for appointment", appointmentId, err);
    return null;
  }
}

export async function removeAppointmentMeet(_ownerKey: string, appt: AppointmentForMeet): Promise<void> {
  const { error } = await supabaseAdmin
    .from("appointments")
    .update({
      meet_url: null,
      meet_space_name: null,
      meet_link: null,
      google_event_id: null,
      google_event_owner: null,
    })
    .eq("id", appt.id);
  if (error) throw new Error(error.message);
}

export const APPOINTMENT_MEET_SELECT =
  "id, start_time, end_time, title, reason, notes, status, organization_id, meet_url, meet_space_name, meet_link, google_event_id, google_event_owner, patient:patients(first_name, last_name, email, organization_id), provider:providers(organization_id)";

/**
 * Keeps an appointment's Meet fields in step after a server-side change
 * (clears Meet fields when an appointment is cancelled).
 */
export async function syncAppointmentMeet(appointmentId: string): Promise<void> {
  try {
    const { data } = await supabaseAdmin
      .from("appointments")
      .select(APPOINTMENT_MEET_SELECT)
      .eq("id", appointmentId)
      .maybeSingle();
    const appt = data as unknown as (AppointmentForMeet & { status?: string | null }) | null;
    if (!appt) return;
    const hasMeet = !!(appt.meet_url || appt.meet_space_name || appt.meet_link || appt.google_event_id);
    if (!hasMeet) return;
    if (appt.status === "cancelled") {
      await removeAppointmentMeet(appt.google_event_owner || "", appt);
    }
  } catch (err) {
    console.error("[google-meet] failed to sync appointment meet:", appointmentId, err);
  }
}
