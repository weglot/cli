import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type InitDeps, init } from "./init";
import { NO_PROMPT, type Prompt } from "../prompt";

function app(dependencies: Record<string, string>, files: Record<string, string> = {}): string {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-init-"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ dependencies }));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(cwd, name), content);
  }
  return cwd;
}

function deps(cwd: string, prompt: Prompt = NO_PROMPT): InitDeps {
  return {
    cwd,
    accountUrl: "https://account.api.weglot.com",
    cdnUrl: "https://cdn.weglot.com",
    fetchDeployments: vi.fn().mockResolvedValue([
      { id: "eu", name: "Europe", apiBaseUrl: "https://eu.api.weglot.com" },
      { id: "us", name: "United States", apiBaseUrl: "https://us.api.weglot.com" },
    ]),
    fetchLanguages: vi.fn().mockResolvedValue([
      { code: "en", name: "English" },
      { code: "fr", name: "French" },
      { code: "pt-br", name: "Portuguese (Brazil)" },
    ]),
    createSandbox: vi.fn().mockResolvedValue({ publicKey: "pk_new", secretKey: "sk_new" }),
    prompt,
  };
}

const flags = { deployment: "eu", source: "en", target: "fr" };

beforeEach(() => {
  vi.stubEnv("WEGLOT_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("init", () => {
  it("creates a sandbox for a Vite app and writes its key", async () => {
    const cwd = app({ react: "19", vite: "7" });
    const d = deps(cwd);

    const result = await init(flags, d);

    expect(d.createSandbox).toHaveBeenCalledWith("https://eu.api.weglot.com", {
      technology: "React",
      website: "http://localhost:5173",
      source: "en",
      target: "fr",
    });
    expect(readFileSync(join(cwd, ".env"), "utf8")).toBe("WEGLOT_API_KEY=sk_new\n");
    expect(result.message).toContain("2000");
    expect(result.data).toMatchObject({ technology: "React", framework: "Vite", envFile: ".env" });
    expect(String(result.data?.setup)).toContain("@weglot/translate-react/vite");
    expect(result.next).toContain("npx @weglot/cli claim --email");
    expect(result.next).toMatch(/ask the user for their email[\s\S]*never guess/i);
  });

  it("defaults the website to the Next.js dev server and keeps an explicit one", async () => {
    const next = deps(app({ react: "19", next: "16" }));
    const explicit = deps(app({ react: "19", next: "16" }));

    await init(flags, next);
    await init({ ...flags, website: "https://acme.com" }, explicit);

    expect(next.createSandbox).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ website: "http://localhost:3000" }));
    expect(explicit.createSandbox).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ website: "https://acme.com" }));
  });

  it("does nothing when the key is already set", async () => {
    const d = deps(app({ react: "19" }, { ".env": "WEGLOT_API_KEY=sk_old\n" }));

    const result = await init(flags, d);

    expect(result.message).toContain("already set");
    expect(d.fetchDeployments).not.toHaveBeenCalled();
    expect(d.createSandbox).not.toHaveBeenCalled();
  });

  it("asks the agent to ask the user for the deployment, listing the choices", async () => {
    const d = deps(app({ react: "19" }));

    await expect(init({ source: "en", target: "fr" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringMatching(/ask the user[\s\S]*eu[\s\S]*us/i),
    });
    expect(d.createSandbox).not.toHaveBeenCalled();
  });

  it("prompts for the missing inputs in an interactive terminal", async () => {
    const d = deps(app({ react: "19" }), {
      choose: vi.fn().mockResolvedValue("us"),
      ask: vi.fn().mockResolvedValueOnce("en").mockResolvedValueOnce("fr"),
      confirm: vi.fn(),
    });

    await init({}, d);

    expect(d.prompt.choose).toHaveBeenCalledOnce();
    expect(d.prompt.ask).toHaveBeenCalledTimes(2);
    expect(d.createSandbox).toHaveBeenCalledWith("https://us.api.weglot.com", expect.objectContaining({ source: "en", target: "fr" }));
  });

  it("rejects an unknown target language before creating anything", async () => {
    const d = deps(app({ react: "19" }));

    await expect(init({ ...flags, target: "xx" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      message: expect.stringContaining("--target"),
    });
    expect(d.createSandbox).not.toHaveBeenCalled();
  });

  it("matches language codes whatever their case", async () => {
    const d = deps(app({ react: "19" }));

    await init({ deployment: "eu", source: "EN", target: "pt-BR" }, d);

    expect(d.createSandbox).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ source: "en", target: "pt-br" }));
  });

  it("rejects the same source and target", async () => {
    const d = deps(app({ react: "19" }));

    await expect(init({ ...flags, target: "en" }, d)).rejects.toMatchObject({ code: "invalid_input" });
    expect(d.createSandbox).not.toHaveBeenCalled();
  });

  it("creates an Other sandbox for any other project, with the Javascript snippet", async () => {
    const d = deps(app({ astro: "5" }));

    const result = await init(flags, d);

    expect(d.createSandbox).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ technology: "Other" }));
    expect(String(result.data?.setup)).toContain("weglot.min.js?init=pk_new");
  });

  it("refuses a committed .env before creating anything", async () => {
    const cwd = app({ react: "19" }, { ".env": "FOO=1\n" });
    execFileSync("git", ["init", "-q"], { cwd });
    execFileSync("git", ["add", ".env"], { cwd });
    execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", "commit", "-q", "-m", "init"], { cwd });
    const d = deps(cwd);

    await expect(init(flags, d)).rejects.toMatchObject({ code: "env_tracked" });
    expect(d.createSandbox).not.toHaveBeenCalled();
  });
});
