import { describe, expect, it, vi } from "vitest";
import type { Membership } from "../api";
import { type ApiDeps, apiCommand } from "./api";

function membership(overrides: Partial<Membership> = {}): Membership {
  return { slug: "acme", name: "Acme", role: "owner", deployment: { id: "eu", name: "Europe", engineBaseUrl: "https://eu.api.weglot.com" }, ...overrides };
}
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
    environment: "prod",
    ...overrides,
  };
}

describe("apiCommand", () => {
  it("GETs from the account host by default", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: [{ uuid: "w-1" }] });
    const d = deps({ request });

    const result = await apiCommand(d, "/workspaces", {});

    expect(request).toHaveBeenCalledWith({ baseUrl: "https://account.api.weglot.com", accessToken: "at", method: "GET", path: "/workspaces", body: undefined, query: undefined });
    expect(result.data).toEqual({ status: 200, body: [{ uuid: "w-1" }] });
  });

  it("targets the workspace's regional host and fills {workspaceUuid}", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: [] });
    const d = deps({ request });

    await apiCommand(d, "/workspaces/{workspaceUuid}/projects", { workspace: "beta" });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "https://us.api.weglot.com", path: "/workspaces/uuid-2/projects", method: "GET" }));
  });

  it("defaults to POST and forwards the body when --data is given", async () => {
    const request = vi.fn().mockResolvedValue({ status: 201, body: { uuid: "p-9" } });
    const d = deps({ request });

    await apiCommand(d, "/workspaces/{workspaceUuid}/projects", { workspace: "beta", data: '{"name":"Blog"}' });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "POST", body: '{"name":"Blog"}' }));
  });

  it("honours an explicit --method (case-insensitive)", async () => {
    const request = vi.fn().mockResolvedValue({ status: 204, body: null });
    const d = deps({ request });

    await apiCommand(d, "/projects/p-1", { method: "delete" });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "DELETE" }));
  });

  it("adds pagination=false with --paginate", async () => {
    const request = vi.fn().mockResolvedValue({ status: 200, body: [] });
    const d = deps({ request });

    await apiCommand(d, "/workspaces/{workspaceUuid}/projects", { workspace: "beta", paginate: true });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({ query: { pagination: "false" } }));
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
