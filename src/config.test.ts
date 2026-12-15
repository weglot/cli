import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CliError } from "./output";
import { configPath, loadStoredConfig, resolveConfig, resolveHosts, saveKey, setKey } from "./config";

function file(contents?: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), "weglot-config-")), "config.json");
  if (contents !== undefined) {
    writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents));
  }
  return path;
}

describe("resolveConfig", () => {
  it("defaults to production and the EU region", () => {
    expect(resolveConfig({}, file())).toMatchObject({
      environment: "prod",
      region: "eu",
      hosts: { account: "https://account.api.weglot.com", settings: "https://api.weglot.com/project-settings" },
    });
  });

  it("prefers WEGLOT_REGION over the file, which beats the default", () => {
    expect(resolveConfig({ WEGLOT_REGION: "us" }, file({ region: "eu" })).region).toBe("us");
    expect(resolveConfig({}, file({ region: "us" })).region).toBe("us");
  });

  it("switches every host to staging through WEGLOT_ENV, which beats the file", () => {
    const config = resolveConfig({ WEGLOT_ENV: "staging" }, file({ environment: "prod" }));

    expect(config.environment).toBe("staging");
    expect(config.hosts.account).toBe("https://account-staging.weglot.dev");
    expect(config.hosts.cdn).toContain(".weglot.dev");
  });

  it("lets a WEGLOT_*_URL override win over the environment's host", () => {
    const config = resolveConfig({ WEGLOT_ACCOUNT_URL: "https://account.example.test" }, file());

    expect(config.hosts.account).toBe("https://account.example.test");
    expect(config.hosts.settings).toBe("https://api.weglot.com/project-settings");
  });

  it("rejects an invalid value rather than ignoring a typo", () => {
    expect(() => resolveConfig({ WEGLOT_ENV: "prd" }, file())).toThrow(CliError);
    expect(() => resolveConfig({ WEGLOT_REGION: "fr" }, file())).toThrow(CliError);
  });
});

describe("resolveHosts", () => {
  it("resolves the hosts from the environment, ignoring the region entirely", () => {
    // A bad region, in the env or the file, must not break a command that only needs hosts.
    expect(resolveHosts({ WEGLOT_REGION: "nope" }, file({ region: "mars" })).account).toBe("https://account.api.weglot.com");
    expect(resolveHosts({ WEGLOT_ENV: "staging" }, file()).account).toBe("https://account-staging.weglot.dev");
  });

  it("still fails on an invalid environment, which does change the hosts", () => {
    expect(() => resolveHosts({ WEGLOT_ENV: "prod-ish" }, file())).toThrow(CliError);
    expect(() => resolveHosts({}, file({ environment: "prd" }))).toThrow(CliError);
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

  it("round-trips through saveKey and loadStoredConfig", () => {
    const path = file();

    saveKey(path, "region", "us");
    saveKey(path, "environment", "staging");

    expect(loadStoredConfig(path)).toEqual({ region: "us", environment: "staging" });
  });

  it("keeps unknown keys a newer CLI or the user wrote", () => {
    const path = file({ region: "eu", futureFlag: true });

    saveKey(path, "region", "us");

    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ region: "us", futureFlag: true });
  });

  it("overwrites a value a bad one had made unreadable, so set always recovers", () => {
    const path = file({ region: "mars" });

    saveKey(path, "region", "eu");

    expect(loadStoredConfig(path)).toEqual({ region: "eu" });
  });

  it("writes pretty JSON with a trailing newline", () => {
    const path = file();
    saveKey(path, "region", "eu");

    expect(readFileSync(path, "utf8")).toBe(`{\n  "region": "eu"\n}\n`);
  });

  it("names the file when its JSON or a value is invalid", () => {
    const badJson = file("{ not json");
    expect(() => loadStoredConfig(badJson)).toThrow(badJson);

    const badValue = file({ region: "mars" });
    expect(() => loadStoredConfig(badValue)).toThrow(badValue);
  });
});

describe("configPath", () => {
  it("honours XDG_CONFIG_HOME, else falls back to ~/.config", () => {
    expect(configPath({ XDG_CONFIG_HOME: "/tmp/xdg" })).toBe("/tmp/xdg/weglot/config.json");
    expect(configPath({ HOME: "/home/someone" })).toMatch(/\/\.config\/weglot\/config\.json$/);
  });
});
