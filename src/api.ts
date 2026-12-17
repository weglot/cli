import { createApiClient, unwrap } from "./api/client";
import type { components } from "./api/schema";
import { CliError, RETRY } from "./output";
import type { Technology } from "./technologies";

/** A workspace as the API 2.0 returns it. */
export type Workspace = components["schemas"]["Workspace-read.workspace"];
/** A project as the API 2.0 returns it. */
export type Project = components["schemas"]["Project-read.project"];

export type Deployment = { id: string; name: string; apiBaseUrl: string };
export type Language = { code: string; name: string };
/** One of the user's workspaces, as the account API returns them, keyed by uuid. */
export type Membership = {
  slug: string;
  name: string;
  role: string | null;
  deployment: { id: string; name: string; engineBaseUrl: string };
};
type ProjectSettings = { api_base_url: string; languages: { uuid: string; language_to: string }[] };
type ConnectDestination = { languagePair: string; host: string };
export type ConnectHost = {
  uuid: string;
  host: string;
  websiteEnvironment: string | null;
  siteId: string | null;
  status: string;
  connectHostDestinations: { host: string; dnsSet: boolean; certificateState: string | null }[];
};

const TIMEOUT_MS = 30_000;

const FLAG_BY_FIELD: Record<string, string> = {
  website: "--website",
  sourceLanguage: "--source",
  targetLanguage: "--target",
  email: "--email",
  host: "--domain",
};

type Violation = { propertyPath?: string; message?: string };
type ErrorBody = { violations?: Violation[]; detail?: string; description?: string; "hydra:description"?: string };

async function request(url: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new CliError("server_error", `Could not reach Weglot: ${(error as Error).message}`, RETRY);
  }

  const text = await response.text();
  let body: unknown;
  try {
    body = text === "" ? undefined : JSON.parse(text);
  } catch {
    // A proxy error page: the status says enough.
  }

  if (response.ok) {
    return body;
  }

  const errorBody = (body ?? {}) as ErrorBody;
  const serverMessage = errorBody.detail ?? errorBody.description ?? errorBody["hydra:description"];

  if (422 === response.status) {
    throw invalidInput(errorBody.violations ?? [], serverMessage);
  }
  if (409 === response.status) {
    throw new CliError(
      "conflict",
      serverMessage ?? "Weglot refused the request: it conflicts with the current state.",
      "Read the error above, fix it, then retry.",
    );
  }
  if (429 === response.status) {
    throw new CliError(
      "rate_limited",
      serverMessage ?? "Too many sandbox projects created.",
      "Create a Weglot account instead, then set WEGLOT_API_KEY to your project key.",
    );
  }
  if (401 === response.status || 403 === response.status) {
    throw new CliError(
      "invalid_key",
      serverMessage ?? "Weglot refused the project key.",
      "Check WEGLOT_API_KEY in .env: it must be the key init wrote, or your project key from the Weglot dashboard.",
    );
  }
  if (response.status >= 500) {
    throw new CliError("server_error", serverMessage ?? `Weglot answered ${response.status}.`, RETRY);
  }

  throw new CliError("invalid_input", serverMessage ?? `Weglot answered ${response.status}.`, "Check the options, then retry.");
}

function invalidInput(violations: Violation[], serverMessage: string | undefined): CliError {
  const message = violations.length > 0
    ? violations
        .map(({ propertyPath, message }) => {
          const flag = propertyPath ? FLAG_BY_FIELD[propertyPath] : undefined;
          return flag ? `${flag}: ${message}` : message;
        })
        .join("\n")
    : serverMessage ?? "Weglot rejected the input.";

  return new CliError("invalid_input", message, "Fix the option named above, then retry.");
}

/** A bare array: `member` only wraps collections in JSON-LD. */
export async function fetchDeployments(accountUrl: string): Promise<Deployment[]> {
  return (await request(`${accountUrl}/public/deployments`)) as Deployment[];
}

export async function fetchLanguages(apiBaseUrl: string): Promise<Language[]> {
  return (await request(`${apiBaseUrl}/public/languages`)) as Language[];
}

