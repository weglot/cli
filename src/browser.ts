import { spawn } from "node:child_process";

/** The OS command and arguments that open a URL in the user's default browser. */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if ("darwin" === platform) {
    return { command: "open", args: [url] };
  }
  if ("win32" === platform) {
    // The empty "" is start's window-title argument: without it, a URL in quotes is taken as the title.
    // cmd.exe treats & | < > ^ as metacharacters, so escape them, or it splits the URL at the first `&`.
    const escaped = url.replace(/[&^|<>]/g, (char) => `^${char}`);
    return { command: "cmd", args: ["/c", "start", "", escaped] };
  }
  return { command: "xdg-open", args: [url] };
}

/**
 * Open a URL in the user's default browser. Best effort: it returns whether the opener was launched,
 * and never throws, so a missing opener leaves the caller to print the URL for the user to open by hand.
 */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): boolean {
  const { command, args } = browserCommand(url, platform);
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
