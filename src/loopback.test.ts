import { type AddressInfo, createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { callbackRedirectUris, type Loopback, startLoopback } from "./loopback";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

const open: Loopback[] = [];
async function loopback(ports: number[]): Promise<Loopback> {
  const lb = await startLoopback(ports);
  open.push(lb);
  return lb;
}

afterEach(() => {
  for (const lb of open.splice(0)) {
    lb.close();
  }
});

describe("callbackRedirectUris", () => {
  it("builds one loopback URI per port", () => {
    expect(callbackRedirectUris([8976, 42817])).toEqual(["http://127.0.0.1:8976/callback", "http://127.0.0.1:42817/callback"]);
  });
});

describe("startLoopback", () => {
  it("resolves with the code when the state matches", async () => {
    const lb = await loopback([await freePort()]);
    const code = lb.waitForCode("state-1");

    const response = await fetch(`${lb.redirectUri}?code=the-code&state=state-1`);

    expect(response.status).toBe(200);
    expect(await code).toBe("the-code");
  });

  it("ignores a request with the wrong state and waits for the matching one", async () => {
    const lb = await loopback([await freePort()]);
    const code = lb.waitForCode("state-1");

    // A stray/stale request must not settle the sign-in in place of the real redirect.
    const stray = await fetch(`${lb.redirectUri}?code=x&state=wrong`);
    expect(stray.status).toBe(400);

    const matched = await fetch(`${lb.redirectUri}?code=the-code&state=state-1`);
    expect(matched.status).toBe(200);
    expect(await code).toBe("the-code");
  });

  it("rejects when the authorization server returns an error", async () => {
    const lb = await loopback([await freePort()]);
    const settled = lb.waitForCode("state-1").then(
      () => undefined,
      (error: unknown) => error,
    );

    await fetch(`${lb.redirectUri}?error=access_denied&error_description=nope&state=state-1`);

    expect(await settled).toMatchObject({ code: "unauthenticated", message: expect.stringContaining("nope") });
  });

  it("answers 404 on any other path", async () => {
    const lb = await loopback([await freePort()]);
    const base = new URL(lb.redirectUri);

    expect((await fetch(`${base.origin}/elsewhere`)).status).toBe(404);
  });

  it("binds the first free port when an earlier one is taken", async () => {
    const taken = await freePort();
    const free = await freePort();
    const blocker = createServer().listen(taken, "127.0.0.1");
    await new Promise((resolve) => blocker.on("listening", resolve));

    try {
      const lb = await loopback([taken, free]);
      expect(lb.redirectUri).toBe(`http://127.0.0.1:${free}/callback`);
    } finally {
      blocker.close();
    }
  });
});
