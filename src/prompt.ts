import { confirm, isCancel, select, text } from "@clack/prompts";
import { CliError } from "./output";

/** Asks the user, or answers undefined at once when prompting is off. */
export type Prompt = {
  ask(question: string, placeholder?: string): Promise<string | undefined>;
  choose(question: string, choices: { value: string; label: string }[]): Promise<string | undefined>;
  confirm(question: string): Promise<boolean | undefined>;
};

/** Agents can run commands in a pseudo-terminal: a prompt there would block them forever. */
export function canPrompt(
  flags: { yes?: boolean; json?: boolean },
  env: Record<string, string | undefined>,
  tty: { stdin: boolean; stdout: boolean },
): boolean {
  return tty.stdin && tty.stdout && !flags.yes && !flags.json && !env.CI && !env.CLAUDECODE;
}

function answered(answer: string | symbol): string {
  if (isCancel(answer) || typeof answer === "symbol") {
    throw new CliError("cancelled", "Cancelled.", "Rerun the command when you are ready.");
  }
  return answer;
}

export const TERMINAL_PROMPT: Prompt = {
  ask: async (message, placeholder) => answered(await text({ message, placeholder })).trim() || undefined,
  choose: async (message, options) => answered(await select({ message, options })),
  confirm: async (message) => {
    // Default to "no" so a bare Enter or a reflexive keypress declines; every write, destructive or not, must be chosen on purpose.
    const answer = await confirm({ message, initialValue: false });
    if (isCancel(answer)) {
      throw new CliError("cancelled", "Cancelled.", "Rerun the command when you are ready.");
    }
    return answer;
  },
};

export const NO_PROMPT: Prompt = {
  ask: async () => undefined,
  choose: async () => undefined,
  confirm: async () => undefined,
};
