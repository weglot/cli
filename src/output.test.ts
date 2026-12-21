import { describe, expect, it } from "vitest";
import { CliError, render } from "./output";

describe("render", () => {
  const result = {
    message: "Sandbox project created.",
    next: "Build your app.",
    data: { envFile: ".env" },
  };

  it("prints the message and the next step as text, exiting 0", () => {
    const { stdout, exitCode } = render(result, false);

    expect(stdout).toContain("Sandbox project created.");
    expect(stdout).toContain("Build your app.");
    expect(exitCode).toBe(0);
  });

  it("prints a success as one JSON object", () => {
    const { stdout, exitCode } = render(result, true);

    expect(JSON.parse(stdout)).toEqual({
      ok: true,
      envFile: ".env",
      message: "Sandbox project created.",
      next: "Build your app.",
    });
    expect(exitCode).toBe(0);
  });

  it("prints a failure as one JSON object with its exit code", () => {
    const { stdout, exitCode } = render(new CliError("rate_limited", "m", "n"), true);

    expect(JSON.parse(stdout)).toEqual({
      ok: false,
      error: { code: "rate_limited", message: "m" },
      next: "n",
    });
    expect(exitCode).toBe(2);
  });

  it("prints a failure as text with its exit code", () => {
    const { stdout, exitCode } = render(new CliError("invalid_input", "Bad flag", "Pass --target."), false);

    expect(stdout).toContain("Bad flag");
    expect(stdout).toContain("Pass --target.");
    expect(exitCode).toBe(1);
  });

  it("surfaces a failure's details under error in JSON (e.g. weglot api status/body)", () => {
    const error = new CliError("invalid_input", "Weglot answered 404.", "Check the request, then retry.");
    error.details = { status: 404, body: { detail: "Not found" } };

    const { stdout } = render(error, true);

    expect(JSON.parse(stdout)).toEqual({
      ok: false,
      error: { code: "invalid_input", message: "Weglot answered 404.", status: 404, body: { detail: "Not found" } },
      next: "Check the request, then retry.",
    });
  });
});
