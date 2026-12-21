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

// Production is from the OpenAPI spec; staging mirrors it on the .dev domain (confirmed by Weglot).
const HOSTS: Record<Environment, Hosts> = {
  prod: {
    account: "https://account.api.weglot.com",
    settings: "https://api.weglot.com/project-settings",
    cdn: "https://cdn.weglot.com",
    oauth: "https://auth.weglot.com",
  },
  staging: {
    account: "https://account-staging.weglot.dev",
    settings: "https://api.weglot.dev/project-settings",
    cdn: "https://cdn.weglot.dev",
    oauth: "https://auth.weglot.dev",
  },
};

/**
 * The regional engine API hosts, one per region. Unlike a workspace's host (discovered from the account service, so the
 * CLI never guesses which region a workspace lives in), these are the host for a region the user names explicitly — the
 * public spec's servers for prod, their .dev mirror for staging — so `weglot api` can reach an engine endpoint by region.
 */
const ENGINE_HOSTS: Record<Environment, Record<Region, string>> = {
  prod: { eu: "https://eu.api.weglot.com", us: "https://us.api.weglot.com" },
  staging: { eu: "https://eu.api.weglot.dev", us: "https://us.api.weglot.dev" },
};

export function engineHosts(environment: Environment): Record<Region, string> {
  return ENGINE_HOSTS[environment];
}

export type ResolvedConfig = {
  environment: Environment;
  region: Region;
  hosts: Hosts;
};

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

/** Parse a value that may be absent or empty; an invalid value still throws, so a typo is never ignored. */
function parseMaybe<T>(parse: (value: string) => T, value: string | undefined): T | undefined {
  return value ? parse(value) : undefined;
}

function hostsFor(environment: Environment, env: NodeJS.ProcessEnv): Hosts {
  const base = HOSTS[environment];
  return {
    account: env.WEGLOT_ACCOUNT_URL || base.account,
    settings: env.WEGLOT_SETTINGS_URL || base.settings,
    cdn: env.WEGLOT_CDN_URL || base.cdn,
    oauth: env.WEGLOT_OAUTH_URL || base.oauth,
  };
}

/** The environment, strongest first: WEGLOT_ENV, the config file, then the default. */
function environmentFrom(env: NodeJS.ProcessEnv, stored: Environment | undefined): Environment {
  return parseMaybe(parseEnvironment, env.WEGLOT_ENV) ?? stored ?? DEFAULT_ENVIRONMENT;
}

/**
 * The environment for a run, region-independent: a stray WEGLOT_REGION, or a bad region in the file,
 * must not stop a command that does not need the region (hosts, and signing in).
 */
export function resolveEnvironment(env: NodeJS.ProcessEnv, path: string): Environment {
  return environmentFrom(env, storedValue(parseEnvironment, loadRaw(path), "environment", path));
}

/**
 * The service hosts for a run. Host resolution depends only on the environment, never on the region:
 * a stray WEGLOT_REGION, or a bad region in the file, must not stop a command that only needs hosts.
 */
export function resolveHosts(env: NodeJS.ProcessEnv, path: string): Hosts {
  return hostsFor(resolveEnvironment(env, path), env);
}

/**
 * The full configuration, for `weglot config`. Resolved from, strongest first: environment variables
 * (WEGLOT_ENV / WEGLOT_REGION, and the WEGLOT_*_URL host overrides), the config file, then the defaults.
 */
export function resolveConfig(env: NodeJS.ProcessEnv, path: string): ResolvedConfig {
  const stored = loadStoredConfig(path);
  const environment = environmentFrom(env, stored.environment);
  const region = parseMaybe(parseRegion, env.WEGLOT_REGION) ?? stored.region ?? DEFAULT_REGION;
  return { environment, region, hosts: hostsFor(environment, env) };
}

/** Where the non-secret config lives: $XDG_CONFIG_HOME/weglot, else ~/.config/weglot. Secrets never go here. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(base, "weglot", "config.json");
}

function invalidFile(path: string, problem: string): CliError {
  return new CliError(
    "invalid_input",
    `The config file at ${path} ${problem}.`,
    "Fix it, delete it, or overwrite the value with: weglot config set <key> <value>.",
  );
}

/** Read and JSON-parse the file into its raw object; an absent or empty file is {}. */
function loadRaw(path: string): Record<string, unknown> {
  const text = readIfExists(path);
  if (null === text || "" === text.trim()) {
    return {};
  }
  try {
    return (JSON.parse(text) ?? {}) as Record<string, unknown>;
  } catch {
    throw invalidFile(path, "is not valid JSON");
  }
}

/** Read one stored value, naming the file in the error so a bad value is traceable, and fixable with `set`. */
function storedValue<T>(parse: (value: string) => T, raw: Record<string, unknown>, key: string, path: string): T | undefined {
  const value = raw[key];
  if (undefined === value) {
    return undefined;
  }
  try {
    if ("string" !== typeof value) {
      throw new Error();
    }
    return parse(value);
  } catch {
    throw invalidFile(path, `has an invalid ${key} (${JSON.stringify(value)})`);
  }
}

export function loadStoredConfig(path: string): StoredConfig {
  const raw = loadRaw(path);
  return {
    environment: storedValue(parseEnvironment, raw, "environment", path),
    region: storedValue(parseRegion, raw, "region", path),
  };
}

/**
 * Set one key, after validating it, and write the file back. Every other field it held is kept —
 * unknown keys a newer CLI or the user wrote, and even an invalid other value — so `set` always
 * succeeds and can recover a file a bad value had made unreadable.
 */
export function saveKey(path: string, key: string, value: string): Record<string, unknown> {
  const raw = loadRaw(path);
  const validated = setKey({}, key, value) as Record<string, string>;
  raw[key] = validated[key];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`);
  return raw;
}