export async function createSandbox(
  apiBaseUrl: string,
  input: { technology: Technology; website: string; source: string; target: string },
): Promise<{ publicKey: string; secretKey: string }> {
  return (await request(`${apiBaseUrl}/public/projects/setup/sandbox`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      website: input.website,
      technology: input.technology,
      sourceLanguage: `/languages/${input.source}`,
      targetLanguage: `/languages/${input.target}`,
    }),
  })) as { publicKey: string; secretKey: string };
}

function keyHeaders(apiKey: string, contentType?: string): Record<string, string> {
  return { ...(contentType && { "Content-Type": contentType }), Authorization: `Key ${apiKey}` };
}

/** The user's workspaces, keyed by uuid. Reads with an OAuth access token; proves the sign-in works. */
export async function fetchMemberships(accountUrl: string, accessToken: string): Promise<Record<string, Membership>> {
  const client = createApiClient({ baseUrl: accountUrl, accessToken });
  const memberships = await unwrap(await client.GET("/users/me/memberships")).catch((error: unknown) => {
    // On this "me" endpoint a 403 means the token itself is refused, not a role problem: it is a stale sign-in.
    if (error instanceof CliError && "forbidden" === error.code) {
      throw new CliError(
        "unauthenticated",
        "Weglot refused your access token.",
        "If you set WEGLOT_ACCESS_TOKEN, check or unset it; otherwise sign in again with: weglot login.",
      );
    }
    throw error;
  });
  // The generated type leaves every field optional and types `deployment` loosely (the spec describes it by
  // example), so map it onto the strict domain type the commands rely on.
  return Object.fromEntries(
    Object.entries(memberships).map(([uuid, member]) => [
      uuid,
      {
        slug: member.slug ?? "",
        name: member.name ?? "",
        role: member.role ?? null,
        deployment: {
          id: member.deployment?.id ?? "",
          name: member.deployment?.name ?? "",
          engineBaseUrl: member.deployment?.engineBaseUrl ?? "",
        },
      },
    ]),
  );
}

/** One workspace, read from its own regional engine host (the membership's `deployment.engineBaseUrl`). */
export async function fetchWorkspace(engineBaseUrl: string, accessToken: string, uuid: string): Promise<Workspace> {
  const client = createApiClient({ baseUrl: engineBaseUrl, accessToken });
  return unwrap(await client.GET("/workspaces/{uuid}", { params: { path: { uuid } } }));
}

/** The projects of a workspace, read from that workspace's regional engine host. */
export async function fetchProjects(engineBaseUrl: string, accessToken: string, workspaceUuid: string): Promise<Project[]> {
  const client = createApiClient({ baseUrl: engineBaseUrl, accessToken });
  // `pagination: false` returns every project in one response; without it the engine pages 30 at a time, so the list would be cut off.
  const projects = await unwrap(await client.GET("/workspaces/{workspaceUuid}/projects", { params: { path: { workspaceUuid }, query: { pagination: false } } }));
  // The spec documents both a JSON array and a JSON-LD collection; we ask for plain JSON, so it is the array.
  return projects as Project[];
}

// --- Write operations (create / delete) ---
// The platform team is exposing these on the CLI-tagged spec. The signatures are provisional: once the
// spec is regenerated (`pnpm spec:pull && generate`), each body calls the typed client, like the reads above.
// Until then they throw, so the commands can be built and tested against mocked deps (API-first).
const notYet = () =>
  new CliError(
    "server_error",
    "This write is not available in this build of the CLI yet.",
    "The endpoint is being added to the Weglot CLI API spec; update the CLI once it ships.",
  );

/** Input for creating a workspace. Provisional until the create operation is in the spec. */
export type NewWorkspace = { name: string };

/** Create a workspace in the signed-in account. */
export async function createWorkspace(accountUrl: string, accessToken: string, input: NewWorkspace): Promise<Workspace> {
  void accountUrl;
  void accessToken;
  void input;
  throw notYet();
}

