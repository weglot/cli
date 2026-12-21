import { describe, expect, it, vi } from "vitest";
import type { Membership } from "../api";
import { NO_PROMPT } from "../prompt";
import { type ApiDeps, apiCommand } from "./api";

function membership(overrides: Partial<Membership> = {}): Membership {
  return { slug: "acme", name: "Acme", role: "owner", deployment: { id: "eu", name: "Europe", engineBaseUrl: "https://eu.api.weglot.com" }, ...overrides };
}
const ONE = { "uuid-1": membership() };
const TWO = {
  "uuid-1": membership(),
  "uuid-2": membership({ slug: "beta", name: "Beta", deployment: { id: "us", name: "US", engineBaseUrl: "https://us.api.weglot.com" } }),
};

function deps(overrides: Partial<ApiDeps> = {}): ApiDeps {
  return {
    getAccessToken: vi.fn().mockResolvedValue("at"),
    fetchMemberships: vi.fn().mockResolvedValue(TWO),
    request: vi.fn().mockResolvedValue({ status: 200, body: { ok: true } }),
    accountUrl: "https://account.api.weglot.com",
    oauthUrl: "https://auth.weglot.com",
    engineHosts: { eu: "https://eu.api.weglot.com", us: "https://us.api.weglot.com" },
    region: "eu",
    prompt: NO_PROMPT,
    canPrompt: false,
    ...overrides,
  };
}

describe("apiCommand", () => {
  it("routes an account endpoint to the account host, without listing workspaces", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: { id: 1 } });
    const fetchMemberships = vi.fn();
    const d = deps({ request, fetchMemberships });

    await apiCommand(d, "/users/me/memberships", {});

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://account.api.weglot.com", path: "/users/me/memberships", method: "GET" }));
    expect(fetchMemberships).not.toHaveBeenCalled();
  });

  it("routes a plain engine endpoint to the default region host, without --workspace", async () => {
    const request = vi.fn().mockResolvedValue({ status: 204, body: null });
    const fetchMemberships = vi.fn();
    const d = deps({ request, fetchMemberships });

    await apiCommand(d, "/projects/p-1", { method: "DELETE", yes: true });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://eu.api.weglot.com", path: "/projects/p-1", method: "DELETE" }));
    expect(fetchMemberships).not.toHaveBeenCalled();
  });

  it("honours --region for an engine endpoint", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: {} });
    const d = deps({ request });

    await apiCommand(d, "/projects/p-1", { region: "us" });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://us.api.weglot.com" }));
  });

  it("forces the account host with --account", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: {} });
    const d = deps({ request });

    await apiCommand(d, "/projects/p-1", { account: true });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://account.api.weglot.com" }));
  });

  it("fills {workspaceUuid} and uses the workspace's regional host", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: [] });
    const d = deps({ request });

    await apiCommand(d, "/workspaces/{workspaceUuid}/projects", { workspace: "beta" });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://us.api.weglot.com", path: "/workspaces/uuid-2/projects", method: "GET" }));
  });

  it("fills {workspaceUuid} from the only workspace even without --workspace", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: [] });
    const d = deps({ request, fetchMemberships: vi.fn().mockResolvedValue(ONE) });

    await apiCommand(d, "/workspaces/{workspaceUuid}/projects", {});

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://eu.api.weglot.com", path: "/workspaces/uuid-1/projects" }));
  });

  it("errors when {workspaceUuid} is used but the account has several workspaces", async () => {
    const request = vi.fn();
    const d = deps({ request });

    await expect(apiCommand(d, "/workspaces/{workspaceUuid}/projects", {})).rejects.toMatchObject({ code: "invalid_input" });
    expect(request).not.toHaveBeenCalled();
  });

  it("defaults to POST and forwards the body when --data is given (with --yes)", async () => {
    const request = vi.fn().mockResolvedValue({ status: 201, body: { uuid: "p-9" } });
    const d = deps({ request });

    await apiCommand(d, "/projects", { data: '{"name":"Blog"}', yes: true });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", body: '{"name":"Blog"}', baseUrl: "https://eu.api.weglot.com" }));
  });

  it("honours an explicit --method (case-insensitive)", async () => {
    const request = vi.fn().mockResolvedValue({ status: 204, body: null });
    const d = deps({ request });

    await apiCommand(d, "/projects/p-1", { method: "delete", yes: true });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "DELETE" }));
  });

  it("refuses a write in a non-interactive run without --yes", async () => {
    const request = vi.fn();
    const d = deps({ request });

    await expect(apiCommand(d, "/projects/p-1", { method: "DELETE" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(request).not.toHaveBeenCalled();
  });

  it("previews a write with --dry-run without sending it", async () => {
    const request = vi.fn();
    const d = deps({ request });

    const result = await apiCommand(d, "/projects/p-1", { method: "DELETE", dryRun: true });

    expect(result.message).toContain("Dry run");
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects an unknown method without calling the API", async () => {
    const request = vi.fn();
    const d = deps({ request });

    await expect(apiCommand(d, "/x", { method: "FETCH" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects invalid --data JSON without calling the API", async () => {
    const request = vi.fn();
    const d = deps({ request });

    await expect(apiCommand(d, "/x", { data: "{not json" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(request).not.toHaveBeenCalled();
  });
});
