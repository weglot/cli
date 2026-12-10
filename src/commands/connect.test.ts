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

function project(env?: string): string {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-connect-"));
  if (env !== undefined) {
    writeFileSync(join(cwd, ".env"), env);
  }
  return cwd;
}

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

function deps(cwd: string, prompt: Prompt = NO_PROMPT): ConnectDeps {
  return {
    cwd,
    prompt,
    fetchProjectSettings: vi.fn().mockResolvedValue({
      api_base_url: API,
      languages: [
        { uuid: "pair-fr", language_to: "fr" },
        { uuid: "pair-de", language_to: "de" },
      ],
    }),
    fetchConnectHosts: vi.fn().mockResolvedValue([]),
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
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));

    const result = await connect({ domain: "https://www.Acme.com/pricing" }, d);

    expect(d.fetchConnectHosts).toHaveBeenCalledWith(API, "sk_1");
    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "www.acme.com");
    expect(d.updateConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1", "www.acme.com", DESTINATIONS);
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
    expect(result.data?.records).toEqual([
      { type: "CNAME", name: "fr.acme.com", value: "abc123.weglot-connect.net" },
      { type: "CNAME", name: "de.acme.com", value: "abc123.weglot-connect.net" },
    ]);
    expect(result.message).toContain("fr.acme.com");
    expect(result.next).toContain("connect --check");
  });

  it("changes the domain of a production host not finalized yet", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([
      host({ uuid: "host-test", websiteEnvironment: "TEST" }),
      host({ uuid: "host-prod", host: "www.old.com" }),
    ]);

    await connect({ domain: "www.acme.com" }, d);

    expect(d.createConnectHost).not.toHaveBeenCalled();
    expect(d.updateConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-prod", "www.acme.com", DESTINATIONS);
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-prod");
  });

  it("refuses to set up again a domain already finalized", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host({ siteId: "site-1" })]);

    await expect(connect({ domain: "www.acme.com" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringContaining("connect --check"),
    });
    expect(d.updateConnectHost).not.toHaveBeenCalled();
    expect(d.deleteConnectHost).not.toHaveBeenCalled();
  });

  it("replaces a finalized domain with --yes: deletes its host, then sets the new one up", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host({ uuid: "host-old", host: "www.old.com", siteId: "site-1" })]);

    await connect({ domain: "www.acme.com", yes: true }, d);

    expect(d.deleteConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-old");
    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "www.acme.com");
    expect(d.updateConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1", "www.acme.com", DESTINATIONS);
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
  });

  it("asks for --yes before replacing a finalized domain when it cannot prompt", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host({ host: "www.old.com", siteId: "site-1" })]);

    await expect(connect({ domain: "www.acme.com" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringContaining("--yes"),
    });
    expect(d.deleteConnectHost).not.toHaveBeenCalled();
  });

  it("replaces a finalized domain once the user confirms", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"), { ...NO_PROMPT, choose: vi.fn().mockResolvedValue("replace") });
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host({ host: "www.old.com", siteId: "site-1" })]);

    await connect({ domain: "www.acme.com" }, d);

    expect(d.deleteConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
    expect(d.finalizeConnectHost).toHaveBeenCalled();
  });

  it("keeps the finalized domain when the user declines", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"), { ...NO_PROMPT, choose: vi.fn().mockResolvedValue("keep") });
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host({ host: "www.old.com", siteId: "site-1" })]);

    await expect(connect({ domain: "www.acme.com" }, d)).rejects.toMatchObject({ code: "cancelled" });
    expect(d.deleteConnectHost).not.toHaveBeenCalled();
  });

  it("finishes, on a rerun, a setup that failed before finalizing", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
    vi.mocked(d.fetchConnectHosts).mockResolvedValue([host()]);

    await connect({ domain: "www.acme.com" }, d);

    expect(d.createConnectHost).not.toHaveBeenCalled();
    expect(d.finalizeConnectHost).toHaveBeenCalledWith(API, "sk_1", "host-1");
  });

  it("tells the agent to ask the user for the domain, never to guess it", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"));

    await expect(connect({}, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringMatching(/ask the user[\s\S]*--domain/i),
    });
    expect(d.createConnectHost).not.toHaveBeenCalled();
  });

  it("prompts for the domain in an interactive terminal", async () => {
    const d = deps(project("WEGLOT_API_KEY=sk_1\n"), { ...NO_PROMPT, ask: vi.fn().mockResolvedValue("acme.com") });

    await connect({}, d);

    expect(d.createConnectHost).toHaveBeenCalledWith(API, "sk_1", "acme.com");
  });

  it("points to init without a key", async () => {
    const d = deps(project());

    await expect(connect({ domain: "acme.com" }, d)).rejects.toMatchObject({
      code: "invalid_input",
      next: expect.stringContaining("init"),
    });
  });

  describe("--check", () => {
    it("reports the subdomains still waiting for their DNS record or certificate", async () => {
      const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
      vi.mocked(d.fetchConnectHosts).mockResolvedValue([
        host({
          connectHostDestinations: [
            { host: "fr.acme.com", dnsSet: true, certificateState: "ISSUED" },
            { host: "de.acme.com", dnsSet: false, certificateState: null },
          ],
        }),
      ]);

      const result = await connect({ check: true }, d);

      expect(d.fetchConnectHosts).toHaveBeenCalledWith(API, "sk_1");
      expect(result.data).toMatchObject({ host: "www.acme.com", connected: false, pending: ["de.acme.com"] });
      expect(result.next).toContain("connect --check");
    });

    it("confirms the translated subdomains are live", async () => {
      const d = deps(project("WEGLOT_API_KEY=sk_1\n"));
      vi.mocked(d.fetchConnectHosts).mockResolvedValue([
        host({ status: "CONNECTED", connectHostDestinations: [{ host: "fr.acme.com", dnsSet: true, certificateState: "ISSUED" }] }),
      ]);

      const result = await connect({ check: true }, d);

      expect(result.data).toMatchObject({ connected: true, pending: [] });
      expect(result.message).toContain("fr.acme.com");
    });

    it("points to connect --domain when the project has no host", async () => {
      const d = deps(project("WEGLOT_API_KEY=sk_1\n"));

      await expect(connect({ check: true }, d)).rejects.toMatchObject({
        code: "invalid_input",
        next: expect.stringContaining("--domain"),
      });
    });
  });
});
