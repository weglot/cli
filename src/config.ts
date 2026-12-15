import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readIfExists } from "./env";
import { CliError } from "./output";

/** The Weglot environment a command talks to. `staging` is internal to Weglot: it is not offered to other users. */
export type Environment = "prod" | "staging";
/** The region whose regional API serves a workspace's projects. */
export type Region = "eu" | "us";

export const REGIONS: readonly Region[] = ["eu", "us"];
const ENVIRONMENTS: readonly Environment[] = ["prod", "staging"];

const DEFAULT_ENVIRONMENT: Environment = "prod";
const DEFAULT_REGION: Region = "eu";

/**
 * The service hosts of one environment. The regional API hosts (eu/us) are not here: a workspace's
 * region is discovered from the account service, so the CLI never guesses the host that serves it.
 */
export type Hosts = {
  /** Global REST API: deployments, memberships, workspaces, billing. */
  account: string;
  /** Public project settings, which reveal a project's own regional API host. */
  settings: string;
  /** The translation script served in the snippet. */
  cdn: string;
  /** OAuth 2.0 authorization server (used from the login command on). */
  oauth: string;
};

// Production is from the OpenAPI spec. TODO(weglot): confirm the staging settings, cdn and oauth hosts.
const HOSTS: Record<Environment, Hosts> = {
  prod: {
    account: "https://account.api.weglot.com",
    settings: "https://api.weglot.com/project-settings",
    cdn: "https://cdn.weglot.com",
    oauth: "https://auth.weglot.com",
  },
  staging: {
    account: "https://account-staging.weglot.dev",
    settings: "https://api-staging.weglot.dev/project-settings",
    cdn: "https://cdn-staging.weglot.dev",
    oauth: "https://auth-staging.weglot.dev",
  },
};

export type ResolvedConfig = {
  environment: Environment;
  region: Region;
  hosts: Hosts;
};

/** What a command reads from the command line: only --region, since staging is not a public option. */
export type ConfigFlags = { region?: string };

/** What the config file may hold. Both optional: a hand-edited or older file can omit either. */
export type StoredConfig = { environment?: Environment; region?: Region };

/** The keys `weglot config set` accepts. `environment` is settable but not advertised: staging is internal. */
export const SETTABLE_KEYS = ["region", "environment"] as const;
export type SettableKey = (typeof SETTABLE_KEYS)[number];

function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new CliError("invalid_input", `Unknown ${name} "${value}".`, `Use one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function parseRegion(value: string): Region {
  return oneOf("region", value, REGIONS);
}

export function parseEnvironment(value: string): Environment {
  return oneOf("environment", value, ENVIRONMENTS);
}

/** Validate and set one key, throwing on an unknown key or value. */
export function setKey(stored: StoredConfig, key: string, value: string): StoredConfig {
  switch (key) {
    case "region":
      return { ...stored, region: parseRegion(value) };
    case "environment":
      return { ...stored, environment: parseEnvironment(value) };
    default:
      throw new CliError("invalid_input", `Unknown config key "${key}".`, `Known keys: ${SETTABLE_KEYS.join(", ")}.`);
  }
}

/**
 * Resolve the configuration from, strongest first: command-line flags, environment variables
 * (WEGLOT_ENV / WEGLOT_REGION, and the WEGLOT_*_URL host overrides), the config file, then the defaults.
 */
export function resolveConfig(flags: ConfigFlags, env: NodeJS.ProcessEnv, stored: StoredConfig): ResolvedConfig {
  const environment = parseMaybe(parseEnvironment, env.WEGLOT_ENV) ?? stored.environment ?? DEFAULT_ENVIRONMENT;
  const region = parseMaybe(parseRegion, flags.region) ?? parseMaybe(parseRegion, env.WEGLOT_REGION) ?? stored.region ?? DEFAULT_REGION;

  const base = HOSTS[environment];
  const hosts: Hosts = {
    account: env.WEGLOT_ACCOUNT_URL || base.account,
    settings: env.WEGLOT_SETTINGS_URL || base.settings,
    cdn: env.WEGLOT_CDN_URL || base.cdn,
    oauth: env.WEGLOT_OAUTH_URL || base.oauth,
  };
  return { environment, region, hosts };
}

/** Parse a value that may be absent or empty; an invalid value still throws, so a typo is never ignored. */
function parseMaybe<T>(parse: (value: string) => T, value: string | undefined): T | undefined {
  return value ? parse(value) : undefined;
}

/** Where the non-secret config lives: $XDG_CONFIG_HOME/weglot, else ~/.config/weglot. Secrets never go here. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(base, "weglot", "config.json");
}

export function loadStoredConfig(path: string): StoredConfig {
  const text = readIfExists(path);
  if (null === text || "" === text.trim()) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError("invalid_input", `The config file at ${path} is not valid JSON.`, "Fix it, or delete it to start over.");
  }

  // A hand-edited file can hold anything: validate, so a bad value fails loudly here, not deep in a command.
  const raw = (parsed ?? {}) as Record<string, unknown>;
  const stored: StoredConfig = {};
  if ("string" === typeof raw.environment) {
    stored.environment = parseEnvironment(raw.environment);
  }
  if ("string" === typeof raw.region) {
    stored.region = parseRegion(raw.region);
  }
  return stored;
}

/** Merge the patch into the stored config and write it, creating the directory. Returns the merged config. */
export function saveStoredConfig(path: string, patch: StoredConfig): StoredConfig {
  const next = { ...loadStoredConfig(path), ...patch };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
