#!/usr/bin/env node
// Generate src/api/routes.ts from the vendored OpenAPI spec: a tiny table of which service host serves each endpoint,
// so `weglot api` routes a bare path on its own. The engine (regional) host is the default, so only the paths served
// elsewhere (the account host, the OAuth server) are listed. Run by `pnpm generate` after `pnpm spec:pull`.
import { readFileSync, writeFileSync } from "node:fs";

const SPEC = "openapi/weglot-api-public.json";
const OUT = "src/api/routes.ts";
const METHODS = ["get", "post", "put", "patch", "delete"];

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

function serviceOf(host) {
  if (host.startsWith("account.")) return "account";
  if (host.startsWith("auth.")) return "oauth";
  return "engine"; // eu/us regional hosts, and anything unforeseen
}

// A path template's regex: the literal parts are escaped, each {param} becomes one path segment.
const escapePart = (part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const toPattern = (path) => `^${path.split(/\{[^}]+\}/).map(escapePart).join("[^/]+")}\\/?$`;

const spec = JSON.parse(readFileSync(SPEC, "utf8"));
const routes = [];
for (const [path, item] of Object.entries(spec.paths ?? {})) {
  // Servers are set per operation, then per path, then at the top level.
  const servers = METHODS.map((method) => item[method]?.servers).find(Boolean) ?? item.servers ?? spec.servers ?? [];
  const service = servers.length ? serviceOf(hostOf(servers[0].url)) : "engine";
  if (service !== "engine") routes.push({ path, service });
}
routes.sort((a, b) => a.path.localeCompare(b.path));

const entries = routes.map(({ path, service }) => `  { pattern: /${toPattern(path)}/, service: "${service}" },`).join("\n");
const content = `// Generated from ${SPEC} by scripts/generate-routes.mjs — do not edit by hand.
// Refresh with \`pnpm generate\` after \`pnpm spec:pull\`.

export type Service = "account" | "engine" | "oauth";

// Path templates served off the regional engine host, with their service. Every other path is on the engine host.
const ROUTES: { pattern: RegExp; service: Service }[] = [
${entries}
];

/** The Weglot service host that serves \`path\`, from the OpenAPI spec. An unknown path defaults to the regional engine host. */
export function serviceFor(path: string): Service {
  const clean = path.split("?")[0];
  return ROUTES.find(({ pattern }) => pattern.test(clean))?.service ?? "engine";
}
`;

writeFileSync(OUT, content);
console.log(`Wrote ${OUT} (${routes.length} non-engine route(s)).`);
