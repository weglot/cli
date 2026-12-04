import { CliError } from "../output";
import { detectReact } from "./react";

/** The sandbox only accepts a technology with a Weglot plugin or package to install. */
export type Technology = "React";

export type DetectedProject = {
  technology: Technology;
  /** What was recognised, such as "Next.js". */
  name: string;
  defaultWebsite: string;
  /** How to install and wire the Weglot package or plugin. */
  setup: string;
};

const DETECTORS: ((cwd: string) => DetectedProject | null)[] = [detectReact];

export function detectProject(cwd: string): DetectedProject {
  for (const detect of DETECTORS) {
    const project = detect(cwd);
    if (project) {
      return project;
    }
  }

  throw new CliError(
    "invalid_input",
    "No supported project found in this directory.",
    "Run this command from the root of your app. Supported: React (Next.js, Vite, webpack).",
  );
}
