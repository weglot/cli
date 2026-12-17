import { describe, expect, it, vi } from "vitest";
import { confirmWrite, type WriteAction } from "./confirm";
import type { Prompt } from "./prompt";

const ACTION: WriteAction = {
  preview: 'Would delete workspace "acme".',
  question: 'Delete workspace "acme"? This cannot be undone.',
};

function prompt(confirmResult: boolean | undefined = true): { prompt: Prompt; confirm: ReturnType<typeof vi.fn> } {
  const confirm = vi.fn().mockResolvedValue(confirmResult);
  return {
    confirm,
    prompt: { ask: vi.fn(), choose: vi.fn(), confirm } as unknown as Prompt,
  };
}

describe("confirmWrite", () => {
  it("previews and does not proceed with --dry-run, without prompting", async () => {
    const p = prompt();
    const outcome = await confirmWrite({ prompt: p.prompt, canPrompt: true }, { dryRun: true }, ACTION);

    expect(outcome.proceed).toBe(false);
    if (!outcome.proceed) {
      expect(outcome.result.message).toContain("Dry run — no change made");
      expect(outcome.result.message).toContain('Would delete workspace "acme".');
      expect(outcome.result.data).toEqual({ dryRun: true });
    }
    expect(p.confirm).not.toHaveBeenCalled();
  });

  it("lets --dry-run win over --yes", async () => {
    const p = prompt();
    const outcome = await confirmWrite({ prompt: p.prompt, canPrompt: true }, { dryRun: true, yes: true }, ACTION);

    expect(outcome.proceed).toBe(false);
    expect(p.confirm).not.toHaveBeenCalled();
  });

  it("uses a custom next hint for the dry-run result", async () => {
    const outcome = await confirmWrite({ prompt: prompt().prompt, canPrompt: true }, { dryRun: true }, { ...ACTION, next: "Run it for real with --yes." });
    expect(outcome.proceed).toBe(false);
    if (!outcome.proceed) {
      expect(outcome.result.next).toBe("Run it for real with --yes.");
    }
  });

  it("proceeds without asking when --yes is set", async () => {
    const p = prompt();
    const outcome = await confirmWrite({ prompt: p.prompt, canPrompt: true }, { yes: true }, ACTION);

    expect(outcome.proceed).toBe(true);
    expect(p.confirm).not.toHaveBeenCalled();
  });

  it("proceeds when the user confirms interactively", async () => {
    const p = prompt(true);
    const outcome = await confirmWrite({ prompt: p.prompt, canPrompt: true }, {}, ACTION);

    expect(outcome.proceed).toBe(true);
    expect(p.confirm).toHaveBeenCalledWith(ACTION.question);
  });

  it("cancels when the user declines", async () => {
    const p = prompt(false);
    await expect(confirmWrite({ prompt: p.prompt, canPrompt: true }, {}, ACTION)).rejects.toMatchObject({ code: "cancelled" });
  });

  it("refuses non-interactively without --yes, and says how to confirm", async () => {
    const p = prompt();
    const error = await confirmWrite({ prompt: p.prompt, canPrompt: false }, {}, ACTION).catch((e) => e);

    expect(error).toMatchObject({ code: "invalid_input" });
    expect(error.next).toContain("--yes");
    expect(error.next).toContain("--dry-run");
    expect(p.confirm).not.toHaveBeenCalled();
  });
});
