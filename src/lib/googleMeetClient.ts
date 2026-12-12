"use client";

import { supabaseClient } from "@/lib/supabaseClient";

export type GoogleMeetStatus = {
  configured: boolean;
  connected: boolean;
  hasMeetScope?: boolean;
  needsReconnect?: boolean;
  canDisconnect?: boolean;
  usingFallback?: boolean;
  googleEmail?: string | null;
  scope?: "organization" | "user";
  error?: string;
};

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabaseClient.auth.getSession();
  const token = data.session?.access_token;
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function fetchGoogleMeetStatus(organizationId?: string | null): Promise<GoogleMeetStatus> {
  const qs = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : "";
  const res = await fetch(`/api/google-meet/status${qs}`, { headers: await authHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { configured: true, connected: false, error: data.error || "Failed to load status" };
  return data as GoogleMeetStatus;
}

export async function startGoogleMeetConnect(
  organizationId?: string | null,
  returnTo?: string,
  loginHint?: string
): Promise<void> {
  const res = await fetch("/api/google-meet/connect", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ organizationId, returnTo, loginHint }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error(data.error || "Failed to start Google sign-in");
  window.location.href = data.url as string;
}

export async function disconnectGoogleMeet(organizationId?: string | null): Promise<void> {
  const res = await fetch("/api/google-meet/disconnect", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ organizationId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to disconnect");
  }
}

export async function addAppointmentMeet(
  appointmentId: string,
  invitePatient = true,
  shareWithIds: string[] = []
): Promise<{ meetUrl: string | null; meetSpaceName: string | null; meetLink: string | null; sharedIds: string[] }> {
  const res = await fetch(`/api/appointments/${appointmentId}/google-meet`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ invitePatient, shareWithIds }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to create Google Meet link");
  const meetUrl = (data.meetUrl ?? data.meetLink ?? null) as string | null;
  return {
    meetUrl,
    meetSpaceName: (data.meetSpaceName ?? null) as string | null,
    meetLink: meetUrl,
    sharedIds: Array.isArray(data.sharedIds) ? data.sharedIds : [],
  };
}

export async function removeAppointmentMeet(appointmentId: string): Promise<void> {
  const res = await fetch(`/api/appointments/${appointmentId}/google-meet`, {
    method: "DELETE",
    headers: await authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to remove Google Meet link");
  }
}

/** Loads Meet URLs for appointments; reads meet_url with fallback to meet_link. */
export async function fetchAppointmentMeetLinks(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const result: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const slice = ids.slice(i, i + 200);
    const { data, error } = await supabaseClient
      .from("appointments")
      .select("id, meet_url, meet_link")
      .in("id", slice)
      .or("meet_url.not.is.null,meet_link.not.is.null");
    if (!error) {
      for (const row of (data || []) as { id: string; meet_url: string | null; meet_link: string | null }[]) {
        const url = row.meet_url || row.meet_link;
        if (url) result[row.id] = url;
      }
      continue;
    }
    // Fallback if meet_url column hasn't been migrated yet.
    const { data: legacyData, error: legacyError } = await supabaseClient
      .from("appointments")
      .select("id, meet_link")
      .in("id", slice)
      .not("meet_link", "is", null);
    if (legacyError) return result;
    for (const row of (legacyData || []) as { id: string; meet_link: string | null }[]) {
      if (row.meet_link) result[row.id] = row.meet_link;
    }
  }
  return result;
}
