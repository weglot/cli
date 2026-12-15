# Contributing

Thanks for working on `@weglot/cli`. This file covers the setup, the layout,
and the conventions the code already follows, so a change reads like the rest.

## Setup

The repo pins its package manager with the `packageManager` field, so
[Corepack](https://nodejs.org/api/corepack.html) runs the right pnpm:

```bash
corepack enable        # once, makes `pnpm` use the pinned version
pnpm install
```

Node 22.12 or later (`.nvmrc` pins the major the CI checks against).

## Scripts

```bash
pnpm test         # vitest, once
pnpm test:watch   # vitest, watch mode
pnpm typecheck    # tsc --noEmit
pnpm build        # typecheck, then bundle to build/ with tsdown
```

CI runs `typecheck`, `test` and the bundle on every push and pull request.
Keep all three green.

## Layout

```
src/
  index.ts          Entry point: parses argv, sets process.exitCode.
  main.ts           Wires commander: one command() per subcommand, flags, deps.
  commands/         One file per command: pure logic, dependencies injected.
  api.ts            HTTP client: one function per endpoint, maps errors.
  output.ts         CliError, exit codes, and render() for text and --json.
  prompt.ts         The Prompt interface; disabled for agents and CI.
  env.ts            Reads and writes WEGLOT_API_KEY in .env, with a git guard.
  technologies/     Project detection and the setup each one prints.
```

## Conventions

- **Dependencies are injected.** A command takes its API calls, its `Prompt`
  and `cwd` as a `deps` argument (see `InitDeps`). `main.ts` passes the real
  ones; tests pass fakes. Commands do no I/O of their own.
- **Everything is tested.** Each module has a `*.test.ts` beside it. A new
  command, endpoint or detector comes with its tests in the same PR.
- **Output is structured.** A command returns a `CommandResult`
  (`message`, `next`, optional `data`); `render()` prints it as text or, with
  `--json`, as one `{ ok, ...data, message, next }` object. Never
  `console.log` from a command.
- **Errors are typed.** Throw a `CliError` with a `code` (which fixes the exit
  code) and a `next` line saying what to do about it. `api.ts` turns HTTP
  statuses into these; don't let a raw `fetch` error reach the user.
- **Agents and CI never get prompted.** `canPrompt` returns false under
  `--yes`, `--json`, `CI` or `CLAUDECODE`. A missing required value is then an
  error that names the flag to pass, not a hanging prompt.
- **A missing option is an error, not a guess.** When a value matters and
  can't be asked for, fail with the flag's name and how to find the value.
- **Comments say why, not what.** Short, and only where the reason isn't
  obvious from the code.

## Pointing at another environment

`WEGLOT_ACCOUNT_URL`, `WEGLOT_SETTINGS_URL` and `WEGLOT_CDN_URL` override the
default hosts, for local or staging work.

## Pull requests

Keep PRs focused and reviewable: one concern per PR, with its tests. Write the
title as a short imperative (`feat: …`, `fix: …`, `chore: …`).
