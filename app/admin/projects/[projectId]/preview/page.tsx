import { notFound } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import type { Project } from "@/lib/projects";
import ProjectClient from "@/app/project/[projectId]/project-client";

/**
 * Staff preview of a project's customer guide, published or not: the guide
 * exactly as the customer page shows it. Behind the admin password (see
 * proxy.ts), so a guide built automatically can be checked before anyone
 * outside the shop can open it.
 */

interface PageProps {
  params: Promise<{ projectId: string }>;
}

export const metadata = { title: "Guide preview — The Cabinet Shop" };

export default async function ProjectPreviewPage({ params }: PageProps) {
  const { projectId } = await params;

  const { data, error } = await getSupabaseAdmin()
    .from("assembly_projects")
    .select("*")
    .eq("project_id", projectId)
    .single();

  if (error || !data) notFound();

  const project: Project = {
    id: data.id,
    projectId: data.project_id,
    projectName: data.project_name,
    customerName: data.customer_name,
    cabinets: data.cabinets ?? [],
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    linkPath: `/admin/projects/${encodeURIComponent(data.project_id)}/preview`,
  };

  return <ProjectClient project={project} />;
}
