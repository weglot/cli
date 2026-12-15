import { describe, expect, it, vi } from "vitest";
import type { Membership } from "../api";
import { CliError } from "../output";
import { type WhoamiDeps, whoami } from "./whoami";

function membership(overrides: Partial<Membership> = {}): Membership {
  return {
    slug: "acme",
    name: "Acme Corp",
    role: "OWNER",
    deployment: { id: "eu", name: "Europe", engineBaseUrl: "https://eu.api.weglot.com" },
    ...overrides,
  };
}

function deps(memberships: Record<string, Membership>, overrides: Partial<WhoamiDeps> = {}): WhoamiDeps {
  return {
    getAccessToken: vi.fn().mockResolvedValue("at"),
    fetchMemberships: vi.fn().mockResolvedValue(memberships),
    accountUrl: "https://account.api.weglot.com",
    environment: "prod",
    ...overrides,
  };
}

describe("whoami", () => {
  it("lists the workspaces with their region and role", async () => {
    const d = deps({ "uuid-1": membership(), "uuid-2": membership({ slug: "beta", name: "Beta", role: "EDITOR", deployment: { id: "us", name: "US", engineBaseUrl: "https://us.api.weglot.com" } }) });

    const result = await whoami(d);

    expect(d.fetchMemberships).toHaveBeenCalledWith("https://account.api.weglot.com", "at");
    expect(result.message).toContain("2 workspaces");
    expect(result.message).toContain("Acme Corp (eu) — OWNER");
    expect(result.data?.workspaces).toEqual([
      { name: "Acme Corp", slug: "acme", role: "OWNER", region: "eu" },
      { name: "Beta", slug: "beta", role: "EDITOR", region: "us" },
    ]);
  });

  it("handles an account with no workspaces", async () => {
    const result = await whoami(deps({}));

    expect(result.message).toContain("No workspaces yet");
  });

  it("propagates an unauthenticated error from the token", async () => {
    const d = deps({}, { getAccessToken: vi.fn().mockRejectedValue(new CliError("unauthenticated", "not signed in", "weglot login")) });

    await expect(whoami(d)).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
