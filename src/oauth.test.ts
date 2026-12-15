import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  createPkce,
  discover,
  exchangeCode,
  randomState,
  refreshTokens,
  registerClient,
  revokeToken,
} from "./oauth";
import { CliError } from "./output";

const OAUTH = "https://auth.weglot.com";
const METADATA = {
  authorization_endpoint: `${OAUTH}/oauth/authorize`,
  token_endpoint: `${OAUTH}/oauth/token`,
  registration_endpoint: `${OAUTH}/oauth/register`,
  revocation_endpoint: `${OAUTH}/oauth/revoke`,
};

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function failure(promise: Promise<unknown>): Promise<CliError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CliError);
  return error as CliError;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createPkce", () => {
  it("makes a url-safe verifier and its S256 challenge", () => {
    const { verifier, challenge } = createPkce();

    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(createPkce().verifier).not.toBe(verifier);
  });
});

describe("randomState", () => {
  it("returns a fresh value each time", () => {
    expect(randomState()).not.toBe(randomState());
  });
});

describe("discover", () => {
  it("reads the endpoints from the authorization-server metadata", async () => {
    const fetchMock = respond(200, METADATA);

    expect(await discover(OAUTH)).toEqual({
      authorizationEndpoint: METADATA.authorization_endpoint,
      tokenEndpoint: METADATA.token_endpoint,
      registrationEndpoint: METADATA.registration_endpoint,
      revocationEndpoint: METADATA.revocation_endpoint,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${OAUTH}/.well-known/oauth-authorization-server`);
  });

  it("fails when the server omits a required endpoint", async () => {
    respond(200, { authorization_endpoint: METADATA.authorization_endpoint });

    expect(await failure(discover(OAUTH))).toMatchObject({ code: "server_error" });
  });

  it("treats registration and revocation as optional (RFC 8414)", async () => {
    respond(200, { authorization_endpoint: METADATA.authorization_endpoint, token_endpoint: METADATA.token_endpoint });

    expect(await discover(OAUTH)).toEqual({
      authorizationEndpoint: METADATA.authorization_endpoint,
      tokenEndpoint: METADATA.token_endpoint,
      registrationEndpoint: undefined,
      revocationEndpoint: undefined,
    });
  });
});

describe("registerClient", () => {
  it("registers a public native client and returns its id", async () => {
    const fetchMock = respond(201, { client_id: "client-1" });

    expect(await registerClient(METADATA.registration_endpoint, ["http://127.0.0.1:8976/callback"])).toBe("client-1");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      redirect_uris: ["http://127.0.0.1:8976/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    });
  });
});

describe("authorizeUrl", () => {
  it("carries the PKCE challenge, state and loopback redirect", () => {
    const url = new URL(
      authorizeUrl(METADATA.authorization_endpoint, {
        clientId: "client-1",
        redirectUri: "http://127.0.0.1:8976/callback",
        challenge: "chal",
        state: "state-1",
      }),
    );

    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:8976/callback");
    expect(url.searchParams.get("code_challenge")).toBe("chal");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBe("state-1");
  });
});

describe("exchangeCode", () => {
  it("posts the code and verifier and turns expires_in into an absolute expiry", async () => {
    const fetchMock = respond(200, { access_token: "at", refresh_token: "rt", expires_in: 3600 });

    const tokens = await exchangeCode(
      METADATA.token_endpoint,
      { clientId: "client-1", code: "auth-code", redirectUri: "http://127.0.0.1:8976/callback", verifier: "v" },
      1_000,
    );

    expect(tokens).toEqual({ accessToken: "at", refreshToken: "rt", expiresAt: 1_000 + 3_600_000 });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      grant_type: "authorization_code",
      client_id: "client-1",
      code: "auth-code",
      redirect_uri: "http://127.0.0.1:8976/callback",
      code_verifier: "v",
    });
  });

  it("maps a refused sign-in to an unauthenticated error", async () => {
    respond(400, { error: "invalid_grant", error_description: "bad code" });

    expect(await failure(exchangeCode(METADATA.token_endpoint, { clientId: "c", code: "x", redirectUri: "r", verifier: "v" }))).toMatchObject(
      { code: "unauthenticated", message: "bad code" },
    );
  });
});

describe("refreshTokens", () => {
  it("sends the refresh grant and returns the rotated tokens", async () => {
    const fetchMock = respond(200, { access_token: "at2", refresh_token: "rt2", expires_in: 3600 });

    const tokens = await refreshTokens(METADATA.token_endpoint, { clientId: "client-1", refreshToken: "rt1" }, 2_000);

    expect(tokens).toEqual({ accessToken: "at2", refreshToken: "rt2", expiresAt: 2_000 + 3_600_000 });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ grant_type: "refresh_token", client_id: "client-1", refresh_token: "rt1" });
  });

  it("keeps the previous refresh token when the response omits a new one", async () => {
    respond(200, { access_token: "at3", expires_in: 3600 });

    const tokens = await refreshTokens(METADATA.token_endpoint, { clientId: "client-1", refreshToken: "rt-kept" }, 0);

    expect(tokens.refreshToken).toBe("rt-kept");
  });

  it("keeps a server failure retryable", async () => {
    respond(503, "");

    expect(await failure(refreshTokens(METADATA.token_endpoint, { clientId: "c", refreshToken: "rt" }))).toMatchObject({
      code: "server_error",
    });
  });

  it("maps a network failure to a retryable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    expect(await failure(refreshTokens(METADATA.token_endpoint, { clientId: "c", refreshToken: "rt" }))).toMatchObject({
      code: "server_error",
    });
  });
});

describe("revokeToken", () => {
  it("posts the token and client to the revocation endpoint", async () => {
    const fetchMock = respond(200, "");

    await revokeToken(METADATA.revocation_endpoint, { clientId: "client-1", token: "rt" });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(METADATA.revocation_endpoint);
    expect(JSON.parse(init.body as string)).toEqual({ client_id: "client-1", token: "rt" });
  });
});
