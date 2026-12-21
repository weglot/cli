const EXIT_CODES = {
  invalid_input: 1,
  invalid_key: 1,
  unauthenticated: 1,
  forbidden: 1,
  env_tracked: 1,
  already_claimed: 1,
  conflict: 1,
  rate_limited: 2,
  server_error: 3,
  unexpected: 3,
  cancelled: 130,
} as const;

export type ErrorCode = keyof typeof EXIT_CODES;

export const RETRY = "Retry in a few minutes.";

/** A failure the CLI explains: `next` tells the user, or the agent running it, what to do. */
export class CliError extends Error {
  readonly exitCode: number;
  /** Extra fields to surface under `error` in --json output, e.g. the HTTP status and body of a failed `weglot api` call. */
  details?: Record<string, unknown>;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly next: string,
  ) {
    super(message);
    this.name = "CliError";
    this.exitCode = EXIT_CODES[code];
  }
}

export type CommandResult = {
  message: string;
  next: string;
  data?: Record<string, unknown>;
};

export function render(outcome: CommandResult | CliError, json: boolean): { stdout: string; exitCode: number } {
  if (outcome instanceof CliError) {
    return {
      stdout: json
        ? JSON.stringify({ ok: false, error: { code: outcome.code, message: outcome.message, ...outcome.details }, next: outcome.next })
        : `Error: ${outcome.message}\nNext: ${outcome.next}`,
      exitCode: outcome.exitCode,
    };
  }

  return {
    stdout: json
      ? JSON.stringify({ ok: true, ...outcome.data, message: outcome.message, next: outcome.next })
      : `${outcome.message}\n\nNext: ${outcome.next}`,
    exitCode: 0,
  };
}
