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
  fetchMemberships,
  fetchProjectApiBaseUrl,
  fetchProjects,
  fetchProjectSettings,
  fetchWorkspace,
  finalizeConnectHost,
  updateConnectHost,
} from "./api";
import { rawApiRequest } from "./api/client";
import { getAccessToken } from "./auth";
import { openBrowser } from "./browser";
import { type ApiFlags, apiCommand } from "./commands/api";
import { type ClaimFlags, claim } from "./commands/claim";
import { config } from "./commands/config";
import { type ConnectFlags, connect } from "./commands/connect";
import { type InitFlags, init } from "./commands/init";
import { login } from "./commands/login";
import { logout } from "./commands/logout";
import { type ProjectsListFlags, projectsList } from "./commands/projects";
import { whoami } from "./commands/whoami";
import { workspacesGet, workspacesList } from "./commands/workspaces";
import { type Environment, REGIONS, configPath, engineHosts, resolveConfig, resolveEnvironment, resolveHosts } from "./config";
import { clearCredentials, credentialsPath, loadCredentials, saveCredentials } from "./credentials";
import { startLoopback } from "./loopback";
import { createPkce, discover, exchangeCode, randomState, refreshTokens, registerClient, revokeToken } from "./oauth";
import { TECHNOLOGIES } from "./technologies";
import { CliError, type CommandResult, render } from "./output";
import { canPrompt, NO_PROMPT, type Prompt, TERMINAL_PROMPT } from "./prompt";

type OutputFlags = { yes?: boolean; json?: boolean };

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

const HELP_CODES = new Set(["commander.help", "commander.helpDisplayed", "commander.version"]);

/** Whether the CLI may prompt or open a browser: a TTY, not CI, and not --yes/--json. */
function interactive(flags: OutputFlags): boolean {
  return canPrompt(flags, process.env, { stdin: Boolean(process.stdin.isTTY), stdout: Boolean(process.stdout.isTTY) });
}

function promptFor(flags: OutputFlags): Prompt {
  return interactive(flags) ? TERMINAL_PROMPT : NO_PROMPT;
}

/** The service hosts for this run, from the environment and the saved config. */
function hostsForRun() {
  return resolveHosts(process.env, configPath());
}

/** The environment for this run, region-independent, so a bad saved region never blocks signing in. */
function environmentForRun() {
  return resolveEnvironment(process.env, configPath());
}

/** A getAccessToken bound to this run's hosts and environment (override, stored token, or refresh). */
function accessTokenFor(hosts: ReturnType<typeof hostsForRun>, environment: Environment) {
  return () =>
    getAccessToken({
      discover,
      refreshTokens,
      loadCredentials,
      saveCredentials,
      oauthUrl: hosts.oauth,
      credentialsPath: credentialsPath(),
      environment,
      env: process.env,
    });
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

  command("login", "Sign in to your Weglot account in the browser")
    .action((flags: OutputFlags) =>
      run(async () => {
        const hosts = hostsForRun();
        return login({
          discover,
          registerClient,
          exchangeCode,
          startLoopback,
          openBrowser,
          createPkce,
          randomState,
          saveCredentials,
          fetchMemberships,
          oauthUrl: hosts.oauth,
          accountUrl: hosts.account,
          environment: environmentForRun(),
          credentialsPath: credentialsPath(),
          canPrompt: interactive(flags),
          log: (message) => process.stderr.write(`${message}\n`),
        });
      }),
    );

  command("logout", "Sign out of Weglot and revoke the stored tokens")
    .action(() =>
      run(async () =>
        logout({
          discover,
          revokeToken,
          loadCredentials,
          clearCredentials,
          oauthUrl: hostsForRun().oauth,
          environment: environmentForRun(),
          credentialsPath: credentialsPath(),
        }),
      ),
    );

  command("whoami", "Show the Weglot account you are signed in as, and its workspaces")
    .action(() =>
      run(async () => {
        const hosts = hostsForRun();
        const environment = environmentForRun();
        return whoami({
          getAccessToken: accessTokenFor(hosts, environment),
          fetchMemberships,
          accountUrl: hosts.account,
          environment,
        });
      }),
    );

  // Read-only commands never prompt, so --yes would do nothing; it arrives with the write commands. They take --json only.
  const withOutput = (subcommand: Command) => subcommand.option("--json", "Print one JSON object, never prompt");

  const workspaces = program.command("workspaces").description("List and inspect your Weglot workspaces");
  withOutput(workspaces.command("list").description("List the workspaces you can access")).action(() =>
    run(async () => {
      const hosts = hostsForRun();
      const environment = environmentForRun();
      return workspacesList({ getAccessToken: accessTokenFor(hosts, environment), fetchMemberships, accountUrl: hosts.account, environment });
    }),
  );
  withOutput(workspaces.command("get <workspace>").description("Show one workspace, by slug or uuid")).action((reference: string) =>
    run(async () => {
      const hosts = hostsForRun();
      const environment = environmentForRun();
      return workspacesGet({ getAccessToken: accessTokenFor(hosts, environment), fetchMemberships, fetchWorkspace, accountUrl: hosts.account, environment }, reference);
    }),
  );

  const projects = program.command("projects").description("List the projects in a workspace");
  withOutput(projects.command("list").description("List the projects of a workspace"))
    .option("--workspace <slug>", "The workspace, by slug or uuid; needed when you have several")
    .action((flags: ProjectsListFlags & OutputFlags) =>
      run(async () => {
        const hosts = hostsForRun();
        const environment = environmentForRun();
        return projectsList({ getAccessToken: accessTokenFor(hosts, environment), fetchMemberships, fetchProjects, accountUrl: hosts.account, environment }, { workspace: flags.workspace });
      }),
    );

  withOutput(
    program.command("api <path>").description("Call any Weglot API endpoint directly, e.g. api /projects/{uuid} -X DELETE"),
  )
    .option("-X, --method <method>", "HTTP method (default GET, or POST with --data)")
    .option("-d, --data <json>", "JSON request body")
    .option("--workspace <slug>", "Fill {workspaceUuid} and use that workspace's regional host")
    .addOption(new Option("--region <region>", "Regional host for engine endpoints; defaults to the saved region").choices([...REGIONS]))
    .option("--account", "Send to the account host, overriding the routing from the spec")
    .option("--yes", "Skip the confirmation for a write (POST/PUT/PATCH/DELETE)")
    .option("--dry-run", "Preview a write without sending it")
    .action((path: string, flags: ApiFlags & OutputFlags & { dryRun?: boolean }) =>
      run(async () => {
        const { environment, region, hosts } = resolveConfig(process.env, configPath());
        return apiCommand(
          {
            getAccessToken: accessTokenFor(hosts, environment),
            fetchMemberships,
            request: rawApiRequest,
            accountUrl: hosts.account,
            oauthUrl: hosts.oauth,
            engineHosts: engineHosts(environment),
            region,
            prompt: promptFor(flags),
            canPrompt: interactive(flags),
          },
          path,
          { method: flags.method, data: flags.data, workspace: flags.workspace, region: flags.region, account: flags.account, yes: flags.yes, dryRun: flags.dryRun, json: flags.json },
        );
      }),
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
