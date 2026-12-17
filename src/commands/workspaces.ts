import type { fetchMemberships, fetchWorkspace, Membership } from "../api";
import type { Environment } from "../config";
import { CliError, type CommandResult } from "../output";

/** A workspace resolved from the user's memberships, with the region and regional host its projects live on. */
export type ResolvedWorkspace = { uuid: string; slug: string; name: string; role: string | null; region: string | null; engineBaseUrl: string };

/** Map the account API's memberships onto the strict workspace shape the commands use. `deployment` is always present
 *  here — `fetchMemberships` fills it, defaulting its fields to "" — so we read it without optional chaining. */
export function toWorkspaces(memberships: Record<string, Membership>): ResolvedWorkspace[] {
  return Object.entries(memberships).map(([uuid, member]) => ({
    uuid,
    slug: member.slug,
    name: member.name,
    role: member.role,
    region: member.deployment.id || null,
    engineBaseUrl: member.deployment.engineBaseUrl,
  }));
}

/** Find a workspace by slug or uuid; with no reference, use the only one, else ask which. */
export function resolveWorkspace(memberships: Record<string, Membership>, reference?: string): ResolvedWorkspace {
  const workspaces = toWorkspaces(memberships);

  if (0 === workspaces.length) {
    throw new CliError("invalid_input", "You have no workspaces.", "Create one in the Weglot dashboard, then retry.");
  }
  if (reference) {
    // A uuid is unique across regions; a slug is unique only within a region, so the same slug can name two workspaces
    // (e.g. one in EU, one in US). Match a uuid first, and refuse an ambiguous slug rather than silently pick one.
    const byUuid = workspaces.find((workspace) => workspace.uuid === reference);
    if (byUuid) {
      return byUuid;
    }
    const bySlug = workspaces.filter((workspace) => workspace.slug === reference);
    if (0 === bySlug.length) {
      throw new CliError("invalid_input", `No workspace "${reference}" in your account.`, `Pick one of: ${workspaces.map((workspace) => workspace.slug || workspace.uuid).join(", ")}.`);
    }
    if (bySlug.length > 1) {
      const options = bySlug.map((workspace) => `${workspace.uuid} (${workspace.region ?? "?"})`).join(", ");
      throw new CliError("invalid_input", `Several workspaces are named "${reference}", in different regions.`, `Pass the uuid instead, one of: ${options}.`);
    }
    return bySlug[0]!;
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
  // Same source of truth as resolveWorkspace; the host is not shown in the list, so drop it.
  const workspaces = toWorkspaces(memberships).map(({ uuid, name, slug, role, region }) => ({ uuid, name, slug, role, region }));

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
