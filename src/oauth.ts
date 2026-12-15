import { createHash, randomBytes } from "node:crypto";
import { CliError, RETRY } from "./output";

const TIMEOUT_MS = 30_000;
const DEFAULT_EXPIRES_IN = 3600;
const CLIENT_NAME = "Weglot CLI";

/** The OAuth 2.0 endpoints of an environment, read from its authorization-server metadata. */
export type AuthServer = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** Optional in RFC 8414: present when the server offers dynamic client registration (login needs it). */
  registrationEndpoint?: string;
  /** Optional in RFC 8414: present when the server offers token revocation (logout uses it). */
  revocationEndpoint?: string;
};

/** Tokens as the CLI stores them: the expiry is an absolute epoch, computed once from `expires_in`. */
export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};

export type Pkce = { verifier: string; challenge: string };

type TokenResponse = { access_token: string; refresh_token: string; token_type?: string; expires_in?: number };
type OAuthError = { error?: string; error_description?: string };

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

/** A fresh PKCE pair (RFC 7636, S256): the verifier is kept, the challenge is sent to the authorize endpoint. */
export function createPkce(): Pkce {
  const verifier = base64url(randomBytes(32));
  return { verifier, challenge: base64url(createHash("sha256").update(verifier).digest()) };
}

/** A random `state`, to tie the browser redirect back to this request. */
export function randomState(): string {
  return base64url(randomBytes(16));
}

async function oauthRequest(url: string, init: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new CliError("server_error", `Could not reach the Weglot login server: ${(error as Error).message}`, RETRY);
  }

  const text = await response.text();
  let body: unknown;
  try {
    body = "" === text ? undefined : JSON.parse(text);
  } catch {
    // Not JSON: the status carries the meaning.
  }

  if (response.ok) {
    return body;
  }

  const { error, error_description } = (body ?? {}) as OAuthError;
  const detail = error_description ?? error;
  if (response.status >= 500) {
    throw new CliError("server_error", detail ?? `The login server answered ${response.status}.`, RETRY);
  }
  // A 4xx on a token or refresh request means the sign-in or the saved session is no longer good.
  throw new CliError("unauthenticated", detail ?? `The login server answered ${response.status}.`, "Sign in again with: weglot login.");
}

/** Read the authorization-server metadata (RFC 8414) and pull out the endpoints the CLI uses. */
export async function discover(oauthUrl: string): Promise<AuthServer> {
  const metadata = (await oauthRequest(`${oauthUrl}/.well-known/oauth-authorization-server`)) as Record<string, string>;
  const required = (key: string): string => {
    const value = metadata[key];
    if (!value) {
      throw new CliError("server_error", `The Weglot login server did not advertise ${key}.`, RETRY);
    }
    return value;
  };
  return {
    authorizationEndpoint: required("authorization_endpoint"),
    tokenEndpoint: required("token_endpoint"),
    // Optional in RFC 8414; each is checked only where it is used (registration at login, revocation at logout).
    registrationEndpoint: metadata.registration_endpoint,
    revocationEndpoint: metadata.revocation_endpoint,
  };
}

/** Register a public, loopback client (RFC 7591 dynamic client registration) and return its `client_id`. */
export async function registerClient(registrationEndpoint: string, redirectUris: string[]): Promise<string> {
  const { client_id } = (await oauthRequest(registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      application_type: "native",
    }),
  })) as { client_id: string };
  return client_id;
}

/** The URL to send the browser to, for the user to sign in and authorize the CLI. */
export function authorizeUrl(
  authorizationEndpoint: string,
  params: { clientId: string; redirectUri: string; challenge: string; state: string },
): string {
  const url = new URL(authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    code_challenge: params.challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

function toTokenSet(response: TokenResponse, now: number): TokenSet {
  return {
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    expiresAt: now + (response.expires_in ?? DEFAULT_EXPIRES_IN) * 1000,
  };
}

/** Exchange the authorization code (with the PKCE verifier) for the first token set. */
export async function exchangeCode(
  tokenEndpoint: string,
  params: { clientId: string; code: string; redirectUri: string; verifier: string },
  now: number = Date.now(),
): Promise<TokenSet> {
  const response = (await oauthRequest(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: params.clientId,
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.verifier,
    }),
  })) as TokenResponse;
  return toTokenSet(response, now);
}

/** Trade the refresh token for a new token set. Weglot rotates the refresh token, so the result replaces the old one. */
export async function refreshTokens(
  tokenEndpoint: string,
  params: { clientId: string; refreshToken: string },
  now: number = Date.now(),
): Promise<TokenSet> {
  const response = (await oauthRequest(tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      client_id: params.clientId,
      refresh_token: params.refreshToken,
    }),
  })) as TokenResponse;
  const tokens = toTokenSet(response, now);
  // Weglot rotates the refresh token, but if a response omits it, keep the one we just used.
  if (!response.refresh_token) {
    tokens.refreshToken = params.refreshToken;
  }
  return tokens;
}

/** Revoke a token (RFC 7009), so it stops working server-side when the user signs out. */
export async function revokeToken(revocationEndpoint: string, params: { clientId: string; token: string }): Promise<void> {
  await oauthRequest(revocationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: params.clientId, token: params.token }),
  });
}
