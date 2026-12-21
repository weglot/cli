import { afterEach, describe, expect, it, vi } from "vitest";
import { CliError } from "./output";
import {
  claimProject,
  createConnectHost,
  createSandbox,
  deleteConnectHost,
  fetchDeployments,
  fetchLanguages,
  fetchMemberships,
  fetchProjectApiBaseUrl,
  fetchProjects,
  fetchWorkspace,
  finalizeConnectHost,
  fetchConnectHosts,
  updateConnectHost,
} from "./api";
import { rawApiRequest } from "./api/client";

const API = "https://eu.api.weglot.com";
const SETTINGS = "https://api.weglot.com/project-settings";

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function failure(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchDeployments", () => {
  it("lists the deployments from the given Account URL", async () => {
    // application/json lists are bare arrays: `member` only exists in JSON-LD.
    const fetchMock = respond(200, [{ id: "eu", name: "Europe", apiBaseUrl: API }]);

    expect(await fetchDeployments("https://account.api.weglot.com")).toEqual([{ id: "eu", name: "Europe", apiBaseUrl: API }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://account.api.weglot.com/public/deployments");
  });
});

describe("fetchLanguages", () => {
  it("lists the languages of the deployment", async () => {
    const fetchMock = respond(200, [{ code: "en", name: "English", rtl: false }]);

    expect(await fetchLanguages(API)).toMatchObject([{ code: "en", name: "English" }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${API}/public/languages`);
  });
});

describe("createSandbox", () => {
  const input = { technology: "React" as const, website: "http://localhost:3000", source: "en", target: "fr" };

  it("posts the sandbox with its technology and language IRIs and returns its keys", async () => {
    const fetchMock = respond(201, { workspace: "w", publicKey: "pk_1", secretKey: "sk_1" });

    expect(await createSandbox(API, input)).toMatchObject({ publicKey: "pk_1", secretKey: "sk_1" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/public/projects/setup/sandbox`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      website: "http://localhost:3000",
      technology: "React",
      sourceLanguage: "/languages/en",
      targetLanguage: "/languages/fr",
    });
  });

  it("names the CLI flag of a rejected field", async () => {
    respond(422, { violations: [{ propertyPath: "sourceLanguage", message: "x" }] });

    const error = await failure(createSandbox(API, input));

    expect(error).toMatchObject({ code: "invalid_input", exitCode: 1 });
    expect(error.message).toContain("--source");
  });

  it("sends a rate-limited caller to create an account", async () => {
    respond(429, { detail: "Too many sandbox projects created." });

    const error = await failure(createSandbox(API, input));

    expect(error).toMatchObject({ code: "rate_limited", exitCode: 2 });
    expect(error.message).toBe("Too many sandbox projects created.");
    expect(error.next).toMatch(/create a Weglot account/i);
  });

  it("maps a non-JSON server error by its status", async () => {
    respond(502, "<html>Bad Gateway</html>");

    expect(await failure(createSandbox(API, input))).toMatchObject({ code: "server_error", exitCode: 3 });
  });

  it("maps a network failure to a retryable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    expect(await failure(createSandbox(API, input))).toMatchObject({ code: "server_error", exitCode: 3 });
  });
});

describe("fetchProjectApiBaseUrl", () => {
  it("reads the project's API host from its settings", async () => {
    const fetchMock = respond(200, { product: "2.0", api_base_url: API });

    expect(await fetchProjectApiBaseUrl(SETTINGS, "sk_1")).toBe(API);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.weglot.com/project-settings?api_key=sk_1");
    expect((init.headers as Record<string, string>).Authorization).toBe("Key sk_1");
  });

  it("treats a refused key as invalid, not as something to retry", async () => {
    respond(401, "");

    expect(await failure(fetchProjectApiBaseUrl(SETTINGS, "sk_revoked"))).toMatchObject({ code: "invalid_key", exitCode: 1 });
  });

  it("keeps a server failure retryable", async () => {
    respond(503, "");

    expect(await failure(fetchProjectApiBaseUrl(SETTINGS, "sk_1"))).toMatchObject({ code: "server_error", exitCode: 3 });
  });
});

