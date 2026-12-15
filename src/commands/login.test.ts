import { describe, expect, it, vi } from "vitest";
import { CliError } from "../output";
import { type LoginDeps, login } from "./login";

const SERVER = {
  authorizationEndpoint: "https://auth.weglot.com/oauth/authorize",
  tokenEndpoint: "https://auth.weglot.com/oauth/token",
  registrationEndpoint: "https://auth.weglot.com/oauth/register",
  revocationEndpoint: "https://auth.weglot.com/oauth/revoke",
};
const TOKENS = { accessToken: "at", refreshToken: "rt", expiresAt: 3_600_000 };

function loopbackStub() {
  return { redirectUri: "http://127.0.0.1:8976/callback", waitForCode: vi.fn().mockResolvedValue("auth-code"), close: vi.fn() };
}

function deps(overrides: Partial<LoginDeps> = {}): LoginDeps {
  return {
    discover: vi.fn().mockResolvedValue(SERVER),
    registerClient: vi.fn().mockResolvedValue("client-new"),
    exchangeCode: vi.fn().mockResolvedValue(TOKENS),
    startLoopback: vi.fn().mockResolvedValue(loopbackStub()),
    openBrowser: vi.fn().mockReturnValue(true),
    createPkce: vi.fn().mockReturnValue({ verifier: "v", challenge: "c" }),
    randomState: vi.fn().mockReturnValue("state-1"),
    loadCredentials: vi.fn().mockReturnValue(undefined),
    saveCredentials: vi.fn(),
    clearCredentials: vi.fn(),
    fetchMemberships: vi.fn().mockResolvedValue({ "uuid-1": {}, "uuid-2": {} }),
    oauthUrl: "https://auth.weglot.com",
    accountUrl: "https://account.api.weglot.com",
    environment: "prod",
    credentialsPath: "/tmp/creds.json",
    canPrompt: true,
    log: vi.fn(),
    ...overrides,
  };
}

describe("login", () => {
  it("refuses without an interactive terminal and points to the token override", async () => {
    const d = deps({ canPrompt: false });

    const error = await login(d).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "unauthenticated", next: expect.stringContaining("WEGLOT_ACCESS_TOKEN") });
    expect(d.discover).not.toHaveBeenCalled();
  });

  it("registers a client, runs the browser flow, and saves the tokens", async () => {
    const d = deps();

    const result = await login(d);

    expect(d.registerClient).toHaveBeenCalledWith(SERVER.registrationEndpoint, ["http://127.0.0.1:8976/callback", "http://127.0.0.1:42817/callback", "http://127.0.0.1:51093/callback"]);
    expect(d.openBrowser).toHaveBeenCalledOnce();
    expect(d.exchangeCode).toHaveBeenCalledWith(SERVER.tokenEndpoint, {
      clientId: "client-new",
      code: "auth-code",
      redirectUri: "http://127.0.0.1:8976/callback",
      verifier: "v",
    });
    expect(d.saveCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod", { ...TOKENS, clientId: "client-new" });
    expect(result.data).toEqual({ environment: "prod", workspaces: 2 });
  });

  it("reuses the client from an earlier sign-in", async () => {
    const d = deps({ loadCredentials: vi.fn().mockReturnValue({ ...TOKENS, clientId: "client-old" }) });

    await login(d);

    expect(d.registerClient).not.toHaveBeenCalled();
    expect(d.saveCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod", { ...TOKENS, clientId: "client-old" });
  });

  it("closes the loopback server even when the exchange fails", async () => {
    const stub = loopbackStub();
    const d = deps({ startLoopback: vi.fn().mockResolvedValue(stub), exchangeCode: vi.fn().mockRejectedValue(new Error("boom")) });

    await expect(login(d)).rejects.toThrow("boom");
    expect(stub.close).toHaveBeenCalledOnce();
  });

  it("drops a reused client that the server refuses, so the next login re-registers", async () => {
    const d = deps({
      loadCredentials: vi.fn().mockReturnValue({ ...TOKENS, clientId: "client-stale" }),
      exchangeCode: vi.fn().mockRejectedValue(new CliError("unauthenticated", "unknown client", "retry")),
    });

    await expect(login(d)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(d.clearCredentials).toHaveBeenCalledWith("/tmp/creds.json", "prod");
  });

  it("keeps the stored client on a transient (non-auth) failure", async () => {
    const d = deps({
      loadCredentials: vi.fn().mockReturnValue({ ...TOKENS, clientId: "client-old" }),
      exchangeCode: vi.fn().mockRejectedValue(new CliError("server_error", "down", "retry")),
    });

    await expect(login(d)).rejects.toMatchObject({ code: "server_error" });
    expect(d.clearCredentials).not.toHaveBeenCalled();
  });
});
