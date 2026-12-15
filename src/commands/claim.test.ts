import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ClaimDeps, claim } from "./claim";
import { NO_PROMPT, type Prompt } from "../prompt";

function project(env?: string): string {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-claim-"));
  if (env !== undefined) {
    writeFileSync(join(cwd, ".env"), env);
  }
  return cwd;
}

function deps(cwd: string, prompt: Prompt = NO_PROMPT): ClaimDeps {
  return {
    cwd,
    settingsUrl: "https://api.weglot.com/project-settings",
    claimProject: vi.fn().mockResolvedValue(undefined),
    fetchProjectApiBaseUrl: vi.fn().mockResolvedValue("https://eu.api.weglot.com"),
    prompt,
  };
}

beforeEach(() => {
  vi.stubEnv("WEGLOT_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("claim", () => {
  it("invites the owner on the project's own API", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));

    const result = await claim({ email: "a@b.co" }, d);

    expect(d.fetchProjectApiBaseUrl).toHaveBeenCalledWith("https://api.weglot.com/project-settings", "sk_1");
    expect(d.claimProject).toHaveBeenCalledWith("https://eu.api.weglot.com", "sk_1", "a@b.co");
    expect(result.next).toMatch(/accept the invitation/i);
  });

  it("points to init without a key", async () => {
    const d = deps(project());

    await expect(claim({ email: "a@b.co" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringContaining("init"),
    });
    expect(d.claimProject).not.toHaveBeenCalled();
  });

  it("tells the agent to ask the user for their email, never to guess it", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));

    await expect(claim({}, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringMatching(/ask the user[\s\S]*never guess/i),
    });
    expect(d.claimProject).not.toHaveBeenCalled();
  });

  it("prompts for the email in an interactive terminal", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"), { ...NO_PROMPT, ask: vi.fn().mockResolvedValue("me@acme.com") });

    await claim({}, d);

    expect(d.claimProject).toHaveBeenCalledWith(expect.any(String), "sk_1", "me@acme.com");
  });
});