describe("fetchMemberships", () => {
  it("lists the workspaces with a Bearer access token", async () => {
    const workspaces = { "uuid-1": { slug: "acme", name: "Acme", role: "OWNER", deployment: { id: "eu", name: "Europe", engineBaseUrl: API } } };
    const fetchMock = respond(200, workspaces);

    expect(await fetchMemberships("https://account.api.weglot.com", "at")).toEqual(workspaces);
    // openapi-fetch calls fetch with a Request object, not a (url, init) pair.
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.url).toBe("https://account.api.weglot.com/users/me/memberships");
    expect(request.headers.get("Authorization")).toBe("Bearer at");
  });

  it("maps a refused token (403 on this me endpoint) to unauthenticated, not a permission error", async () => {
    respond(403, "");

    expect(await failure(fetchMemberships("https://account.api.weglot.com", "stale"))).toMatchObject({
      code: "unauthenticated",
      exitCode: 1,
    });
  });
});

describe("fetchWorkspace", () => {
  it("reads a workspace from its regional host with a Bearer token", async () => {
    const fetchMock = respond(200, { uuid: "w-1", slug: "acme", name: "Acme" });

    const workspace = await fetchWorkspace("https://eu.api.weglot.com", "at", "w-1");

    expect(workspace.slug).toBe("acme");
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.url).toBe("https://eu.api.weglot.com/workspaces/w-1");
    expect(request.headers.get("Authorization")).toBe("Bearer at");
  });
});

describe("fetchProjects", () => {
  it("lists the projects of a workspace from its regional host", async () => {
    const fetchMock = respond(200, [{ uuid: "p-1", slug: "site", name: "Site" }]);

    const projects = await fetchProjects("https://us.api.weglot.com", "at", "w-2");

    expect(projects).toHaveLength(1);
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    // pagination=false so the whole list comes back, not just the first 30.
    expect(request.url).toBe("https://us.api.weglot.com/workspaces/w-2/projects?pagination=false");
    expect(request.headers.get("Authorization")).toBe("Bearer at");
  });

  it("fails clearly if the engine returns a JSON-LD object instead of an array", async () => {
    respond(200, { "hydra:member": [{ uuid: "p-1" }] });

    await expect(fetchProjects("https://us.api.weglot.com", "at", "w-2")).rejects.toMatchObject({ code: "server_error" });
  });
});

