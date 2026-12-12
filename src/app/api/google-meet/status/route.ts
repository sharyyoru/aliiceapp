import { NextResponse } from "next/server";
import {
  getEffectiveMeetConnection,
  getRequestUserId,
  isGoogleMeetConfigured,
  resolveOwnerKey,
} from "@/lib/googleMeet";

export async function GET(request: Request) {
  const userId = await getRequestUserId(request);
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!isGoogleMeetConfigured()) {
    return NextResponse.json({ configured: false, connected: false, hasMeetScope: false });
  }

  const orgId = new URL(request.url).searchParams.get("organizationId");
  const ownerKey = await resolveOwnerKey(userId, orgId);
  try {
    const conn = await getEffectiveMeetConnection(ownerKey);
    const isDirectConnection = !!conn?.connected && conn.ownerKey === ownerKey;
    return NextResponse.json({
      configured: true,
      connected: !!conn?.connected && !!conn?.hasScope,
      hasMeetScope: !!conn?.hasScope,
      needsReconnect: !!conn?.connected && !conn?.hasScope,
      canDisconnect: isDirectConnection,
      usingFallback: !!conn?.connected && !isDirectConnection,
      googleEmail: conn?.googleEmail ?? null,
      scope: ownerKey.startsWith("org:") ? "organization" : "user",
    });
  } catch (err) {
    return NextResponse.json(
      {
        configured: true,
        connected: false,
        hasMeetScope: false,
        error: err instanceof Error ? err.message : "Failed to load connection",
      },
      { status: 500 }
    );
  }
}
