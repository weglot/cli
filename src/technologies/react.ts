import { existsSync } from "node:fs";
import { join } from "node:path";
import { readIfExists } from "../env";
import { CliError } from "../output";
import type { DetectedProject } from ".";

const PACKAGE = "@weglot/translate-react";

const INSTALL_BY_LOCKFILE: [string, string][] = [
  ["pnpm-lock.yaml", "pnpm add"],
  ["yarn.lock", "yarn add"],
  ["bun.lock", "bun add"],
  ["bun.lockb", "bun add"],
];

// Same snippets as the "Getting started" of @weglot/translate-react's README.
const NEXT = `Next.js — next.config.ts:

  import type { NextConfig } from "next";
  import { withWeglot } from "@weglot/translate-react/next";

  const nextConfig: NextConfig = {};

  export default async function (): Promise<NextConfig> {
    return await withWeglot(nextConfig, { sourceRoot: "./app" });
  }

Then wrap the root layout (app/layout.tsx) with the Next.js WeglotProvider:

  import { WeglotProvider } from "@weglot/translate-react/react/next";

  <body>
    <WeglotProvider>{children}</WeglotProvider>
  </body>`;

const bundler = (label: string, name: "vite" | "webpack", config: string) => `${label} — ${config}:

  import { weglotPlugin } from "@weglot/translate-react/${name}";

  plugins: [weglotPlugin({ sourceRoot: "src" })],

Then wrap your app with WeglotProvider as early as possible:

  import { WeglotProvider } from "@weglot/translate-react/react";

  root.render(
    <WeglotProvider>
      <App />
    </WeglotProvider>,
  );`;

const FRAMEWORKS = {
  next: { name: "Next.js", defaultWebsite: "http://localhost:3000", wiring: NEXT },
  vite: { name: "Vite", defaultWebsite: "http://localhost:5173", wiring: bundler("Vite", "vite", "vite.config.ts") },
  webpack: { name: "webpack", defaultWebsite: "http://localhost:3000", wiring: bundler("Webpack", "webpack", "webpack.config.js") },
};

type PackageJson = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null;

function installCommand(cwd: string): string {
  const command = INSTALL_BY_LOCKFILE.find(([lockfile]) => existsSync(join(cwd, lockfile)))?.[1] ?? "npm install";
  return `${command} ${PACKAGE}`;
}

function readDependencies(cwd: string): Record<string, string> {
  const content = readIfExists(join(cwd, "package.json"));
  if (null === content) {
    return {};
  }

  let pkg: PackageJson;
  try {
    pkg = JSON.parse(content);
  } catch (error) {
    throw new CliError("invalid_input", `package.json is not valid JSON: ${(error as Error).message}`, "Fix package.json, then rerun.");
  }
  return { ...pkg?.devDependencies, ...pkg?.dependencies };
}

const findFramework = (dependencies: Record<string, string>) =>
  (["next", "vite", "webpack"] as const).find((name) => name in dependencies);

/**
 * A React app on Next.js, Vite or webpack. Astro renders its own pages, React only in islands, so it gets the Javascript
 * snippet even with React.
 */
export function detectReact(cwd: string): DetectedProject | null {
  const dependencies = readDependencies(cwd);

  return "react" in dependencies && findFramework(dependencies) && !("astro" in dependencies) ? reactProject(cwd, dependencies) : null;
}

/** The React package setup, with every bundler when none is found. */
export function reactProject(cwd: string, dependencies = readDependencies(cwd)): DetectedProject {
  const framework = findFramework(dependencies);
  const install = PACKAGE in dependencies ? "" : `Install the package:\n\n  ${installCommand(cwd)}\n\n`;
  const wiring = framework
    ? FRAMEWORKS[framework].wiring
    : `Depending on your bundler:\n\n${Object.values(FRAMEWORKS).map(({ wiring }) => wiring).join("\n\n")}`;

  return {
    technology: "React",
    name: framework ? FRAMEWORKS[framework].name : "React",
    defaultWebsite: framework ? FRAMEWORKS[framework].defaultWebsite : "http://localhost:3000",
    setup: () => `${install}${wiring}`,
  };
}
