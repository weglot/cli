import type { claimProject, fetchProjectApiBaseUrl } from "../api";
import { readApiKey } from "../env";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";

export type ClaimFlags = { email?: string };

export type ClaimDeps = {
  claimProject: typeof claimProject;
  fetchProjectApiBaseUrl: typeof fetchProjectApiBaseUrl;
  prompt: Prompt;
  cwd: string;
};

export async function claim(flags: ClaimFlags, deps: ClaimDeps): Promise<CommandResult> {
  const apiKey = readApiKey(deps.cwd);
  if (!apiKey) {
    throw new CliError(
      "invalid_input",
      "No WEGLOT_API_KEY in the environment or in .env.",
      "Run `npx @weglot/cli init` first, from the root of your app.",
    );
  }

  const email = flags.email ?? (await deps.prompt.ask("Your email?", "you@example.com"));
  if (!email) {
    throw new CliError(
      "invalid_input",
      "Missing --email.",
      "Ask the user for their email, then pass it with --email. Never guess it: the first invitation locks the project.",
    );
  }

  await deps.claimProject(await deps.fetchProjectApiBaseUrl(apiKey), apiKey, email);

  return {
    message: `Invitation sent to ${email}.`,
    next: "Accept the invitation from that email to own the project. The trial starts once the project is claimed and has translated its first page.",
    data: { email },
  };
}
