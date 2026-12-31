# console-capture — the pixel-parity harness

Measures a live Sovrium surface against the canvas board it was designed on. Four gates, and a
fifth, G5, for the round trip:

| Gate    | Question                                                           | Tool                  | Flag                     |
| ------- | ------------------------------------------------------------------ | --------------------- | ------------------------ |
| G1      | Same scale, same width, same part count?                           | `compare-captures.ts` | `--require-align`        |
| G2      | Same height?                                                       | `compare-captures.ts` | `--require-equal-height` |
| G3      | Same components, same sizes, same order?                           | `structure-report.ts` | `--diff`                 |
| G3-text | Same type inside each paired component? (reported, not gating)     | `structure-report.ts` | `--diff` (template mode) |
| G4      | Pixel score ≥ min(98 %, what two IDENTICAL renders reach)?         | `compare-captures.ts` | `--floor-from`           |
| G5      | `data-sovrium-id` stamps = the design tree, in order? (round trip) | `round-trip-gates.ts` | `capture:round-trip`     |

Every file's header documents its traps; this page is the runbook. `--help` on each script lists
every flag.

| File                                                              | Role                                                                                     |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `capture-console.ts`                                              | captures one side (live or boards) into `<out>/<slug>/{light,dark}.png` + `capture.json` |
| `compare-captures.ts`                                             | pairs two capture folders by slug, scores them, applies G1/G2/G4                         |
| `structure-report.ts`                                             | G3 — reads both DOMs and joins them                                                      |
| `export-board-fonts.ts`                                           | writes the product's two variable faces + a flat scratch copy of a template's boards     |
| `template-mode.ts` / `frame-capture.ts` / `structure-template.ts` | template mode: pure rules / browser helpers / G3 reader                                  |
| `board-map.json`, `design-system-routes.json`                     | the CONSOLE corpus (the defaults)                                                        |
| `template-selectors.json`                                         | the G3 selector config for template mode                                                 |
| `stamp-vocabulary.ts`                                             | template G3's board-type → live-stamp map (DEC-183)                                      |
| `text-metrics.ts`                                                 | G3-text: pairing a kit's text runs and deciding what differs                             |
| `browser-context.ts`                                              | how every mode OPENS a page: context, forced scheme, sign-in, unlock, document measure   |
| `behaviour-run.ts` + `behaviour/`                                 | behaviour mode: the screenshot + behaviour corpus of the console and the apps it serves  |
| `round-trip.ts` + `round-trip-*.ts`, `round-trip/`                | round-trip and migrate modes: a page design exported, imported back, rendered, measured  |

## Console mode (the defaults)

Unchanged by template mode: with none of `--mask`, `--clock`, a written `--map` on the live side
or `--selectors`, every script behaves and writes byte for byte what it did before. Invocations are
in each file's header (`capture-console.ts` (a)/(a2)/(b), `compare-captures.ts`,
`structure-report.ts`).

## Round-trip mode

Not a board measure: the engine against ITSELF across a design round trip. A page is exported to
the three page tools, read back from the UNCHANGED tool file, and must come back as it left —
not one byte written, not one pixel moved.

```bash
bun run capture:round-trip -- --help
bun run capture:round-trip -- --config src/templates/hello-world/app.yaml
bun run capture:round-trip -- --config src/templates/website/app.yaml --edited <dir>
bun run capture:round-trip -- --config src/templates/hello-world/app.yaml --record --date 2026-10-20
```

Per `--config` (default: `src/templates/hello-world/app.yaml`, then `src/admin/app.ts`):

1. The config tree is copied to `--scratch`; nothing reads or writes `src/templates/`.
2. **A**: the copy boots (`behaviour/host-boot.ts`: seeded when it has a `seed/`, else empty;
   `SOVRIUM_DEV_CLOCK` and the browser on `--clock`; one-second rate-limit window). Each declared
   page's first answer is probed without following redirects: a dynamic path or a 3xx is skipped
   with its reason, any other status is kept and held on B as `expectStatus`. A template-mode pair
   map is written with one pair per page, cropped to the whole `body`, so a long page is compared
   end to end. A is captured, then captured again for the per-page **floor** (A against A), and
   its G3 tree is read.
3. `sovrium design-system <copy> --format bundle --pages`, and **G5** on every page drawing.
4. **Per tool** (`claude-design` → `adapters/claude-design/canvas/`, `figma` →
   `adapters/figma/pages/`, `penpot` → the one `adapters/penpot/*.penpot`), into the tool's OWN
   fresh copy: `design-system import --pages --from <tool> --dry-run --json` must report no
   `moved`, `added`, `removed`, `changes`, `refused`, `offScale` or `translations` (`matched` and
   `ignored` are not changes); `--write --json` must report `written.bytes: 0`; and no file of the
   copy may change sha256 (dot-files included).
5. **B** per tool: that copy boots on the SAME port as A, is captured and its tree read. G1 + G2 +
   G4 against A, and G3.

| Gate | Round-trip rule                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| G1   | `compare-captures.ts --require-align`, A as the target                                                                                       |
| G2   | `--require-equal-height`                                                                                                                     |
| G3   | `[data-component-type]` trees of A and B (`template-selectors.json`), joined by type and rank                                                |
| G4   | 100 % (pixel identity) on a page whose floor is 100 %; a page that does not reproduce itself is held to its own floor less 0.05 pp (`barOf`) |
| G5   | the `.page.html` stamps against `.tree.json`: same ids, each once, inside its tree parent, tree order                                        |

**G5 compares per parent and per slot.** A placement's slotted components are tree children in a
fixed order — the default slot, then each named slot (CLI-DESIGN-SYSTEM-PAGES-EXPORT-012) — but a
template draws its slots where its markup puts them, so two slots of one parent may come in either
order in the document. Within one slot, and among a parent's plain children, the order is the
tree's. A missing or misplaced node is reported once, as itself, never again as an order
difference of its siblings.

**One port per config** (`ROUND_TRIP_PORT`, else a free one): a page that prints `$app.origin`
differs between two boots by its port alone, which read as a 99.99 % G4 on hello-world before the
port was fixed. Put `ROUND_TRIP_PORT=<port>` in the worktree's gitignored `.env.local` (Bun loads
it).

**A TypeScript config** (`src/admin/app.ts`) runs steps 3 and 4 with `--dry-run` only and is never
rendered: its directory resolves imports through the repository's tsconfig paths, so it cannot be
copied out to be written into or booted.

**`--edited <dir>`** imports a designer's real edits, each into a fresh copy, with `--write`; then
`sovrium validate`, a render, and — when the tool's own picture is supplied — G1 + G2 + G4 against
it, at the page's floor capped at the closing bar (`compare-captures.ts --floor-from`). Layout:

```
<dir>/claude-design/                  a canvas folder (canvas.json + one folder per page)
<dir>/figma/                          a pages folder (<page>.figma.json)
<dir>/penpot/<name>.penpot            one Penpot file
<dir>/rasters/<tool>/<page>.<scheme>.png   optional: the tool's raster, DPR --raster-dpr (default 1)
```

