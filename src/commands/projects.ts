import type { fetchMemberships, fetchProjects } from "../api";
import type { Environment } from "../config";
import type { CommandResult } from "../output";
import { resolveWorkspace } from "./workspaces";

export type ProjectsListDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  fetchProjects: typeof fetchProjects;
  accountUrl: string;
  environment: Environment;
};

export type ProjectsListFlags = { workspace?: string };

export async function projectsList(deps: ProjectsListDeps, flags: ProjectsListFlags): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, flags.workspace);
  const projects = await deps.fetchProjects(workspace.engineBaseUrl, token, workspace.uuid);

  // A workspace can have no slug; fall back to its uuid so every hint and command stays runnable.
  const ref = workspace.slug || workspace.uuid;
  const workspaceData = { slug: workspace.slug, uuid: workspace.uuid, region: workspace.region };

  const rows = projects.map((project) => ({
    name: project.name ?? null,
    slug: project.slug ?? null,
    uuid: project.uuid ?? null,
    website: project.website ?? null,
  }));

  if (0 === rows.length) {
    return {
      message: `No projects in ${ref} yet.`,
      next: "Create one in the Weglot dashboard (the CLI command is coming).",
      data: { workspace: workspaceData, projects: rows },
    };
  }
  const lines = rows.map((project) => `  • ${project.name ?? "(unnamed)"} — ${project.slug ?? project.uuid}${project.website ? ` — ${project.website}` : ""}`);
  return {
    message: `${rows.length} project${1 === rows.length ? "" : "s"} in ${ref}:\n${lines.join("\n")}`,
    next: "Show a workspace with: weglot workspaces get " + ref + ".",
    data: { workspace: workspaceData, projects: rows },
  };
}
