import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { generatePublicId } from "@/lib/id";
import { makeCabinetId, type CabinetInstance } from "@/lib/projects";
import { PROJECT_FILES_BUCKET, storagePath, type ImportEntry } from "@/lib/importFolder";
import { buildOrderGuides, type OrderGuideBuild } from "@/lib/assembly/autoBuild";

/**
 * POST /api/guides/build — build an order's assembly guide from its exports.
 *
 * Called by Cabinet Lab once a job has passed the Tooling check (and again
 * when its exports change), with short-lived download links to the job's
 * PolyBoard exports in Dropbox:
 *
 *   Authorization: Bearer <GUIDE_BUILD_SECRET>
 *   { "folderName": "Shaohuang Mo #13692",
 *     "files": [{ "path": "Shaohuang Mo - 13692.3ds", "url": "https://…", "modified": "2026-11-20T10:02:00Z" }, …] }
 *
 * Splits and builds every cabinet (lib/assembly/autoBuild), uploads the
 * cabinet models, and saves the project UNPUBLISHED: the customer page
 * doesn't show it until someone publishes it; staff see it at
 * /admin/projects/<order>/preview. Answers with the verdict.
 *
 * Saving never undoes work done by hand:
 * - A project made by hand on the import page is left as it is; the answer
 *   still gives the verdict, with kept = true.
 * - Rebuilding an automatic project keeps each cabinet's guide edits
 *   (matched by cabinet id) and whether it was published.
 *
 * Not behind the admin password (proxy.ts): it checks its own secret.
 */

export const runtime = "nodejs";
export const maxDuration = 300;

/** Storage folder for automatically built models, apart from hand imports */
const AUTO_PREFIX = "auto";
const DOWNLOAD_CONCURRENCY = 4;

interface BuildFile {
  path: string;
  url: string;
  modified?: string;
}

function authorised(req: NextRequest): boolean {
  const secret = process.env.GUIDE_BUILD_SECRET;
  const header = req.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const a = Buffer.from(header.slice("Bearer ".length));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  bmp: "image/bmp",
  gif: "image/gif",
  webp: "image/webp",
  tga: "image/x-tga",
};

function contentType(path: string): string {
  return CONTENT_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
}

async function download(files: BuildFile[]): Promise<ImportEntry[]> {
  const out: ImportEntry[] = new Array(files.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= files.length) return;
      const f = files[i];
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`${f.path}: download failed (${res.status}).`);
      const data = await res.blob();
      const modified = f.modified ? Date.parse(f.modified) : NaN;
      out[i] = { path: f.path, size: data.size, data, lastModified: Number.isFinite(modified) ? modified : undefined };
    }
  };
  await Promise.all(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, files.length) }, worker));
  return out;
}

/** The verdict as saved with the project and sent back, without the model bytes. */
function summarise(build: OrderGuideBuild, builtAt: string) {
  return {
    status: build.status,
    reasons: build.reasons,
    notes: build.notes,
    cabinets: build.cabinets.map((c) => ({
      name: c.name,
      status: c.status,
      reasons: c.reasons,
      steps: c.steps ?? null,
      inGuide: !!c.cabinet,
    })),
    builtAt,
  };
}

async function upload(path: string, data: Blob): Promise<string> {
  const storage = getSupabaseAdmin().storage.from(PROJECT_FILES_BUCKET);
  const { error } = await storage.upload(path, data, { upsert: true, contentType: contentType(path) });
  if (error) throw new Error(`Upload of ${path} failed: ${error.message}`);
  return storage.getPublicUrl(path).data.publicUrl;
}

export async function POST(req: NextRequest) {
  if (!authorised(req)) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }

  let body: { folderName?: string; files?: BuildFile[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const folderName = body.folderName?.trim();
  const files = (body.files ?? []).filter((f) => f && typeof f.path === "string" && typeof f.url === "string");
  if (!folderName || files.length === 0) {
    return NextResponse.json({ error: "folderName and files are required." }, { status: 400 });
  }

  try {
    // Paths are relative to the customer folder; put them under it so the
    // order number and customer come from its name, as on the import page.
    const entries = (await download(files)).map((e) => ({ ...e, path: `${folderName}/${e.path.replace(/^\/+/, "")}` }));
    const build = await buildOrderGuides(entries, folderName);
    const builtAt = new Date().toISOString();
    const verdict = summarise(build, builtAt);
    const order = build.order;

    const db = getSupabaseAdmin();
    const { data: existing } = await db
      .from("assembly_projects")
      .select("id, project_id, cabinets, published, auto_build")
      .eq("project_id", order)
      .maybeSingle();

    const previewPath = `/admin/projects/${encodeURIComponent(order)}/preview`;
    const reply = (project: { id: string; published: boolean } | null, kept = false) =>
      NextResponse.json({
        order,
        ...verdict,
        kept,
        project: project && {
          id: project.id,
          published: project.published,
          previewPath,
          editPath: `/admin/projects/${encodeURIComponent(order)}`,
          customerPath: `/project/${encodeURIComponent(order)}`,
        },
      });

    // Only projects this build made carry its verdict
    if (existing && !existing.auto_build) {
      return reply({ id: existing.id, published: existing.published !== false }, true);
    }

    const inGuide = build.cabinets.filter((c) => c.cabinet);
    if (inGuide.length === 0) {
      // Nothing to show a customer; an earlier automatic guide stays as it was
      return reply(existing ? { id: existing.id, published: existing.published !== false } : null);
    }

    const previous = new Map(((existing?.cabinets ?? []) as CabinetInstance[]).map((c) => [c.cabinetId, c]));
    const cabinets: CabinetInstance[] = [];
    for (const { cabinet } of inGuide) {
      const cab = cabinet!;
      const cabinetId = makeCabinetId(cab.code, cab.index);
      const at = (p: string) => `${AUTO_PREFIX}/${storagePath(order, cabinetId, p)}`;
      const modelFileUrl = await upload(at(cab.model.path), cab.model.data);
      const textureFileUrls: string[] = [];
      for (const t of cab.textures) textureFileUrls.push(await upload(at(t.path), t.data));
      const kept = previous.get(cabinetId)?.guideOverrides;
      cabinets.push({
        cabinetId,
        cabinetName: cab.code,
        cabinetIndex: cab.index,
        modelFileUrl,
        textureFileUrls,
        erpParts: cab.prepared?.parts ?? [],
        erpFittings: cab.prepared?.fittings,
        fittingLocations: cab.prepared?.fittingLocations,
        readiness: cab.prepared?.readiness,
        ...(kept ? { guideOverrides: kept } : {}),
      });
    }

    const row = {
      project_name: folderName,
      customer_name: build.customerName || null,
      cabinets,
      auto_build: verdict,
      updated_at: builtAt,
    };
    const saved = existing
      ? await db.from("assembly_projects").update(row).eq("project_id", order).select("id, published").single()
      : await db
          .from("assembly_projects")
          .insert({ ...row, id: generatePublicId(order), project_id: order, published: false, created_at: builtAt })
          .select("id, published")
          .single();
    if (saved.error) throw new Error(saved.error.message);

    return reply({ id: saved.data.id, published: saved.data.published !== false });
  } catch (err) {
    console.error("guides/build:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
