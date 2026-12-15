import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Environment } from "./config";
import { readIfExists } from "./env";
import type { TokenSet } from "./oauth";

/** The stored sign-in for one environment: the OAuth tokens plus the client they belong to. */
export type StoredCredentials = TokenSet & { clientId: string };

type CredentialsFile = Partial<Record<Environment, StoredCredentials>>;

/**
 * Where the OAuth tokens live: beside the config, but in their own file, written 0600 (owner-only).
 * Kept apart from config.json so the non-secret config can stay world-readable while the tokens never are.
 */
export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return join(base, "weglot", "credentials.json");
}

function loadFile(path: string): CredentialsFile {
  const text = readIfExists(path);
  if (null === text || "" === text.trim()) {
    return {};
  }
  try {
    return (JSON.parse(text) ?? {}) as CredentialsFile;
  } catch {
    // A corrupt file reads as signed-out: the next login overwrites it.
    return {};
  }
}

function writeFile(path: string, file: CredentialsFile): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  // writeFileSync only applies the mode when it creates the file: set it again so an existing file is tightened too.
  chmodSync(path, 0o600);
}

export function loadCredentials(path: string, environment: Environment): StoredCredentials | undefined {
  return loadFile(path)[environment];
}

export function saveCredentials(path: string, environment: Environment, credentials: StoredCredentials): void {
  const file = loadFile(path);
  file[environment] = credentials;
  writeFile(path, file);
}

export function clearCredentials(path: string, environment: Environment): void {
  const file = loadFile(path);
  if (!(environment in file)) {
    return;
  }
  delete file[environment];
  writeFile(path, file);
}