**Where it writes.** Without `--record`, everything stays in `--scratch` (default a temp dir,
printed first). With `--record`, `README.md`, `scores.json` (floors, per-tool verdicts, the
comparer's scores per tool) and `structure.json` (G3 per tool, G5, the import rows, skipped pages)
go to `docs/user-stories/template-apps/<slug>/parity/round-trip-<date>/`, or the console's
`parity/round-trip-<date>/`, with the PNG folders beside them (`target-state/` = A,
`current-state/<tool>/` = B, `diff/<tool>/`). That folder is gitignored whole: a run's record stays
on the machine that made it. A config with no stories folder refuses `--record`.

The run exits 0 only when every tool's null import passes, every page closes and G5 is clean.

## Migrate mode

For the migration lanes: a page exported by ANOTHER tool, converted into a Sovrium config, held to
the source's structure — types, ranks and nested counts, never pixels (the migrated page is drawn
by Sovrium on Sovrium's tokens).

```bash
bun run capture:round-trip -- --mode migrate                       # the committed fixture pair
bun run capture:round-trip -- --mode migrate --config <migrated app.yaml> \
  --source <export dir | page.html> --source-selectors <selectors.json>
```

- **The migrated side** is the design tree the engine exports for each page
  (`pages/<name>.tree.json` of a `--pages` bundle): exactly the nodes the config declares, with no
  server boot.
- **The source side** is each `<page>.html` of `--source`, read through a selector file:
  `{ "section": "<css>", "name": "<attribute>", "vocabulary": { "<source type>": "<sovrium type>" } }`.
  A source type the vocabulary does not map keeps its name, so it reads as a row only the source
  has: `Image: only in the source — unmapped or dropped by the migration`.
- Both trees are flattened in document order and joined by `diffSides` (the n-th `text` against
  the n-th `text`); geometry is zero on both sides, so a row is clean when its nested count and its
  rank agree. A source page with no migrated page is a page-level finding.

The converter does not exist yet, so the mode is held to a hand-made pair,
`round-trip/migrate-fixture/` (`app.yaml`, `source/{home,about}.html`, `source-selectors.json`),
which passes at `structural 0`; `round-trip-migrate.test.ts` proves a dropped component fails.
`--record` writes `structure.json` beside a template's or the console's stories, and is refused for
any other config (the fixture included).

## Behaviour mode

Not a parity measure: a dated RECORD of what the console and the apps it serves show, every page
and every state, under every dataset, at three viewports and two schemes. Each shot carries its
behaviour measure (status, requests, 429s, 5xx, page and console errors, clipped, dark applied).

```bash
bun run capture:behaviour --help
bun run capture:behaviour --hosts crm --datasets empty,seeded --clock 2026-09-24T10:00:00Z
```

`--hosts all` is the kitchen-sink, then every template; the parity host (`behaviour/parity/`) is
a pixel-parity fixture for `parity:console`, so it is captured only when named (`--hosts parity`).

`--clock` is required (exit 2 without it): the seed's `{{today…}}`, the server's
`SOVRIUM_DEV_CLOCK` and the browser clock all take that instant. An unknown flag also exits 2.

**Scenarios are data.** A host's own pages are described by
`docs/user-stories/template-apps/<slug>/behaviour/scenarios.json` (the kitchen-sink's sits beside
its config, `behaviour/kitchen-sink/scenarios.json`), and the console, shared by every host that
mounts it, by `docs/user-stories/as-business-admin/admin/console/behaviour/scenarios.json`. The
step vocabulary is closed and decoded by `behaviour/scenario-schema.ts`; a typo fails the decode,
naming the file, scenario, step list, index and key. `--scenarios [app=|console=]<path>` swaps a
kind of file for a scratch one (a bare path is the console file), for trying a walk without
touching the committed one.

- `setup` runs ONCE per host × dataset, desktop light, as the scenario's role — where mutations
  live (`request` is setup-only: an API call carrying that role's session and the host's origin);
  `repeatSideEffects: true` replays it inside every cell instead. A failed setup records every
  cell of its scenario as not captured, with the failure. Each shot lists the setups run before
  it under `mutations`.
- `as`: `anonymous`; `admin` (the bootstrap `AUTH_ADMIN_*` user on `empty`, the seed's first
  `role: admin` user on `seeded` — the bootstrap admin is not created when the seed made one);
  `viewer` (the console's read-only tier: the seeded `role: admin-viewer` user, else an
  `opsviewer…@` user granted it in SQL); or any role in `seed/users.yaml` (`role:<name>` when it
  collides). Seeded users sign in with the run's seed password; a role that cannot sign in records
  its shots as not captured.
- Macros (`behaviour/macros.ts`; chrome is found by structure, never by a label, since the console speaks the operator language): `openPalette`, `openNavDrawer` (the mobile drawer is a native
  `dialog[open]`), `closeOverlays`, `scrollTo`.
- `mailLink { to, matching }` opens the first link containing `matching` in the newest mail to `to`
  received during the cell, read from Mailpit (`--smtp mailpit`, the E2E fixture's container
  recipe; no Docker → those shots are recorded not captured). `--ai mock` boots the E2E AI mock
  and points every host at it.

**Authoring notes, confirmed against the code:**

- A target resolves to its FIRST match (`.first()` always); Playwright chaining such as
  `tr >> nth=2` is accepted inside `css`.
- `goto.path` is mount-prefixed on console and auth surfaces; `app:/path` escapes that from a
  console file; `$captured.<name>` (after `captureUrl { as: name }` in the same step list) is the
  captured address as read and is never re-prefixed; `captureUrl { as, param }` keeps one query
  parameter instead, usable anywhere in a path (`/tables/deals?record=$captured.rec`, mount rules
  apply). A captured value does not outlive its cell. Instead of hardcoding a seeded record id:
  `click` the first row → `captureUrl { as: "drawer" }` → later `goto "$captured.drawer"`.
- `upload { target, file }` sets a file input: `file: { name, synth: png | pdf | csv }` sends the
  smallest valid file of that kind, synthesised at run time; `file: { name, fixture }` sends a
  committed fixture instead, its path relative to `behaviour/` (no leading `/`, no `..`), for a
  state that depends on the file's columns or rows — `r2-records-import` uploads
  `parity/seed/imports/devis-2025.csv` to reach the import's column mapping. Exactly one of the two.
- `waitForAny { targets: [...], state?, timeoutMs? }` waits for the first target to reach the state
  (there is no uniform success marker); the next shot records which one under `waitMatched`.
- `request.path` is absolute from the host root, never mount-prefixed (the API is the host's),
  and a `request` never follows a redirect: a 3xx is its answer (a short link records its click
  on the 302), and passes unless `expectStatus` says otherwise.
  `setLanguage: "fr"` (setup-only) sets the role's console language through
  `POST /api/auth/update-user`; `context.locale` is the browser's locale only.
- `signIn { email }` (setup-only) signs the setup's session in as one SEEDED account with the run's
  seed password; the rest of that setup acts as that person. `as` names a role and so reaches only
  its first account: this is how the parity host seeds threads for Léa, Basile and Inès.
  `parity:console` replays a setup one step per call and carries the switched session forward.
- `pause { ms, reason }` (setup-only, 1 ms to 90 s) waits real time before the next step, for a
  limit the engine counts on the real clock rather than the pinned one: a hosted form takes ten
  answers a minute from one submitter, so a setup posting more waits out the window instead of
  being refused (a refused answer is still written to the inbox as spam).
- `aiMock { pattern, response | toolCalls, once? }` (setup-only, `--ai mock`) scripts the E2E AI
  mock (`POST /test/responses`): the first seed whose `pattern` the conversation contains answers,
  with text or with a tool-call turn. A tool call and its text answer are two `once` seeds in that
  order, because the engine asks the model again after running the tool. Agent tools are named as
  the agent declares them (`record.list`, `record.read`).
- `intercept.match`, `waitForResponse.match` and `waitForUrl.match` are globs over the FULL URL:
  `*` stays inside one path segment, `**` crosses them (`**/api/admin/users*`). `--only` uses the
  same syntax over shot ids, and the glob must match the WHOLE id
  (`<host>/<dataset>/<surface>/<scenario>[/<item>]/<state>/<viewport>-<scheme>`): `crm/*/console`
  matches nothing, `crm/*/console/**` matches every console shot of `crm`.
- `mailLink.matching` is a LITERAL substring of the link, not a regex (a regex compiled from data
  is refused by the repository's lint); without `--smtp mailpit` the shots are recorded not
  captured with `no-smtp`.
- `requires: { roles?, records?: [{ table, key }], hosts? }` SKIPS a scenario a host cannot serve —
  recorded as `skipped: <reason>` in the manifest and the index, never a failure.
- A console page the host's config cannot serve (its `requires` unmet, so the engine drops it and
  it 404s) is recorded `notApplicable: requires <capability>` with no scenario `requires` needed:
  each shot's route is followed through the console's redirects (`src/admin/config/redirects.ts`)
  and matched against literal, then parametrised page paths (`unservedReasonOf` in
  `behaviour/console-sources.ts`), so `/buckets/system` on a host with no buckets is not
  applicable, not INVALID. The walk's `/404` item (the console's own not-found page) expects 404.
- Console scenarios run before the host's app scenarios (`phase: "after-app"` moves one after);
  `setup` blocks run once each, in that order.
- Accounts the capture needs and a template does not seed live in `behaviour/host-seed.json`
  (keyed by host, `{ "users": [{ email, name, role }] }`): appended to the TEMP COPY's
  `seed/users.yaml` before `sovrium seed`, never to the template (`behaviour/host-seed.ts`). crm
  gets its console viewer (`admin-viewer`) this way, so the viewer passes run on it.
- Per-template boot variables live in `behaviour/host-env.json` (keyed by slug; templates ship
  publicly, so never in `src/templates/`); `{ "generate": true }` makes a fresh random value per run.

**Faults** (`behaviour/fault-steps.ts`) are produced in the browser, never by breaking the host:
`intercept { match, method?, status? | abort? | delay?, body?, times? }` installs a route before the
next navigation (`body: "empty"` sends none; an error status defaults to a JSON error),
`clearIntercepts` removes them, `offline: true|false` toggles the network, `expireSession { mode:
cookies | revoke }` ends the session in the browser or on the server. A shot taken while a fault is
in force must name it (`fault`); its record classifies responses by ORIGIN — what the run's handlers
answered lands in `injected`, never in `rateLimited` / `serverErrors`, so a real 429 or 5xx still
makes it INVALID. An intercept that matched nothing makes the shot INVALID ("declared but never
triggered"); a loading fault HOLDS the response until the shot lands — a held shot with no loading
marker visible is a flagged observation (`markerSeen: null`, `observed: "no-loading-marker"`,
tallied), and only a hold released before the shot is INVALID; an error shot waits for an island's error branch (`behaviour/fault-markers.ts`) and
records the marker it saw as `markerSeen`. `forEach: "consoleRoutes"` walks every static console page, then one page per component the host
declares (read once per host from the running server, as `--routes all` does). `forEach: {
"consoleRoutes": { "include": ["static", "components"] } }` takes only the named parts. The former `"kit"` part
was removed with the console's per-type UI-kit pages (2026-10-15): a scenario naming it no longer
decodes, and any record those pages left behind is reported as orphaned. A manifest (and
`--reindex`) ignores a record whose scenario or item is no longer planned, and prints the count of
orphaned records. `forEach: "consoleSources"` with `faults` walks every
(console page, read endpoint) pair `behaviour/console-sources.ts` finds in the console's own config
(census printed at the start of each run) and expands each preset into its own cell; a passive
pre-pass per page first decides which pairs the browser actually requests, and the rest are
recorded `notApplicable: server-fetched` (printed as `N pairs, M browser-fetched, K
server-fetched`, listed in their own index section) instead of being faulted; fault shots
take the fault matrix (desktop light unless `faultMatrix` or `--fault-matrix` says otherwise).
`index.md` gains a "Fault states" table per host and the declared-but-not-triggered tally.

**Explore** (`--explore`, `behaviour/explore.ts`) uses every link, button and form of each static
console page, as each `--explore-roles` role (default `admin,viewer`) on each `--explore-hosts` host
(default every captured host), each item in a fresh context: `before` shot → act → up to 3 s for a
navigation, an overlay, a toast or a request → `after` shot, reduced to a verdict (`nav`, `popup`,
`download`, `file-chooser`, `dialog`, `toast`, `clipboard`, `focus`, `inline`, `nothing`, `error`,
`not-executed`) — a disclosure opening in place (`aria-expanded`, `open` or `hidden` flipping, nodes
added) is `inline`, not `nothing`, and so is a URL change that keeps the path: a `?search`-only
change (a tab or filter written to the URL, `why: url search …`) or a `#fragment`-only one; only a
path change is `nav`. Beside the landmark diff each item records `signals`
(`behaviour/action-signals.ts`, listeners in `behaviour/explore-signals.ts`): `page.url()` after the
settle, main-frame document loads, the changed share of the viewport between the two shots
(`pixelDiff`, counted from 0.1 %; the pointer rests in the corner for both), the tabs it opened, file
choosers, clipboard writes (an init script stubs `navigator.clipboard` and `execCommand('copy')`),
downloads, and every request by bucket (`fetch`, `xhr`, `document`, `other`), plus `why` — the signals
that were not quiet. `nothing` is left only when all of them were. A skip link (`href="#…"`) is
followed by keyboard (focus, Enter) and records the element that took focus (`focus`). Menus and dialogs are explored one level
deep (`parent > child`); the census (`behaviour/census.ts`) keys items stably, collapses row
repeats and explores the chrome once. Forms — on the page, and inside any dialog, native `dialog[open]` or sheet an
item opens (recorded as `<item> > <form>`) — get a `valid` run and one run per applicable invalid
class (`behaviour/value-picker.ts`: native attributes, dates from `--clock`, a select's first real
option), recording which layer refused (`native`, `client`, `server`). The census skips hidden and disabled
controls (`shapeForm` in `behaviour/explore-dom.ts`): a form presses its first visible, enabled
submit; a form whose only submit is hidden or disabled saves on change (`autosave`), so its run
observes the fill and presses nothing. An item, a form run or a page that cannot act is recorded
`failed-to-act` with the error's first line and the walk goes on — one hung control never aborts
the host. A form run is judged like a
clicked item, through the same window (`behaviour/explore-observe.ts`): the same `signals` and `why`
around the submission, the same verdict precedence, its outcome in the last column of the forms
table (a record written before 2026-10-15 shows its verdict alone). A run that can change the signed-in
account itself (`/profile`, the update-user, change-email and change-password endpoints) snapshots
its name and language first and writes them back after, recording `restored`; explore runs after
every scenario shot of the host and dataset, never before. The deny-list
(`behaviour/explore-safety.ts`) matches what an element DOES, never its label: external links,
sign-out, OAuth, GDPR erasure and destructive confirms are recorded `not-executed` with the reason
(`--explore-allow-destructive` runs the destructive ones last). The config's declared hrefs and
actions are joined with the DOM (`behaviour/declared-actions.ts`) into two coverage lines per page.
Output per console group: `behaviour/<page-slug>.json` (`schema: 2` since 2026-10-16 —
one file per page holds every host × dataset explored, each role entry carrying its own `host` and
`dataset`, and a file without `schema` is the former one-host shape, read through `scopeOf`), `behaviour.md` (image
links only; the request counts by type per page × role and in its totals line), PNG evidence under `captures/explore/<host>/<dataset>/<role>/`, and an `explore` block in
`manifest.json`.

**Each host × dataset boots from a temp copy** (`behaviour/host-boot.ts`): `sovrium validate`, fresh
secrets, `sovrium seed --today <clock day>` for `seeded`, the console-viewer grant when needed, then
`sovrium start` on a free port that is also its `BASE_URL` (with `PORT=0` every mailed link and
auth redirect pointed at port 0), with `RATE_LIMIT_WINDOW_SECONDS=1` and `NODE_ENV=development`.
The base URL is `http://localhost:<port>`: the server listens on `localhost` only. A host may carry
a committed, non-secret `behaviour-env.json` beside its `app.yaml` — `{ "env": {…}, "never": […] }`:
`env` is what it needs to boot, and a `never` variable present in the inherited environment refuses
the boot. The server is a scoped resource: a failure, a timeout or `^C` stops it and removes the
copy. Hosts run one at a time. A host × dataset that fails part-way (boot, sign-in, the live catalogue,
the source pre-pass, a setup, the cells or explore) writes not captured ONLY the pending shots
with no record from this run and no complete record from an earlier one, with the reason
`host did not capture (failed at <stage>): …` (`behaviour/host-failure.ts`); every record it
already wrote is kept.

**Where it writes** (`behaviour/shot-paths.ts`). One folder per run beside the stories, named
`YYYY-MM-DD[-HH-MM-SS]` as `docs/user-stories/REVIEWS.md` fixes it (`--run-id`, default today in
UTC): a template's own pages under `template-apps/<slug>/reviews/<run-id>/`, console and auth shots
under the console's `dashboard/` or `design-system/` group by route. The folder is **local working
material, gitignored whole** (`docs/user-stories/REVIEWS.md`): what a run settles is written into a
story, a spec, a decision or an issue. Inside it:

- `captures/…/<scenario>/[<item>/]<state>/<viewport>-<scheme>[-pNN].png` and a
  `<viewport>-<scheme>.shot.json` beside it, which is what makes a run resumable: a complete
  record is not re-shot without `--force`, and a host whose
  every shot is complete is not booted. **Resume compares ids, never steps**: a shot already
  captured is NOT re-shot when its scenario's steps change. Re-take it with `--force`, or with
  `--only <its id>` (an `--only` match is always re-shot);
- the manifest and the index, rebuilt from every record in the folder at the end
  of each run (`--reindex <run dir>` rebuilds them without capturing, and writes the same layout).
  The index links PNGs with image syntax only, so `Docs Link Drift` never reads a deleted capture
  as a dead link.

**The manifest's layout** (`behaviour/manifest-layout.ts`, manifest `schema: 2`). No file may pass
~2 MB, so the full record of a shot stays in its `*.shot.json` and the
manifest keeps one compact row per shot (id, route, state, viewport, scheme, role, dataset,
status, mode, parts, the invalid / not-applicable / not-captured / skipped reason, fault, injected
count, requests, 429s, page and console error counts, clipped, dark applied, and the sha256 of the
FIRST part only — `--diff-against` compares that one). A folder holding one host writes
`manifest.json` + `index.md`. A folder holding several (the console's `dashboard/` and
`design-system/` groups) splits by host around a HOME host — `kitchen-sink` when present, else the
first by name:

| File                             | Holds                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`                  | header, hosts, totals, per-host totals, `parts` (the files below), the home host's rows                                               |
| `manifest/<host>.json`           | every other host's rows and totals                                                                                                    |
| `manifest/<home>-<surface>.json` | only when the home rows alone pass the ceiling: `app`, `console`, `auth`, `faults`, `explore`                                         |
| `index.md`                       | header, per-host tallies, every host's Invalid / Not applicable / Skipped / Not captured lists, the home host's grids and fault table |
| `index/<host>.md`                | one other host's grids and fault table, PNGs linked as `../captures/...`                                                              |

A part the new layout no longer writes is deleted. `--reindex` reads the header and hosts of a
schema-1 or schema-2 `manifest.json`; `--diff-against` takes a `manifest.json` and merges the parts
it names.

A shot is INVALID (kept, listed, re-shot next run) on a real 429, a status other than the one its
`goto` expects, or a loading marker still visible on a page that does not draw one on purpose. The
console unlock checks itself: a document still one viewport tall over a longer
`#admin-surface-content` is recorded `clipped`. Beyond that, `clipped` is measured on the
SCROLL CONTAINERS, never the document height (`behaviour/clip-check.ts`): a content region
(outside the sidebar and header) at least 120 px along the axis that hides more than 4 px,
horizontally or vertically. A fill page is one viewport by design and is not clipped for it;
the record says why in `clippedBy` (`unlock`, `x:<region>`, `y:<region>` — e.g.
`x:table-container`, a grid cut at the right edge). A
shot that could not be taken is written as not captured, with the reason — never left out.

### Known limits (engine findings, logged for the review — not fixed here)

- **The development clock is not honoured everywhere.** With `SOVRIUM_DEV_CLOCK` and
  `sovrium seed --today` pinned, seeded rows still carry the real `created_at`, and an automation
  paused during a run reads "since <real time>". Shots of those values change between runs.
- **Config menu actions reach the DOM with no action attribute.** The account menu's Sign out
  carries neither `data-action-type` nor an endpoint, so explore can only recognise it by its
  `data-variant="destructive"`; every destructive menu item is therefore denied.
- **Server-fetched sources cannot be faulted from the browser.** A console page that reads a
  source on the server never requests it, so its fault shots are recorded
  `notApplicable: server-fetched` (census printed per run), not captured.

## Template mode

A template's canvas board is a SHEET of screens: `.fl > .f.{fd|fm}.{light|dark}` frames of fixed
height, every drawn component stamped `data-kit="<type>"`, and proposed-capability chips carrying
`[data-proposed]`. So the unit compared is ONE FRAME:

- **board side** — the `frame`-th `.f` of the board is shot as an element, at its PADDING box (the
  1px frame border is board chrome, and would make every `.fd` frame 1282px wide);
- **live side** — the pair's route is opened at the pair's own `viewport` (both axes) and shot
  `fullPage: false`; the console's height unlock is NOT injected (the app shell must fill the fixed
  viewport exactly as the frame does), only the scrollbar rules are.

Both write the ordinary `capture.json` (one file, `parts: 0`) plus `frame` (board side), `mask`
and `clock` when in force — so `compare-captures.ts` needs no template flag at all.

### The pair map — `docs/user-stories/template-apps/<slug>/parity/board-map.json`

```json
{
  "note": "why each pair exists, and what is masked",
  "dpr": 2,
  "pairs": {
    "deals-a": {
      "board": "CrmDeals.dc.html",
      "frame": 0,
      "route": "/",
      "viewport": [1280, 900],
      "scheme": "light",
      "signIn": "admin",
      "mask": ["[data-proposed]"]
    },
    "deals-drawer": {
      "board": "CrmDeals.dc.html",
      "frame": 1,
      "route": "/",
      "viewport": [1280, 900],
      "signIn": "admin",
      "open": "[data-record-id]"
    },
    "deals-empty": {
      "board": "CrmDeals.dc.html",
      "frame": 2,
      "route": "/",
      "viewport": [1280, 900],
      "signIn": "admin",
      "dataset": "empty"
    },
    "deals-dark": {
      "board": "CrmDealsDark.dc.html",
      "frame": 0,
      "route": "/",
      "viewport": [1280, 900],
      "scheme": "dark",
      "signIn": "admin"
    }
  }
}
```

| Key            | Required | Meaning                                                                                                       |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `board`        | yes      | FLAT board file name (the scratch copy is flat; `serveBoards` 404s any `/`)                                   |
| `frame`        | no       | 0-based `.f` inside the board. Absent = the whole board page, console-style                                   |
| `route`        | yes      | live path, starting with `/`                                                                                  |
| `viewport`     | yes      | `[width, height]` CSS px — the frame's own size                                                               |
| `scheme`       | no       | `light` (default), `dark`, or `both` (then `darkBoard` / `darkFrame`, defaulting to `board` / `frame`)        |
| `signIn`       | no       | `admin`, `member` or `none` (default) — who is signed in on the live side                                     |
| `mask`         | no       | CSS selectors painted flat `#f0f` on BOTH sides (added to every `--mask`)                                     |
| `dataset`      | no       | `seeded` (default); another value is captured live only by a `--dataset <value>` run                          |
| `open`         | no       | selector clicked on the live side before the shot; the overlay's requests and animations settle first         |
| `capture`      | no       | per-pair `{ dpr, maxPartHeight }`, as in the console map; beats the map-wide `dpr`                            |
| `expectStatus` | no       | the HTTP status the live route must answer — absent = any 2xx; `404` pairs a designed not-found page          |
| `crop`         | no       | shoot and read an ELEMENT, not the viewport: `"<selector>"` (live) or `{ "live": …, "board": … }` — see below |
| `pad`          | no       | with `crop`: CSS px around each cropped box, one number or `[top, right, bottom, left]`                       |

The map is versionless and committed. It is the only committed file of `parity/`: a run writes
`parity/<date>/{README.md, scores.json, structure.json}` and its captures locally, and the whole
dated folder is gitignored.

**Masks** keep every box's geometry (border width kept, recoloured; content hidden with
`visibility`), so a mask never moves a pixel outside itself and masked components still count in
G3. Each side's `capture.json` records `{ selector, matched }` per mask — an asymmetric count is how
a mask that only hit one side is seen. Use them for `[data-proposed]` chips, unseedable comments,
and date cells only when the seed could not be pinned (`--today` refused) — a weaker gate, said so
in the run's README.

