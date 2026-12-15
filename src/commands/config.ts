import {
  type ConfigFlags,
  type Region,
  type ResolvedConfig,
  loadStoredConfig,
  resolveConfig,
  saveStoredConfig,
  setKey,
} from "../config";
import { CliError, type CommandResult } from "../output";

export type ConfigArgs = ConfigFlags & { action?: string; key?: string; value?: string };

export type ConfigDeps = {
  /** Where the config file lives (configPath() in production; a temp file in tests). */
  path: string;
  env: NodeJS.ProcessEnv;
};

const READABLE: Record<string, (config: ResolvedConfig) => string> = {
  region: (config) => config.region,
  environment: (config) => config.environment,
};

function resolved(args: ConfigArgs, deps: ConfigDeps): ResolvedConfig {
  return resolveConfig({ region: args.region as Region | undefined }, deps.env, loadStoredConfig(deps.path));
}

function requireKey(args: ConfigArgs, action: string): string {
  if (!args.key) {
    throw new CliError("invalid_input", `Missing key.`, `Pass a key, e.g. weglot config ${action} region.`);
  }
  return args.key;
}

export async function config(args: ConfigArgs, deps: ConfigDeps): Promise<CommandResult> {
  const action = args.action ?? "show";

  if ("show" === action) {
    const config = resolved(args, deps);
    return {
      message: `environment: ${config.environment}\nregion: ${config.region}\naccount API: ${config.hosts.account}`,
      next: "Change the default region with: weglot config set region <eu|us>",
      data: { environment: config.environment, region: config.region, hosts: config.hosts, configPath: deps.path },
    };
  }

  if ("get" === action) {
    const key = requireKey(args, "get");
    const read = READABLE[key];
    if (!read) {
      throw new CliError("invalid_input", `Cannot read "${key}".`, `Readable keys: ${Object.keys(READABLE).join(", ")}.`);
    }
    const value = read(resolved(args, deps));
    return { message: `${key}: ${value}`, next: `Override it once with --${key}, or persist it with: weglot config set ${key} <value>`, data: { [key]: value } };
  }

  if ("set" === action) {
    const key = requireKey(args, "set");
    if (undefined === args.value) {
      throw new CliError("invalid_input", `Missing value for "${key}".`, `Pass a value, e.g. weglot config set ${key} <value>.`);
    }
    const stored = saveStoredConfig(deps.path, setKey(loadStoredConfig(deps.path), key, args.value));
    return {
      message: `Saved ${key} = ${args.value}.`,
      next: `It is stored in ${deps.path} and used by default from now on.`,
      data: { ...stored, configPath: deps.path },
    };
  }

  throw new CliError("invalid_input", `Unknown action "${action}".`, "Use: weglot config [show|get|set] ...");
}
