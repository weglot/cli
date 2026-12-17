import { describe, expect, it, vi } from "vitest";
import type { Membership } from "../api";
import { CliError } from "../output";
import { resolveWorkspace, type WorkspacesGetDeps, type WorkspacesListDeps, workspacesGet, workspacesList } from "./workspaces";

function membership(overrides: Partial<Membership> = {}): Membership {
  return {
    slug: "acme",
    name: "Acme Corp",
    role: "OWNER",
    deployment: { id: "eu", name: "Europe", engineBaseUrl: "https://eu.api.weglot.com" },
    ...overrides,
  };
}

const TWO = {
  "uuid-1": membership(),
  "uuid-2": membership({ slug: "beta", name: "Beta", deployment: { id: "us", name: "US", engineBaseUrl: "https://us.api.weglot.com" } }),
};

function listDeps(memberships: Record<string, Membership>, overrides: Partial<WorkspacesListDeps> = {}): WorkspacesListDeps {
  return {
    getAccessToken: vi.fn().mockResolvedValue("at"),
    fetchMemberships: vi.fn().mockResolvedValue(memberships),
    accountUrl: "https://account.api.weglot.com",
    environment: "prod",
    ...overrides,
  };
}

describe("resolveWorkspace", () => {
  it("finds a workspace by slug or uuid", () => {
    expect(resolveWorkspace(TWO, "beta").uuid).toBe("uuid-2");
    expect(resolveWorkspace(TWO, "uuid-1").slug).toBe("acme");
  });

  it("defaults to the only workspace when none is named", () => {
    expect(resolveWorkspace({ "uuid-1": membership() }).slug).toBe("acme");
  });

  it("asks which one when there are several and none is named", () => {
    expect(() => resolveWorkspace(TWO)).toThrow(CliError);
    try {
      resolveWorkspace(TWO);
    } catch (error) {
      expect((error as CliError).next).toContain("acme");
      expect((error as CliError).next).toContain("beta");
    }
  });

  it("errors with the available slugs on an unknown reference", () => {
    const error = (() => {
      try {
        resolveWorkspace(TWO, "ghost");
      } catch (e) {
        return e as CliError;
      }
    })();
    expect(error?.code).toBe("invalid_input");
    expect(error?.next).toContain("acme, beta");
  });

  it("errors when the account has no workspaces", () => {
    expect(() => resolveWorkspace({})).toThrow(/no workspaces/i);
  });

  it("refuses an ambiguous slug shared across regions, and asks for the uuid", () => {
    const collide = {
      "uuid-eu": membership({ slug: "acme", name: "Acme EU" }),
      "uuid-us": membership({ slug: "acme", name: "Acme US", deployment: { id: "us", name: "US", engineBaseUrl: "https://us.api.weglot.com" } }),
    };
    const error = (() => {
      try {
        resolveWorkspace(collide, "acme");
      } catch (e) {
        return e as CliError;
      }
    })();
    expect(error?.code).toBe("invalid_input");
    expect(error?.message).toContain("different regions");
    expect(error?.next).toContain("uuid-eu");
    expect(error?.next).toContain("uuid-us");
  });

  it("still resolves by uuid when a slug is ambiguous", () => {
    const collide = {
      "uuid-eu": membership({ slug: "acme" }),
      "uuid-us": membership({ slug: "acme", deployment: { id: "us", name: "US", engineBaseUrl: "https://us.api.weglot.com" } }),
    };
    expect(resolveWorkspace(collide, "uuid-us").region).toBe("us");
  });
});

describe("workspacesList", () => {
  it("lists workspaces with their uuid, slug, region and role", async () => {
    const result = await workspacesList(listDeps(TWO));

    expect(result.message).toContain("2 workspaces");
    expect(result.data?.workspaces).toEqual([
      { uuid: "uuid-1", name: "Acme Corp", slug: "acme", role: "OWNER", region: "eu" },
      { uuid: "uuid-2", name: "Beta", slug: "beta", role: "OWNER", region: "us" },
    ]);
  });

  it("handles an empty account", async () => {
    const result = await workspacesList(listDeps({}));
    expect(result.message).toContain("No workspaces yet");
  });
});

describe("workspacesGet", () => {
  it("reads the full workspace from its regional host", async () => {
    const fetchWorkspace = vi.fn().mockResolvedValue({ uuid: "uuid-2", slug: "beta", name: "Beta", mediaTranslationCredits: 1200, createdAt: "2026-01-01" });
    const deps: WorkspacesGetDeps = { ...listDeps(TWO), fetchWorkspace };

    const result = await workspacesGet(deps, "beta");

    expect(fetchWorkspace).toHaveBeenCalledWith("https://us.api.weglot.com", "at", "uuid-2");
    expect(result.message).toContain("Workspace beta");
    expect(result.message).toContain("1200");
    expect(result.next).toContain("weglot projects list --workspace beta");
  });

  it("errors on an unknown workspace without calling the API", async () => {
    const fetchWorkspace = vi.fn();
    const deps: WorkspacesGetDeps = { ...listDeps(TWO), fetchWorkspace };

    await expect(workspacesGet(deps, "ghost")).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetchWorkspace).not.toHaveBeenCalled();
  });
});