**Credentials** come from `--env <file>`: `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (falling back
to `AUTH_ADMIN_*`) and `SEED_MEMBER_EMAIL` / `SEED_MEMBER_PASSWORD`. `--email` / `--password`
override the admin only. Each role signs in once per run.

**`--clock <iso>`** (offset or `Z` required) fixes `Date.now` on BOTH sides before the first
navigation, via `context.clock.setFixedTime`. That pins the BROWSER only. What the SERVER computes
from today — a `$today` filter, a formula over `CURRENT_DATE`, an overdue list, the day a calendar
opens on — runs on the server's clock, which the engine pins with `SOVRIUM_DEV_CLOCK` (an ISO 8601
instant read at boot, refused under `NODE_ENV=production`). So a template run pairs them:

| Clock   | Pinned by                                                         | Reads                                   |
| ------- | ----------------------------------------------------------------- | --------------------------------------- |
| browser | the harness `--clock <iso>` (every capture and structure run)     | `Date.now` in the page                  |
| server  | `bun run app:template <slug> --clock <iso>` → `SOVRIUM_DEV_CLOCK` | every "today"/"now" the server computes |
| seed    | `sovrium seed … --today <day>` (the seed's anchor, unchanged)     | the `{{today…}}` dates it writes        |

**`--clock` = browser + server: pass the SAME instant to the harness and to `app:template`.** The
seed keeps its own anchor, `--today`, for the dates it writes; give the seed step
`SOVRIUM_DEV_CLOCK=<the same instant>` too, because it migrates the schema and writes the rows, so
its formula-on-write values (a formula over `CURRENT_DATE`) are computed on the pinned day rather
than the real one. Without the server half, a run taken days after the seed anchor reads relative
state days later than the boards — the 2026-09-30 run measured the projects Overdue list at 4 rows
against the board's 3. An engine that does not read the variable yet ignores it (it is only an
environment variable), and `app:template` prints a note saying the server is on the real clock.

**`expectStatus`** — the live side refuses a route that does not answer 2xx, because a screenshot
of an error page scores as a design difference. A board that draws its NOT-FOUND page is the one
legitimate exception, and its natural address is a path that does not exist:

```json
"not-found": { "board": "HelloWorld.dc.html", "frame": 2, "route": "/no-such-page",
               "viewport": [1280, 900], "expectStatus": 404 }
