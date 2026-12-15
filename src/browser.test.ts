import { describe, expect, it } from "vitest";
import { browserCommand } from "./browser";

describe("browserCommand", () => {
  it("uses open on macOS", () => {
    expect(browserCommand("https://x", "darwin")).toEqual({ command: "open", args: ["https://x"] });
  });

  it("uses xdg-open on Linux", () => {
    expect(browserCommand("https://x", "linux")).toEqual({ command: "xdg-open", args: ["https://x"] });
  });

  it("uses start with an empty title on Windows", () => {
    expect(browserCommand("https://x", "win32")).toEqual({ command: "cmd", args: ["/c", "start", "", "https://x"] });
  });
});
