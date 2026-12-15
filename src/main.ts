import { createRequire } from "node:module";
import { Command, CommanderError, Option } from "commander";
import {
  claimProject,
  createConnectHost,
  createSandbox,
  deleteConnectHost,
  fetchConnectHosts,
  fetchDeployments,
  fetchLanguages,
  fetchProjectApiBaseUrl,
  fetchProjectSettings,
  finalizeConnectHost,
  updateConnectHost,
} from "./api";
import { type ClaimFlags, claim } from "./commands/claim";
import { config } from "./commands/config";
import { type ConnectFlags, connect } from "./commands/connect";
import { type InitFlags, init } from "./commands/init";
import { configPath, loadStoredConfig, resolveConfig } from "./config";
import { TECHNOLOGIES } from "./technologies";
import { CliError, type CommandResult, render } from "./output";
import { canPrompt, NO_PROMPT, type Prompt, TERMINAL_PROMPT } from "./prompt";

type OutputFlags = { yes?: boolean; json?: boolean };

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

const HELP_CODES = new Set(["commander.help", "commander.helpDisplayed", "commander.version"]);

function promptFor(flags: OutputFlags): Prompt {
  return canPrompt(flags, process.env, { stdin: Boolean(process.stdin.isTTY), stdout: Boolean(process.stdout.isTTY) })
    ? TERMINAL_PROMPT
    : NO_PROMPT;
}

/** The service hosts for this run, from the environment and the saved config. */
function hostsForRun() {
  return resolveConfig({}, process.env, loadStoredConfig(configPath())).hosts;
}

function toCliError(error: unknown): CliError {
  return error instanceof CliError ? error : new CliError("unexpected", (error as Error).message, "Retry, or report the issue.");
}

export async function main(
  argv: string[],
  write: (text: string) => void = (text) => process.stdout.write(`${text}\n`),
): Promise<number> {
  const json = argv.includes("--json");
  let outcome: CommandResult | CliError | undefined;
  const run = async (command: () => Promise<CommandResult>) => {
    outcome = await command().catch(toCliError);
  };

  const program = new Command("weglot")
    .description("Set up Weglot from your terminal.")
    .version(version)
    .exitOverride()
    .configureOutput({ writeOut: (text) => write(text.trimEnd()), writeErr: (text) => write(text.trimEnd()), outputError: () => {} });

  const command = (name: string, description: string) =>
    program
      .command(name)
      .description(description)
      .option("--yes", "Never prompt, and confirm any replacement")
      .option("--json", "Print one JSON object, never prompt");

  command("init", "Create a Weglot sandbox project without an account and write its key to .env")
    .option("--deployment <id>", "Where the project data is stored (cannot be changed later)")
    .option("--source <code>", "Language of your app, e.g. en")
    .option("--target <code>", "Language to translate into, e.g. fr")
    .option("--website <url>", "Your site; defaults to the local dev server")
    .addOption(
      new Option("--technology <name>", "React for the Weglot React package, Other for the script; detected by default").choices(TECHNOLOGIES),
    )
    .action((flags: InitFlags & OutputFlags) =>
      run(async () => {
        const hosts = hostsForRun();
        return init(flags, {
          fetchDeployments,
          fetchLanguages,
          createSandbox,
          accountUrl: hosts.account,
          cdnUrl: hosts.cdn,
          prompt: promptFor(flags),
          cwd: process.cwd(),
        });
      }),
    );

  command("claim", "Invite the owner of the sandbox project, to keep it and start the trial")
    .option("--email <email>", "Your email")
    .action((flags: ClaimFlags & OutputFlags) =>
      run(async () =>
        claim(flags, {
          claimProject,
          fetchProjectApiBaseUrl,
          settingsUrl: hostsForRun().settings,
          prompt: promptFor(flags),
          cwd: process.cwd(),
        }),
      ),
    );

  command("connect", "Serve the translations on subdomains of your website, with Weglot Connect")
    .option("--domain <domain>", "The domain your website is served on, e.g. www.example.com")
    .option("--check", "Check whether the translated subdomains are live")
    .action((flags: ConnectFlags & OutputFlags) =>
      run(async () =>
        connect(flags, {
          fetchProjectSettings,
          fetchConnectHosts,
          createConnectHost,
          updateConnectHost,
          finalizeConnectHost,
          deleteConnectHost,
          settingsUrl: hostsForRun().settings,
          prompt: promptFor(flags),
          cwd: process.cwd(),
        }),
      ),
    );

  command("config", "Show or change the saved defaults, such as the region")
    .argument("[action]", "show (default), get or set")
    .argument("[key]", "the setting, e.g. region")
    .argument("[value]", "the value, when setting")
    .action((action: string | undefined, key: string | undefined, value: string | undefined) =>
      run(async () => config({ action, key, value }, { path: configPath(), env: process.env })),
    );

  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (error) {
    if (!(error instanceof CommanderError)) {
      throw error;
    }
    if (HELP_CODES.has(error.code)) {
      return 0;
    }
    outcome = new CliError("invalid_input", error.message.replace(/^error: /, ""), "Run with --help to see the commands and options.");
  }

  if (outcome === undefined) {
    return 0;
  }
  const { stdout, exitCode } = render(outcome, json);
  write(stdout);
  return exitCode;
}