```

The pair is then held to EXACTLY that status: a `404` pair whose route answers `200` fails as
loudly as a `200` pair answering `404` (`answered 200, the pair expects 404`). Only `200-299` and
`400-599` are accepted — a navigation never settles on a 1xx or a 3xx. The board side ignores it (a
board file always answers 200), and `structure-report.ts` honours it on the live side too. Do not
pair a not-found frame with a real path that happens to render the same page: that stops being
true the day the path gains a page.

**`crop`** — a board frame that is a DETAIL of a page, not a screen. The former landing-page template's Home C drew the
demo form in its error state, which sits two thousand pixels down the live page: a viewport shot at
`/en/#demo` is wherever the browser scrolled, and G3 read the whole document, so all six of its G3
rows on 2026-10-01 were the pairing, not the design. With `crop` the live side is the bounding box
of the first element the selector matches (after `open`), grown by `pad` and clamped to the
document; G3 reads inside that element only, positions measured from the padded top.

- `"crop": "#demo"` — the board frame IS the crop (it draws the element and nothing else, `pad`
  being the margin the frame draws around it). The board side is shot as before.
- `"crop": { "live": "#demo", "board": "section.cta" }` — the board frame draws MORE than the element
  (Home C draws the site header and footer around the form), so the board is cropped too: the first
  match INSIDE the frame, padded and clamped to the frame. Both sides then measure one region.

