# US-ADMIN-CONSOLE-DASHBOARD-FOOTPRINT: the Footprint console page

> **Feature Area**: Native Admin Dashboard — the last row of the console's Instance group (`/_admin/footprint`)
> **Schemas**:
>
> - Response (API model) — `src/domain/models/api/admin/footprint/overview.ts` (`footprintOverviewResponseSchema`)
> - Sidebar row — `src/admin/config/components/console-shell-frame.ts` (the `data-nav-footprint` row, straight after Glossary)
> - Config reference — `src/admin/config/pages/data/dashboard-data-footprint.page.json` (path `/footprint`, mounted by `footprint.ts` beside it)
> - Application reference — `src/application/use-cases/admin/get-footprint-overview.ts` (the envelope every region reads)
> - Presentation reference — `src/presentation/islands/kpi/use-kpi-system-value.ts` (`useKpiSystemValue` — the shared-fetch `valuePath` / `valueTemplate` binding the eight tiles use)
>
> **API Routes**: `GET /api/admin/footprint/overview` — admin-tier-guarded (anonymous + non-admin → 404 per S1).
> **E2E Specs**: `specs/admin/console/dashboard/footprint.spec.ts`
> **Related**: `US-ECOCONCEPTION-FOOTPRINT-TELEMETRY` (the endpoint this page reads — its panel contracts, counter semantics and `telemetrySource: 'local'` guarantee are specified there, `specs/footprint/overview.spec.ts`), `US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV` (the sidebar that names this page), `US-ADMIN-DASHBOARD-SHELL` / `US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA` (the persistent shell the page renders inside)
> **Decision**: [ADR-013](../../../../../architecture/decisions/013-ecoconception-as-platform-property.md) (ecoconception is a platform property; D6 forbids a score before a measurement, and Verification #4 requires the surface to cite its measurement source), [ADR-023](../../../../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md) (experience-first default, eco opt-in), [ADR-022](../../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) (the console is a read-only operational data console)
> **Status**: `[x]` Complete — every criterion below and the regression pass against the live page

---

## Overview

`/_admin/footprint` is a page of the console's Instance group whose rows are not objects the operator created: it describes the **instance**. It answers two questions an operator actually has — _what did this thing consume?_ and _which levers is it running under?_ — and keeps them apart, because conflating them is how a footprint page turns into a badge.

The page reads **one** envelope, `GET /api/admin/footprint/overview`, and lays it out in three regions ordered **measured → measured → declared**:

| Region            | Kind         | Holds                                                                                                      |
| ----------------- | ------------ | ---------------------------------------------------------------------------------------------------------- |
| **Measured**      | measured     | 8 `kpi` tiles: response grades, page-cache outcomes, and this process's own CPU / memory / uptime          |
| **Storage**       | measured     | the top-3 consumers, every row citing the **instrument** that produced its byte count                      |
| **Configuration** | **declared** | the 8 `ECO_*` levers in force, each attributed to the operator, to `ECO_MODE`, or to the platform fallback |

Each region closes with a provenance caption stating which kind it is. The captions are load-bearing prose, not decoration: without the measured/declared distinction _in words_, a page of uniform panels reads as a certification of posture rather than a report of consumption. `ADMIN-DASHBOARD-FOOTPRINT-001` asserts both the ORDER and the captions for exactly that reason.

The page is deliberately **not** an ecoconception score. RGESN evaluates a design _process_ and yields a product-level fact identical on every install of a given version, so it is published documentation rather than per-instance telemetry; the page closes with one outbound link to that review instead of rendering a number that would imply it was measured _here_.

### Dogfooding (ADR-022)

Built entirely from generic config components — eight `kpi` tiles and two `dataSource.system` `table`s — over one endpoint. All eight tiles share **one** fetch, because `useKpiSystemValue` keys its query on the endpoint alone (not on the per-tile `valuePath` / `valueTemplate`), so TanStack Query collapses them into a single in-flight request and one cache entry.

### Two mechanical traps the surface is written around

1. **`valuePath` coerces with `Number()`.** A `null` resolves to the neutral em-dash correctly, but a non-numeric STRING does not: `Number('A')` is `NaN`, which the island _also_ maps to the neutral em-dash. A grade tile bound with `valuePath` therefore renders `—` **forever**, including when a real grade exists — and it type-checks, compiles, and fails no other test. `Response grade` is bound with `valueTemplate`, which passes strings through, and `ADMIN-DASHBOARD-FOOTPRINT-003` pins the letter so the "simplification" back to `valuePath` cannot land silently.
2. **`table` has no static-rows binding.** Both tables must read from the endpoint. The storage rows and the lever rows are already in the same envelope, so both do.

Neither table has a toolbar beside it, and that is deliberate: a table draws none by itself, and these two short reference lists need no filter, column picker or export.

### Security (S1 + S4)

The page mounts inside the admin console, and the endpoint behind it is admin-tier-guarded: anonymous and `member` callers receive **404** on `GET /api/admin/footprint/overview`, never 401/403. That guard is owned and asserted by `US-ECOCONCEPTION-FOOTPRINT-TELEMETRY` and by the console shell's own mount specs. The tiles degrade calmly on a denied read (label + neutral em-dash, never a raw error region), as every system-source KPI does. The envelope is a scalar allow-list plus env-var **names and values** — never a secret, never a raw DB row (S4).

### Vision alignment (docs/vision/VISION.md)

A self-hosted operator owns the machine the software runs on, so they are the only person who can act on its consumption — and the only one who can be misled by a fabricated figure. Publishing the raw inputs (CPU-seconds, resident bytes, `Content-Length` means) rather than a derived `gCO2eq`, citing the instrument behind every byte count, and refusing to report a rate over a cache that was never consulted are all the same commitment: the console reports what it measured, and says so when it measured nothing.

---

## US-ADMIN-CONSOLE-DASHBOARD-FOOTPRINT: An operator sees what this instance consumed, and which levers decided it

**As a** Sovrium admin, **I want to** open a Footprint page that separates what this instance actually **measured** from what I have **declared** in its configuration **so that** I can act on real consumption — and can tell a figure nobody took apart from a figure that came back zero — instead of reading a green badge that certifies a posture nothing verified.

### Behavior contract

| Concern                | Contract                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Destination            | `/_admin/footprint` renders inside the persistent shell with an `h1` "Footprint"; the flat sidebar frames it, and its `data-nav-footprint` row is the last of the Instance group, `aria-current="page"` when open                                                                                                                                              |
| Region order           | Exactly three `section[aria-label]` landmarks, in document order: **Measured**, **Storage**, **Configuration**. The order is the page's argument — measured before declared — so it is asserted as a sequence, not a set                                                                                                                                       |
| Provenance captions    | Each region closes with a caption stating its kind: Measured ("Measured by this process since it started…"), Storage ("Each row names the instrument behind its number…"), Configuration ("Configuration is declared, not measured…")                                                                                                                          |
| Measured tiles         | 8 `kpi` tiles: Response grade · Responses graded · Mean response size · Cache hit rate · Cache size · Memory · CPU time · Uptime — all sharing ONE fetch of `GET /api/admin/footprint/overview`                                                                                                                                                                |
| Live runtime readings  | `Memory`, `CPU time` and `Uptime` always carry a real reading — a live process always has a resident size, a CPU total and an uptime, so an em-dash there means the binding broke. They are the positive control that makes the nullable tiles' em-dash meaningful                                                                                             |
| Grade renders a LETTER | `Response grade` renders one of `A`–`G` (via `valueTemplate`). It must NEVER render the neutral em-dash while `Responses graded` is non-zero — the failure a `valuePath` binding produces silently                                                                                                                                                             |
| Nullable ≠ zero        | `Cache hit rate` renders the neutral em-dash `—` when `pageCache.hitRate` is `null` (no cacheable render yet) and **never `0%`**; it renders `50%` after exactly one cacheable hit and one cacheable miss (bypasses excluded from the denominator)                                                                                                             |
| Storage provenance     | The `Storage consumers` table exposes columns Resource / Type / Size / **Measured by** (sizes in byte units — `72 KB`, never `74K`), and each row renders the HUMAN label for its instrument (`Database table`, `SQLite dbstat`, `PostgreSQL catalog`, `Storage adapter`, `Not available`) — never the raw wire enum                                           |
| Lever provenance       | The `Eco levers` table exposes columns Setting / In force / **Decided by**, reads each lever in words with its env var VERBATIM as the caption, and distinguishes a value the operator set (`You set it`) from one the platform fell back to (`Platform default`) or one `ECO_MODE` decided (`ECO_MODE`) — never the raw `explicit` / `eco-mode` discriminator |
| RGESN is a LINK        | The page closes with an outbound `data-testid="admin-footprint-rgesn-link"` to the published review (`target="_blank"`, `rel` carrying `noopener`), preceded by the lead-in explaining that ecoconception is a design practice and is therefore not scored here                                                                                                |
| No visual baseline     | Console surfaces are config-driven and churn pixels on every design-token tweak; the structural catch is the three region landmarks + the two named tables (`overview.spec.ts` carries no baseline either)                                                                                                                                                     |

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                               | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-FOOTPRINT-001        | The Footprint page (`/_admin/footprint`) renders inside the shell with exactly three region landmarks in document order (Measured, Storage, Configuration), each closing with the caption that says whether its figures are measured or declared                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-002        | The Measured region renders all eight tiles, and the three process-usage tiles carry real readings rather than the neutral placeholder: `Memory` formats as a byte string, `CPU time` and `Uptime` are not the em-dash and read as an elapsed time (`8.1 s`, `1 min 45 s`), never a bare count of seconds, and no tile leaks `NaN`, `undefined` or a raw failure string | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-003        | `Response grade` renders one of `A`–`G`, and `Responses graded` is non-zero, so neither a `valuePath`-bound tile stuck on `—` nor a letter shown against nothing measured can pass                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-004        | With only authenticated (bypassed) renders, `Cache hit rate` shows `—` and never `0%`; `Cache size` reads a real byte figure off the SAME envelope as the positive control proving the shared fetch resolved                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-005        | After exactly one anonymous miss and one anonymous hit (pinned against the `X-Render-Cache` header as the oracle), `Cache hit rate` renders `50%`. A bypass-inclusive denominator would give 33% or less                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-006        | The `Storage consumers` table exposes Resource / Type / Size / Measured by; a seeded table appears as a row rendering `Database table`, its size in byte units, and a named instrument; no raw enum (`sqlite_dbstat`, `pg_total_relation_size`, …) reaches the operator                                                                                                 | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-007        | The `Eco levers` table exposes Setting / In force / Decided by, names levers by env var verbatim, attributes an explicitly-set `ECO_PAGE_CACHE_MAX_MB=8` to `You set it` and an untouched `ECO_MODE` to `Platform default`, and leaks no raw discriminator                                                                                                              | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-008        | The closing `admin-footprint-rgesn-link` is an outbound link to the published RGESN review with `target="_blank"` and a `noopener` `rel`, preceded by the lead-in stating that ecoconception is a design practice rather than runtime state                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-REGRESSION | An operator reaches Footprint through its own sidebar row, finds the old Analytics tab address opening Analytics, reads the ordered regions and their captions, the eight tiles with a live grade, the cache rate moving from nothing-measured to a real rate, and every storage row and lever citing its source                                                        | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-009        | The `/_admin/footprint` address is the Footprint page itself: it answers 200 where it stands, with or without a query, and opening it keeps the address and the query                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-011        | The sidebar names Footprint once, in its own row leading to `/_admin/footprint`; the Analytics row leads to Analytics, which holds no Footprint half, and following the Footprint row marks it current instead                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-012        | The CPU and uptime tiles read as one compact elapsed time (`8.9 s`, `2 min 49 s`, `1 h 05 min`), never as a raw count of seconds like `8.942`, and a storage row reads its size in binary units (`74 KB`), never as an SI compact figure like `74K`                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-013        | Footprint is a page of its own at `/_admin/footprint`, a row of the Instance group straight after Glossary, and an old `/_admin/analytics?tab=footprint` address simply opens Analytics (200, no redirect, no Footprint body)                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-014        | The grade tile is named Response grade and explains its scale under the value                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-015        | Each eco setting reads in words with its environment variable as a caption, and its value reads in words too                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-016        | No storage row prints a path of the host: a file reads by its name alone                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-FOOTPRINT-017        | On a wide screen every explanatory paragraph keeps a readable measure: at most about 75 characters on its longest line                                                                                                                                                                                                                                                  | ✅     |

> `-010` is retired and its id is not reused.

### Footprint is a page of its own (`-009`, `-011`, `-013`)

Footprint describes the instance, not its audience, so it is not a half of Analytics: it is a page at `/_admin/footprint`, a row of the Instance group straight after Glossary, answered whether or not the app declares `analytics`. An old `/_admin/analytics?tab=footprint` address is not redirected: it opens Analytics, which ignores the parameter.

The grade tile's legend (`-014`) is true to the grader: `X-Eco-Index` grades a response's transfer size, A to G, and nothing else.

### E2E spec ID → file mapping

| Spec ID range                                                     | Spec file                                         |
| ----------------------------------------------------------------- | ------------------------------------------------- |
| ADMIN-DASHBOARD-FOOTPRINT-001 .. -009, -011 .. -017 + -REGRESSION | `specs/admin/console/dashboard/footprint.spec.ts` |

### Why the nullable tiles earn their own assertions

Two of the Measured tiles can legitimately have nothing to show, and both degrade to the same neutral em-dash the island renders for a _failed_ fetch. That collision is the whole reason they are specified separately rather than folded into a "the tiles render" assertion:

- **`Cache hit rate`.** `0%` and `—` are not two spellings of the same fact. `0%` reads as _the cache ran and never hit_ — an operator's cue to raise a budget or widen cacheability, when in truth nothing was ever asked of the cache and there is nothing to tune. `-004` states the rule from the empty end (where `0/1`, `0/2` and every other bypass-inclusive arithmetic collapse to the same `0`, so refusing to report a rate is the _only_ discriminator) and `-005` states it from the measured end, with exactly one hit and one miss so the correct denominator and every wrong one disagree.
- **`Response grade`.** The letter is the tile's whole content, and the coercion that would erase it is invisible: `Number('A')` is `NaN`, `NaN` is neutral, neutral is what "nothing measured yet" looks like. `-003` therefore asserts the letter AND a non-zero `Responses graded`, so a grade shown against nothing measured (which ADR-013 D6 forbids) fails just as loudly as a grade that vanished.

Because a denied or failed fetch also produces `—`, `-002` and `-004` each carry a **positive control** — a non-nullable field off the same envelope (`Memory`, `Cache size`) that must render a number. Without it, the em-dash assertions would pass just as happily against a page whose shared fetch never resolved.

### Implementation References

- **Surface**: `src/admin/config/pages/data/dashboard-data-footprint.page.json` (intro + three regions + the RGESN link, drawn inside the `console-shell` component), mounted by `src/admin/config/pages/data/footprint.ts`
- **Sidebar row**: `src/admin/config/components/console-shell-frame.ts` — label, `leaf` glyph and the `data-nav-footprint` test id; the command palette's entry is in `src/admin/config/components/console-shell-palette.ts`
- **Endpoint**: `GET /api/admin/footprint/overview` — `src/presentation/api/admin/footprint-overview.ts` over `src/application/use-cases/admin/get-footprint-overview.ts`
- **API model**: `src/domain/models/api/admin/footprint/overview.ts`
- **Tile binding**: `src/presentation/islands/kpi/use-kpi-system-value.ts` (`valuePath` / `valueTemplate`, shared-fetch dedup, neutral degrade) + `src/presentation/islands/kpi/kpi-compute.ts` (`percentage` with `scale: '100'`, `bytes`)
- **E2E Spec**: `specs/admin/console/dashboard/footprint.spec.ts`

---

## Out of scope

- **The endpoint's own contract** — panel shapes, counter semantics, the shared counter epoch, the `telemetrySource: 'local'` no-SaaS guarantee and the cross-dialect storage sizing all belong to `US-ECOCONCEPTION-FOOTPRINT-TELEMETRY` (`specs/footprint/overview.spec.ts`). This page consumes that envelope; re-asserting it here would duplicate coverage and cost a server boot per assertion.
- **An ecoconception score.** Not deferred — refused. An RGESN result is a product-level fact identical on every install of a given version, so rendering it per instance would imply it was measured here; the page links to the published review instead.
- **A `gCO2eq` figure.** The runtime panel publishes the raw INPUTS a carbon model needs (CPU-seconds, resident bytes, uptime) rather than a conversion: CPU-seconds → watts needs a TDP and a utilisation model the binary cannot know on a shared vCPU, and the moment a `gramsCO2eq` field exists it becomes the figure everyone quotes regardless of how it was derived (ADR-023 D6).
- **A time series / period selector.** The tiles read since-boot counters, and the counters reset when the process restarts. A windowed variant needs persistence the footprint path deliberately does not have.
- **Editing the levers from the console.** Eco levers are env vars (ADR-013 D2) read at request time; the console is a read-only operational data console (ADR-022) and there is no `app.eco.*` AppSchema field to edit.

## Dependencies

- **`US-ECOCONCEPTION-FOOTPRINT-TELEMETRY`** — the endpoint and every panel contract this page renders. If a panel's shape changes there, the tiles bound to it change here.
- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — the sidebar whose Instance group holds this page's row.
- **`US-ADMIN-DASHBOARD-SHELL`** / **`US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA`** — the persistent shell the page renders inside; the sidebar row is URL-derived so it composes with the SPA content-swap and back/forward.
- **`US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE`** — the `dataSource.system` KPI binding (`valuePath` / `valueTemplate`, shared-fetch dedup, neutral degrade) all eight tiles rely on.

## Implementation Notes

- The page is **config-only**: one page file and one sidebar row. No route, no schema, no island.
- **Standing design rule — native `icon` (Lucide) glyphs only, never emoji** — the sidebar row's glyph comes from the same set as its siblings', so the page reads in the same design language.
- The provenance caption is a **sibling `text` component**, not a slot inside the cards: `kpi` accepts a `content` field at decode time but neither the island nor the card ever reads it, so a caption written there would be silently dropped. One caption per region also reads better than the same sentence repeated on eight cards.
- The regression's final phase reboots the server, because the page-cache counters are per-process and the earlier phase deliberately spends that process producing only bypasses. It must **sign out** after the reboot: the session cookie survives, and the cache bypasses any request carrying one — so without the sign-out the "anonymous" renders are bypasses and the 50% never materialises. That ordering constraint is the one thing the standalone `-005` gets for free by never signing in.
