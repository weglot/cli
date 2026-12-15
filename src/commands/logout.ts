import type { Environment } from "../config";
import type { clearCredentials, loadCredentials } from "../credentials";
import type { discover, revokeToken } from "../oauth";
import type { CommandResult } from "../output";

export type LogoutDeps = {
  discover: typeof discover;
  revokeToken: typeof revokeToken;
  loadCredentials: typeof loadCredentials;
  clearCredentials: typeof clearCredentials;
  oauthUrl: string;
  environment: Environment;
  credentialsPath: string;
};

export async function logout(deps: LogoutDeps): Promise<CommandResult> {
  const stored = deps.loadCredentials(deps.credentialsPath, deps.environment);
  if (!stored) {
    return { message: "You are already signed out of Weglot.", next: "Sign in with: weglot login." };
  }

  // Best effort: revoke the refresh token server-side. Even if that fails (offline, server down), drop it locally.
  try {
    const { revocationEndpoint } = await deps.discover(deps.oauthUrl);
    if (revocationEndpoint) {
      await deps.revokeToken(revocationEndpoint, { clientId: stored.clientId, token: stored.refreshToken });
    }
  } catch {
    // Local sign-out must still succeed.
  }

  deps.clearCredentials(deps.credentialsPath, deps.environment);
  return { message: "Signed out of Weglot.", next: "Sign in again with: weglot login." };
}