A selector matching nothing fails the pair — a crop that fell back to the viewport would score two
different regions against each other. `pad` without `crop` is refused, and so is `crop` without
`frame`. Each cropped side's `capture.json` records `crop: { selector, pad, box }`. Home C with
`{ live: "#demo", board: "section.cta" }`: G3 6 rows → 1 (the form, 315 vs 311 — the error state
the harness can reach is not the one drawn), G4 97.11 % → 97.88 %, G2 +45 px for the same reason.

### Rate limit and loading states — why a capture can be INVALID

The app limits `GET /api/tables/*` reads to **100 requests per 60 s per IP**. A template run makes
four passes over one preview — floor, target, live, structure — and exhausts it within the minute:
the later pairs' grids and galleries answer `429`, stay in their loading skeleton, and the skeleton
is SCORED (the assets gallery once gained +1.31 pp on a picture of pulse bars). So:

- **Boot the preview with `RATE_LIMIT_WINDOW_SECONDS=1`.** The caps are unchanged; only the window
  shrinks, for the harness. It is read by the server at boot (`auth-route-utils.ts`), so it goes on
  the command that starts it, never on the capture.
- **Every capture counts its response statuses** (`capture-health.ts`), from the first navigation
  to the shot, overlay click included, and records `requests: { requests, rateLimited,
rateLimitedPaths }` in `capture.json`. **Any 429 makes the capture invalid.**
- **The live side of a frame waits for its loading markers to clear** — the grid's
  `[data-skeleton-row]`, every data island's `[role="status"][data-loading-status]` (language-free, since the
  placeholder's `aria-label` is localised), a lazy
  island's `[aria-busy="true"]` (`LOADING_MARKERS`, held against the files that write them by
  `capture-health.test.ts`) — for up to 10 s after the settle. One still visible in the viewport
  then makes the capture invalid. Not on a board (a drawing), not in console mode (its skeleton
  pages draw loading states on purpose), and never the designed `skeleton` component.

An invalid capture is still written — the PNG is the evidence — and prints:

```
⚠ gallery-a (light) INVALID — 4 of 37 request(s) answered 429 (/api/tables/assets/records) — boot the preview with RATE_LIMIT_WINDOW_SECONDS=1
```

