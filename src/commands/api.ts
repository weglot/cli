import type { fetchMemberships } from "../api";
import type { rawApiRequest } from "../api/client";
import type { Environment } from "../config";
import { confirmWrite } from "../confirm";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";
import { resolveWorkspace } from "./workspaces";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const PLACEHOLDER = "{workspaceUuid}";

export type ApiFlags = { method?: string; data?: string; workspace?: string; yes?: boolean; dryRun?: boolean; json?: boolean };

export type ApiDeps = {
  getAccessToken: () => Promise<string>;
  fetchMemberships: typeof fetchMemberships;
  request: typeof rawApiRequest;
  accountUrl: string;
  environment: Environment;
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

  // The account host serves account-level endpoints; --workspace (or a {workspaceUuid} to fill) switches to a workspace's regional host.
  let baseUrl = deps.accountUrl;
  let resolvedPath = path;
  if (flags.workspace !== undefined || path.includes(PLACEHOLDER)) {
    const memberships = await deps.fetchMemberships(deps.accountUrl, token);
    const workspace = resolveWorkspace(memberships, flags.workspace);
    baseUrl = workspace.engineBaseUrl;
    resolvedPath = resolvedPath.replaceAll(PLACEHOLDER, workspace.uuid);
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
