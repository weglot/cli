import { CliError, type CommandResult } from "./output";
import type { Prompt } from "./prompt";

/** The flags that govern whether a write runs, prompts, or only previews. */
export type WriteFlags = { yes?: boolean; json?: boolean; dryRun?: boolean };

/** What a write would do, for the preview and the confirmation. */
export type WriteAction = {
  /** A full sentence describing the change, e.g. `Would create project "Blog" in workspace acme.` */
  preview: string;
  /** The confirmation question, e.g. `Delete workspace "acme" and its projects? This cannot be undone.` */
  question: string;
  /** Optional next-step hint for the dry-run result; defaults to re-running without --dry-run. */
  next?: string;
};

/** Either go ahead with the write, or stop and return this preview (dry run). */
export type WriteOutcome = { proceed: true } | { proceed: false; result: CommandResult };

/**
 * Decides whether a write may proceed, the same way the top CLIs do (see clig.dev):
 * - `--dry-run` wins over everything: return a preview, never touch the API.
 * - `--yes` proceeds without asking (for agents and CI).
 * - interactive: ask to confirm; a "no" or a cancel stops with nothing changed.
 * - non-interactive without `--yes`: refuse, and say how to confirm, rather than hang.
 */
export async function confirmWrite(
  deps: { prompt: Prompt; canPrompt: boolean },
  flags: WriteFlags,
  action: WriteAction,
): Promise<WriteOutcome> {
  if (flags.dryRun) {
    return {
      proceed: false,
      result: {
        message: `Dry run — no change made.\n${action.preview}`,
        next: action.next ?? "Re-run without --dry-run to apply it.",
        data: { dryRun: true },
      },
    };
  }

  if (flags.yes) {
    return { proceed: true };
  }

  if (!deps.canPrompt) {
    throw new CliError(
      "invalid_input",
      `This change needs confirmation: ${action.preview}`,
      "Re-run with --yes to confirm, or --dry-run to preview.",
    );
  }

  const confirmed = await deps.prompt.confirm(action.question);
  if (!confirmed) {
    throw new CliError("cancelled", "Cancelled — nothing was changed.", "Re-run when you are ready.");
  }
  return { proceed: true };
}
