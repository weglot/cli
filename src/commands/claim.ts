import type { claimProject, fetchProjectApiBaseUrl } from "../api";
import { requireApiKey } from "../env";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";

export type ClaimFlags = { email?: string };

export type ClaimDeps = {
  claimProject: typeof claimProject;
  fetchProjectApiBaseUrl: typeof fetchProjectApiBaseUrl;
  /** Project settings host for the current environment: reveals the project's regional API host. */
  settingsUrl: string;
  prompt: Prompt;
  cwd: string;
};

export async function claim(flags: ClaimFlags, deps: ClaimDeps): Promise<CommandResult> {
  const apiKey = requireApiKey(deps.cwd);

  const email = flags.email ?? (await deps.prompt.ask("Your email?", "you@example.com"));
  if (!email) {
    throw new CliError(
      "invalid_input",
      "Missing --email.",
      "Ask the user for their email, then pass it with --email. Never guess it: the first invitation locks the project.",
    );
  }

  await deps.claimProject(await deps.fetchProjectApiBaseUrl(deps.settingsUrl, apiKey), apiKey, email);

  return {
    message: `Invitation sent to ${email}.`,
    next: "Accept the invitation from that email to own the project. The trial starts once the project is claimed and has translated its first page.",
    data: { email },
  };
}