/** Delete a workspace, from its regional engine host. */
export async function deleteWorkspace(engineBaseUrl: string, accessToken: string, uuid: string): Promise<void> {
  void engineBaseUrl;
  void accessToken;
  void uuid;
  throw notYet();
}

/** Read one project by uuid, from its workspace's regional engine host. */
export async function fetchProject(engineBaseUrl: string, accessToken: string, uuid: string): Promise<Project> {
  void engineBaseUrl;
  void accessToken;
  void uuid;
  throw notYet();
}

/** Input for creating a project. Provisional until the create operation is in the spec. */
export type NewProject = { name: string; website?: string; workspaceUuid: string };

/** Create a project in a workspace, on that workspace's regional engine host. */
export async function createProject(engineBaseUrl: string, accessToken: string, input: NewProject): Promise<Project> {
  void engineBaseUrl;
  void accessToken;
  void input;
  throw notYet();
}

/** Delete a project by uuid, from its workspace's regional engine host. */
export async function deleteProject(engineBaseUrl: string, accessToken: string, uuid: string): Promise<void> {
  void engineBaseUrl;
  void accessToken;
  void uuid;
  throw notYet();
}

/** The project's own API host and language pairs, from its public settings. */
export async function fetchProjectSettings(settingsUrl: string, apiKey: string): Promise<ProjectSettings> {
  return (await request(
    `${settingsUrl}?api_key=${encodeURIComponent(apiKey)}`,
    { headers: keyHeaders(apiKey) },
  )) as ProjectSettings;
}

export async function fetchProjectApiBaseUrl(settingsUrl: string, apiKey: string): Promise<string> {
  return (await fetchProjectSettings(settingsUrl, apiKey)).api_base_url;
}


export async function claimProject(apiBaseUrl: string, apiKey: string, email: string): Promise<void> {
  await request(`${apiBaseUrl}/projects/claim`, {
    method: "POST",
    headers: keyHeaders(apiKey, "application/json"),
    body: JSON.stringify({ email }),
  }).catch((error: unknown) => {
    // The workspace already has an owner or a pending owner invitation.
    if (error instanceof CliError && "conflict" === error.code) {
      throw new CliError(
        "already_claimed",
        error.message,
        "The owner invitation was already sent: check the inbox it went to, or ask the person who claimed it.",
      );
    }
    throw error;
  });
}

export async function createConnectHost(apiBaseUrl: string, apiKey: string, host: string): Promise<{ uuid: string }> {
  return (await request(`${apiBaseUrl}/projects/connect-hosts`, {
    method: "POST",
    headers: keyHeaders(apiKey, "application/json"),
    body: JSON.stringify({ host, websiteEnvironment: "PRODUCTION" }),
  })) as { uuid: string };
}

/** One subdomain per language pair of the project: Weglot refuses a partial set. */
export async function updateConnectHost(
  apiBaseUrl: string,
  apiKey: string,
  uuid: string,
  host: string,
  destinations: ConnectDestination[],
): Promise<void> {
  await request(`${apiBaseUrl}/connect-hosts/${uuid}`, {
    method: "PATCH",
    headers: keyHeaders(apiKey, "application/merge-patch+json"),
    body: JSON.stringify({ host, integrationType: "SUBDOMAIN", connectHostDestinations: destinations }),
  });
}

export async function finalizeConnectHost(apiBaseUrl: string, apiKey: string, uuid: string): Promise<{ cname: string | null }> {
  return (await request(`${apiBaseUrl}/connect-hosts/${uuid}/finalize-setup`, {
    method: "POST",
    headers: keyHeaders(apiKey, "application/json"),
    body: "{}",
  })) as { cname: string | null };
}

export async function deleteConnectHost(apiBaseUrl: string, apiKey: string, uuid: string): Promise<void> {
  await request(`${apiBaseUrl}/connect-hosts/${uuid}`, { method: "DELETE", headers: keyHeaders(apiKey) });
}

export async function fetchConnectHosts(apiBaseUrl: string, apiKey: string): Promise<ConnectHost[]> {
  return (await request(`${apiBaseUrl}/projects/connect-hosts`, { headers: keyHeaders(apiKey) })) as ConnectHost[];
}

