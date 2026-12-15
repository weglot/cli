import { detectReact, reactProject } from "./react";

/** React installs a Weglot package; any other project gets the Javascript snippet. */
export const TECHNOLOGIES = ["React", "Other"] as const;
export type Technology = (typeof TECHNOLOGIES)[number];

export type DetectedProject = {
  technology: Technology;
  /** What was recognised, such as "Next.js". */
  name: string;
  defaultWebsite: string;
  /** How to install and wire Weglot, given the project's public key and the CDN host serving the script. */
  setup: (publicKey: string, cdnUrl: string) => string;
};

const OTHER: DetectedProject = {
  technology: "Other",
  name: "Other",
  defaultWebsite: "http://localhost:3000",
  setup: (publicKey, cdnUrl) => `Add the Weglot script to the <head> of every page (your root layout or HTML template):

  <script src="${cdnUrl}/weglot.min.js?init=${publicKey}"></script>`,
};

/** The technology forced with --technology, else React when sure of it, else the Javascript snippet. */
export function detectProject(cwd: string, technology?: Technology): DetectedProject {
  if ("React" === technology) {
    return reactProject(cwd);
  }

  return ("Other" === technology ? null : detectReact(cwd)) ?? OTHER;
}
