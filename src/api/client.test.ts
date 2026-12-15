import { afterEach, describe, expect, it, vi } from "vitest";
import { CliError } from "../output";
import { createApiClient, mapApiError, unwrap } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mapApiError", () => {
  it("maps a refused Bearer (401) to unauthenticated, not a project-key error", () => {
    const error = mapApiError(401, {});
    expect(error).toBeInstanceOf(CliError);
    expect(error.code).toBe("unauthenticated");
    expect(error.next).toContain("weglot login");
  });

  it("maps 403 to a permission error, not unauthenticated (signing in again will not help)", () => {
    const error = mapApiError(403, { detail: "Access denied." });
    expect(error.code).toBe("forbidden");
    expect(error.message).toBe("Access denied.");
    expect(error.next).not.toContain("weglot login");
  });

  it("formats 422 validation violations", () => {
    const error = mapApiError(422, { violations: [{ propertyPath: "website", message: "not a valid url" }] });
    expect(error.code).toBe("invalid_input");
    expect(error.message).toBe("website: not a valid url");
  });

  it("maps 409 to conflict, 429 to rate_limited and 5xx to server_error", () => {
    expect(mapApiError(409, {}).code).toBe("conflict");
    expect(mapApiError(429, {}).code).toBe("rate_limited");
    expect(mapApiError(503, {}).code).toBe("server_error");
  });

  it("prefers the server-provided message (detail / hydra:description)", () => {
    expect(mapApiError(409, { detail: "already exists" }).message).toBe("already exists");
    expect(mapApiError(500, { "hydra:description": "boom" }).message).toBe("boom");
  });
});

describe("unwrap", () => {
  it("returns the body on a successful response", async () => {
    const result = { data: { ok: true }, response: new Response(null, { status: 200 }) };
    expect(await unwrap(result)).toEqual({ ok: true });
  });

  it("throws the mapped error on a failed response", async () => {
    const result = { error: { detail: "nope" }, response: new Response(null, { status: 401 }) };
    await expect(unwrap(result)).rejects.toMatchObject({ code: "unauthenticated" });
  });
});

describe("createApiClient", () => {
  it("sends the access token and turns a network failure into a server_error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    vi.stubGlobal("fetch", fetchMock);
    const client = createApiClient({ baseUrl: "https://eu.api.weglot.com", accessToken: "at" });

    await expect(client.GET("/users/me/memberships")).rejects.toMatchObject({ code: "server_error" });
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(request.headers.get("Authorization")).toBe("Bearer at");
    expect(request.headers.get("Accept")).toBe("application/json");
  });
});
