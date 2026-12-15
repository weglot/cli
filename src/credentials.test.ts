import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clearCredentials, credentialsPath, loadCredentials, saveCredentials, type StoredCredentials } from "./credentials";

function tempPath(): string {
  return join(mkdtempSync(join(tmpdir(), "weglot-creds-")), "credentials.json");
}

const PROD: StoredCredentials = { accessToken: "at", refreshToken: "rt", expiresAt: 1_000, clientId: "client-1" };

describe("credentialsPath", () => {
  it("prefers XDG_CONFIG_HOME, else ~/.config", () => {
    expect(credentialsPath({ XDG_CONFIG_HOME: "/x" } as NodeJS.ProcessEnv)).toBe("/x/weglot/credentials.json");
    expect(credentialsPath({} as NodeJS.ProcessEnv)).toBe(join(homedir(), ".config", "weglot", "credentials.json"));
  });
});

describe("save and load", () => {
  it("round-trips credentials for one environment", () => {
    const path = tempPath();

    saveCredentials(path, "prod", PROD);

    expect(loadCredentials(path, "prod")).toEqual(PROD);
    expect(loadCredentials(path, "staging")).toBeUndefined();
  });

  it("keeps each environment separate", () => {
    const path = tempPath();
    const staging: StoredCredentials = { ...PROD, accessToken: "at-staging", clientId: "client-staging" };

    saveCredentials(path, "prod", PROD);
    saveCredentials(path, "staging", staging);

    expect(loadCredentials(path, "prod")).toEqual(PROD);
    expect(loadCredentials(path, "staging")).toEqual(staging);
  });

  it("writes the file owner-only (0600)", () => {
    const path = tempPath();

    saveCredentials(path, "prod", PROD);

    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("reads a corrupt file as signed-out", () => {
    const path = tempPath();
    writeFileSync(path, "not json");

    expect(loadCredentials(path, "prod")).toBeUndefined();
  });

  it("reads an absent file as signed-out", () => {
    expect(loadCredentials(tempPath(), "prod")).toBeUndefined();
  });
});

describe("clearCredentials", () => {
  it("removes one environment and leaves the other", () => {
    const path = tempPath();
    saveCredentials(path, "prod", PROD);
    saveCredentials(path, "staging", { ...PROD, clientId: "client-staging" });

    clearCredentials(path, "prod");

    expect(loadCredentials(path, "prod")).toBeUndefined();
    expect(loadCredentials(path, "staging")).toBeDefined();
  });

  it("does nothing when there is no sign-in to clear", () => {
    const path = tempPath();

    expect(() => clearCredentials(path, "prod")).not.toThrow();
  });
});
