import type { fetchMemberships } from "../api";
import type { rawApiRequest } from "../api/client";
import type { Environment } from "../config";
import { CliError, type CommandResult } from "../output";
import { resolveWorkspace } from "./workspaces";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

export type ApiFlags = { method?: string; data?: string; workspace?: string; paginate?: boolean };

export type ApiDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  request: typeof rawApiRequest;
  accountUrl: string;
  environment: Environment;
};

/** Call any Weglot API endpoint directly, in the spirit of `gh api`: a generic forwarder, so a new endpoint works the
 *  day it ships without regenerating the CLI. --workspace selects the regional host and fills the {workspaceUuid}. */
export async function apiCommand(deps: ApiDeps, path: string, flags: ApiFlags): Promise<CommandResult> {
  // Default GET, or POST when a body is given — the same rule as `gh api`.
  const method = (flags.method ?? (flags.data === undefined ? "GET" : "POST")).toUpperCase();
  if (!METHODS.has(method)) {
    throw new CliError("invalid_input", `Unknown HTTP method "${method}".`, `Use one of: ${[...METHODS].join(", ")}.`);
  }
  if (flags.data !== undefined) {
    try {
      JSON.parse(flags.data);
    } catch {
      throw new CliError("invalid_input", "--data is not valid JSON.", 'Pass a JSON string, e.g. --data \'{"name":"Acme"}\'.');
    }
  }

  const token = await deps.getAccessToken();

  // The account host serves account-level endpoints; --workspace switches to that workspace's regional host, where its
  // projects and translations live, and fills the {workspaceUuid} placeholder (as `gh api` fills {owner}/{repo}).
  let baseUrl = deps.accountUrl;
  let resolvedPath = path;
  if (flags.workspace !== undefined) {
    const memberships = await deps.fetchMemberships(deps.accountUrl, token);
    const workspace = resolveWorkspace(memberships, flags.workspace);
    baseUrl = workspace.engineBaseUrl;
    resolvedPath = resolvedPath.replace("{workspaceUuid}", workspace.uuid);
  }

  const query = flags.paginate ? { pagination: "false" } : undefined;
  const { status, body } = await deps.request({ baseUrl, accessToken: token, method, path: resolvedPath, body: flags.data, query });

  return {
    message: body === null || body === undefined ? `${method} ${resolvedPath} → ${status}` : JSON.stringify(body, null, 2),
    next: "Pass --json to get the response wrapped with its HTTP status.",
    data: { status, body },
  };
}
