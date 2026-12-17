import type { createWorkspace, deleteWorkspace, fetchMemberships, fetchWorkspace, Membership } from "../api";
import type { Environment } from "../config";
import { confirmWrite, type WriteFlags } from "../confirm";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";

/** A workspace resolved from the user's memberships, with the region and regional host its projects live on. */
export type ResolvedWorkspace = { uuid: string; slug: string; name: string; role: string | null; region: string | null; engineBaseUrl: string };

/** Find a workspace by slug or uuid; with no reference, use the only one, else ask which. */
export function resolveWorkspace(memberships: Record<string, Membership>, reference?: string): ResolvedWorkspace {
  const workspaces = Object.entries(memberships).map(([uuid, member]) => ({
    uuid,
    slug: member.slug,
    name: member.name,
    role: member.role,
    region: member.deployment?.id || null,
    engineBaseUrl: member.deployment.engineBaseUrl,
  }));

  if (0 === workspaces.length) {
    throw new CliError("invalid_input", "You have no workspaces.", "Create one in the Weglot dashboard, then retry.");
  }
  if (reference) {
    const found = workspaces.find((workspace) => workspace.uuid === reference || workspace.slug === reference);
    if (!found) {
      throw new CliError("invalid_input", `No workspace "${reference}" in your account.`, `Pick one of: ${workspaces.map((workspace) => workspace.slug || workspace.uuid).join(", ")}.`);
    }
    return found;
  }
  if (1 === workspaces.length) {
    return workspaces[0]!;
  }
  throw new CliError("invalid_input", "You have several workspaces, so this needs one.", `Pass --workspace <slug>, one of: ${workspaces.map((workspace) => workspace.slug || workspace.uuid).join(", ")}.`);
}

type AccountDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  accountUrl: string;
  environment: Environment;
};

export type WorkspacesListDeps = AccountDeps;
export type WorkspacesGetDeps = AccountDeps & { fetchWorkspace: typeof fetchWorkspace };

export async function workspacesList(deps: WorkspacesListDeps): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspaces = Object.entries(memberships).map(([uuid, member]) => ({
    uuid,
    name: member.name,
    slug: member.slug,
    role: member.role,
    region: member.deployment?.id || null,
  }));

  if (0 === workspaces.length) {
    return { message: "No workspaces yet.", next: "Create one in the Weglot dashboard.", data: { workspaces } };
  }
  const lines = workspaces.map((workspace) => `  • ${workspace.name} — ${workspace.slug || workspace.uuid} (${workspace.region ?? "?"}) — ${workspace.role ?? "member"}`);
  return {
    message: `${workspaces.length} workspace${1 === workspaces.length ? "" : "s"}:\n${lines.join("\n")}`,
    next: "Inspect one with: weglot workspaces get <slug>.",
    data: { workspaces },
  };
}

export async function workspacesGet(deps: WorkspacesGetDeps, reference: string): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, reference);
  const full = await deps.fetchWorkspace(workspace.engineBaseUrl, token, workspace.uuid);

  const lines = [
    `  name:    ${full.name ?? workspace.name}`,
    `  slug:    ${full.slug ?? workspace.slug}`,
    `  uuid:    ${workspace.uuid}`,
    `  region:  ${workspace.region ?? "?"}`,
    `  role:    ${workspace.role ?? "member"}`,
    `  credits: ${full.mediaTranslationCredits ?? "?"}`,
    `  created: ${full.createdAt ?? "?"}`,
  ];
  return {
    message: `Workspace ${workspace.slug || workspace.uuid}:\n${lines.join("\n")}`,
    next: `List its projects with: weglot projects list --workspace ${workspace.slug || workspace.uuid}.`,
    data: { workspace: { ...full, uuid: workspace.uuid, role: workspace.role, region: workspace.region, host: workspace.engineBaseUrl } },
  };
}

type WriteDeps = { prompt: Prompt; canPrompt: boolean };
export type WorkspacesCreateDeps = AccountDeps & WriteDeps & { createWorkspace: typeof createWorkspace };
export type WorkspacesDeleteDeps = AccountDeps & WriteDeps & { deleteWorkspace: typeof deleteWorkspace };

export async function workspacesCreate(deps: WorkspacesCreateDeps, flags: WriteFlags & { name?: string }): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const name = flags.name?.trim() || (deps.canPrompt ? (await deps.prompt.ask("Workspace name?"))?.trim() : undefined);
  if (!name) {
    throw new CliError("invalid_input", "A workspace name is required.", "Pass --name <name>.");
  }

  const outcome = await confirmWrite(deps, flags, {
    preview: `Would create workspace "${name}".`,
    question: `Create workspace "${name}"?`,
  });
  if (!outcome.proceed) {
    return outcome.result;
  }

  const workspace = await deps.createWorkspace(deps.accountUrl, token, { name });
  return {
    message: `Created workspace "${workspace.name ?? name}"${workspace.slug ? ` (${workspace.slug})` : ""}.`,
    next: "List your workspaces with: weglot workspaces list.",
    data: { workspace },
  };
}

export async function workspacesDelete(deps: WorkspacesDeleteDeps, reference: string, flags: WriteFlags): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspace = resolveWorkspace(memberships, reference);
  const ref = workspace.slug || workspace.uuid;

  const outcome = await confirmWrite(deps, flags, {
    preview: `Would delete workspace "${ref}" (${workspace.name}) and all its projects.`,
    question: `Delete workspace "${ref}" and all its projects? This cannot be undone.`,
  });
  if (!outcome.proceed) {
    return outcome.result;
  }

  await deps.deleteWorkspace(workspace.engineBaseUrl, token, workspace.uuid);
  return {
    message: `Deleted workspace "${ref}".`,
    next: "List your workspaces with: weglot workspaces list.",
    data: { deleted: { uuid: workspace.uuid, slug: workspace.slug } },
  };
}
