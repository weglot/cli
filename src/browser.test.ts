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

  it("escapes cmd metacharacters so Windows does not truncate the URL at `&`", () => {
    const { args } = browserCommand("https://a?response_type=code&client_id=1&state=x", "win32");
    expect(args[3]).toBe("https://a?response_type=code^&client_id=1^&state=x");
  });
});
