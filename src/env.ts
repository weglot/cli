import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";
import { CliError } from "./output";

const KEY = "WEGLOT_API_KEY";
const KEY_LINE = new RegExp(`^${KEY}=.*$`, "m");

export function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export function readApiKey(cwd: string): string | null {
  return process.env[KEY] || parse(readIfExists(join(cwd, ".env")) ?? "")[KEY] || null;
}

export function requireApiKey(cwd: string): string {
  const apiKey = readApiKey(cwd);
  if (!apiKey) {
    throw new CliError(
      "invalid_input",
      "No WEGLOT_API_KEY in the environment or in .env.",
      "Run `npx @weglot/cli init` first, from the root of your app.",
    );
  }
  return apiKey;
}

/** Status of `git <args>` in cwd, or null when git is missing. */
function gitStatus(cwd: string, args: string[]): number | null {
  try {
    execFileSync("git", args, { cwd, stdio: "ignore" });
    return 0;
  } catch (error) {
    const status = (error as { status?: number | null }).status;
    return typeof status === "number" ? status : null;
  }
}

/** Whether .env must be added to .gitignore. Throws when git already tracks it: the key would be committed. */
export function envNeedsGitignore(cwd: string): boolean {
  const tracked = gitStatus(cwd, ["ls-files", "--error-unmatch", ".env"]);
  if (0 === tracked) {
    throw new CliError(
      "env_tracked",
      ".env is committed to git: the project key would be committed with it.",
      "Untrack it with `git rm --cached .env`, then rerun this command.",
    );
  }

  // 1: inside a repository, untracked. Anything else: not a repository, or no git.
  return 1 === tracked && 1 === gitStatus(cwd, ["check-ignore", "-q", ".env"]);
}

function withLine(content: string, line: string): string {
  return `${content}${"" === content || content.endsWith("\n") ? "" : "\n"}${line}\n`;
}

export function writeApiKey(cwd: string, key: string, addToGitignore: boolean): void {
  const envPath = join(cwd, ".env");
  const env = readIfExists(envPath) ?? "";
  writeFileSync(envPath, KEY_LINE.test(env) ? env.replace(KEY_LINE, () => `${KEY}=${key}`) : withLine(env, `${KEY}=${key}`));

  if (addToGitignore) {
    const gitignorePath = join(cwd, ".gitignore");
    writeFileSync(gitignorePath, withLine(readIfExists(gitignorePath) ?? "", ".env"));
  }
}
