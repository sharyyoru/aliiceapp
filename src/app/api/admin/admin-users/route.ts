import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { verifyAdmin } from "@/lib/adminSession";
import { hashAdminPassword, validateNewAdminPassword } from "@/lib/adminPassword";

// Never send password hashes or reset tokens back to the browser.
const SAFE_COLUMNS = "id, email, full_name, is_active, created_at, last_login_at";

export async function GET() {
  try {
    if (!(await verifyAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: adminUsers, error } = await supabaseAdmin
      .from("admin_users")
      .select(SAFE_COLUMNS)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Database error:", error.message);
      return NextResponse.json({ adminUsers: [] });
    }

    return NextResponse.json({ adminUsers: adminUsers || [] });
  } catch (err) {
    console.error("Server error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!(await verifyAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const email = String(body.email || "").trim().toLowerCase();
    const { password, full_name } = body;

    if (!email) {
      return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
    }
    const problem = validateNewAdminPassword(password);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const { data, error } = await supabaseAdmin
      .from("admin_users")
      .insert({
        email,
        password_hash: await hashAdminPassword(password),
        password_changed_at: new Date().toISOString(),
        full_name: full_name || null,
        is_active: true,
      })
      .select(SAFE_COLUMNS)
      .single();

    if (error) {
      if (error.message.includes("duplicate") || error.message.includes("unique")) {
        return NextResponse.json({ error: "Email already exists" }, { status: 400 });
      }
      console.error("Database error:", error.message);
      return NextResponse.json({ error: "Failed to create admin user" }, { status: 500 });
    }

    return NextResponse.json({ adminUser: data });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    if (!(await verifyAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { id } = body;

    if (!id) {
      return NextResponse.json({ error: "Admin user ID is required" }, { status: 400 });
    }

    // Only these fields can be changed from the portal.
    const updates: Record<string, unknown> = {};
    if (typeof body.full_name === "string" || body.full_name === null) updates.full_name = body.full_name;
    if (typeof body.is_active === "boolean") updates.is_active = body.is_active;
    if (typeof body.email === "string" && body.email.trim()) updates.email = body.email.trim().toLowerCase();
    if (body.password !== undefined) {
      const problem = validateNewAdminPassword(body.password);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      updates.password_hash = await hashAdminPassword(body.password);
      updates.password_changed_at = new Date().toISOString();
      updates.password_reset_token_hash = null;
      updates.password_reset_expires_at = null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from("admin_users")
      .update(updates)
      .eq("id", id)
      .select(SAFE_COLUMNS)
      .single();

    if (error) {
      console.error("Database error:", error.message);
      return NextResponse.json({ error: "Failed to update admin user" }, { status: 500 });
    }

    return NextResponse.json({ adminUser: data });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await verifyAdmin())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Admin user ID is required" }, { status: 400 });
    }

    // Soft delete by setting is_active to false
    const { error } = await supabaseAdmin
      .from("admin_users")
      .update({ is_active: false })
      .eq("id", id);

    if (error) {
      console.error("Database error:", error.message);
      return NextResponse.json({ error: "Failed to delete admin user" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
