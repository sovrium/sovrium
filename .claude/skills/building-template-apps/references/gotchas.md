# Building template apps — gotchas

Traps met while building and measuring templates, each with what to do. They bind nothing; the
engine moves under them, so each carries the month it was last seen. Re-probe one on the live
build before planning around it, and delete a row that stopped being true.

## Config that validates and still misbehaves

| Seen | Symptom | Do |
|---|---|---|
| 2026-09 | A class recipe in the template stopped matching after an engine merge (a gallery card now wraps its content in one `<a>`, a docs menu root became a `container`) | Re-read the live DOM after every engine merge, never the config; retarget the selector. |
| 2026-09 | A table column's `cellStyle` paints the whole cell as a slab | The class lands on the `<td>` AND its inner `<span>`. Scope a badge with `[&>span]:…`. |
| 2026-09 | A view filter with `notIn` is refused | The view-filter vocabulary has no `notIn`: list the kept values with `in`. |
| 2026-10 | `"$record.lines lines"` prints "1 lines" | A string template has no plural. Use a formula field (`resultType: string`). |
| 2026-09 | A form opened by `dialog.formRef` fails silently on save | Its empty optional controls were sent as `""` (a relation, a number, a status). Re-probe; until fixed, keep create-in-dialog as an inline form. |
| 2026-10 | A chart card overruns a `props.className: h-[220px]` cap and covers the next block | The frame adds border and padding to the cap. Drop the cap; equal grid columns align the tops. |
| 2026-10 | A record field or a footer button must hide by status | No per-record condition exists on `recordFields` entries or footer actions: a Core Product Update Gate item, not a workaround. |
| 2026-11 | A table column shows `[object Object]` | A column reads top-level keys only. Show the nested value elsewhere, or prove it through the read API. |
| 2026-11 | A row-action toast must show the automation's answer | A toast cannot read `$response`. Use a `fetch` button posting the trigger, with `onSuccess.status.message` reading `$response.output…`; keep the toast neutral. |
| 2026-11 | A `matches` condition with look-around fails its step | The pattern matcher is linear-time: no look-around. Invert the branches (valid shape positive, refusal as the fallback), and give an empty value its own `isEmpty` branch. |
| 2026-11 | Step output shows `***` in place of ordinary words | A secret's value is masked everywhere in output. Never reuse a secret's value as text in test data. |
| 2026-09 | A run status shows a raw engine word | `waiting-approval`, `rejected`, `cancelled` arrive raw; key `valueLabels` and `cellStyle` by the engine word. |
| 2026-09 | A card QR in a gallery ignores `size` | The host fills the card width. Size it with `props.className`. |
| 2026-11 | Two-step sign-in or API-key rows have nowhere to live | They need the template's own page with the `enableTwoFactor` / `createApiKey` form, reachable from the shell. A walk that turns two-step on uses a throwaway account, or later password sign-ins break. |

## How the engine reads a config

Rules of the engine rather than sightings, each with the place that decides it. All of them pass
`sovrium validate` when broken.

- **An invented key inside `props` does nothing.** `props` is an open record: only the spelling of
  its keys and its class lists are checked, and TypeScript accepts any key too. A misspelled
  top-level key is refused by name, so prefer the declared field. Before relying on a `props` key,
  find its reader in `src/presentation/` or see its effect in the live DOM.
- **A `kpi` prints 1% for a perfect rate, or 9,500% for 95.** In a `percentage` format, `scale` is a
  multiplier: `'100'` for a source answering 0 to 1, no `scale` for one already in percent. Check
  which form the source returns (`kpi-figure-service.ts`).
- **A second `main` landmark.** The engine draws a page's content inside
  `<main id="main-content">`, with leading `header` and closing `footer` containers outside it. Use
  `div` or `section`, never `element: main`. The one exception is an app shell whose container also
  sets `props.id: main-content`: the engine then leaves the landmark to it (`page-main-layout.ts`).
- **The wrong page answers an address.** Pages match in the order of `pages[]`, not by specificity:
  `/kb/:path*` listed first also answers `/kb/managers/…`. List the narrower path first, above all
  when it is the one with the access rule.

## Library blocks

Judge a block by installing it in a scratch app (`sovrium library add <id>`) and placing it with
`component: <name>`: the command checks the result and prints what to read. Validation then stays
silent on two things left to you: the `[Bracketed]` placeholder copy to replace, and the page's
`window`, without which a block reading `$window` matches no record.

| Seen | Symptom | Do |
|---|---|---|
| 2026-10 | `sovrium library add --update` writes classes `check-template-arbitrary-classes` refuses | Report it as a finding against the block. Any formatter pass makes the CLI call the copy "edited", so `--update` is the only reinstall path. |

## Import into a template

| Seen | Symptom | Do |
|---|---|---|
| 2026-11 | `sovrium import <source URI>` refuses | Import reads a snapshot or a file, never a URI: `sovrium import fetch <scheme>:<id> --out <dir>`, then `sovrium import <dir> --config app.yaml --write --apply`. |

## Measuring and scanning

| Seen | Symptom | Do |
|---|---|---|
| 2026-09 | A capture shows loading skeletons, or scores oddly high | The app's own rate limit answered 429 (table reads are limited per IP per minute). Boot the measured server with `RATE_LIMIT_WINDOW_SECONDS=1`. |
| 2026-09 | `design:review` of a signed-in page scans the sign-in prompt, or another template | Mint the cookie in Chromium, not curl (the session is bound to the user agent); and when a proxy is used, check it bound its port and logged the sign-in before trusting a count. |
| 2026-09 | A design scan reports 0 findings through a proxy | The proxy forwarded the dev reload stream, which never closes. Answer `/__sovrium_dev/*` with 204. Expect dozens of engine-recipe warnings per template: they are not config. |
| 2026-09 | A design-records comparison flags a font as different | `family` + `fallback` in one export against one stack string in the other. Diff the two exports with a full key walk and print every difference. |

## Shell and worktree

| Seen | Symptom | Do |
|---|---|---|
| 2026-09 | A loop over flags or paths runs once, with everything as one argument, or `rm -rf` reaches the wrong directory | zsh does not word-split an unquoted `$VAR`. Use an array, or a bash script with `while read -r`, every path quoted, and a slug guard. |
| 2026-09 | `curl`, `tail`, `sleep` become "command not found" in a script | A zsh variable named `path` is tied to `PATH`. Name it something else. |
| 2026-09 | `Generated Assets Drift` red on a branch that never touched `src/` | The worktree's `node_modules` is a symlink to the primary's. Run `bun install --frozen-lockfile` in the worktree; never symlink. |
| 2026-10 | `git status` lists `public/sovrium-search/` under a template | A boot wrote the page search index there. Delete it; never commit it. |
| 2026-09 | Your scratch run directory holds another pilot's files | The scratchpad is shared per session: work in your own subdirectory. |
