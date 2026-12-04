import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectProject } from ".";
import { detectReact } from "./react";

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
    expect(project?.setup).toContain(specifier);
  });

  it("shows every bundler for React alone", () => {
    const project = detectReact(app({ react: "19" }));

    expect(project?.name).toBe("React");
    expect(project?.setup).toContain("@weglot/translate-react/next");
    expect(project?.setup).toContain("@weglot/translate-react/vite");
  });

  it("reads React from the dev dependencies too", () => {
    const cwd = dir({ "package.json": JSON.stringify({ devDependencies: { react: "19", vite: "7" } }) });

    expect(detectReact(cwd)?.name).toBe("Vite");
  });

  it("installs the package with the project's package manager", () => {
    expect(detectReact(app({ react: "19" }))?.setup).toContain("npm install @weglot/translate-react");
    expect(detectReact(app({ react: "19" }, { "pnpm-lock.yaml": "" }))?.setup).toContain("pnpm add @weglot/translate-react");
  });

  it("skips the install once the package is a dependency", () => {
    expect(detectReact(app({ react: "19", "@weglot/translate-react": "0.3" }))?.setup).not.toContain("Install");
  });

  it("is not a React project without package.json or without React", () => {
    expect(detectReact(dir())).toBeNull();
    expect(detectReact(app({ vue: "3" }))).toBeNull();
    expect(detectReact(dir({ "package.json": "null" }))).toBeNull();
  });

  it("reports an unreadable package.json as invalid input naming the file", () => {
    expect(() => detectReact(dir({ "package.json": "{ not json" }))).toThrow(
      expect.objectContaining({ code: "invalid_input", exitCode: 1, message: expect.stringContaining("package.json") }),
    );
  });
});

describe("detectProject", () => {
  it("refuses a directory with no supported project, listing what is supported", () => {
    expect(() => detectProject(dir())).toThrow(
      expect.objectContaining({ code: "invalid_input", next: expect.stringContaining("React") }),
    );
  });
});
