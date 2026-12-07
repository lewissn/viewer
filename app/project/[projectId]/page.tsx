import { cache } from "react";
import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import type { Project } from "@/lib/projects";
import ProjectClient from "./project-client";

interface PageProps {
  params: Promise<{ projectId: string }>;
}

/**
 * The project a customer's link opens, if they may see it.
 *
 * A guide built automatically is reached only by its private id
 * ("13692-3f9c2a7be41d0c58"), never by the order number, which anyone could
 * guess; and only once it's published, after staff have checked it (they
 * see it at /admin/projects/<order>/preview meanwhile). A guide made by hand
 * keeps working at /project/<order> as well, as links already sent use that.
 */
const findProject = cache(async (key: string) => {
  const db = getSupabaseAdmin();
  const byId = await db.from("assembly_projects").select("*").eq("id", key).maybeSingle();
  let data = byId.data;
  if (!data) {
    const byOrder = await db.from("assembly_projects").select("*").eq("project_id", key).maybeSingle();
    data = byOrder.data && !byOrder.data.auto_build ? byOrder.data : null;
  }
  return data && data.published !== false ? data : null;
});

export async function generateMetadata({ params }: PageProps) {
  const { projectId } = await params;
  const data = await findProject(decodeURIComponent(projectId));
  if (!data) return {};

  return {
    title: `${data.project_name} — Assembly Guides — The Cabinet Shop`,
    description: `Assembly guides for ${data.project_name}`,
  };
}

export default async function ProjectPage({ params }: PageProps) {
  const { projectId } = await params;
  const key = decodeURIComponent(projectId);
  const data = await findProject(key);
  if (!data) notFound();

  const project: Project = {
    id: data.id,
    projectId: data.project_id,
    projectName: data.project_name,
    customerName: data.customer_name,
    cabinets: data.cabinets ?? [],
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    linkPath: `/project/${encodeURIComponent(key)}`,
  };

  return <ProjectClient project={project} />;
}
