import type { Environment } from "./config";
import { type loadCredentials, type saveCredentials, type StoredCredentials } from "./credentials";
import type { discover, refreshTokens } from "./oauth";
import { CliError } from "./output";

/** Refresh a minute before the token actually expires, so a call never races the clock. */
const EXPIRY_SKEW_MS = 60_000;
const SIGN_IN = "Sign in with: weglot login.";

export type AuthDeps = {
  discover: typeof discover;
  refreshTokens: typeof refreshTokens;
  loadCredentials: typeof loadCredentials;
  saveCredentials: typeof saveCredentials;
  oauthUrl: string;
  credentialsPath: string;
  environment: Environment;
  env: NodeJS.ProcessEnv;
  now?: () => number;
};

/**
 * A valid access token for the current environment. In order: an explicit WEGLOT_ACCESS_TOKEN (for CI and
 * agents that cannot open a browser); the stored token while it is fresh; otherwise a refresh, whose rotated
 * tokens are saved. Throws `unauthenticated` when there is no sign-in to use.
 */
export async function getAccessToken(deps: AuthDeps): Promise<string> {
  const override = deps.env.WEGLOT_ACCESS_TOKEN?.trim();
  if (override) {
    return override;
  }

  const stored = deps.loadCredentials(deps.credentialsPath, deps.environment);
  if (!stored) {
    throw new CliError("unauthenticated", "You are not signed in to Weglot.", SIGN_IN);
  }

  const now = (deps.now ?? Date.now)();
  if (now < stored.expiresAt - EXPIRY_SKEW_MS) {
    return stored.accessToken;
  }

  const { tokenEndpoint } = await deps.discover(deps.oauthUrl);
  const refreshed = await deps.refreshTokens(tokenEndpoint, { clientId: stored.clientId, refreshToken: stored.refreshToken }, now);
  const updated: StoredCredentials = { ...refreshed, clientId: stored.clientId };
  deps.saveCredentials(deps.credentialsPath, deps.environment, updated);
  return updated.accessToken;
}
