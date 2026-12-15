import type { createSandbox, fetchDeployments, fetchLanguages, Language } from "../api";
import { envNeedsGitignore, readApiKey, writeApiKey } from "../env";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";
import { detectProject, type Technology } from "../technologies";

export type InitFlags = { deployment?: string; source?: string; target?: string; website?: string; technology?: Technology };

export type InitDeps = {
  fetchDeployments: typeof fetchDeployments;
  fetchLanguages: typeof fetchLanguages;
  createSandbox: typeof createSandbox;
  /** Global REST API host for the current environment: lists the deployments. */
  accountUrl: string;
  /** CDN host for the current environment: serves the script shown in the snippet. */
  cdnUrl: string;
  prompt: Prompt;
  cwd: string;
};

const missing = (flag: string, next: string) => new CliError("invalid_input", `Missing ${flag}.`, next);

async function resolveLanguage(
  flag: "--source" | "--target",
  value: string | undefined,
  languages: Language[],
  prompt: Prompt,
): Promise<string> {
  const code = value ??
    (await (flag === "--source"
      ? prompt.ask("Language of your app?", "en")
      : prompt.ask("Language to translate into?", "fr")));
  if (!code) {
    throw missing(
      flag,
      `Pass ${flag} <code>. You may infer it from the project (the layout's lang, the texts) if you tell the user what you picked.`,
    );
  }

  const language = languages.find((candidate) => candidate.code.toLowerCase() === code.toLowerCase());
  if (!language) {
    throw new CliError(
      "invalid_input",
      `${flag}: "${code}" is not a language Weglot translates.`,
      `Pass a language code such as ${languages.slice(0, 5).map(({ code }) => code).join(", ")}.`,
    );
  }
  return language.code;
}

export async function init(flags: InitFlags, deps: InitDeps): Promise<CommandResult> {
  const project = detectProject(deps.cwd, flags.technology);

  if (readApiKey(deps.cwd)) {
    return {
      message: "WEGLOT_API_KEY is already set: nothing to do.",
      next: "Run your app to see it translated.",
    };
  }

  const addToGitignore = envNeedsGitignore(deps.cwd);

  const deployments = await deps.fetchDeployments(deps.accountUrl);
  const ids = deployments.map(({ id }) => id).join(", ");
  const deploymentId =
    flags.deployment ??
    (await deps.prompt.choose(
      "Where should Weglot store your project data? This cannot be changed later.",
      deployments.map(({ id, name }) => ({ value: id, label: `${name} (${id})` })),
    ));
  if (!deploymentId) {
    throw missing(
      "--deployment",
      `Ask the user where to store their project data (it cannot be changed later), then pass --deployment with one of: ${ids}.`,
    );
  }
  const deployment = deployments.find(({ id }) => id === deploymentId);
  if (!deployment) {
    throw new CliError("invalid_input", `--deployment: unknown deployment "${deploymentId}".`, `Pass one of: ${ids}.`);
  }

  const languages = await deps.fetchLanguages(deployment.apiBaseUrl);
  const source = await resolveLanguage("--source", flags.source, languages, deps.prompt);
  const target = await resolveLanguage("--target", flags.target, languages, deps.prompt);
  if (source === target) {
    throw new CliError("invalid_input", "--target must differ from --source.", "Pass another --target.");
  }

  const { publicKey, secretKey } = await deps.createSandbox(deployment.apiBaseUrl, {
    technology: project.technology,
    website: flags.website ?? project.defaultWebsite,
    source,
    target,
  });
  writeApiKey(deps.cwd, secretKey, addToGitignore);
  const setup = project.setup(publicKey, deps.cdnUrl);

  return {
    message: `Weglot sandbox project created, translating ${source} into ${target}. Its key is in .env as WEGLOT_API_KEY.\nIt translates up to 2000 words; claim it to keep it and start your trial.\n\n${setup}`,
    next: "Follow the setup above, then run your app to see it translated. To keep the project, ask the user for their email (never guess it: the first invitation locks the project), then run: npx @weglot/cli claim --email <email>",
    data: { technology: project.technology, framework: project.name, envFile: ".env", setup },
  };
}
