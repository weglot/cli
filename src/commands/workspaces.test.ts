import { describe, expect, it, vi } from "vitest";
import type { Membership } from "../api";
import { CliError } from "../output";
import { NO_PROMPT } from "../prompt";
import {
  resolveWorkspace,
  type WorkspacesCreateDeps,
  type WorkspacesDeleteDeps,
  type WorkspacesGetDeps,
  type WorkspacesListDeps,
  workspacesCreate,
  workspacesDelete,
  workspacesGet,
  workspacesList,
} from "./workspaces";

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

describe("workspacesCreate", () => {
  it("creates a workspace with --yes", async () => {
    const createWorkspace = vi.fn().mockResolvedValue({ name: "Gamma", slug: "gamma" });
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, createWorkspace } as WorkspacesCreateDeps;

    const result = await workspacesCreate(deps, { name: "Gamma", yes: true });

    expect(createWorkspace).toHaveBeenCalledWith("https://account.api.weglot.com", "at", { name: "Gamma" });
    expect(result.message).toContain('Created workspace "Gamma"');
  });

  it("previews with --dry-run without creating", async () => {
    const createWorkspace = vi.fn();
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, createWorkspace } as WorkspacesCreateDeps;

    const result = await workspacesCreate(deps, { name: "Gamma", dryRun: true });

    expect(result.message).toContain("Dry run");
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("requires a name", async () => {
    const createWorkspace = vi.fn();
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, createWorkspace } as WorkspacesCreateDeps;

    await expect(workspacesCreate(deps, { yes: true })).rejects.toMatchObject({ code: "invalid_input" });
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("refuses without --yes when it cannot prompt", async () => {
    const createWorkspace = vi.fn();
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, createWorkspace } as WorkspacesCreateDeps;

    await expect(workspacesCreate(deps, { name: "Gamma" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});

describe("workspacesDelete", () => {
  it("deletes a workspace with --yes, from its regional host", async () => {
    const deleteWorkspace = vi.fn().mockResolvedValue(undefined);
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, deleteWorkspace } as WorkspacesDeleteDeps;

    const result = await workspacesDelete(deps, "beta", { yes: true });

    expect(deleteWorkspace).toHaveBeenCalledWith("https://us.api.weglot.com", "at", "uuid-2");
    expect(result.message).toContain('Deleted workspace "beta"');
  });

  it("previews with --dry-run without deleting", async () => {
    const deleteWorkspace = vi.fn();
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, deleteWorkspace } as WorkspacesDeleteDeps;

    const result = await workspacesDelete(deps, "beta", { dryRun: true });

    expect(result.message).toContain("Dry run");
    expect(deleteWorkspace).not.toHaveBeenCalled();
  });

  it("errors on an unknown workspace without deleting", async () => {
    const deleteWorkspace = vi.fn();
    const deps = { ...listDeps(TWO), prompt: NO_PROMPT, canPrompt: false, deleteWorkspace } as WorkspacesDeleteDeps;

    await expect(workspacesDelete(deps, "ghost", { yes: true })).rejects.toMatchObject({ code: "invalid_input" });
    expect(deleteWorkspace).not.toHaveBeenCalled();
  });
});
