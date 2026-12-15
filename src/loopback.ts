import { createServer, type Server } from "node:http";
import { CliError } from "./output";

/**
 * The loopback redirect ports the CLI registers and binds. The authorization server pins each redirect
 * URI exactly, so the set is fixed: the CLI registers all of them once, then binds the first that is free.
 */
export const CALLBACK_PORTS = [8976, 42817, 51093] as const;
const CALLBACK_PATH = "/callback";
const WAIT_TIMEOUT_MS = 5 * 60_000;

const SUCCESS_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Weglot</title></head>
  <body style="font-family: system-ui, sans-serif; text-align: center; padding-top: 4rem; color: #1a1a1a;">
    <h1>Signed in to Weglot</h1>
    <p>You can close this tab and go back to your terminal.</p>
  </body>
</html>`;

/** A running loopback server that waits for one OAuth redirect. */
export type Loopback = {
  /** The redirect URI the authorization server must send the browser back to. */
  redirectUri: string;
  /** Resolve with the authorization code once the browser hits the callback; reject on error or timeout. */
  waitForCode(expectedState: string): Promise<string>;
  /** Stop listening. Safe to call more than once. */
  close(): void;
};

function redirectUriFor(port: number): string {
  return `http://127.0.0.1:${port}${CALLBACK_PATH}`;
}

/** The redirect URIs to register for the CLI client, one per candidate port. */
export function callbackRedirectUris(ports: readonly number[] = CALLBACK_PORTS): string[] {
  return ports.map(redirectUriFor);
}

async function listen(ports: readonly number[]): Promise<{ server: Server; port: number }> {
  for (const port of ports) {
    try {
      const server = await new Promise<Server>((resolve, reject) => {
        const candidate = createServer();
        candidate.once("error", reject);
        candidate.listen(port, "127.0.0.1", () => {
          candidate.removeListener("error", reject);
          resolve(candidate);
        });
      });
      return { server, port };
    } catch (error) {
      if ("EADDRINUSE" === (error as NodeJS.ErrnoException).code) {
        continue;
      }
      throw error;
    }
  }
  throw new CliError(
    "unexpected",
    `None of the local ports (${ports.join(", ")}) were free for the sign-in callback.`,
    "Close whatever is using them, then run: weglot login.",
  );
}

export async function startLoopback(ports: readonly number[] = CALLBACK_PORTS): Promise<Loopback> {
  const { server, port } = await listen(ports);
  let expectedState = "";
  let settle: { resolve(code: string): void; reject(error: Error): void } | undefined;

  server.on("request", (request, response) => {
    const url = new URL(request.url ?? "/", redirectUriFor(port));
    if (CALLBACK_PATH !== url.pathname) {
      response.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }

    const params = url.searchParams;

    // Only our own redirect carries the expected state. Answer a stray or stale request (a leftover tab,
    // a probe) but keep waiting, so it cannot settle the sign-in in place of the real redirect.
    if (params.get("state") !== expectedState) {
      response.writeHead(400, { "Content-Type": "text/plain" }).end("Unexpected request; ignoring.");
      return;
    }

    const reject = (message: string): void => {
      response.writeHead(400, { "Content-Type": "text/plain" }).end(message);
      settle?.reject(new CliError("unauthenticated", message, "Run `weglot login` and try again."));
    };

    const error = params.get("error");
    if (error) {
      reject(`Weglot refused the sign-in: ${params.get("error_description") ?? error}.`);
      return;
    }
    const code = params.get("code");
    if (!code) {
      reject("The sign-in response carried no authorization code.");
      return;
    }

    response.writeHead(200, { "Content-Type": "text/html" }).end(SUCCESS_HTML);
    settle?.resolve(code);
  });

  return {
    redirectUri: redirectUriFor(port),
    waitForCode(state) {
      expectedState = state;
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            reject(
              new CliError(
                "unauthenticated",
                "Timed out waiting for the browser sign-in.",
                "Run `weglot login` and finish signing in within five minutes.",
              ),
            ),
          WAIT_TIMEOUT_MS,
        );
        settle = {
          resolve: (code) => {
            clearTimeout(timer);
            resolve(code);
          },
          reject: (failure) => {
            clearTimeout(timer);
            reject(failure);
          },
        };
      });
    },
    close() {
      server.close();
    },
  };
}
