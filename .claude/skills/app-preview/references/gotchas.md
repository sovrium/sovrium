# App preview — gotchas

Each row: the symptom, then what to do. They were collected from past console and template rounds;
none binds anything on its own, and a row that stops being true is deleted, not kept for history.
Each row records what was true when it was met: re-check it against the current tree before acting
on it.

## Sign-in and sessions

| Symptom | Do |
|---|---|
| Console pages render, every list is empty, every `/api/admin/*` read is 404 | You booted `src/admin/app.ts`, which mounts no sign-in. Boot `bun run app:admin` (it runs `preview.ts`) and sign in. |
| Every `/_admin` route answers 404 at once, after another preview was signed into | One cookie jar for all of localhost. Sign in again before diagnosing. A single 404 is a finding; all of them is the cookie. |
| A probe script gets 401 everywhere though the cookie is right | Bun's `fetch` strips the `Cookie` header. Use `curl --cookie`, and add `-H "Origin: http://localhost:<port>"` on a write (CSRF). |
| `design:review --cookie` scans the sign-in prompt | The session is bound to the user agent that created it. Mint the cookie in Chromium (sign in through `browser_evaluate`), not with curl. |
| The banner's admin pair is refused | The data dir was created under other credentials; the admin is created on first start only. `--fresh` (template) or stop and `bun run app:clean`. |
| Sign-in answers 500 for a few seconds after a fresh boot | The auth tables migrate lazily. Wait, then retry. The tables are `auth_user` and `auth_session`, never `user`. |
| A seeded user cannot sign in by hand-run `sovrium seed` | `seed/users.yaml` carries no passwords: the seed needs `SOVRIUM_SEED_PASSWORD`. `bun run app:template` sets it for you. |
| The console shows French, or not | The language cookie is `sovrium_language` (`fr`), not `lang`. |

## Processes and ports

| Symptom | Do |
|---|---|
| Two PIDs on your preview port | Count listeners only: `lsof -nP -iTCP:<port> -sTCP:LISTEN`. A Chrome helper connected to the port is not a second server. |
| A probe port answers someone else's app (sign-in 500, every table 401) | A stale server holds it. Check the listener before booting and pick another port. |
| The preview died while specs ran in the same worktree | E2E teardown kills bun processes whose cwd is the worktree. Boot the preview with its cwd outside it. |
| A `PORT=` prefix on `app:template` is ignored | The script pins `PORT` itself. Use `--port <n>`. |
| Green boot banner, then 500 `SQLITE_IOERR_VNODE` on every auth call | The data dir was deleted under a running process. Stop every listener on the port, confirm it is empty, then reset and boot. |
| A row you just wrote is missing after a restart | `kill -9` dropped the WAL. Re-run the action and read without restarting before calling it a defect. Read the database read-only with `bun:sqlite` to decide. |

## Reload and render

| Symptom | Do |
|---|---|
| A console config edit does not show at a template's `/_admin` | The mount serves the embedded preset. `bun run build:admin-preset`, then restart. |
| Pages the console should hide appear in the sidebar after an edit | A `--watch` reload dropped the feature gates. Restart before judging. |
| An island or renderer edit does not show | `--watch` does not reliably reload `src/`. Restart. |
| A new utility class has no effect | It is new to engine source, or it reaches `className` through a component variable. Step 5 of the skill ("After an edit") gives the command for each. |
| Hundreds of `/__sovrium_dev/reload` errors in the browser console | The dev reload stream; noise. Filter it out before reading the console. |
| A scripted `page.goto` times out on a console page | `networkidle` never settles (the reload stream stays open). Use `domcontentloaded` plus an explicit wait for a selector. |
| `design:review` through a sign-in proxy reports 0 findings | The proxy forwarded `/__sovrium_dev/*`, a stream that never closes, so the page was never read. Answer it with 204 in the proxy. |

## Chat states without a model

The E2E mock AI server answers the chat with the replies you choose:

1. Start it on a free port: `AI_TEST_PORT=<port> bun run specs/containers/ai-server/server.ts`.
2. Boot the app with `AI_PROVIDER=openai`, `AI_BASE_URL=http://127.0.0.1:<port>/v1` and
   `AI_API_KEY=<id>`. The key is the id the replies are stored under.
3. Seed each reply: `POST /test/responses` with the header `X-Test-Id: <id>` and a body such as
   `{ "pattern": "refund", "response": "…" }`. The header of `server.ts` lists the other routes.

- **The wrong seeded reply comes back**: the pattern is looked for in the whole request, system
  prompt and earlier turns included. Pick words only your question holds, and start a new
  conversation per scenario.
- **A refusal or a rare event**: answer `**/api/ai/chat/stream` from Playwright's `page.route`,
  with an error status or hand-written stream events.

## The shared browser

The Playwright MCP browser is one Chrome profile for every agent on the machine.

- **"Browser is already in use"**: another agent holds it. Never kill its Chrome (its
  `SingletonLock` points at a live PID).
- **Fallback**: drive your own headless Chromium from a script in your scratchpad, run with
  `node` (Playwright expects Node). The project's `playwright` package is CommonJS: import it by
  absolute path into `node_modules` and destructure `chromium` from the default export. Save
  screenshots to the scratchpad and Read them.
- **A screenshot is refused, or a stray PNG appears at a checkout's root**: the MCP server resolves
  `filename` against the checkout the session started in, never your worktree, and refuses a path
  outside it. Write `.playwright-mcp/<name>.png` (gitignored), and delete your files when done.
- **Page drifted to a peer's port**: re-navigate to yours and sign in again; if it keeps drifting,
  rely on a single-file spec run for the verdict.
