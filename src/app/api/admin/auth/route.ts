import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { verifyAdminPassword, escapeLikePattern } from "@/lib/adminPassword";
import {
  getAdminSession,
  setAdminSessionCookie,
  clearAdminSessionCookie,
} from "@/lib/adminSession";

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const emailClean = String(body.email || "").trim().toLowerCase();
    const password = typeof body.password === "string" ? body.password : "";

    if (!emailClean || !password) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const { data: adminUser } = await supabaseAdmin
      .from("admin_users")
      .select("id, email, is_active, password_hash, failed_login_count, locked_until")
      .ilike("email", escapeLikePattern(emailClean))
      .eq("is_active", true)
      .maybeSingle();

    if (adminUser?.locked_until && new Date(adminUser.locked_until) > new Date()) {
      return NextResponse.json(
        { error: "Too many attempts. Try again in a few minutes." },
        { status: 429 }
      );
    }

    // Always runs scrypt, also when no admin matches.
    const valid = await verifyAdminPassword(password, adminUser?.password_hash);

    if (!adminUser || !valid) {
      if (adminUser) {
        const failed = (adminUser.failed_login_count || 0) + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await supabaseAdmin
          .from("admin_users")
          .update({
            failed_login_count: lock ? 0 : failed,
            locked_until: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null,
          })
          .eq("id", adminUser.id);
      }
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    await supabaseAdmin
      .from("admin_users")
      .update({
        last_login_at: new Date().toISOString(),
        failed_login_count: 0,
        locked_until: null,
      })
      .eq("id", adminUser.id);

    await setAdminSessionCookie({ id: adminUser.id, email: adminUser.email });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[admin auth] login failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Authentication failed" }, { status: 500 });
  }
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }
  return NextResponse.json({ authenticated: true, email: session.email });
}

export async function DELETE() {
  await clearAdminSessionCookie();
  return NextResponse.json({ success: true });
}
