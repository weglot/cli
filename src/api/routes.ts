// Generated from openapi/weglot-api-public.json by scripts/generate-routes.mjs — do not edit by hand.
// Refresh with `pnpm generate` after `pnpm spec:pull`.

export type Service = "account" | "engine" | "oauth";

// Path templates served off the regional engine host, with their service. Every other path is on the engine host.
const ROUTES: { pattern: RegExp; service: Service }[] = [
  { pattern: /^\/oauth\/authorize\/?$/, service: "oauth" },
  { pattern: /^\/oauth\/token\/?$/, service: "oauth" },
  { pattern: /^\/public\/deployments\/?$/, service: "account" },
  { pattern: /^\/users\/me\/memberships\/?$/, service: "account" },
];

/** The Weglot service host that serves `path`, from the OpenAPI spec. An unknown path defaults to the regional engine host. */
export function serviceFor(path: string): Service {
  const clean = path.split("?")[0];
  return ROUTES.find(({ pattern }) => pattern.test(clean))?.service ?? "engine";
}
