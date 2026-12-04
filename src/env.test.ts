import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { envNeedsGitignore, readApiKey, writeApiKey } from "./env";

function dir(files: Record<string, string> = {}): string {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-cli-"));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(cwd, name), content);
  }
  return cwd;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=t@t.t", "-c", "user.name=t", ...args], { cwd, stdio: "ignore" });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readApiKey", () => {
  it("reads the key from the environment first", () => {
    vi.stubEnv("WEGLOT_API_KEY", "sk_env");

    expect(readApiKey(dir({ ".env": "WEGLOT_API_KEY=sk_file\n" }))).toBe("sk_env");
  });

  it("reads the key from .env", () => {
    vi.stubEnv("WEGLOT_API_KEY", "");

    expect(readApiKey(dir({ ".env": "FOO=1\nWEGLOT_API_KEY=sk_1\n" }))).toBe("sk_1");
  });

  it("reads a quoted key", () => {
    vi.stubEnv("WEGLOT_API_KEY", "");

    expect(readApiKey(dir({ ".env": 'WEGLOT_API_KEY="sk_1"\n' }))).toBe("sk_1");
  });

  it("treats an empty key as missing", () => {
    vi.stubEnv("WEGLOT_API_KEY", "");

    expect(readApiKey(dir({ ".env": "WEGLOT_API_KEY=\n" }))).toBeNull();
  });

  it("returns null without .env", () => {
    vi.stubEnv("WEGLOT_API_KEY", "");

    expect(readApiKey(dir())).toBeNull();
  });
});

describe("writeApiKey", () => {
  it("puts the key on its own line after a last line without newline", () => {
    const cwd = dir({ ".env": "FOO=1" });

    writeApiKey(cwd, "sk_x", false);

    expect(readFileSync(join(cwd, ".env"), "utf8")).toBe("FOO=1\nWEGLOT_API_KEY=sk_x\n");
  });

  it("replaces an empty key line instead of adding a second one", () => {
    const cwd = dir({ ".env": "WEGLOT_API_KEY=\nFOO=1\n" });

    writeApiKey(cwd, "sk_x", false);

    expect(readFileSync(join(cwd, ".env"), "utf8")).toBe("WEGLOT_API_KEY=sk_x\nFOO=1\n");
  });

  it("creates .env", () => {
    const cwd = dir();

    writeApiKey(cwd, "sk_x", false);

    expect(readFileSync(join(cwd, ".env"), "utf8")).toBe("WEGLOT_API_KEY=sk_x\n");
  });

  it("adds .env to .gitignore, creating it if needed", () => {
    const withIgnore = dir({ ".gitignore": "node_modules" });
    const withoutIgnore = dir();

    writeApiKey(withIgnore, "sk_x", true);
    writeApiKey(withoutIgnore, "sk_x", true);

    expect(readFileSync(join(withIgnore, ".gitignore"), "utf8")).toBe("node_modules\n.env\n");
    expect(readFileSync(join(withoutIgnore, ".gitignore"), "utf8")).toBe(".env\n");
  });
});

describe("envNeedsGitignore", () => {
  it("refuses when .env is tracked by git", () => {
    const cwd = dir({ ".env": "FOO=1\n" });
    git(cwd, "init", "-q");
    git(cwd, "add", ".env");
    git(cwd, "commit", "-q", "-m", "init");

    expect(() => envNeedsGitignore(cwd)).toThrow(expect.objectContaining({ code: "env_tracked", exitCode: 1 }));
  });

  it("plans to ignore an untracked .env that git would pick up", () => {
    const cwd = dir();
    git(cwd, "init", "-q");

    expect(envNeedsGitignore(cwd)).toBe(true);
  });

  it("leaves .gitignore alone when it already covers .env", () => {
    const cwd = dir({ ".gitignore": ".env*\n" });
    git(cwd, "init", "-q");

    expect(envNeedsGitignore(cwd)).toBe(false);
  });

  it("skips the check outside a git repository", () => {
    expect(envNeedsGitignore(dir())).toBe(false);
  });
});
