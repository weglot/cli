import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ConfigDeps, config } from "./config";

function deps(env: NodeJS.ProcessEnv = {}): ConfigDeps {
  return { path: join(mkdtempSync(join(tmpdir(), "weglot-config-cmd-")), "config.json"), env };
}

describe("config", () => {
  it("shows the resolved defaults and where they live", async () => {
    const d = deps();

    const result = await config({}, d);

    expect(result.message).toContain("environment: prod");
    expect(result.message).toContain("region: eu");
    expect(result.data).toMatchObject({ environment: "prod", region: "eu", configPath: d.path });
  });

  it("reflects WEGLOT_REGION and WEGLOT_ENV in show", async () => {
    const result = await config({}, deps({ WEGLOT_REGION: "us", WEGLOT_ENV: "staging" }));

    expect(result.data).toMatchObject({ region: "us", environment: "staging" });
  });

  it("persists a set value and reads it back", async () => {
    const d = deps();

    const set = await config({ action: "set", key: "region", value: "us" }, d);
    expect(set.message).toContain("region = us");
    expect(JSON.parse(readFileSync(d.path, "utf8"))).toEqual({ region: "us" });

    const get = await config({ action: "get", key: "region" }, d);
    expect(get.data).toEqual({ region: "us" });
  });

  it("rejects an unknown key, a missing value and an unknown action", async () => {
    const d = deps();

    await expect(config({ action: "set", key: "colour", value: "blue" }, d)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(config({ action: "set", key: "region" }, d)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(config({ action: "get", key: "hosts" }, d)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(config({ action: "dance" }, d)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
