import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CliError } from "./output";
import {
  configPath,
  loadStoredConfig,
  resolveConfig,
  saveStoredConfig,
  setKey,
  type StoredConfig,
} from "./config";

function file(): string {
  return join(mkdtempSync(join(tmpdir(), "weglot-config-")), "config.json");
}

describe("resolveConfig", () => {
  it("defaults to production and the EU region", () => {
    const config = resolveConfig({}, {}, {});

    expect(config).toMatchObject({
      environment: "prod",
      region: "eu",
      hosts: { account: "https://account.api.weglot.com", settings: "https://api.weglot.com/project-settings" },
    });
  });

  it("prefers the --region flag over the env var, the file and the default", () => {
    expect(resolveConfig({ region: "us" }, { WEGLOT_REGION: "eu" }, { region: "eu" }).region).toBe("us");
    expect(resolveConfig({}, { WEGLOT_REGION: "us" }, { region: "eu" }).region).toBe("us");
    expect(resolveConfig({}, {}, { region: "us" }).region).toBe("us");
  });

  it("switches every host to staging through WEGLOT_ENV, which beats the file", () => {
    const config = resolveConfig({}, { WEGLOT_ENV: "staging" }, { environment: "prod" });

    expect(config.environment).toBe("staging");
    expect(config.hosts.account).toBe("https://account-staging.weglot.dev");
    expect(config.hosts.cdn).toContain(".weglot.dev");
  });

  it("lets a WEGLOT_*_URL override win over the environment's host", () => {
    const config = resolveConfig({}, { WEGLOT_ACCOUNT_URL: "https://account.example.test" }, {});

    expect(config.hosts.account).toBe("https://account.example.test");
    expect(config.hosts.settings).toBe("https://api.weglot.com/project-settings");
  });

  it("rejects an invalid value rather than ignoring a typo", () => {
    expect(() => resolveConfig({ region: "fr" }, {}, {})).toThrow(CliError);
    expect(() => resolveConfig({}, { WEGLOT_ENV: "prd" }, {})).toThrow(CliError);
  });
});

describe("setKey", () => {
  it("validates and sets a known key", () => {
    expect(setKey({}, "region", "us")).toEqual({ region: "us" });
    expect(setKey({ region: "eu" }, "environment", "staging")).toEqual({ region: "eu", environment: "staging" });
  });

  it("refuses an unknown key or value", () => {
    expect(() => setKey({}, "colour", "blue")).toThrow(CliError);
    expect(() => setKey({}, "region", "mars")).toThrow(CliError);
  });
});

describe("the config file", () => {
  it("reads an absent file as empty", () => {
    expect(loadStoredConfig(file())).toEqual({});
  });

  it("round-trips through save and load, merging patches", () => {
    const path = file();

    expect(saveStoredConfig(path, { region: "us" })).toEqual({ region: "us" });
    expect(saveStoredConfig(path, { environment: "staging" })).toEqual({ region: "us", environment: "staging" });
    expect(loadStoredConfig(path)).toEqual({ region: "us", environment: "staging" });
  });

  it("writes pretty JSON with a trailing newline", () => {
    const path = file();
    saveStoredConfig(path, { region: "eu" } satisfies StoredConfig);

    expect(readFileSync(path, "utf8")).toBe(`{\n  "region": "eu"\n}\n`);
  });

  it("rejects invalid JSON and an invalid stored value", () => {
    const broken = file();
    writeFileSync(broken, "{ not json");
    expect(() => loadStoredConfig(broken)).toThrow(CliError);

    const badValue = file();
    writeFileSync(badValue, JSON.stringify({ region: "mars" }));
    expect(() => loadStoredConfig(badValue)).toThrow(CliError);
  });
});

describe("configPath", () => {
  it("honours XDG_CONFIG_HOME, else falls back to ~/.config", () => {
    expect(configPath({ XDG_CONFIG_HOME: "/tmp/xdg" })).toBe("/tmp/xdg/weglot/config.json");
    expect(configPath({ HOME: "/home/someone" })).toMatch(/\/\.config\/weglot\/config\.json$/);
  });
});
