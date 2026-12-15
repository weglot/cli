import type { fetchMemberships } from "../api";
import type { Environment } from "../config";
import type { CommandResult } from "../output";

export type WhoamiDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  accountUrl: string;
  environment: Environment;
};

function label(environment: Environment): string {
  return "staging" === environment ? " (staging)" : "";
}

export async function whoami(deps: WhoamiDeps): Promise<CommandResult> {
  const token = await deps.getAccessToken();
  const memberships = await deps.fetchMemberships(deps.accountUrl, token);
  const workspaces = Object.values(memberships).map((membership) => ({
    name: membership.name,
    slug: membership.slug,
    role: membership.role,
    region: membership.deployment?.id ?? null,
  }));

  const header = `Signed in to Weglot${label(deps.environment)}.`;
  const lines = workspaces.map((workspace) => `  • ${workspace.name} (${workspace.region ?? "?"}) — ${workspace.role ?? "member"}`);

  return {
    message:
      workspaces.length > 0
        ? `${header} ${workspaces.length} workspace${1 === workspaces.length ? "" : "s"}:\n${lines.join("\n")}`
        : `${header} No workspaces yet.`,
    next: "Sign out with: weglot logout.",
    data: { environment: deps.environment, workspaces },
  };
}
