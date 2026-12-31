# Design-System Review Tool

## Overview

**Command**: `bun run design:review`
**Script**: `scripts/harness/design-review.ts`
**Scanner**: [Impeccable](https://github.com/pbakaus/impeccable) (`impeccable@4.13.16`, Apache-2.0) — an open-source UI design-quality scanner
**Status**: On-demand review tool — **NOT** part of `bun run quality` and **NOT** a CI gate

The design-system review tool renders pages in a real browser and reports UI design
anti-patterns (line-length, nested-cards, skipped-heading, low-contrast, gradient-text,
bounce-easing, dark-glow, etc.). It has **two target modes**:

| Mode                    | What it scans                                                                                                       | Who boots the server                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **Fixture** (default)   | The two design-system reference pages, `/foundations` and `/ui-kit`                                                 | **The tool**, once per page, then tears it down |
| **URL** (`--url <url>`) | Any page of any already-running server — the operator console, a template preview, a staging host, anything HTTP(S) | **You**, before the run                         |

The modes are mutually exclusive: `--page` selects a fixture the tool boots itself,
`--url` points at a server you are already running, so passing both is an error.

## Usage

```bash
# Fixture mode — the tool boots the reference apps
bun run design:review                      # scan all reference pages (default)
bun run design:review --page foundations   # scan /foundations only
bun run design:review --page ui-kit        # scan /ui-kit only

# URL mode — scan a server that is already running (nothing is booted)
bun run design:review --url http://localhost:5002/
bun run design:review --url http://localhost:5002/ --url http://localhost:5002/en/docs
bun run design:review --url=https://staging.example.com/pricing
bun run design:review --url http://localhost:5101/contacts --cookie 'better-auth.session_token=…'  # a gated page
bun run design:review --url http://localhost:5101/ --app src/templates/crm                                    # judged against the crm template's own DESIGN.md

# Either mode
bun run design:review --json               # machine-readable JSON output
bun run design:review --strict             # exit non-zero on non-benign findings
```

The default exit code is **0** (advisory) in **both** modes. Pass `--strict` to make
the command exit `1` when any non-benign finding exists (useful if you ever want to
wire it into a manual pre-release check — it is intentionally NOT wired into
`bun run quality`).

**One exception, and it is not optional: a page the scanner never looked at exits `1`**,
`--strict` or not. It prints `SCAN INVALID — …` instead of a finding count — see
[A page that was not looked at is SCAN INVALID](#a-page-that-was-not-looked-at-is-scan-invalid).
An advisory tool may shrug at findings; it may not shrug at not having looked.

### `--page` vs `--url`

|                             | `--page`                                | `--url`                                                                                                       |
| --------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Values                      | `foundations` \| `ui-kit` \| `all`      | any absolute `http://` / `https://` URL                                                                       |
| Repeatable                  | No (last wins)                          | **Yes** — one flag per page                                                                                   |
| Boots a server              | Yes (one per page, torn down after)     | **No**                                                                                                        |
| Needs the reference fixture | Yes (`specs/design-system/fixtures/`)   | No                                                                                                            |
| Reachable surfaces          | Only the two reference pages            | Anything served over HTTP(S): the operator console, a template, a business app booted from its own repository |
| Together                    | **Error** — the two modes are exclusive | **Error** — the two modes are exclusive                                                                       |

Five details of `--url` worth knowing:

- **Every `--url` scan goes through a local proxy** that answers the dev live-reload
  routes (`/__sovrium_dev/*`) with `204` and forwards everything else. Without it, a
  server started with `NODE_ENV` unset never lets the page settle — see
  [The dev-route proxy](#the-dev-route-proxy).
- **`--cookie '<Cookie header>'` scans a gated page as a signed-in user.** The proxy
  appends it to every forwarded request (Impeccable itself cannot sign in, so a gated
  URL scanned without it is the sign-in page it redirects to). Leave it off for a
  PUBLIC page: a signed-in session can redirect a public route elsewhere. It is
  refused without `--url`.

- **Repeat the flag, do not comma-separate.** `--url a --url b` scans two pages;
  `--url a,b` is one (invalid) URL. This is deliberate: a comma is a legal URL
  character, and splitting on it would corrupt a query string.
- **The value is used verbatim.** It is validated (must parse, must be `http:` or
  `https:`) but not normalised, so the report labels exactly what you typed.
  A non-http(s) URL is rejected up front rather than handed to Impeccable, whose
  failure for a `file:` target is an opaque puppeteer error.
- **Same rules, same allow-list.** URL mode runs the identical detector set and the
  identical `BENIGN_ANTIPATTERNS` allow-list (empty today, so every finding is
  actionable in both modes). A finding does not become benign because it was found on
  a live app rather than on a fixture — the allow-list describes anti-patterns that
  are inherent to a _showcase surface_, and if a future entry is ever added that is
  genuinely fixture-specific, it must be scoped at that point rather than now.

### Which DESIGN.md judges the page (`--app`)

Impeccable's `detect` loads a `DESIGN.md` and its `.impeccable/design.json` sidecar,
resolving upward from its working directory. From this repository that is the root
`DESIGN.md`, which is the **operator console's** (generated by `bun run build:design-md`).
A template scanned with plain `--url` used to be judged against the console's type
ladder and token names, and reported the difference as findings such as
`design-system-font`. So a `--url` scan names its app:

| Flags                           | What `detect` runs with                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--url <u> --app <config\|dir>` | The app's own records: `sovrium design-system <config> --format design-md --output <scratch>/DESIGN.md` renders its DESIGN.md and sidecar into a `sovrium-dsr-ds-*` scratch directory, the repository's `.impeccable/config.json` is copied beside them, and `detect` runs there. The directory is removed when the run ends. |
| `--url <u>` (no `--app`)        | `--no-design-system`: no DESIGN.md at all, the project config (detector ignores) still applied. The run prints one `Notice:` line saying so.                                                                                                                                                                                  |
| fixture mode                    | The repository root, unchanged: the reference apps render on the engine's default, which is what the console declares.                                                                                                                                                                                                        |

`--app` takes a config file (`src/admin/app.ts`, `src/templates/crm/app.yaml`) or a
template directory, in which it looks for `app.ts`, `app.yaml`, `app.yml`, then
`app.json`. It needs `--url` and refuses `--page`. One `--app` covers every `--url`
of the run, so scan one app per run.

### Scanning a live preview

This is how `product-surface-pilot` audits a booted surface at step 5 of its loop.
Boot the preview first (see `.claude/rules/app-preview.md`), then point the review at
it, naming the app it serves:

```bash
bun run app:template website --port 5190               # leave running
bun run design:review --url http://localhost:5190/ --app src/templates/website
```

A business app lives in its own repository since ADR-038; boot it there and pass its
config path as `--app`.

The scan is **advisory** — exit 0 regardless of findings — unless `--strict` is
passed. `--url` boots nothing, so the fixture apps under `specs/design-system/` are
not required and the preview's own port/data dir are untouched; stop the preview by
its own PID when you are done (never a machine-wide `pkill`).

### Sample output

Fixture mode (measured 2026-09-10, `--page ui-kit`; the `[expected/benign]` marker no
longer appears anywhere because the allow-list is empty):

```
Design-system review — reusing Playwright Chromium:
  /…/ms-playwright/chromium-1223/…/Google Chrome for Testing
Scanning ui-kit at http://localhost:56768/ui-kit ...

=== ui-kit (/ui-kit) — 14 finding(s) ===
  8x nested-cards
  3x gpt-thin-border-wide-shadow
  2x cramped-padding
  1x em-dash-overuse
  ---
  • [warning] cramped-padding: <div> "border": children flush against border on right/left (no inset)
  • [advisory] gpt-thin-border-wide-shadow: 1px border + 24px shadow blur
  • [warning] em-dash-overuse: 13 em-dashes in body text
  • [warning] nested-cards: Card inside card
  …

Summary: 14 finding(s) across 1 page(s) — 14 actionable, 0 expected/benign.
```

(The summary line has read `Summary: <n> finding(s), <a> actionable, <b> expected/benign
— pages scanned N / invalid M.` since 2026-09-27; the captures on this page predate it.)

In URL mode each target is labelled by its URL instead of by a fixture id and route,
and no boot line is printed because nothing is booted. Measured 2026-09-10 against a
live `bun run app:website` — the port below is rewritten to the documented default
`5002`, because the run itself used a worktree-local port:

```
Design-system review — reusing Playwright Chromium:
  /…/ms-playwright/chromium-1223/…/Google Chrome for Testing

Scanning http://localhost:5002/ ...
Scanning http://localhost:5002/en/docs ...

=== http://localhost:5002/ — 0 finding(s) ===
  (clean — no anti-patterns detected)

=== http://localhost:5002/en/docs — 0 finding(s) ===
  (clean — no anti-patterns detected)

Summary: 0 finding(s) across 2 page(s) — 0 actionable, 0 expected/benign.
```

> **An error page is refused, a redirect is not.** The proxy records the status of
> the scanned document; a `4xx`/`5xx` answer (an unrouted path, a dead upstream — the
> proxy answers `502`) is `SCAN INVALID — … (page answered HTTP <n>)`. A `3xx` is
> followed and scanned, so a gated URL scanned without `--cookie` reports the SIGN-IN
> page's findings under the gated URL's label. Fixture mode polls its route until
> HTTP 200 before scanning and runs with `NODE_ENV=development`, which mounts no dev
> routes, so it goes through no proxy.

The `BENIGN_ANTIPATTERNS` allow-list is empty, so every anti-pattern Impeccable
reports is ACTIONABLE and fails `--strict`.

Re-measure a page before quoting a count. No anti-pattern is exempted for good: `line-length` is
answered by a readable measure (`max-w-[65ch]`) on every long-copy element, and `nested-cards` by a
tonal step between a card and the surface it sits on.

## Why URL mode (not regex/file mode)

Impeccable supports two scan modes; this tool uses **URL mode exclusively**.

| Mode                         | Result in Sovrium                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `--fast` (regex / file scan) | **Unusable.** Scans the TS source — including code comments and `.test.ts` files — and cannot resolve Tailwind utilities. 100% false positives. |
| URL (full browser render)    | **Accurate, low-noise.** Renders the real pages in Chromium and inspects computed styles.                                                       |

A full trial confirmed this: regex/file mode produced 7 findings, all false positives;
URL mode on the rendered pages produced exactly 1 trivial finding on `/foundations`
and the expected showcase findings on `/ui-kit`. The tool therefore never invokes
`--fast`.

## Why this is NOT in `bun run quality`

This is a deliberately **on-demand** review command, not a CI gate:

- It boots a full server + headless browser per page — too slow and heavy for the
  per-commit Tier-1 quality pipeline.
- Design "anti-patterns" are advisory signals, not hard failures. The reference pages
  intentionally contain several (see the expected findings below).
- Keeping it out of `bun run quality` / `scripts/quality/check-quality.ts` is an explicit
  project requirement.

Run it manually when reviewing design-system or theming changes.

## How it works

**In URL mode, only steps 3 and 4 run.** `--url` targets skip the serialize, boot and
teardown steps entirely — that is what makes them able to reach a server this tool did
not create, and it is why URL mode needs neither the spec fixture nor a writable temp
DB. Steps 3 and 4 are byte-for-byte the same code in both modes, so the detector set,
the exit-code rules, and the allow-list do not vary by mode.

1. **Serialize the reference app** _(fixture mode only)_ — the two reference-app schemas live in the spec
   fixture `specs/design-system/fixtures/reference-app.ts`
   (`designSystemReferenceApp` → `/foundations`, `uiKitReferenceApp` → `/ui-kit`).
   The script serializes the chosen export to JSON in a short-lived `bun -e` child
   process (see "scripts → specs boundary" below).
2. **Boot Sovrium** _(fixture mode only)_ — spawns `bun run src/cli/index.ts` with `APP_SCHEMA=<json>`,
   `PORT=0` (Bun auto-selects), a temp SQLite file (the zero-config default DB), and a
   unique `SOVRIUM_LOCK_DIR` per boot (Sovrium has an instance lock; isolating the lock
   dir avoids "Server already running"). The chosen port is parsed from the server's
   `→ http://localhost:<port>` banner; the route is polled until HTTP 200.
3. **Scan** — runs `impeccable detect --json <url>` (the bin at
   `node_modules/impeccable/cli/bin/cli.js`). A `--url` target is first rewritten onto
   the dev-route proxy (`scripts/harness/design-review-proxy.ts`), held for the length of
   that one scan. The run is then CLASSIFIED (`scripts/harness/design-review-outcome.ts`)
   before any finding is believed — see the next section.
4. **Report** — findings are grouped per target (count by anti-pattern + each snippet),
   with a one-line summary. Each target is labelled by its fixture id and route
   (`foundations (/foundations)`) or, for a `--url` target, by the URL itself.
   `--json` emits the raw per-target results array: `{page, route, findings}` for a
   fixture, plus an additional `url` key for a `--url` target, plus an `invalid:
{cause, reason}` key on a page that was not looked at. JSON for a scanned fixture is
   unchanged — `JSON.stringify` omits the absent keys. In `--json` mode the
   `SCAN INVALID` lines and the `pages scanned N / invalid M` tally go to stderr, so
   stdout stays one JSON document.
5. **Teardown** _(fixture mode only)_ — the spawned server (and its detached process
   group), the temp lock dir, and the temp SQLite file are always cleaned up,
   including on error. A `--url` target owns no server, so there is nothing to tear
   down: stopping the app you pointed it at is yours to do.

## A page that was not looked at is SCAN INVALID

`impeccable detect <url>` swallows a failed navigation: it writes `Error: <message>` to
stderr, **exits 0**, and prints `[]` — the same exit code and the same stdout as a clean
page. The tool used to parse that as zero findings and print `(clean)`. Measured
2026-09-27 against a template booted with `NODE_ENV` unset, scanned directly:

```
$ node node_modules/impeccable/cli/bin/cli.js detect --json http://localhost:5791/
[]                                                  # stdout, exit 0, after 31 s
Error: Navigation timeout of 30000 ms exceeded      # stderr
```

That is what the 2026-09-26 template scans that read "0 findings" were. Every run is now
classified before its findings are believed, in this order:

| What the run left                                      | Outcome                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| an `Error:` line on stderr — timeout, `net::ERR_…`     | `SCAN INVALID — page did not settle (<message>)`                               |
| an `Error:` line with any other message                | `SCAN INVALID — scanner failed (<message>)`                                    |
| an exit code other than `0` / `2`                      | `SCAN INVALID — scanner failed (impeccable exited <n>: …)`                     |
| stdout that is not a JSON array, or exit `2` with `[]` | `SCAN INVALID — scanner failed (…)`                                            |
| the scanner process ran past its 120 s deadline        | `SCAN INVALID — page did not settle (scanner did not finish within 120000 ms)` |
| the scanned document answered `4xx`/`5xx` (URL mode)   | `SCAN INVALID — page did not settle (page answered HTTP <n>)`                  |
| anything else                                          | scanned — its findings are reported                                            |

An invalid page prints under a `— not scanned ===` header, never a finding count; one
page that does not settle does not stop the pages after it; the summary ends with
`pages scanned N / invalid M` (N the pages looked at, M the ones that were not); and
any invalid page makes the review exit `1`. Measured through the proxy against a
document that never answers:

```
=== http://127.0.0.1:5794/ — not scanned ===
  SCAN INVALID — page did not settle (net::ERR_EMPTY_RESPONSE at http://127.0.0.1:63978/)

Summary: 0 finding(s), 0 actionable, 0 expected/benign — pages scanned 0 / invalid 1.
1 page(s) were NOT looked at; their zero findings mean nothing. Exit 1.
```

The classification is unit-tested with synthetic runs in
`scripts/harness/design-review-outcome.test.ts`, including the exact exit-0 timeout shape
above.

## The dev-route proxy

A Sovrium server started with `NODE_ENV` unset — `sovrium start`, `bun run app:template
<slug>`, **with or without `--watch`** (`isLiveReloadEligible` keys on `NODE_ENV`, not on
the flag) — injects `<script src="/assets/dev-reload.js">` into every page, which opens an
`EventSource` on `/__sovrium_dev/reload`. That SSE response never closes, so puppeteer's
`networkidle0` never arrives and the navigation times out.

Every `--url` scan therefore goes through a loopback proxy
(`scripts/harness/design-review-proxy.ts`, `127.0.0.1`, a free port, one per target):

- **`/__sovrium_dev/*` → `204 No Content`**, without reaching the upstream. An
  `EventSource` that receives a 204 fails and does not reconnect, so the page goes quiet.
  The pilots did this by hand for every scan; it is the default because the reload
  stream is never part of what a design review should see.
- **Everything else is forwarded** with its method, path, query and body; `Host` and
  `Accept-Encoding` are dropped (Bun's `fetch` decompresses), a `Location` on the
  upstream origin is rewritten onto the proxy so a redirect stays inside it, and
  `--cookie` is appended to the `Cookie` header.
- **Any other long-lived stream is cut after 10 s of silence** (`idleTimeout: 10`, Bun's
  default spelled out), so a page holding a realtime feed still reaches network idle and
  is scanned. Bun prints `warn: Bun.serve() timed out a request after 10 seconds` when it
  does; that line is expected.
- **An unreachable upstream is a `502`**, which the status check turns into
  `SCAN INVALID`.

## Browser reuse (no second Chromium download)

Impeccable 4's URL scanner is a native binary (`@impeccable/cli-<platform>`, an optional
dependency of `impeccable` installed for the current platform). It drives an installed
Chromium-based browser and looks for one in `IMPECCABLE_BROWSER`, then
`PUPPETEER_EXECUTABLE_PATH`, then `CHROME_PATH`, then the usual Chrome/Chromium/Edge/Brave
install locations. The script resolves Sovrium's already-installed **Playwright**
Chromium via `chromium.executablePath()` (from `@playwright/test`) and exports it as
both `IMPECCABLE_BROWSER` and `PUPPETEER_EXECUTABLE_PATH` to the Impeccable child
process, so a scan never depends on a system Chrome and no extra browser is downloaded.

> **Up to 3.x** the URL mode dynamically `import('puppeteer')`ed, which is why
> `puppeteer` was a devDependency and `.npmrc` carried `puppeteer_skip_download=true`.
> Both were removed with the 4.1.0 bump (2026-10-05): nothing else in the tree uses
> puppeteer. Smoke after the bump: `bun run design:review` scanned both reference pages,
> `pages scanned 2 / invalid 0`, with the same detector families as 3.6.1.

If Playwright's browsers are not installed locally, the script fails fast with a clear
message telling you to run `bunx playwright install chromium`.

## Dependency / supply-chain decision

Two exact-pinned **devDependencies** were added (Sovrium pins dev review tooling to
exact versions — no `^`):

| Package      | Version | Why                                                                                                                                               |
| ------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `impeccable` | `4.8.0` | The scanner engine + `detect` CLI (`bin.impeccable` → `cli/bin/cli.js`, which runs the platform's native `@impeccable/cli-*` binary). Apache-2.0. |

**Why npm devDeps and not vendoring**: Impeccable's actual runtime footprint is small
(5 production deps: `css-select`, `css-tree`, `domutils`, `htmlparser2`, `marked`), and
installing it pulled ~264 transitive packages total (well under the ~588 feared) with no
Chromium download. Pinning + committing `package.json` + `bun.lock` is fully reproducible
and avoids the maintenance cost of a vendored snapshot. This is a **dev/review tool that
never runs in production or in the egress-restricted CI runner**, so npm-registry access
during `bun install` (already used by the project) is acceptable.

**Audit baseline**: the supply-chain `Dependency Audit` step lives in `bun run quality`;
adding these devDeps did not require new `.audit-ignore` entries at install time. If a
future `bun audit` surfaces an advisory from this chain, add it to `.audit-ignore` with a
one-line justification (per that file's rules) — and prefer dropping the tool if the
advisory is reachable.

**Precedent (2026-09-09) — the first advisory from this chain was cleared by a BUMP, not
a baseline.** `bun audit` surfaced `extract-zip` GHSA-7pqw-9j4j-h8q3 (high, arbitrary file
write via symlink archive entries), joining the GHSA-jmr9-qjv8-65gv already baselined for
the same package. extract-zip has no fixed release — 2.0.1 is the latest, published in
2020, and the range covers every version — so the obvious move was a second tolerance line.
It was the wrong one. The vulnerable copy came from a nested puppeteer stack that only
existed because `impeccable@2.1.9` declared `puppeteer ^24.42.0` while `package.json`
already pinned `puppeteer@25.1.0`; bun resolved BOTH. `impeccable@3.6.1` requires
`^25.1.0`, so bumping it collapsed the duplicate onto the declared pin and removed
extract-zip from the lockfile outright, clearing both advisories and letting the older
baseline line be deleted. Check for a duplicate resolution before baselining anything from
this chain.

**Impeccable 4.x (taken 2026-10-05).** 4.0.0 replaced puppeteer with native
`@impeccable/cli-*` binaries. The re-architecture this section once warned about turned out
small: the native scanner still honours `PUPPETEER_EXECUTABLE_PATH` (and the new
`IMPECCABLE_BROWSER`), so the Playwright-Chromium reuse kept working unchanged; what went
was the stranded `puppeteer` devDependency, its `.npmrc` download switch and its Knip
`ignoreDependencies` entry.

**What 3.x changed for readers of the output**: three detectors that did not exist in 2.x
now fire on the reference pages — `cramped-padding`, `gpt-thin-border-wide-shadow` and
`em-dash-overuse` — and each finding carries an additional `category` key. The pre-existing
`nested-cards` findings are unchanged in count and shape.

**Knip note**: `impeccable` is referenced by literal bin path
(`node_modules/impeccable/cli/bin/cli.js`), so Knip may report it as an unused
dependency. It is genuinely used by this tool — keep it in `ignoreDependencies` rather
than removing it.

## scripts → specs boundary

`eslint-plugin-boundaries` (layer enforcement) is scoped to `src/**/*` only
(`eslint/boundaries.config.ts`), so a `scripts/` file referencing `specs/` is **not** a
boundary violation. To keep the script self-contained and avoid statically importing the
heavy `@/presentation` graph that the spec fixture pulls in, the reference-app schema is
serialized to JSON in a child `bun -e` process (the apps round-trip cleanly — ~274KB for
foundations, ~43KB for ui-kit) rather than imported directly into the script module.

## Expected / benign showcase findings

The `/ui-kit` reference page intentionally contains one anti-pattern that is
genuinely-inherent to a component-gallery surface. It is **reported AND counted** —
`BENIGN_ANTIPATTERNS` is empty, so nothing is excluded from the `--strict` exit code
today. The row below records why the exemption was once argued for, not a live
suppression; re-adding it means putting the string back into that set in
`scripts/harness/design-review.ts`.

| Anti-pattern   | Why it is genuinely-inherent                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nested-cards` | `/ui-kit` showcases card-like components. A Kanban card inside a board lane, a file-upload chip, a form field surface, and a code block are each a card-like element nested in its demo section — you cannot showcase a Kanban card without it being a card inside a lane. ~9 of these are expected. |

### `line-length` was REMOVED from the allow-list (now actionable)

Earlier versions of this tool tolerated `line-length` as benign "long descriptive
copy". That copy has now been given a readable measure: every long-copy `<p>` on the
reference pages carries `max-w-[65ch]` (the `uiKitCluster` panel chrome was also
flattened so demo cards no longer nest inside an outer card). `line-length` is
therefore **no longer suppressed** — if it reappears, a showcase paragraph lost its
measure cap and it WILL fail `--strict`. The showcase now MODELS a good measure rather
than excusing the finding.

> **Note (out-of-scope follow-up)**: these measure caps are fixture-local on the
> reference pages. The production body default (`computeBodyClasses` in
> `src/presentation/design/typography-default-classes.ts`)
> does NOT impose a global measure — deciding whether long-form body text should cap at
> `~65ch` by default platform-wide is a larger design decision left as a follow-up.

Other intentional design conventions that Impeccable may surface and which are **not**
defects in Sovrium:

- blockquote left border (intentional convention)
- tab underline / side borders (intentional convention)
- typing-dot bounce easing (intentional animation)

If a scan ever reports `skipped-heading`, `low-contrast`, `dark-glow`, or `gradient-text`
on a reference page, that is a genuine signal worth investigating.

## References

- Impeccable: https://github.com/pbakaus/impeccable (Apache-2.0)
- Reference apps: `specs/design-system/fixtures/reference-app.ts`
- Server boot pattern: `specs/fixtures/server.ts`
- CLI unit tests (`--page` / `--url` parsing, target resolution): `scripts/harness/design-review.test.ts`
- Live business-app previews (what `--url` is usually pointed at): `.claude/rules/app-preview.md`
- Playwright (Chromium source): `@docs/infrastructure/testing/playwright.md`
