import { describe, expect, it } from "vitest";
import { serviceFor } from "./routes";

describe("serviceFor", () => {
  it("routes account endpoints to the account service", () => {
    expect(serviceFor("/users/me/memberships")).toBe("account");
    expect(serviceFor("/public/deployments")).toBe("account");
  });

  it("routes OAuth endpoints to the oauth service", () => {
    expect(serviceFor("/oauth/token")).toBe("oauth");
  });

  it("defaults every other path to the engine service", () => {
    expect(serviceFor("/projects/p-1")).toBe("engine");
    expect(serviceFor("/connect-hosts/abc")).toBe("engine");
    expect(serviceFor("/workspaces/{workspaceUuid}/projects")).toBe("engine");
  });

  it("ignores the query string and anchors the match", () => {
    expect(serviceFor("/users/me/memberships?x=1")).toBe("account");
    expect(serviceFor("/users/me/membershipsX")).toBe("engine");
  });
});
