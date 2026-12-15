import type {
  ConnectHost,
  createConnectHost,
  deleteConnectHost,
  fetchConnectHosts,
  fetchProjectSettings,
  finalizeConnectHost,
  updateConnectHost,
} from "../api";
import { requireApiKey } from "../env";
import { CliError, type CommandResult } from "../output";
import type { Prompt } from "../prompt";

export type ConnectFlags = { domain?: string; check?: boolean; yes?: boolean };

export type ConnectDeps = {
  fetchProjectSettings: typeof fetchProjectSettings;
  fetchConnectHosts: typeof fetchConnectHosts;
  createConnectHost: typeof createConnectHost;
  updateConnectHost: typeof updateConnectHost;
  finalizeConnectHost: typeof finalizeConnectHost;
  deleteConnectHost: typeof deleteConnectHost;
  /** Project settings host for the current environment: reveals the project's regional API host. */
  settingsUrl: string;
  prompt: Prompt;
  cwd: string;
};

const CHECK = "npx @weglot/cli connect --check";
const SEE_LIVE = `See whether its subdomains are live with: ${CHECK}`;
const LIVE_STATES = ["ISSUED", "IMPORTED"];

function toHost(domain: string): string {
  const trimmed = domain.trim().toLowerCase();
  return new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`).hostname;
}

function currentHost(hosts: ConnectHost[]): ConnectHost | undefined {
  return hosts.find(({ websiteEnvironment }) => "PRODUCTION" === websiteEnvironment) ?? hosts[0];
}

function check(host: ConnectHost | undefined): CommandResult {
  if (!host) {
    throw new CliError(
      "invalid_input",
      "Connect is not set up on this project.",
      "Run `npx @weglot/cli connect --domain <domain>` first.",
    );
  }

  const subdomains = host.connectHostDestinations.map((destination) => destination.host);
  const pending = host.connectHostDestinations
    .filter(({ dnsSet, certificateState }) => !dnsSet || !certificateState || !LIVE_STATES.includes(certificateState))
    .map((destination) => destination.host);
  const connected = "CONNECTED" === host.status;
  const data = { host: host.host, connected, pending };

  return connected
    ? { message: `Your translated site is live on ${subdomains.join(", ")}.`, next: "Open a translated subdomain to see it.", data }
    : {
        message: `Not live yet. Waiting for the DNS record or the certificate of ${pending.join(", ")}.`,
        next: `DNS changes can take a while to propagate: check that the CNAME records are set, then rerun: ${CHECK}`,
        data,
      };
}

async function confirmReplace(current: string, host: string, prompt: Prompt): Promise<void> {
  const consequence = `The translated subdomains of ${current} stop working.`;
  const answer = await prompt.choose(`Replace ${current} with ${host}? ${consequence}`, [
    { value: "replace", label: `Replace with ${host}` },
    { value: "keep", label: `Keep ${current}` },
  ]);
  if (undefined === answer) {
    throw new CliError(
      "invalid_input",
      `Connect is already set up on ${current}.`,
      `Replacing it with ${host}: ${consequence} Ask the user, then rerun with --yes.`,
    );
  }
  if ("keep" === answer) {
    throw new CliError("cancelled", `Kept ${current}.`, SEE_LIVE);
  }
}

export async function connect(flags: ConnectFlags, deps: ConnectDeps): Promise<CommandResult> {
  const apiKey = requireApiKey(deps.cwd);

  if (flags.check) {
    const { api_base_url } = await deps.fetchProjectSettings(deps.settingsUrl, apiKey);
    return check(currentHost(await deps.fetchConnectHosts(api_base_url, apiKey)));
  }

  const domain = flags.domain ?? (await deps.prompt.ask("Domain of your website?", "www.example.com"));
  if (!domain) {
    throw new CliError(
      "invalid_input",
      "Missing --domain.",
      "Ask the user for the domain their website is served on, then pass it with --domain. Never guess it: Weglot serves the translations on its subdomains.",
    );
  }

  const host = toHost(domain);
  const { api_base_url: apiBaseUrl, languages } = await deps.fetchProjectSettings(deps.settingsUrl, apiKey);
  const rootDomain = host.replace(/^www\./, "");
  const destinations = languages.map(({ uuid, language_to }) => ({
    languagePair: `/language-pairs/${uuid}`,
    host: `${language_to}.${rootDomain}`,
  }));

  // A finalized host cannot change: a new domain replaces it, as the dashboard does.
  const existing = currentHost(await deps.fetchConnectHosts(apiBaseUrl, apiKey));
  if (existing?.siteId) {
    if (existing.host === host) {
      throw new CliError("invalid_input", `Connect is already set up on ${host}.`, SEE_LIVE);
    }
    if (!flags.yes) {
      await confirmReplace(existing.host, host, deps.prompt);
    }
    await deps.deleteConnectHost(apiBaseUrl, apiKey, existing.uuid);
  }

  const reusable = existing?.siteId ? undefined : existing;
  const uuid = reusable?.uuid ?? (await deps.createConnectHost(apiBaseUrl, apiKey, host)).uuid;
  await deps.updateConnectHost(apiBaseUrl, apiKey, uuid, host, destinations);
  const { cname } = await deps.finalizeConnectHost(apiBaseUrl, apiKey, uuid);

  if (!cname) {
    throw new CliError("server_error", "Weglot set Connect up but returned no DNS target.", `Retry in a few minutes with: ${CHECK}`);
  }

  const records = destinations.map((destination) => ({ type: "CNAME", name: destination.host, value: cname }));

  return {
    message: `Connect is set up on ${host}. Add these DNS records at the DNS provider of ${rootDomain}:\n\n${records
      .map(({ type, name, value }) => `${type}  ${name}  ->  ${value}`)
      .join("\n")}`,
    next: `Add the records above (ask the user to, if you cannot reach their DNS provider), then run: ${CHECK}`,
    data: { host, records },
  };
}
