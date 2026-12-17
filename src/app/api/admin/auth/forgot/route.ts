import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { newResetToken, escapeLikePattern } from "@/lib/adminPassword";
import { sendSystemEmailUnified } from "@/lib/email";

const RESET_TTL_MINUTES = 60;
const RESEND_COOLDOWN_SECONDS = 120;

// The link always points at the real site, never at the request's Host header.
function adminBaseUrl(): string {
  return (process.env.ADMIN_APP_URL || "https://www.aliice.app").replace(/\/$/, "");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );
}

/**
 * POST { email } — emails a one-time link to set a new admin password.
 * Always answers the same way, so it doesn't reveal which emails are admins.
 */
export async function POST(request: Request) {
  const generic = NextResponse.json({
    success: true,
    message: "If that email belongs to an admin, a link to set a new password is on its way.",
  });

  try {
    const body = await request.json().catch(() => ({}));
    const emailClean = String(body.email || "").trim().toLowerCase();
    if (!emailClean || emailClean.length > 254) return generic;

    const { data: admin } = await supabaseAdmin
      .from("admin_users")
      .select("id, email, full_name, is_active, password_reset_sent_at")
      .ilike("email", escapeLikePattern(emailClean))
      .eq("is_active", true)
      .maybeSingle();
    if (!admin) return generic;

    if (
      admin.password_reset_sent_at &&
      Date.now() - new Date(admin.password_reset_sent_at).getTime() < RESEND_COOLDOWN_SECONDS * 1000
    ) {
      return generic;
    }

    const { token, tokenHash } = newResetToken();
    const now = new Date();
    const { error: updateError } = await supabaseAdmin
      .from("admin_users")
      .update({
        password_reset_token_hash: tokenHash,
        password_reset_expires_at: new Date(now.getTime() + RESET_TTL_MINUTES * 60_000).toISOString(),
        password_reset_sent_at: now.toISOString(),
      })
      .eq("id", admin.id);
    if (updateError) {
      console.error("[admin forgot] could not store reset token:", updateError.message);
      return generic;
    }

    const link = `${adminBaseUrl()}/admin/reset-password?token=${encodeURIComponent(token)}`;
    const name = escapeHtml(admin.full_name || "there");
    const result = await sendSystemEmailUnified({
      to: admin.email,
      subject: "Set your aliice admin password",
      html: `
        <p>Hi ${name},</p>
        <p>Someone asked to set a new password for the aliice admin portal for this email address.</p>
        <p><a href="${link}">Set a new password</a></p>
        <p>The link works once and expires in ${RESET_TTL_MINUTES} minutes.
        If you didn't ask for this, you can ignore this email and nothing changes.</p>
      `,
    });
    if (!result.success) {
      console.error("[admin forgot] email failed:", result.error);
    }
    return generic;
  } catch (err) {
    console.error("[admin forgot] failed:", err instanceof Error ? err.message : err);
    return generic;
  }
}
