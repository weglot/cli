# @weglot/cli

Set up [Weglot](https://www.weglot.com) from your terminal. Try it on your app
without a Weglot account: `init` creates a sandbox project and writes its key,
`claim` makes it yours, `connect` serves the translations on subdomains of
your website.

Works with any web project. React 19 apps with Next.js, Vite or Webpack get
[`@weglot/translate-react`](https://www.npmjs.com/package/@weglot/translate-react);
any other project, Astro included, gets the Weglot script to add to its pages.
`--technology React` or `--technology Other` overrides the detection.

Requires Node.js 22.12 or later.

## Try Weglot without an account

From the root of your app:

```bash
npx @weglot/cli init
```

`init` asks where to store your project data, which cannot be changed later,
and which languages to translate between. It then creates a sandbox project,
writes its key to `.env` as `WEGLOT_API_KEY` (and adds `.env` to `.gitignore`),
and prints how to install Weglot: the React package, or the script to add to
your pages. A sandbox project translates up to 2000 words.

To keep it and start your trial, claim it, then accept the invitation sent to
your email:

```bash
npx @weglot/cli claim --email you@example.com
```

## Serve the translations on subdomains

Once your site is online, Weglot Connect serves each language on a subdomain,
such as `fr.example.com`, without any change to your code:

```bash
npx @weglot/cli connect --domain www.example.com
```

`connect` prints one CNAME record per language to add at your DNS provider.
Run it with another domain to replace the current one: it asks first, since
the subdomains of the current domain stop working (`--yes` skips the question).
Once the records are set, check that the subdomains are live:

```bash
npx @weglot/cli connect --check
```

## Sign in to your account

Working on your own projects (not a sandbox) needs a Weglot account. Sign in
through the browser:

```bash
npx @weglot/cli login
```

`login` opens your browser to authorize the CLI (OAuth 2.0 with PKCE), then
stores the tokens locally. Check who you are signed in as, and your workspaces:

```bash
npx @weglot/cli whoami
npx @weglot/cli logout
```

Tokens are kept in `$XDG_CONFIG_HOME/weglot/credentials.json` (by default
`~/.config/weglot/credentials.json`), written owner-only, one entry per
environment. `logout` revokes this environment's refresh token and removes its
entry (other environments' sign-ins stay).

## Configuration

`weglot config` shows the saved defaults and where they live:

```bash
npx @weglot/cli config
npx @weglot/cli config set region us   # eu (default) or us
```

Settings are stored in `$XDG_CONFIG_HOME/weglot/config.json` (by default
`~/.config/weglot/config.json`). The project key stays in your project's `.env`,
never here.

## For AI agents

Run the commands non-interactively and read the JSON they print:

```bash
npx @weglot/cli init --deployment <id> --source <code> --target <code> --json
npx @weglot/cli claim --email <email> --json
npx @weglot/cli connect --domain <domain> --json
npx @weglot/cli connect --check --json
npx @weglot/cli whoami --json
npx @weglot/cli config --json
```

- **Always ask the user** where to store their data (`--deployment`, it cannot
  be changed later) and for their email (`--email`). Never guess the email: the
  first invitation locks the project. Ask for the domain too (`--domain`): the
  translations are served on its subdomains. Replacing a domain already set up
  needs `--yes`: ask the user first.
- Deployments: `eu` (Europe) or `us` (United States).
- The languages may be inferred from the project (the layout's `lang`, the
  texts), if you tell the user what you picked.
- Every result has a `next` field saying what to do. A missing option is an
  error naming it.
- Exit codes: `0` done, `1` invalid input (fix the option named in the error),
  `2` too many sandbox projects created (create a Weglot account instead), `3`
  Weglot unreachable (retry later).
- `--yes`, `--json` and the `CI` and `CLAUDECODE` environment variables disable
  every prompt.
- `login` opens a browser, so it cannot run non-interactively. For your own
  projects in CI or an agent, set `WEGLOT_ACCESS_TOKEN` to an access token; the
  commands use it instead of a stored sign-in.

## Options

```
weglot init
  --deployment <id>   Where the project data is stored (cannot be changed later)
  --source <code>     Language of your app, e.g. en
  --target <code>     Language to translate into, e.g. fr
  --website <url>     Your site; defaults to the local dev server
  --technology <name> React (the Weglot React package) or Other (the script);
                      detected by default

weglot claim
  --email <email>     Your email

weglot connect
  --domain <domain>   The domain your website is served on, e.g. www.example.com
  --check             Check whether the translated subdomains are live

weglot login          Sign in to your Weglot account in the browser
weglot logout         Sign out and revoke the stored tokens
weglot whoami         Show the account you are signed in as, and its workspaces

weglot workspaces list            List the workspaces you can access
weglot workspaces get <workspace> Show one workspace, by slug or uuid
weglot projects list
  --workspace <slug>  The workspace, by slug or uuid; needed when you have several

All: --yes (never prompt, confirm any replacement), --json (print one JSON object, never prompt)
```

## Development

```bash
pnpm install
pnpm test
pnpm build
```

`WEGLOT_ACCOUNT_URL`, `WEGLOT_SETTINGS_URL`, `WEGLOT_CDN_URL` and
`WEGLOT_OAUTH_URL` point the CLI at another Weglot environment.

A project no detector in `src/technologies/` recognises gets the Javascript
snippet. A detector is worth adding for a technology with its own Weglot plugin
or package, once the sandbox accepts it.