describe("rawApiRequest", () => {
  it("builds the URL from the path (query included), sends Bearer + User-Agent, returns status and body", async () => {
    const fetchMock = respond(200, { ok: true });

    const result = await rawApiRequest({ baseUrl: API, accessToken: "at", method: "GET", path: "/workspaces/w-1/projects?pagination=false" });

    expect(result).toEqual({ status: 200, body: { ok: true } });
    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(input)).toBe("https://eu.api.weglot.com/workspaces/w-1/projects?pagination=false");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer at");
    expect(headers["User-Agent"]).toMatch(/^weglot-cli\//);
  });

  it("sets Content-Type and forwards the body on a write", async () => {
    const fetchMock = respond(201, { uuid: "p-9" });

    await rawApiRequest({ baseUrl: API, accessToken: "at", method: "POST", path: "/projects", body: '{"name":"Blog"}' });

    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"name":"Blog"}');
  });

  it("maps an HTTP error to a CliError that keeps the status and body", async () => {
    respond(404, { detail: "Not found" });

    const error = await failure(rawApiRequest({ baseUrl: API, accessToken: "at", method: "GET", path: "/nope" }));

    expect(error.code).toBe("invalid_input");
    expect(error.details).toEqual({ status: 404, body: { detail: "Not found" } });
  });

  it("sends JSON Merge Patch for PATCH, plain JSON otherwise", async () => {
    const patch = respond(200, {});
    await rawApiRequest({ baseUrl: API, accessToken: "at", method: "PATCH", path: "/projects/settings", body: "{}" });
    expect(((patch.mock.calls[0] as [URL, RequestInit])[1].headers as Record<string, string>)["Content-Type"]).toBe("application/merge-patch+json");

    const put = respond(200, {});
    await rawApiRequest({ baseUrl: API, accessToken: "at", method: "PUT", path: "/x", body: "{}" });
    expect(((put.mock.calls[0] as [URL, RequestInit])[1].headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("returns plain text when the response is not JSON", async () => {
    respond(200, "pong");

    const result = await rawApiRequest({ baseUrl: API, accessToken: "at", method: "GET", path: "/ping" });

    expect(result.body).toBe("pong");
  });
});

describe("claimProject", () => {
  it("posts the email with the project key", async () => {
    const fetchMock = respond(202, "");

    await claimProject(API, "sk_1", "a@b.co");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/projects/claim`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Key sk_1");
    expect(JSON.parse(init.body as string)).toEqual({ email: "a@b.co" });
  });

  it("rejects an invalid email as invalid input", async () => {
    respond(422, { violations: [{ propertyPath: "email", message: "This value is not a valid email address." }] });

    expect(await failure(claimProject(API, "sk_1", "nope"))).toMatchObject({ code: "invalid_input", exitCode: 1 });
  });

  it("recognises an already claimed project by a 409", async () => {
    respond(409, { detail: "This project has already been claimed." });

    const error = await failure(claimProject(API, "sk_1", "a@b.co"));

    expect(error).toMatchObject({ code: "already_claimed", exitCode: 1, message: "This project has already been claimed." });
    expect(error.next).toMatch(/inbox/i);
  });
});

describe("Connect", () => {
  it("creates the host on the project of the key", async () => {
    const fetchMock = respond(201, { uuid: "host-1" });

    expect(await createConnectHost(API, "sk_1", "www.acme.com")).toMatchObject({ uuid: "host-1" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/projects/connect-hosts`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Key sk_1");
    expect(JSON.parse(init.body as string)).toEqual({ host: "www.acme.com", websiteEnvironment: "PRODUCTION" });
  });

  it("names --domain when the host is rejected", async () => {
    respond(422, { violations: [{ propertyPath: "host", message: "This value is already used." }] });

    const error = await failure(createConnectHost(API, "sk_1", "acme.com"));

    expect(error).toMatchObject({ code: "invalid_input", message: "--domain: This value is already used." });
  });

  it("lists the hosts of the project of the key", async () => {
    const fetchMock = respond(200, [{ uuid: "host-1" }]);

    expect(await fetchConnectHosts(API, "sk_1")).toMatchObject([{ uuid: "host-1" }]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/projects/connect-hosts`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Key sk_1");
  });

  it("merge-patches the domain and its subdomains", async () => {
    const fetchMock = respond(200, {});
    const destinations = [{ languagePair: "/language-pairs/p", host: "fr.acme.com" }];

    await updateConnectHost(API, "sk_1", "host-1", "acme.com", destinations);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/connect-hosts/host-1`);
    expect(init.method).toBe("PATCH");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/merge-patch+json");
    expect(JSON.parse(init.body as string)).toEqual({
      host: "acme.com",
      integrationType: "SUBDOMAIN",
      connectHostDestinations: destinations,
    });
  });

  it("deletes the host with the key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await deleteConnectHost(API, "sk_1", "host-1");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/connect-hosts/host-1`);
    expect(init.method).toBe("DELETE");
    expect((init.headers as Record<string, string>).Authorization).toBe("Key sk_1");
  });

  it("reports a finalization conflict as such, not as a claimed project", async () => {
    respond(409, { detail: "This domain is already used by another project." });

    const error = await failure(finalizeConnectHost(API, "sk_1", "host-1"));

    expect(error).toMatchObject({ code: "conflict", message: "This domain is already used by another project." });
  });
});
