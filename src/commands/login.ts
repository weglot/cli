import type { fetchMemberships } from "../api";
import type { Environment } from "../config";
import type { saveCredentials } from "../credentials";
import { authorizeUrl, type createPkce, type discover, type exchangeCode, type randomState, type registerClient } from "../oauth";
import { callbackRedirectUris, type startLoopback } from "../loopback";
import { CliError, type CommandResult, RETRY } from "../output";

export type LoginDeps = {
  discover: typeof discover;
  registerClient: typeof registerClient;
  exchangeCode: typeof exchangeCode;
  startLoopback: typeof startLoopback;
  openBrowser: (url: string) => boolean;
  createPkce: typeof createPkce;
  randomState: typeof randomState;
  saveCredentials: typeof saveCredentials;
  fetchMemberships: typeof fetchMemberships;
  /** OAuth authorization server for the current environment. */
  oauthUrl: string;
  /** Global account host: used to confirm the sign-in by listing the user's workspaces. */
  accountUrl: string;
  environment: Environment;
  credentialsPath: string;
  /** Whether a browser sign-in is possible: false in CI, under --json, or without a TTY. */
  canPrompt: boolean;
  /** Progress for the user, printed to stderr so stdout keeps only the result. */
  log: (message: string) => void;
};

function label(environment: Environment): string {
  return "staging" === environment ? " (staging)" : "";
}

export async function login(deps: LoginDeps): Promise<CommandResult> {
  if (!deps.canPrompt) {
    throw new CliError(
      "unauthenticated",
      "weglot login opens a browser, which needs an interactive terminal.",
      "Run it in a terminal, or set WEGLOT_ACCESS_TOKEN to an access token for non-interactive use.",
    );
  }

  const server = await deps.discover(deps.oauthUrl);
  const loopback = await deps.startLoopback();
  try {
    // Register a fresh public client for each sign-in. Reusing a stored client would, once the server
    // no longer knows it, block login for good; and sign-ins are rare, so re-registering costs little.
    if (!server.registrationEndpoint) {
      throw new CliError("server_error", "The Weglot login server does not offer client registration.", RETRY);
    }
    const clientId = await deps.registerClient(server.registrationEndpoint, callbackRedirectUris());

    const { verifier, challenge } = deps.createPkce();
    const state = deps.randomState();
    const url = authorizeUrl(server.authorizationEndpoint, { clientId, redirectUri: loopback.redirectUri, challenge, state });

    deps.log(`Signing in to Weglot${label(deps.environment)}…`);
    deps.log(deps.openBrowser(url) ? `If your browser did not open, visit:\n${url}` : `Open this URL to sign in:\n${url}`);
    deps.log("Waiting for you to finish in the browser…");

    const code = await loopback.waitForCode(state);
    const tokens = await deps.exchangeCode(server.tokenEndpoint, { clientId, code, redirectUri: loopback.redirectUri, verifier });
    deps.saveCredentials(deps.credentialsPath, deps.environment, { ...tokens, clientId });

    const count = Object.keys(await deps.fetchMemberships(deps.accountUrl, tokens.accessToken)).length;
    return {
      message: `Signed in to Weglot${label(deps.environment)}. You have access to ${count} workspace${1 === count ? "" : "s"}.`,
      next: count > 0 ? "See them with: weglot whoami." : "Create a workspace in the Weglot dashboard, then run: weglot whoami.",
      data: { environment: deps.environment, workspaces: count },
    };
  } finally {
    loopback.close();
  }
}