Its manifest carries `invalid` (and `loading`, per selector, when that was the cause), the run
exits 1, and the next run re-shoots it WITHOUT `--force`. `compare-captures.ts` scores a pair with
either side invalid as `invalid-capture` — unscored, out of the mean, the reason in its `note` in
`scores.json` and on its printed line — and fails it under G1 whatever `--require-align` says: it
is not a pair at all. `structure-report.ts` applies the same rule on the live side and fails the
pair with `INVALID — <reason>`. Every capture run ends with its traffic total:

```
requests 412 / 429s 0
```

### A parity run, end to end

First written for the former `crm` template; `<slug>` is any template with a board under
`docs/user-stories/template-apps/canvas/project/`. Ports: the template preview is `5100 + index + 1` (`lsof -i :<port>` first; `PORT=` overrides).
`<run>` is `docs/user-stories/template-apps/<slug>/parity/<date>`, `<scratch>` a scratch folder
outside the repository.

```bash
H=scripts/harness/console-capture
MAP=docs/user-stories/template-apps/<slug>/parity/board-map.json

# 1. fonts + a FLAT scratch copy of the boards ({{accent}} filled with its declared default)
bun run $H/export-board-fonts.ts --out <scratch> \
  --boards-from docs/user-stories/template-apps/canvas/project/<slug>

# 2. seed the template on the board's day, then boot it — with the one-second rate-limit
#    window, or the four passes below exhaust the table-read limit (see "Rate limit" above)
#    Both steps pin the SERVER's clock to the harness's --clock instant (see "--clock" above).
rm -rf src/templates/<slug>/.sovrium
# The preview's admin credentials, as the capture's --env file. `app:template` injects them
# (`previewAuthEnv`, scripts/lib/template-hosts.ts); a template carries no .env.example.
bun -e "import { previewAuthEnv } from './scripts/lib/template-hosts'
const env = previewAuthEnv('<slug>')
console.log('AUTH_ADMIN_EMAIL=' + env.AUTH_ADMIN_EMAIL + '\nAUTH_ADMIN_PASSWORD=' + env.AUTH_ADMIN_PASSWORD)" > <scratch>/<slug>-preview.env
SOVRIUM_DEV_CLOCK=2026-09-24T10:00:00+02:00 SOVRIUM_DATA_DIR=src/templates/<slug>/.sovrium \
  bun run src/cli/index.ts seed src/templates/<slug>/app.yaml --today 2026-09-24
RATE_LIMIT_WINDOW_SECONDS=1 bun run app:template <slug> --clock 2026-09-24T10:00:00+02:00   # :<port>

# 3. floor calibration — two captures of the SAME live render, compared
LIVE="--base http://localhost:<port> --map $MAP --env <scratch>/<slug>-preview.env \
  --clock 2026-09-24T10:00:00+02:00 --dpr 2 --scheme both"
bun run $H/capture-console.ts $LIVE --out <scratch>/floor-a
bun run $H/capture-console.ts $LIVE --out <scratch>/floor-b
bun run $H/compare-captures.ts --current <scratch>/floor-a --target <scratch>/floor-b \
  --diff <scratch>/floor-diff --scores <scratch>/floor.json

# 4. target side — the board frames, both faces proven loaded
bun run $H/capture-console.ts --boards <scratch> --map $MAP --require-board-fonts \
  --clock 2026-09-24T10:00:00+02:00 --dpr 2 --scheme both --out <run>/target-state

# 5. live side (add a second run with --dataset empty against an unseeded instance if the map has one)
bun run $H/capture-console.ts $LIVE --out <run>/current-state

# 6. G1 + G2 + G4
bun run $H/compare-captures.ts --current <run>/current-state --target <run>/target-state \
  --diff <run>/diff --scores <run>/scores.json --floor-from <scratch>/floor.json \
  --require-equal-height --require-align --exemptions <run>/exemptions.json

# 7. G3
bun run $H/structure-report.ts --base http://localhost:<port> --boards <scratch> --map $MAP \
  --env <scratch>/<slug>-preview.env --clock 2026-09-24T10:00:00+02:00 --require-board-fonts \
  --selectors $H/template-selectors.json --out <run>/structure.json --diff
# ...or G3 over what the boards draw (see "Drawn-only" below): add --drawn-only
```

Masks are symmetric by construction (both captures read the same map and the same `--mask`
flags); pass the same `--mask` to steps 3–5 or none at all.

### The run README — `parity/<date>/README.md`

Every run carries one, kept locally with the rest of its folder. Its "How it was run" list starts
from this skeleton; the `requests / 429s` line is copied from the last line each capture step prints, and a run with any
429 is not a result — re-run it on a preview booted with `RATE_LIMIT_WINDOW_SECONDS=1`.

```markdown
# <slug> parity run — <date>

**Verdict: <parity-done | not parity-done>.** G1 <n/N>, G2 <n/N>, G3 <n/N>, G4 <n/N>. Corpus mean <x> %.

## How it was run

- `sovrium seed src/templates/<slug>/app.yaml --today <day>`, then the preview on :<port> with
  `RATE_LIMIT_WINDOW_SECONDS=1`; server clock `SOVRIUM_DEV_CLOCK=<iso>` on both (`app:template
--clock <iso>`), or "server on the real clock" when the engine does not read it.
- Requests / 429s: floor-a <r> / 0, floor-b <r> / 0, target <r> / 0, live <r> / 0; structure
  pass: no `INVALID` pair.
- Boards: `docs/user-stories/template-apps/canvas/project/<slug>`, exported flat;
  `--require-board-fonts` passed.
- Both sides: `--clock <iso> --dpr 2 --scheme both`, `../board-map.json`.
- G4 floor: <how it was calibrated>.
- G3: `structure-report.ts --selectors template-selectors.json --diff [--drawn-only]`; unrendered
  stamps skipped per pair, copied from each page's `unrendered stamps` line.
- G3-text: <n> of <N> pairs at 0, copied from the report's last line; per pair below.

## Masks and exemptions

## Gates per pair

<one row per pair: G1, G2 Δh, G3, G3-text, G4>

## G3-text per pair

- `<pair>` G3-text <d> of <runs> board run(s): <kit>#<rank> run <i> "<text>" <field> <board>→<live>; …
  (copied from the page's `G3-text` block; `structure.json` → `diff[].textDiffs` has every run)
```

### What G3 compares in template mode

`template-selectors.json`:

```json
{
  "section": { "board": ".f [data-kit]", "live": "[data-component-type]" },
  "name": { "board": "data-kit", "live": "data-component-type" },
  "unstamped": {
    "live": "[data-island]:not([data-component-type]), [data-component]:not([data-component-type])",
    "names": ["data-component", "data-island"],
    "hooks": {
      "data-component": [
        "alert",
        "code-block",
        "cta",
        "docs-article-header",
        "docs-contribution-footer",
        "docs-last-updated",
        "icon",
        "markdown"
      ]
    }
  }
}
```

Each side is read as a TREE of components, and the pure layout wrappers are descended before
anything is ranked: a `container`, `flex`, `grid` or `split-pane` with components inside it is
replaced by those components, on both sides alike (`contentNodesOf`, `template-mode.ts`; the
wrapper list is the catalogue's `layout` category minus the two drawn surfaces, `card` and
`sidebar`). Without it a live app that wraps its sidebar and main column in one layout
`container` reads as ONE node against the board's siblings, and every pair fails G3 before a
component is compared — the run of 2026-09-26 on the former `crm` template. An element with no type stamp is never a
node, so it is descended through implicitly.

