import { describe, expect, it } from "vitest";
import { main } from "./main";

async function run(argv: string[]): Promise<{ exitCode: number; output: string }> {
  const lines: string[] = [];
  const exitCode = await main(argv, (line) => lines.push(line));
  return { exitCode, output: lines.join("\n") };
}

describe("main", () => {
  it("lists the commands on --help", async () => {
    const { exitCode, output } = await run(["--help"]);

    expect(exitCode).toBe(0);
    expect(output).toMatch(/init[\s\S]*claim[\s\S]*connect/);
  });

  it("lists the options of a command", async () => {
    expect((await run(["init", "--help"])).output).toContain("--deployment <id>");
    expect((await run(["claim", "--help"])).output).toContain("--email <email>");
    expect((await run(["connect", "--help"])).output).toContain("--domain <domain>");
  });

  it("prints its version", async () => {
    const { exitCode, output } = await run(["--version"]);

    expect(exitCode).toBe(0);
    expect(output).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("rejects an unknown command, exiting 1", async () => {
    const { exitCode, output } = await run(["deploy"]);

    expect(exitCode).toBe(1);
    expect(output).toContain("deploy");
  });

  it("reports an unknown flag as invalid input in JSON", async () => {
    const { exitCode, output } = await run(["init", "--json", "--colour"]);

    expect(exitCode).toBe(1);
    expect(JSON.parse(output)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
