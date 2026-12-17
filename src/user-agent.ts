import { createRequire } from "node:module";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

type UserAgentParts = {
  version: string;
  platform: string;
  arch: string;
  node: string;
  env: Record<string, string | undefined>;
};

/**
 * Identify the CLI to the API for observability: tool, version, OS and runtime, plus whether an agent or CI is
 * driving it. It carries no user data — the signed-in user is known from the access token, never from this header.
 * The agent marker reuses the same signal as the prompt gate (CLAUDECODE), so agent traffic is visible server-side.
 */
export function buildUserAgent(parts: UserAgentParts): string {
  const markers: string[] = [];
  if (parts.env.CLAUDECODE) {
    markers.push("agent");
  }
  if (parts.env.CI) {
    markers.push("ci");
  }
  const suffix = markers.length ? ` ${markers.join(";")}` : "";
  return `weglot-cli/${parts.version} (${parts.platform}; ${parts.arch}) node/${parts.node}${suffix}`;
}

/** The User-Agent for this process, sent on every API request. */
export const USER_AGENT = buildUserAgent({
  version,
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  env: process.env,
});
