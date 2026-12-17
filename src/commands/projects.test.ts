import { describe, expect, it, vi } from "vitest";
import type { Membership, Project } from "../api";
import { type ProjectsListDeps, projectsList } from "./projects";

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
