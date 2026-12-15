import { describe, expect, it, vi } from "vitest";
import { type AuthDeps, getAccessToken } from "./auth";
import type { StoredCredentials } from "./credentials";
import { CliError } from "./output";

const OAUTH = "https://auth.weglot.com";
const STORED: StoredCredentials = { accessToken: "at", refreshToken: "rt", expiresAt: 10_000_000, clientId: "client-1" };

function deps(overrides: Partial<AuthDeps> = {}): AuthDeps {
  return {
    discover: vi.fn().mockResolvedValue({ tokenEndpoint: `${OAUTH}/oauth/token` }),
    refreshTokens: vi.fn().mockResolvedValue({ accessToken: "at2", refreshToken: "rt2", expiresAt: 999_999 }),
    loadCredentials: vi.fn().mockReturnValue(STORED),
    saveCredentials: vi.fn(),
    oauthUrl: OAUTH,
    credentialsPath: "/tmp/creds.json",
    environment: "prod",
    env: {} as NodeJS.ProcessEnv,
    now: () => 1_000,
    ...overrides,
  };
}

describe("getAccessToken", () => {
  it("returns WEGLOT_ACCESS_TOKEN without touching the store", async () => {
    const d = deps({ env: { WEGLOT_ACCESS_TOKEN: "env-token" } as NodeJS.ProcessEnv });

    expect(await getAccessToken(d)).toBe("env-token");
    expect(d.loadCredentials).not.toHaveBeenCalled();
  });

  it("returns the stored token while it is still fresh", async () => {
    const d = deps();

    expect(await getAccessToken(d)).toBe("at");
    expect(d.refreshTokens).not.toHaveBeenCalled();
  });

  it("refreshes and saves the rotated tokens when the stored one is near expiry", async () => {
    const d = deps({ now: () => STORED.expiresAt - 1_000 });

    expect(await getAccessToken(d)).toBe("at2");
    expect(d.refreshTokens).toHaveBeenCalledWith(`${OAUTH}/oauth/token`, { clientId: "client-1", refreshToken: "rt" }, STORED.expiresAt - 1_000);
    expect(d.saveCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod", {
      accessToken: "at2",
      refreshToken: "rt2",
      expiresAt: 999_999,
      clientId: "client-1",
    });
  });

  it("tells an unauthenticated caller to sign in", async () => {
    const d = deps({ loadCredentials: vi.fn().mockReturnValue(undefined) });

    const error = await getAccessToken(d).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CliError);
    expect(error).toMatchObject({ code: "unauthenticated", next: expect.stringContaining("weglot login") });
  });
});
