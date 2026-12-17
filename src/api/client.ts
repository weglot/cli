import createClient, { type Client } from "openapi-fetch";
import { CliError, RETRY } from "../output";
import { USER_AGENT } from "../user-agent";
import type { paths } from "./schema";

const TIMEOUT_MS = 30_000;

/** A client typed against the Weglot API 2.0 OpenAPI spec (see openapi/weglot-api-public.json). */
export type ApiClient = Client<paths>;

/** The error body the API 2.0 returns (RFC 7807 problem details / API Platform Hydra). */
type ApiErrorBody = {
  detail?: string;
  description?: string;
  "hydra:description"?: string;
  violations?: { propertyPath?: string; message?: string }[];
};

/** Add a timeout and turn a network failure into a typed error, as the rest of the CLI expects. */
async function fetchWithTimeout(input: Request | string | URL, init?: RequestInit): Promise<Response> {
  // Keep any caller signal (Ctrl-C, a shorter deadline) alongside the 30s timeout instead of dropping it.
  const signals = [AbortSignal.timeout(TIMEOUT_MS)];
  if (init?.signal) {
    signals.push(init.signal);
  }
  if (input instanceof Request) {
    signals.push(input.signal);
  }
  try {
    return await fetch(input, { ...init, signal: AbortSignal.any(signals) });
  } catch (error) {
    throw new CliError("server_error", `Could not reach Weglot: ${(error as Error).message}`, RETRY);
  }
}

/**
 * A client for the Weglot API 2.0, authenticated with an OAuth access token.
 * Set `baseUrl` to the workspace's `deployment.engineBaseUrl` (regional), or the account host.
 */
export function createApiClient(options: { baseUrl: string; accessToken: string }): ApiClient {
  const client = createClient<paths>({
    baseUrl: options.baseUrl,
    // API Platform serves JSON-LD unless asked for plain JSON, which matches the generated types.
    headers: { Accept: "application/json", Authorization: `Bearer ${options.accessToken}`, "User-Agent": USER_AGENT },
    fetch: fetchWithTimeout,
  });
  return client;
}

/**
 * A raw, untyped request to the Weglot API, for the `weglot api` passthrough. The typed client only knows the paths in
 * the spec; this forwards any method and path, so a new endpoint works the day it ships, without regenerating the CLI.
 */
export async function rawApiRequest(options: {
  baseUrl: string;
  accessToken: string;
  method: string;
  path: string;
  body?: string;
  query?: Record<string, string>;
}): Promise<{ status: number; body: unknown }> {
  const base = options.baseUrl.replace(/\/$/, "");
  const url = new URL(`${base}${options.path.startsWith("/") ? "" : "/"}${options.path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    Authorization: `Bearer ${options.accessToken}`,
    "User-Agent": USER_AGENT,
  };
  if (options.body !== undefined) {
    // API Platform's PATCH operations accept only JSON Merge Patch; POST/PUT take plain JSON.
    headers["Content-Type"] = "PATCH" === options.method.toUpperCase() ? "application/merge-patch+json" : "application/json";
  }

  const response = await fetchWithTimeout(url, { method: options.method, headers, body: options.body });
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON (a proxy page, or plain text): hand back the raw text.
      parsed = text;
    }
  }

  if (!response.ok) {
    // Keep the HTTP status and body on the error so a script reading --json can tell 404 from 400 and see the response.
    const error = mapApiError(response.status, parsed);
    error.details = { status: response.status, body: parsed };
    throw error;
  }
  return { status: response.status, body: parsed };
}

/** Map an API 2.0 HTTP error to a CliError. A refused Bearer means the sign-in is stale, not a bad project key. */
export function mapApiError(status: number, body: unknown): CliError {
  const error = (body ?? {}) as ApiErrorBody;
  const serverMessage = error.detail ?? error.description ?? error["hydra:description"];

  if (401 === status) {
    return new CliError(
      "unauthenticated",
      serverMessage ?? "Weglot refused your access token.",
      "If you set WEGLOT_ACCESS_TOKEN, check or unset it; otherwise sign in again with: weglot login.",
    );
  }
  if (403 === status) {
    // A valid token without the right role: signing in again will not help.
    return new CliError(
      "forbidden",
      serverMessage ?? "You do not have permission for this on Weglot.",
      "Ask a workspace admin for access, or use a workspace where you have the right role.",
    );
  }
  if (422 === status) {
    const message = error.violations?.length
      ? error.violations.map(({ propertyPath, message }) => (propertyPath ? `${propertyPath}: ${message}` : message)).join("\n")
      : serverMessage ?? "Weglot rejected the input.";
    return new CliError("invalid_input", message, "Fix the input named above, then retry.");
  }
  if (409 === status) {
    return new CliError("conflict", serverMessage ?? "Weglot refused the request: it conflicts with the current state.", "Read the error above, fix it, then retry.");
  }
  if (429 === status) {
    return new CliError("rate_limited", serverMessage ?? "Too many requests to Weglot.", RETRY);
  }
  if (status >= 500) {
    return new CliError("server_error", serverMessage ?? `Weglot answered ${status}.`, RETRY);
  }
  return new CliError("invalid_input", serverMessage ?? `Weglot answered ${status}.`, "Check the request, then retry.");
}

/** Unwrap an openapi-fetch result: return the body on success, throw a typed error otherwise. */
export async function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): Promise<T> {
  if (result.response.ok) {
    return result.data as T;
  }
  throw mapApiError(result.response.status, result.error);
}
