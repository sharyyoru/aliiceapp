import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  hashAdminPassword,
  hashResetToken,
  validateNewAdminPassword,
} from "@/lib/adminPassword";

/**
 * POST { token, password } — sets a new admin password from a one-time link.
 * The token is cleared on use, and every existing session for that admin ends.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = typeof body.token === "string" ? body.token : "";
    const password = body.password;

    const problem = validateNewAdminPassword(password);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    if (!token || token.length > 200) {
      return NextResponse.json({ error: "This link is not valid. Ask for a new one." }, { status: 400 });
    }

    const { data: admin } = await supabaseAdmin
      .from("admin_users")
      .select("id, is_active, password_reset_expires_at")
      .eq("password_reset_token_hash", hashResetToken(token))
      .maybeSingle();

    if (
      !admin ||
      !admin.is_active ||
      !admin.password_reset_expires_at ||
      new Date(admin.password_reset_expires_at) < new Date()
    ) {
      return NextResponse.json(
        { error: "This link has expired or was already used. Ask for a new one." },
        { status: 400 }
      );
    }

    const passwordHash = await hashAdminPassword(password as string);
    const { error } = await supabaseAdmin
      .from("admin_users")
      .update({
        password_hash: passwordHash,
        password_changed_at: new Date().toISOString(),
        password_reset_token_hash: null,
        password_reset_expires_at: null,
        failed_login_count: 0,
        locked_until: null,
      })
      .eq("id", admin.id)
      .eq("password_reset_token_hash", hashResetToken(token));

    if (error) {
      console.error("[admin reset] update failed:", error.message);
      return NextResponse.json({ error: "Could not save the new password" }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[admin reset] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Could not save the new password" }, { status: 500 });
  }
}
