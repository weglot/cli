import type { fetchMemberships } from "../api";
import type { rawApiRequest } from "../api/client";
import { serviceFor } from "../api/routes";
import { parseRegion, type Region } from "../config";
import { confirmWrite } from "../confirm";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";
import { resolveWorkspace } from "./workspaces";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const PLACEHOLDER = "{workspaceUuid}";

export type ApiFlags = { method?: string; data?: string; workspace?: string; region?: string; account?: boolean; yes?: boolean; dryRun?: boolean; json?: boolean };

export type ApiDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  request: typeof rawApiRequest;
  accountUrl: string;
  oauthUrl: string;
  /** Regional engine hosts for the current environment, used when no --workspace pins one by discovery. */
  engineHosts: Record<Region, string>;
  /** The saved default region, used for an engine endpoint when --region is absent. */
  region: Region;
  prompt: Prompt;
  canPrompt: boolean;
};

/** Call any Weglot API endpoint directly, like `gh api`: a generic forwarder, so a new endpoint works the day it ships. */
export async function apiCommand(deps: ApiDeps, path: string, flags: ApiFlags): Promise<CommandResult> {
  // Default GET, POST when there is a body, as `gh api` does.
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

  // The spec says which service serves the path (account, the regional engine, or OAuth); engine is the default for an
  // unknown path, and --account forces the account host.
  const service = flags.account ? "account" : serviceFor(path);
  let baseUrl: string;
  let resolvedPath = path;
  if ("account" === service) {
    baseUrl = deps.accountUrl;
  } else if ("oauth" === service) {
    baseUrl = deps.oauthUrl;
  } else if (flags.workspace !== undefined || path.includes(PLACEHOLDER)) {
    // An engine endpoint tied to a workspace: discover the workspace's regional host, and fill {workspaceUuid} if present.
    const memberships = await deps.fetchMemberships(deps.accountUrl, token);
    const workspace = resolveWorkspace(memberships, flags.workspace);
    baseUrl = workspace.engineBaseUrl;
    resolvedPath = resolvedPath.replaceAll(PLACEHOLDER, workspace.uuid);
  } else {
    // A plain engine endpoint, with no workspace in the path: --region, else the saved default. No --workspace needed.
    baseUrl = deps.engineHosts[flags.region ? parseRegion(flags.region) : deps.region];
  }

  // Writes go through the same confirmation gate as the curated commands; GET never prompts.
  if ("GET" !== method) {
    const outcome = await confirmWrite(
      { prompt: deps.prompt, canPrompt: deps.canPrompt },
      { yes: flags.yes, json: flags.json, dryRun: flags.dryRun },
      { preview: `Would ${method} ${resolvedPath} on ${baseUrl}.`, question: `${method} ${resolvedPath}?` },
    );
    if (!outcome.proceed) {
      return outcome.result;
    }
  }

  const { status, body } = await deps.request({ baseUrl, accessToken: token, method, path: resolvedPath, body: flags.data });

  return {
    message: body === null || body === undefined ? `${method} ${resolvedPath} → ${status}` : JSON.stringify(body, null, 2),
    next: "Pass --json to get the response wrapped with its HTTP status.",
    data: { status, body },
  };
}
