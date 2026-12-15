import { describe, expect, it, vi } from "vitest";
import { type LogoutDeps, logout } from "./logout";

const STORED = { accessToken: "at", refreshToken: "rt", expiresAt: 1, clientId: "client-1" };

function deps(overrides: Partial<LogoutDeps> = {}): LogoutDeps {
  return {
    discover: vi.fn().mockResolvedValue({ revocationEndpoint: "https://auth.weglot.com/oauth/revoke" }),
    revokeToken: vi.fn().mockResolvedValue(undefined),
    loadCredentials: vi.fn().mockReturnValue(STORED),
    clearCredentials: vi.fn(),
    oauthUrl: "https://auth.weglot.com",
    environment: "prod",
    credentialsPath: "/tmp/creds.json",
    ...overrides,
  };
}

describe("logout", () => {
  it("revokes the refresh token and clears the local sign-in", async () => {
    const d = deps();

    const result = await logout(d);

    expect(d.revokeToken).toHaveBeenCalledWith("https://auth.weglot.com/oauth/revoke", { clientId: "client-1", token: "rt" });
    expect(d.clearCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod");
    expect(result.message).toContain("Signed out");
  });

  it("still clears the local sign-in when revocation fails", async () => {
    const d = deps({ discover: vi.fn().mockRejectedValue(new Error("offline")) });

    await logout(d);

    expect(d.clearCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod");
  });

  it("clears the local sign-in even when the server offers no revocation", async () => {
    const d = deps({ discover: vi.fn().mockResolvedValue({ revocationEndpoint: undefined }) });

    await logout(d);

    expect(d.revokeToken).not.toHaveBeenCalled();
    expect(d.clearCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod");
  });

  it("does nothing when already signed out", async () => {
    const d = deps({ loadCredentials: vi.fn().mockReturnValue(undefined) });

    const result = await logout(d);

    expect(d.revokeToken).not.toHaveBeenCalled();
    expect(d.clearCredentials).not.toHaveBeenCalled();
    expect(result.message).toContain("already signed out");
  });
});
