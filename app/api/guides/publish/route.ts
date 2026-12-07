import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { hasGuideSecret } from "@/lib/guideSecret";

/**
 * POST /api/guides/publish — let customers open an automatically built guide,
 * or stop them again. Called by Cabinet Lab when staff publish a guide they
 * have checked (or send it), and by its automation once that is switched on.
 *
 *   Authorization: Bearer <GUIDE_BUILD_SECRET>
 *   { "order": "13692", "published": true }
 *
 * Answers with whether it's published and the customer's private link
 * ("/project/<id>"). Only for guides the automatic build made: a guide made
 * by hand on the import page is published already and is left alone.
 */

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (!hasGuideSecret(req)) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { order?: unknown; published?: unknown };
  const order = typeof body.order === "string" ? body.order.trim() : "";
  if (!order || typeof body.published !== "boolean") {
    return NextResponse.json({ error: "order and published (true or false) are required." }, { status: 400 });
  }

  const db = getSupabaseAdmin();
  const { data: project, error } = await db
    .from("assembly_projects")
    .select("id, auto_build, cabinets")
    .eq("project_id", order)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!project) return NextResponse.json({ error: `No guide for order ${order}.` }, { status: 404 });
  if (!project.auto_build) {
    return NextResponse.json({ error: "That guide was made by hand on the viewer; publish it there." }, { status: 409 });
  }
  if (body.published && !(project.cabinets ?? []).length) {
    return NextResponse.json({ error: "That guide has no cabinets to show." }, { status: 409 });
  }

  const { error: saveError } = await db
    .from("assembly_projects")
    .update({ published: body.published, updated_at: new Date().toISOString() })
    .eq("project_id", order);
  if (saveError) return NextResponse.json({ error: saveError.message }, { status: 500 });

  return NextResponse.json({
    order,
    published: body.published,
    customerPath: `/project/${encodeURIComponent(project.id)}`,
  });
}
