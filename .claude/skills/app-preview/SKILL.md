---
name: app-preview
description: Use when asked to run, start, boot or preview a Sovrium app locally and look at it in a browser — the operator console (`bun run app:admin`), a demo template (`bun run app:template <slug>`), or a reset of their data (`bun run app:clean`). Covers ports per worktree, signing in, the demo data, the shared cookie jar and Playwright browser, when an edit needs a restart, and stopping only your own server. Not for E2E runs, nor for a business app, which boots from its own repository.
argument-hint: '[admin | <template-slug>] [--port <n>] [--fresh] [--no-seed]'
---

# App preview

Boot a Sovrium app from source, sign in, and drive it with the Playwright MCP. The console's
binding rule is `.claude/rules/app-preview.md`; it is path-scoped, so a session working in a
sibling worktree never receives it: Read it by path in your own worktree before the first boot.
This skill is the procedure around it and does not restate it. Symptoms already paid for, with
their fix: [`references/gotchas.md`](references/gotchas.md).

## Live context

Preview-range ports already listening (console 5005, templates from 5101):

!`lsof -nP -iTCP:5005-5199 -sTCP:LISTEN 2>/dev/null || true`

!`git worktree list 2>/dev/null || true`

A port listed above belongs to someone. Never reuse it, never kill it.

## 1. Pick the surface

| You want | Command (run from YOUR worktree) | Address | Sign in |
|---|---|---|---|
| The operator console, standalone | `bun run app:admin` | `http://localhost:5005/login` | the `AUTH_ADMIN_*` pair in `src/admin/.env.example` |
| A demo template | `bun run app:template <slug>` | the port it prints | `admin@<slug>.local` / `<slug>-dev-admin-pw` (printed) |
| The console as it really ships | any template, then `/_admin` | the template's port | the template's admin |
| The template list with ports | `bun run app:template` (no slug) | — | — |
| Wipe preview data | `bun run app:clean` (every one) or `--fresh` (one template) | — | — |

Choose the console **as it ships** (inside a template) when the question is what an operator sees:
the mount serves the embedded preset, and some entry points are pruned only there (a
"Forgot your password?" button seen on the standalone preview is not a product bug).

## 2. Before booting

1. **Work from your worktree.** Every command runs with explicit paths into it; Bash's cwd resets
   between calls. A preview booted from the primary checkout serves the primary's files, so a
   correct-looking page proves nothing about your branch.
2. **Check the port is free** (the live context above, or
   `lsof -nP -iTCP:<port> -sTCP:LISTEN`). Count LISTENERS: a bare `lsof -ti :<port>` also lists
   browser helpers connected to it.
3. **A port taken by a peer**:
   - template: `bun run app:template <slug> --port <free port>`. A `PORT=` prefix is overwritten by
     the script; `--port` is the only override.
   - console: copy `src/admin/.env.example` to a gitignored `.env.local` beside it, change `PORT`,
     and boot with that file:

     ```bash
     bun --env-file=src/admin/.env.local run src/cli/index.ts start src/admin/preview.ts --watch
     ```
4. **Running E2E in the same worktree?** An E2E teardown kills every bun process whose cwd is that
   worktree, previews included. Boot the preview with its cwd outside the worktree (absolute paths
   to `src/cli/index.ts` and the app file, the env inline), or accept the restart.

## 3. Boot

**Console** (`bun run app:admin`): it boots `src/admin/preview.ts`, never `src/admin/app.ts`
(the rule says why; booting `app.ts` yields a console nobody can sign into, whose pages render
empty while every read answers 404). Sign in at `/login` before reading any page.

**Template** (`bun run app:template <slug>`): read the banner it prints, which is the truth for
this run: port, data dir, sign-in pair, the placeholder value of each required environment
variable, and the clock when pinned. Then:

- **Demo data** loads once per data dir, after the preview admin is created; every seeded account
  signs in with the same dev password. `--no-seed` boots empty and leaves the next plain boot to
  seed; `--fresh` deletes this template's data dir first. Never `sovrium seed` beside a running
  server.
- **A pinned clock** (`--clock <iso>`, offset required) pins the server only. A harness run needs
  the same instant passed to the harness.
- **The dev panel** (bottom-left) fills the sign-in form. `SOVRIUM_DEV_MODE=off` boots without it,
  which is what a capture or a screenshot for a reader wants.
- **A data dir created under other credentials keeps them**: the admin is provisioned on first
  start only. `--fresh` when the banner's pair is refused.

## 4. Drive it

- Load the Playwright MCP tools in ONE `ToolSearch` call (`select:` the navigate, snapshot, click,
  type, take_screenshot and resize tools, plus console_messages, fill_form or wait_for when
  needed). Use `http://localhost:<port>`, never https.
- **Check the `Page URL` of every snapshot is your port.** The MCP browser is shared with other
  agents and can sit on a peer's preview.
- **One cookie jar for all of localhost**: cookies ignore the port, so signing into a second
  preview signs you out of the first. When every `/_admin` route turns 404 at once, sign in again
  before diagnosing anything. Drive one preview in the browser and probe another with `curl` and
  its own cookie file.
- **"Browser is already in use"**: another agent holds the MCP profile. Never kill its Chrome;
  drive your own headless Chromium from a script (gotchas, last section).
- Read at 375, 768 and 1280 px (`browser_resize`), and read the rendered TEXT as well as the
  layout.
- `browser_close` when done. It stops the browser, not the server.

## 5. After an edit

| You changed | Then |
|---|---|
| A template's config, or `src/admin/config/**` | Hot-reloads under `--watch`. Re-navigate and re-snapshot. |
| Anything under `src/` (an island, a renderer, an engine default) | **Restart the preview**: `--watch` does not reliably reload engine source. |
| Console config, checked through a template's `/_admin` | `bun run build:admin-preset`, then restart the template: the mount serves the embedded preset, not `src/admin/**`. |
| Console config, and you are about to judge the sidebar or a 404 | Restart first: a `--watch` reload drops the console's feature gates, so undeclared pages appear. |
| A class written in a config's `className`, `class` or `classes` | Nothing to regenerate for the preview: the compiler reads those keys from the config. |
| A new class that reaches `className` through a component variable (the console's `bodyClass`) | `bun run build:admin-preset`, THEN `bun run build:css-assets`, then restart. The compiler skips a `$variable`, and the class scan reads the generated preset, never the `.page.json` files: in the other order the page has the class and no rule, and nothing says so before `Generated Assets Drift`. A template is not scanned at all: write the class in `className` there. |
| A Tailwind class new to the engine's own source (`.ts`, `.tsx`) | `bun run build:css-assets`, then restart: the compiler does not scan source at run time. |

## 6. Stop and clean up

1. Stop **only the server you started**, by its listener PID:
   `lsof -nP -iTCP:<port> -sTCP:LISTEN`, then `kill <pid>`; confirm the port is empty. Never
   `pkill` or `killall`, never a pattern: it kills a peer worktree's preview.
2. Prefer a plain `kill` to `kill -9`: SQLite runs in WAL mode, and SIGKILL can drop the last
   writes, which then reads as "the row was never written".
3. Reset data only with the server stopped (`--fresh`, `bun run app:clean`). Deleting a data dir
   under a live server leaves it on a dead file, with a green banner and 500s on sign-in.
4. Before committing, `git status`: a booted app can leave `public/sovrium-search/` behind
   (gitignored for the console only). Delete it under a template; never commit it.
