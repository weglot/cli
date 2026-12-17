import { describe, expect, it } from "vitest";
import { canPrompt, NO_PROMPT } from "./prompt";

const terminal = { stdin: true, stdout: true };

describe("NO_PROMPT", () => {
  it("answers undefined to confirm, never blocking", async () => {
    expect(await NO_PROMPT.confirm("Delete?")).toBeUndefined();
  });
});

describe("canPrompt", () => {
  it("prompts in an interactive terminal", () => {
    expect(canPrompt({}, {}, terminal)).toBe(true);
  });

  it.each([
    ["--yes", { yes: true }, {}, terminal],
    ["--json", { json: true }, {}, terminal],
    ["CI", {}, { CI: "true" }, terminal],
    ["Claude Code", {}, { CLAUDECODE: "1" }, terminal],
    ["a piped stdin", {}, {}, { stdin: false, stdout: true }],
    ["a piped stdout", {}, {}, { stdin: true, stdout: false }],
  ])("never prompts with %s", (_, flags, env, tty) => {
    expect(canPrompt(flags, env, tty)).toBe(false);
  });
});