A "section" is then a content component, its name is the attribute value, and components pair by
`(name, rank)` — the n-th `kanban` against the n-th `kanban`. Each row compares height, position
and the count of components nested inside it. On the board side the selector is evaluated from the
pair's frame, so other frames never leak in.

**Overlays through `aria-controls`.** An open record drawer is a fixed, PORTALED panel; the
component that names it stays in the tree as a `display: none` host carrying `aria-controls` → the
panel's id. Read in place, that host is a zero box. So a node with NO AREA (width × height = 0)
whose `aria-controls` names an element that has area and is neither `display: none` nor
`visibility: hidden` takes that element's top and height (`resolveControlledGeometry`,
`template-mode.ts`), and its row prints `via aria-controls (console)`. A visible node keeps its own
box even when it names a panel (a toggle button is the button, not its menu), and a zero-box host
whose target is missing or hidden keeps its zero box — which reads as the difference it is.
What the panel holds comes back with it: a component stamped INSIDE the portaled panel (a dialog's
form) is read as a top-level node, so a redirecting host adopts every top-level node whose nearest
panel ancestor is its own panel, and their stamped count joins its drawings. Adoption rides on the
redirect — a host with no `aria-controls` adopts nothing, which is why an open `dialog` still reads
at 0 px with its form beside it until the engine stamps `aria-controls` on the dialog host.
Applies with and without `--drawn-only`; console mode never reads this tree.

`unstamped` (live side, optional) reads a component the renderer drew WITHOUT its type stamp — an
island placeholder carrying only `data-island` or `data-component`. It pairs like any other node,
named by the first of `names` it carries, and its row reads `unstamped (console)` and is never
clean: the component is there, the stamp is what is missing. Without it such a node is invisible
and the board's counterpart reads as missing live.

#### `unstamped.hooks` — markers that are not components (DEC-211 point 4)

DEC-211 puts the type stamp on every island host and exempts one thing: **a `data-component` hook
that renders no component**. The `[data-component]` half of `live` finds those too — the markdown
article wrapper (`markdown`), the docs chrome inside it (`docs-article-header`,
`docs-last-updated`, `docs-contribution-footer`) and the `:::` directive blocks the markdown renderer
writes (`alert`, `code-block`, `cta`, `icon`). Before this list each of them read as a component
missing its stamp.

The rule is an **allow-list**, not a narrower selector, because the half still finds real
components: `record-field` and the static `file-upload` are written with `data-component` and no
stamp. Dropping the half would make them invisible — their board counterparts would read as missing
live; the allow-list keeps them reading `unstamped (console)`, which is the finding. The docs
sidebar and table of contents are not on the list: DEC-205 stamps them `sidebar` and `toc`.

`hooks` maps an attribute of `names` to its hook values. A bare node carrying one is left out of the
tree and counted per value, and every template page prints the count whatever its verdict:

```
unstamped hooks                  excluded markdown 1, alert 2 (DEC-211 point 4)
```

`none` is printed at zero, so a reader always sees the scope. `structure.json` keeps each live
side's `unstampedHooks`. `template-selectors.test.ts` reads `src/presentation` and fails on a hook no
renderer writes (a dead entry) and on a hooked value written OUTSIDE the markdown renderer — a
component renderer writing `data-component="alert"` without a stamp must stay visible, not be
filtered. Adding a value means showing it renders no component, in that file's writer list.

#### Unrendered stamps — a stamp with no box is not paired

A stamped node whose box has **zero width OR zero height**, and which no `aria-controls` redirect
gave a box, is skipped on BOTH sides before anything is ranked (`renderedNodesOf`,
`template-mode.ts`). Its rendered descendants take its place (a zero-height wrapper can still hold
visible children), and it leaves every ancestor's nested count. Two shapes it exists for:

- the closed sidebar drawer's marker, `<span data-island="sidebar-drawer"
data-component-type="drawer"/>` — 0 px tall, 211–390 px wide. Paired by rank, it took the board's
  618–1138 px record drawer on every desktop drawer pair of the 2026-09-30 run and left the live
  record drawer unmatched, cascading `order` through every row between;
- a `display: none` element (0 × 0) — on a phone, the hidden aside's sign-out `button` took the
  board's first `button`.

Never silent: every template page prints what each side skipped, `none` included, and
`structure.json` keeps each side's `unrenderedStamps`:

```
unrendered stamps                skipped live dialog 1, drawer 1; board none
```

An UNSTAMPED node is kept box or not — a missing stamp is a finding, not noise. A board that draws
a component at 0 px is therefore drawing nothing G3 compares; draw what is visible.

#### G3-text — the type inside each paired component

G3 compares BOXES. A KPI whose figure is drawn at 22 px medium and rendered at 30 px semibold sits
in the same 82 px card, so the row is clean and the difference only reaches the pixel score — the
2026-10-01 run measured 90 % of the clean pairs' mismatched pixels as block-level differences of
exactly that kind. So every component also carries its TEXT RUNS (`text-metrics.ts`): each element
with visible text of its own, read with its computed `font-size`, `font-weight`, `color` (painted
through a 1 px canvas, so `oklch()`, `color(srgb …)` and `rgb()` all come back as sRGB hex),
`line-height`, `text-transform`, and the height of the text's own box. A run belongs to its nearest
component; a paired kit compares its whole subtree.

- **Pairing, per paired kit**: the runs are aligned on their copy first (a longest common
  subsequence), then the runs between two anchors pair in order — so "38" drawn meets "83" computed,
  and the entry carries both strings.
- **Drawn-only, always**: only the runs the BOARD draws are compared. A live-only run (a caption,
  a helper line) is not reported; a board run the page does not show is, as `missing`.
- **What differs**: size beyond 0.25 px, any weight, a colour more than 2/255 on a channel (alpha
  included), a different `text-transform`, a text box more than 1 px taller or shorter, and
  `line-height` only when the run WRAPS on either side — on one line it moves no glyph, and counting
  it flagged every label of the former `crm` template's otherwise identical sidebar (20.25 vs 21.21 px). Text under one of
  the pair's `mask` selectors is not read; hidden and 1 px (screen-reader) text neither.
- **Reported apart**: every template page prints a `G3-text` block (`0 of 12 board run(s) differ` at
  the pass), the first 12 differing runs, and the run ends with `<n> of <N> page(s) are G3-text 0`.
  It never enters `structural` and never changes the exit code, so a G3 verdict reached before it
  existed keeps its meaning. `structure.json` → each `diff[]` page carries `textRuns` and `textDiffs: [{ kit,
rank, run, text, liveText?, fields, board, live }]` (text clipped to 40 characters); each side's
  sections keep their `texts`, so `--from` re-diffs it.

The check of 2026-09-30 on the former `crm` template (the 2026-10-01 seeded data, `--drawn-only`): `deals-a` stays
`structural 0` and now reads `G3-text 78 of 97`, among them `kpi (other)#0 run 1 "€701 500" fontSize
22px→30px, fontWeight 500→600, height 29px→40px` on all four KPIs, and every label `12px→11px`.

### The stamp vocabulary — DEC-183

`docs/user-stories/decisions.md` DEC-183 settled it: **the stamps stay; the harness maps.**
`data-component-type` names the rendered surface, and for two components that surface is not the
type literal the board's `data-kit` uses. The map is `stamp-vocabulary.ts`, the one place it
lives: board kit type → the live stamps that draw it.

| Board `data-kit` | Live `data-component-type`  | Evidence                                                                                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table`          | `table`, `data-table`       | DEC-183. The record-bound grid is stamped `data-table` (`island-data-components.tsx`); a static `tableRows` table keeps `table`. Template runs that paired a board `table` with a live `data-table`: assets, blog, company-os, content-calendar, crm (`2026-09-26b`), events, expenses, helpdesk, intranet, inventory, people, projects |
| `timeline`       | `timeline`, `data-timeline` | DEC-183. The record-bound Gantt is stamped `data-timeline` (`island-data-components.tsx`); the structural rail keeps `timeline`. Runs: content-calendar, projects                                                                                                                                                                       |

