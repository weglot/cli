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
pnpm spec:pull    # refresh openapi/weglot-api-public.json from the published spec
pnpm generate     # regenerate src/api/schema.d.ts from that spec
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
  api/
    schema.d.ts     Types generated from the API 2.0 OpenAPI spec (do not edit).
    client.ts       Typed openapi-fetch client: Bearer auth, timeout, errors.
  config.ts         Resolves the environment, region and service hosts.
  oauth.ts          OAuth 2.0 protocol: PKCE, discovery, DCR, token calls.
  loopback.ts       Local HTTP server that catches the browser redirect.
  browser.ts        Opens a URL in the user's default browser, per platform.
  credentials.ts    Stores the OAuth tokens per environment, in a 0600 file.
  auth.ts           getAccessToken: loads, refreshes and saves the tokens.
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

## Environments and hosts

`config.ts` resolves everything host-related in one place: the environment, the
region, and the service hosts (`account`, `settings`, `cdn`, `oauth`). The
regional API hosts (`eu`/`us`) are never guessed — a workspace's region is
discovered from the account service — so the resolver only holds the
non-regional, per-environment hosts. Commands receive the resolved hosts through
their `deps`; they never read `process.env` for a URL.

Resolution order, strongest first:

1. environment variables: `WEGLOT_ENV`, `WEGLOT_REGION`, and the host overrides
   `WEGLOT_ACCOUNT_URL`, `WEGLOT_SETTINGS_URL`, `WEGLOT_CDN_URL`, `WEGLOT_OAUTH_URL`;
2. the saved config (`weglot config set …`, in `$XDG_CONFIG_HOME/weglot/config.json`);
3. the defaults: `prod` and `eu`.

Host resolution (`resolveHosts`) depends only on the environment, so a stray
`WEGLOT_REGION` never breaks a command that only needs hosts (`init`, `claim`,
`connect`). The region is resolved separately, where a command actually uses it.

**Staging is for Weglot developers only**, so it is not a public option: there
is no `--env` flag and the help never mentions it. Point the CLI at staging with
`WEGLOT_ENV=staging` (which flips every host to the `.dev` family), or override a
single host with one of the `WEGLOT_*_URL` variables.

## Authentication

`login` signs the user in with the OAuth 2.0 authorization code grant and PKCE
(RFC 8252, the native-app flow), the only interactive grant the server offers:

1. `oauth.ts` reads the authorization-server metadata (`discover`) and registers
   a public loopback client on each sign-in (`registerClient`, RFC 7591 dynamic
   client registration) — so the CLI needs no pre-provisioned `client_id`. A
   fresh client each time avoids a stored one going stale on the server; the
   `client_id` is saved with the tokens because refresh and revoke need it.
2. `loopback.ts` binds the first free port of a fixed set (the server pins each
   redirect URI exactly, so the ports are registered up front) and waits for the
   redirect. `browser.ts` opens the authorize URL; the user signs in.
3. The code is exchanged for tokens (`exchangeCode`), stored per environment by
   `credentials.ts` in `$XDG_CONFIG_HOME/weglot/credentials.json`, written
   owner-only (`0600`). It is kept apart from `config.json`: config stays
   non-secret, tokens never do.

`auth.ts`'s `getAccessToken` is the single entry point for a valid token: it
returns `WEGLOT_ACCESS_TOKEN` when set (for CI and agents, which cannot open a
browser), else the stored token while fresh, else a refresh (Weglot rotates the
refresh token, so the new set replaces the old). `logout` revokes this
environment's refresh token and removes its entry (other environments' sign-ins
stay). Account calls use `Authorization: Bearer`; a refused Bearer maps to
`unauthenticated` (sign in again), not the project-key message.

## API client

Calls to the Weglot **API 2.0** (the OAuth business API: workspaces, projects,
translations) go through a typed client generated from its OpenAPI spec:

- `openapi/weglot-api-public.json` is a vendored snapshot of the published spec.
  Refresh it with `pnpm spec:pull` (it downloads the spec GitBook serves for the
  developer docs), then `pnpm generate` to rewrite `src/api/schema.d.ts`. Both
  files are committed, so builds are reproducible and type changes show up in the
  diff. Never edit `schema.d.ts` by hand.
- `api/client.ts` wraps [`openapi-fetch`](https://openapi-ts.dev/openapi-fetch/):
  `createApiClient({ baseUrl, accessToken })` sets the Bearer token, asks for
  plain JSON, and applies the request timeout; `unwrap` returns the typed body or
  throws the `CliError` that `mapApiError` builds from the response. Point
  `baseUrl` at the workspace's `deployment.engineBaseUrl` (regional) or the
  account host.

The older project-key endpoints (sandbox setup, connect-hosts, `claim`) are a
separate public API that is not in this spec; they stay hand-written in `api.ts`.

## Pull requests

Keep PRs focused and reviewable: one concern per PR, with its tests. Write the
title as a short imperative (`feat: …`, `fix: …`, `chore: …`).
