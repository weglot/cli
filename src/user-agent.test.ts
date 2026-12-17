import { describe, expect, it } from "vitest";
import { buildUserAgent } from "./user-agent";

const base = { version: "1.2.3", platform: "darwin", arch: "arm64", node: "v22.12.0" };

describe("buildUserAgent", () => {
  it("includes the tool, version, OS, arch and runtime", () => {
    expect(buildUserAgent({ ...base, env: {} })).toBe("weglot-cli/1.2.3 (darwin; arm64) node/v22.12.0");
  });

  it("marks agent-driven runs via CLAUDECODE", () => {
    expect(buildUserAgent({ ...base, env: { CLAUDECODE: "1" } })).toContain(" agent");
  });

  it("marks CI runs", () => {
    expect(buildUserAgent({ ...base, env: { CI: "true" } })).toContain(" ci");
  });

  it("marks both when an agent runs in CI", () => {
    expect(buildUserAgent({ ...base, env: { CLAUDECODE: "1", CI: "true" } })).toMatch(/ agent;ci$/);
  });

  it("carries no user data", () => {
    expect(buildUserAgent({ ...base, env: { CLAUDECODE: "1", CI: "true" } })).not.toContain("@");
  });
});
