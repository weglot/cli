import { describe, expect, it, vi } from "vitest";
import type { Membership, Project } from "../api";
import { NO_PROMPT } from "../prompt";
import {
  type ProjectsCreateDeps,
  type ProjectsDeleteDeps,
  type ProjectsGetDeps,
  type ProjectsListDeps,
  projectsCreate,
  projectsDelete,
  projectsGet,
  projectsList,
} from "./projects";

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

function deps(memberships: Record<string, Membership>, projects: Partial<Project>[], overrides: Partial<ProjectsListDeps> = {}): ProjectsListDeps {
  return {
    getAccessToken: vi.fn().mockResolvedValue("at"),
    fetchMemberships: vi.fn().mockResolvedValue(memberships),
    fetchProjects: vi.fn().mockResolvedValue(projects),
    accountUrl: "https://account.api.weglot.com",
    environment: "prod",
    ...overrides,
  };
}

describe("projectsList", () => {
  it("lists the projects of the named workspace, from its regional host", async () => {
    const d = deps(TWO, [{ uuid: "p-1", slug: "site", name: "Marketing site", website: "https://acme.com" }]);

    const result = await projectsList(d, { workspace: "beta" });

    expect(d.fetchProjects).toHaveBeenCalledWith("https://us.api.weglot.com", "at", "uuid-2");
    expect(result.message).toContain("1 project in beta");
    expect(result.message).toContain("Marketing site");
    expect(result.data?.projects).toEqual([{ name: "Marketing site", slug: "site", uuid: "p-1", website: "https://acme.com" }]);
  });

  it("uses the only workspace when none is named", async () => {
    const d = deps({ "uuid-1": membership() }, []);

    const result = await projectsList(d, {});

    expect(d.fetchProjects).toHaveBeenCalledWith("https://eu.api.weglot.com", "at", "uuid-1");
    expect(result.message).toContain("No projects in acme");
  });

  it("asks for --workspace when there are several and none is named", async () => {
    const d = deps(TWO, []);

    await expect(projectsList(d, {})).rejects.toMatchObject({ code: "invalid_input" });
    expect(d.fetchProjects).not.toHaveBeenCalled();
  });

  it("falls back to the workspace uuid when it has no slug", async () => {
    const d = deps({ "uuid-1": membership({ slug: "" }) }, [{ uuid: "p-1", name: "Site" }]);

    const result = await projectsList(d, {});

    expect(result.message).toContain("1 project in uuid-1");
    expect(result.next).toContain("weglot workspaces get uuid-1");
    expect(result.data?.workspace).toEqual({ slug: "", uuid: "uuid-1", region: "eu" });
  });
});

describe("projectsGet", () => {
  it("reads one project by slug, from its workspace's regional host", async () => {
    const fetchProject = vi.fn().mockResolvedValue({ uuid: "p-1", slug: "site", name: "Marketing site", website: "https://acme.com" });
    const d = { ...deps(TWO, [{ uuid: "p-1", slug: "site", name: "Marketing site" }]), fetchProject } as ProjectsGetDeps;

    const result = await projectsGet(d, "site", { workspace: "beta" });

    expect(fetchProject).toHaveBeenCalledWith("https://us.api.weglot.com", "at", "p-1");
    expect(result.message).toContain("Project site");
    expect(result.data?.project).toMatchObject({ slug: "site" });
  });

  it("errors on an unknown project without reading", async () => {
    const fetchProject = vi.fn();
    const d = { ...deps(TWO, [{ uuid: "p-1", slug: "site" }]), fetchProject } as ProjectsGetDeps;

    await expect(projectsGet(d, "ghost", { workspace: "beta" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetchProject).not.toHaveBeenCalled();
  });
});

describe("projectsCreate", () => {
  it("creates a project in the named workspace with --yes", async () => {
    const createProject = vi.fn().mockResolvedValue({ uuid: "p-9", slug: "blog", name: "Blog" });
    const d = { ...deps(TWO, []), prompt: NO_PROMPT, canPrompt: false, createProject } as ProjectsCreateDeps;

    const result = await projectsCreate(d, { workspace: "beta", name: "Blog", yes: true });

    expect(createProject).toHaveBeenCalledWith("https://us.api.weglot.com", "at", { name: "Blog", website: undefined, workspaceUuid: "uuid-2" });
    expect(result.message).toContain('Created project "Blog"');
  });

  it("previews with --dry-run without creating", async () => {
    const createProject = vi.fn();
    const d = { ...deps(TWO, []), prompt: NO_PROMPT, canPrompt: false, createProject } as ProjectsCreateDeps;

    const result = await projectsCreate(d, { workspace: "beta", name: "Blog", dryRun: true });

    expect(result.message).toContain("Dry run");
    expect(createProject).not.toHaveBeenCalled();
  });

  it("requires a name", async () => {
    const createProject = vi.fn();
    const d = { ...deps(TWO, []), prompt: NO_PROMPT, canPrompt: false, createProject } as ProjectsCreateDeps;

    await expect(projectsCreate(d, { workspace: "beta", yes: true })).rejects.toMatchObject({ code: "invalid_input" });
    expect(createProject).not.toHaveBeenCalled();
  });
});

describe("projectsDelete", () => {
  it("deletes a project by slug with --yes", async () => {
    const deleteProject = vi.fn().mockResolvedValue(undefined);
    const d = { ...deps(TWO, [{ uuid: "p-1", slug: "site" }]), prompt: NO_PROMPT, canPrompt: false, deleteProject } as ProjectsDeleteDeps;

    const result = await projectsDelete(d, "site", { workspace: "beta", yes: true });

    expect(deleteProject).toHaveBeenCalledWith("https://us.api.weglot.com", "at", "p-1");
    expect(result.message).toContain('Deleted project "site"');
  });

  it("previews with --dry-run without deleting", async () => {
    const deleteProject = vi.fn();
    const d = { ...deps(TWO, [{ uuid: "p-1", slug: "site" }]), prompt: NO_PROMPT, canPrompt: false, deleteProject } as ProjectsDeleteDeps;

    const result = await projectsDelete(d, "site", { workspace: "beta", dryRun: true });

    expect(result.message).toContain("Dry run");
    expect(deleteProject).not.toHaveBeenCalled();
  });
});
