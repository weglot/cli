import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectProject } from ".";
import { detectReact, reactProject } from "./react";

const CDN = "https://cdn.weglot.com";

function dir(files: Record<string, string> = {}): string {
  const cwd = mkdtempSync(join(tmpdir(), "weglot-react-"));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(cwd, name), content);
  }
  return cwd;
}

function app(dependencies: Record<string, string>, files: Record<string, string> = {}): string {
  return dir({ "package.json": JSON.stringify({ dependencies }), ...files });
}

describe("detectReact", () => {
  it.each([
    ["Next.js", { react: "19", next: "16", webpack: "5" }, "http://localhost:3000", "@weglot/translate-react/next"],
    ["Vite", { react: "19", vite: "7" }, "http://localhost:5173", "@weglot/translate-react/vite"],
    ["webpack", { react: "19", webpack: "5" }, "http://localhost:3000", "@weglot/translate-react/webpack"],
  ])("detects %s", (name, dependencies, defaultWebsite, specifier) => {
    const project = detectReact(app(dependencies));

    expect(project).toMatchObject({ technology: "React", name, defaultWebsite });
    expect(project?.setup("pk_1", CDN)).toContain(specifier);
  });

  it("shows every bundler for React forced without a bundler", () => {
    const project = reactProject(app({ react: "19" }));

    expect(project?.name).toBe("React");
    expect(project?.setup("pk_1", CDN)).toContain("@weglot/translate-react/next");
    expect(project?.setup("pk_1", CDN)).toContain("@weglot/translate-react/vite");
  });

  it("reads React from the dev dependencies too", () => {
    const cwd = dir({ "package.json": JSON.stringify({ devDependencies: { react: "19", vite: "7" } }) });

    expect(detectReact(cwd)?.name).toBe("Vite");
  });

  it("installs the package with the project's package manager", () => {
    expect(detectReact(app({ react: "19", vite: "7" }))?.setup("pk_1", CDN)).toContain("npm install @weglot/translate-react");
    expect(detectReact(app({ react: "19", vite: "7" }, { "pnpm-lock.yaml": "" }))?.setup("pk_1", CDN)).toContain("pnpm add @weglot/translate-react");
  });

  it("skips the install once the package is a dependency", () => {
    expect(detectReact(app({ react: "19", vite: "7", "@weglot/translate-react": "0.3" }))?.setup("pk_1", CDN)).not.toContain("Install");
  });

  it("is not a React project without React, without a bundler, or on Astro", () => {
    expect(detectReact(dir())).toBeNull();
    expect(detectReact(app({ vue: "3", vite: "7" }))).toBeNull();
    expect(detectReact(app({ react: "19" }))).toBeNull();
    expect(detectReact(app({ astro: "5", "@astrojs/react": "4", react: "19", vite: "7" }))).toBeNull();
    expect(detectReact(dir({ "package.json": "null" }))).toBeNull();
  });

  it("reports an unreadable package.json as invalid input naming the file", () => {
    expect(() => detectReact(dir({ "package.json": "{ not json" }))).toThrow(
      expect.objectContaining({ code: "invalid_input", exitCode: 1, message: expect.stringContaining("package.json") }),
    );
  });
});

describe("detectProject", () => {
  it("falls back to the Javascript snippet with the public key for any other project", () => {
    for (const cwd of [dir(), app({ astro: "5" })]) {
      const project = detectProject(cwd);

      expect(project.technology).toBe("Other");
      expect(project.setup("pk_1", "https://cdn.weglot.com")).toContain(
        "<script src=\"https://cdn.weglot.com/weglot.min.js?init=pk_1\"></script>",
      );
    }
  });

  it("follows the forced technology", () => {
    expect(detectProject(app({ react: "19", vite: "7" }), "Other").technology).toBe("Other");
    expect(detectProject(dir(), "React").technology).toBe("React");
  });
});
