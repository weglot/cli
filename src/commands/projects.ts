import type { createProject, deleteProject, fetchMemberships, fetchProject, fetchProjects, Project } from "../api";
import type { Environment } from "../config";
import { confirmWrite, type WriteFlags } from "../confirm";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";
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

/** Find a project by slug or uuid among a workspace's projects. */
function resolveProject(projects: Project[], reference: string): Project {
  const found = projects.find((project) => project.uuid === reference || project.slug === reference);
  if (!found) {
    const available = projects.map((project) => project.slug || project.uuid).join(", ") || "(none)";
    throw new CliError("invalid_input", `No project "${reference}" in this workspace.`, `Pick one of: ${available}.`);
  }
  return found;
}

type WriteDeps = { prompt: Prompt; canPrompt: boolean };
export type ProjectsGetDeps = ProjectsListDeps & { fetchProject: typeof fetchProject };
export type ProjectsCreateDeps = ProjectsListDeps & WriteDeps & { createProject: typeof createProject };
export type ProjectsDeleteDeps = ProjectsListDeps & WriteDeps & { deleteProject: typeof deleteProject };

export async function projectsGet(deps: ProjectsGetDeps, reference: string, flags: ProjectsListFlags): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, flags.workspace);
  const projects = await deps.fetchProjects(workspace.engineBaseUrl, token, workspace.uuid);
  const entry = resolveProject(projects, reference);
  const full = await deps.fetchProject(workspace.engineBaseUrl, token, entry.uuid ?? reference);

  const lines = [
    `  name:    ${full.name ?? "?"}`,
    `  slug:    ${full.slug ?? "?"}`,
    `  uuid:    ${full.uuid ?? entry.uuid ?? reference}`,
    `  website: ${full.website ?? "?"}`,
  ];
  return {
    message: `Project ${full.slug || full.uuid}:\n${lines.join("\n")}`,
    next: `List the workspace's projects with: weglot projects list --workspace ${workspace.slug || workspace.uuid}.`,
    data: { project: full },
  };
}

export async function projectsCreate(deps: ProjectsCreateDeps, flags: WriteFlags & { workspace?: string; name?: string; website?: string }): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, flags.workspace);
  const wref = workspace.slug || workspace.uuid;

  const name = flags.name?.trim() || (deps.canPrompt ? (await deps.prompt.ask("Project name?"))?.trim() : undefined);
  if (!name) {
    throw new CliError("invalid_input", "A project name is required.", "Pass --name <name>.");
  }
  const website = flags.website?.trim() || undefined;

  const outcome = await confirmWrite(deps, flags, {
    preview: `Would create project "${name}" in workspace ${wref}.`,
    question: `Create project "${name}" in ${wref}?`,
  });
  if (!outcome.proceed) {
    return outcome.result;
  }

  const project = await deps.createProject(workspace.engineBaseUrl, token, { name, website, workspaceUuid: workspace.uuid });
  return {
    message: `Created project "${project.name ?? name}"${project.slug ? ` (${project.slug})` : ""} in ${wref}.`,
    next: `List the workspace's projects with: weglot projects list --workspace ${wref}.`,
    data: { project },
  };
}

export async function projectsDelete(deps: ProjectsDeleteDeps, reference: string, flags: WriteFlags & { workspace?: string }): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, flags.workspace);
  const projects = await deps.fetchProjects(workspace.engineBaseUrl, token, workspace.uuid);
  const entry = resolveProject(projects, reference);
  const pref = entry.slug || entry.uuid;
  const wref = workspace.slug || workspace.uuid;

  const outcome = await confirmWrite(deps, flags, {
    preview: `Would delete project "${pref}" in workspace ${wref}.`,
    question: `Delete project "${pref}"? This cannot be undone.`,
  });
  if (!outcome.proceed) {
    return outcome.result;
  }

  await deps.deleteProject(workspace.engineBaseUrl, token, entry.uuid ?? reference);
  return {
    message: `Deleted project "${pref}" in ${wref}.`,
    next: `List the workspace's projects with: weglot projects list --workspace ${wref}.`,
    data: { deleted: { uuid: entry.uuid, slug: entry.slug } },
  };
}
