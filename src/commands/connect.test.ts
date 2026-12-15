import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectHost } from "../api";
import { type ConnectDeps, connect } from "./connect";
import { NO_PROMPT, type Prompt } from "../prompt";

const API = "https://eu.api.weglot.com";
const DESTINATIONS = [
  { languagePair: "/language-pairs/pair-fr", host: "fr.acme.com" },
  { languagePair: "/language-pairs/pair-de", host: "de.acme.com" },
];

function host(overrides: Partial<ConnectHost> = {}): ConnectHost {
  return {
    uuid: "host-1",
    host: "www.acme.com",
    websiteEnvironment: "PRODUCTION",
    siteId: null,
    status: "SETUP_NOT_FINISHED",
    connectHostDestinations: [],
    ...overrides,
  };
}

const FINALIZED = host({ uuid: "host-old", host: "www.old.com", siteId: "site-1" });

function deps({ hosts = [], prompt = {}, key = true }: { hosts?: ConnectHost[]; prompt?: Partial<Prompt>; key?: boolean } = {}): ConnectDeps {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-connect-"));
  if (key) {
    writeFileSync(join(cwd, ".env"), "WEGLOT_API_KEY=sk_1\n");
  }
  return {
    cwd,
    settingsUrl: "https://api.weglot.com/project-settings",
    prompt: { ...NO_PROMPT, ...prompt },
    fetchProjectSettings: vi.fn().mockResolvedValue({
      api_base_url: API,
      languages: [
        { uuid: "pair-fr", language_to: "fr" },
        { uuid: "pair-de", language_to: "de" },
      ],
    }),
    fetchConnectHosts: vi.fn().mockResolvedValue(hosts),
    createConnectHost: vi.fn().mockResolvedValue({ uuid: "host-1" }),
    updateConnectHost: vi.fn().mockResolvedValue(undefined),
    finalizeConnectHost: vi.fn().mockResolvedValue({ cname: "abc123.weglot-connect.net" }),
    deleteConnectHost: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  vi.stubEnv("WEGLOT_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("connect", () => {
  it("serves one subdomain per language and lists the CNAME records to add", async () => {
    const d = deps();

    const result = await connect({ domain: "https://www.Acme.com/pricing" }, d);

    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "www.acme.com");
    expect(d.updateConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1", "www.acme.com", DESTINATIONS);
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
    expect(result.data?.records).toEqual([
      { type: "CNAME", name: "fr.acme.com", value: "abc123.weglot-connect.net" },
      { type: "CNAME", name: "de.acme.com", value: "abc123.weglot-connect.net" },
    ]);
    expect(result.next).toContain("connect --check");
  });

  it("reuses the production host while it is not finalized", async () => {
    const d = deps({
      hosts: [host({ uuid: "host-test", websiteEnvironment: "TEST" }), host({ uuid: "host-prod", host: "www.old.com" })],
    });

    await connect({ domain: "www.acme.com" }, d);

    expect(d.createConnectHost).not.toHaveBeenCalled();
    expect(d.updateConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-prod", "www.acme.com", DESTINATIONS);
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-prod");
  });

  it("refuses to set up again a finalized domain", async () => {
    const d = deps({ hosts: [FINALIZED] });

    await expect(connect({ domain: "www.old.com" }, d)).rejects.toMatchObject({ next: expect.stringContaining("connect --check") });
    expect(d.updateConnectHost).not.toHaveBeenCalled();
    expect(d.deleteConnectHost).not.toHaveBeenCalled();
  });

  it.each([
    ["--yes", { yes: true }, {}],
    ["the user's confirmation", {}, { choose: vi.fn().mockResolvedValue("replace") }],
  ])("replaces a finalized domain with %s", async (_, flags, prompt) => {
    const d = deps({ hosts: [FINALIZED], prompt });

    await connect({ domain: "www.acme.com", ...flags }, d);

    expect(d.deleteConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-old");
    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "www.acme.com");
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
  });

  it.each([
    ["cannot prompt", {}, { next: expect.stringContaining("--yes") }],
    ["the user declines", { choose: vi.fn().mockResolvedValue("keep") }, { code: "cancelled" }],
  ])("keeps a finalized domain when it %s", async (_, prompt, error) => {
    const d = deps({ hosts: [FINALIZED], prompt });

    await expect(connect({ domain: "www.acme.com" }, d)).rejects.toMatchObject(error);
    expect(d.deleteConnectHost).not.toHaveBeenCalled();
  });

  it("tells the agent to ask the user for the domain, never to guess it", async () => {
    await expect(connect({}, deps())).rejects.toMatchObject({ next: expect.stringMatching(/ask the user[\s\S]*--domain/i) });
  });

  it("prompts for the domain in an interactive terminal", async () => {
    const d = deps({ prompt: { ask: vi.fn().mockResolvedValue("acme.com") } });

    await connect({}, d);

    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "acme.com");
  });

  it("points to init without a key", async () => {
    await expect(connect({ domain: "acme.com" }, deps({ key: false }))).rejects.toMatchObject({ next: expect.stringContaining("init") });
  });

  describe("--check", () => {
    it("reports the subdomains still waiting for their DNS record or certificate", async () => {
      const d = deps({
        hosts: [
          host({
            connectHostDestinations: [
              { host: "fr.acme.com", dnsSet: true, certificateState: "ISSUED" },
              { host: "de.acme.com", dnsSet: false, certificateState: null },
            ],
          }),
        ],
      });

      const result = await connect({ check: true }, d);

      expect(result.data).toMatchObject({ host: "www.acme.com", connected: false, pending: ["de.acme.com"] });
      expect(result.next).toContain("connect --check");
    });

    it("confirms the translated subdomains are live", async () => {
      const d = deps({
        hosts: [host({ status: "CONNECTED", connectHostDestinations: [{ host: "fr.acme.com", dnsSet: true, certificateState: "ISSUED" }] })],
      });

      const result = await connect({ check: true }, d);

      expect(result.data).toMatchObject({ connected: true, pending: [] });
    });

    it("points to connect --domain when the project has no host", async () => {
      await expect(connect({ check: true }, deps())).rejects.toMatchObject({ next: expect.stringContaining("--domain") });
    });
  });
});