Template G3 ALWAYS pairs through it — at collection and on `--from` re-diffs of a template report
— and never in console mode, whose rows are `<h2>` titles. The live side is canonicalised into board
vocabulary, rows are named by the board type, and a row paired through the map prints `live
data-table` so the surface is still named. `structure.json` keeps the raw live stamps.

A live name that is NOT a stamp is not a vocabulary difference and is deliberately absent:
`record-drawer`, `sidebar-drawer`, `auth-form` (island markers), `docs-sidebar-nav`,
`markdown-toc`, `markdown` (`data-component` hooks DEC-205 replaces with `sidebar`, `toc`, …).
Mapping them would hide a missing stamp. The unit test holds every row to the component catalogue
or to a stamp the renderer literally writes, and refuses a live stamp claimed by two board types.

### Drawn-only — `--drawn-only`

A board stamps only the components it DRAWS (card, button, code, table, list…); the renderer
stamps every text, link, icon and container. Unfiltered, every live `text` reads as a component
the board is missing, so `structural 0` is unreachable — every template run of
2026-09-26/27 failed G3 on exactly that.

With `--drawn-only` (template mode, `structure-report.ts` only), after the layout wrappers are
descended, each live node whose type — mapped through the vocabulary — is in the SET of types the
pair's board stamps (any depth) is kept, its nested count recounted over drawn types; any other
stamped node is descended through, so a drawn `button` inside a `text` surfaces in its place, and
dropped when nothing drawn is inside. Unstamped nodes are always kept. The board side is never
filtered. Without the flag the report is what it was. Both run on the tree AFTER the unrendered
stamps are skipped (above), so an unrendered node is counted there, never in `excluded`; the SET of
drawn types is still read off the board's full stamped tree.

The report still says what was left out: each page prints `drawn-only  live 12 of 35 component(s)
compared; excluded text 20, link 9, icon 4`, and `structure.json` carries `"drawnOnly": true` plus
each live side's `{ unfiltered, excluded }`.

**Why a flag, not a pair-map key.** The mode describes how the canvas draws — every template
board stamps drawn components only — not one screen, so it is a run-level choice like G1–G4's
`--require-*`, and it is written into `structure.json` beside the result it produced. A key in the
committed, versionless pair map would silently change what an existing map's G3 means between two
runs. It is a COLLECTION-time mode: the filter needs each live node's children, which the flat
rows in `structure.json` do not keep, so `--from --drawn-only` re-diffs only a report collected
with it, and refuses the others rather than approximate.

### Known preconditions outside this harness

- `--require-board-fonts` fails until the template boards declare `@font-face` for
  `Geist Variable` / `Geist Mono Variable` (files `geist-var.woff2` / `geist-mono-var.woff2`,
  written by `export-board-fonts.ts`). The product paints Geist since the shadcn flip; boards
  still drawn in IBM Plex Sans / JetBrains Mono (`plex-sans-var.woff2` /
  `jetbrains-mono-var.woff2`) fail the check until they are repainted, and identical renders
  cap below 99 % while the two sides rasterise different outlines.
- Fonts are NEVER committed into `docs/**/canvas/project/`: `export-board-fonts.ts` writes them
  into the scratch copy only.

## Console parity — the console boards against the parity host

The console design canvas (72 boards) is measured with TEMPLATE mode against the parity host
(`behaviour/parity/`), whose console shows the names, rows and states the boards draw. **The boards
are not in this repository**: `--boards <dir>` names the folder holding their `*.dc.html` files and
their `canvas.json`, and it is required for every run but `--serve`. A run whose folder is absent, or
disagrees with the map (a selected pair's board missing or drawn at another size, a board no pair
names), stops before it boots (`boardFolderProblems`, `parity-console-plan.ts`). One command runs it:

```bash
bun run parity:console -- --date 2026-10-16 --boards <dir>               # every measurable pair
bun run parity:console -- --date 2026-10-16 --boards <dir> --only main   # one pair (repeatable)
bun run parity:console -- --date 2026-10-16b --boards <dir> --skip-setup --only s5-overview-attention-empty
bun run parity:console -- --date 2026-10-16c --boards <dir> --empty --only r3-records-empty
bun run parity:console -- --serve            # no boards needed: boot + set up, print address and env file
```

It boots the host from a temp copy (seed `--today 2026-10-15`, clock `2026-10-15T10:00:00Z`,
one-second rate-limit window, SMTP configured so the recovery pages exist; `--ai mock` for the
assistant), runs the host's `setup` blocks, writes `parity-runtime.json` (teams and the ban — the
API takes a user id, a scenario `request` cannot), then the runbook above: boards exported with
`--console-frames`, floor-a/floor-b, target, live, G1/G2/G4, G3 `--drawn-only`. It writes
`console/parity/<date>/{scores.json,structure.json,README.md}` and the PNGs beside them locally: the
whole dated folder is gitignored.

What the console adds to template mode (`console-pairs.ts`, `console-state.ts`):

- **The frame is the board's `.screen`.** Every console board draws one screen under a 24 px
  annotation strip; `export-board-fonts --console-frames` marks it `.f` in the scratch copy and
  declares the product's faces (the boards declare none). Viewports: 1440×876, 1024×876, 390×820.
- **`live-only`** + `reason` (and `clock-sensitive` for the pages whose events carry wall time):
  named in the map, never captured, listed in the run README.
- **`state`**: a list of steps in the behaviour scenario vocabulary (`click`, `fill`, `check`,
  `waitFor`, `use: openPalette`…), run on the live page after it settles, in both the capture and
  G3. A quote is reached by its number, searched or picked on the grid's first page, never by id
  (quotes is a scope table, ids change per seed).
- **`language`**: the signed-in account's console language for the pair, restored to `en` after.
- **`signIn: viewer`**: the seeded `admin-viewer` (`SEED_VIEWER_*` in the env file).
- **Datasets**: `seeded` (seed + setup + runtime state), `seed-only` (`--skip-setup`), `empty`
  (`--empty`, unseeded).
- **G3 kinds** (`console-selectors.json`): the boards stamp nothing, so each kind names a board
  selector and a live one; both pages are stamped `data-parity-kind` before G3 reads them. A kind
  marked `"overlay": true` (`drawer`, `dialog`) is lifted to the top level wherever the DOM mounts
  it (`hoistOverlays`, `console-pairs.ts`), and its host loses its drawings and texts: the CSV
  import dialog is mounted inside the grid toolbar. A dialog is read off its panel
  (`data-slot=dialog-content`, which also finds a native `<dialog>`), never off a full-viewport
  `role=dialog` positioner; a filter chip's value pill is not a `badge`. While a `backdrop` (an
  open modal's scrim: `.overlay` on a board, the `*-overlay` slots live) is visible, only what sits
  inside an overlay kind is stamped, on both sides, and the per-side line counts the rest as
  `behind a modal`: a board paints the page behind a sheet as a blurred picture, the live page
  renders it for real. An `inert` subtree is never stamped; `aria-hidden` is not the signal (Base UI
  hides everything outside the topmost modal popup, a sheet included when its menu is open).

The map is `console/parity/board-map.json`, the folder's one committed file.
`console-pairs.test.ts` holds what it says on its own
(it parses whole, names each board once, measures only their three screens); each run holds it
to the boards folder it is given.
