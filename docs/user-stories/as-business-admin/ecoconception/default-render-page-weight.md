# Ecoconception — Default-Render Page Weight

> **Feature Area**: Operations / Sustainability — empirical ceiling on the render every visitor receives
> **Schema**: _N/A — this is a platform invariant measured against a spec-owned config, not an operator knob. It introduces no AppSchema field and no `ECO_*` env var. See [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2._
> **API Routes**: _N/A — the budget is measured over page renders, not over an endpoint._
> **Use Cases**: `src/presentation/render/page/page-document-assembly.tsx` (the render whose output is weighed); `src/presentation/islands/island-client.tsx` (the island runtime whose chunk requests dominate regime B)
> **E2E Specs**: `specs/ecoconception/default-render-page-weight.spec.ts`
> **Pattern**: [docs/architecture/patterns/ecoconception.md](../../../architecture/patterns/ecoconception.md)

---

## Overview

[`ADMIN-ECO-LOW-DATA-MODE-005`](low-data-mode.md) budgets the **low-data** variant, and low-data mode is
`ECO_LOW_DATA_DEFAULT=off` by default
([ADR 023](../../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md)).
This story budgets the **default** render — what every visitor to every Sovrium app downloads.

The ceiling is **empirical**: the weight is measured first, and the ceiling is written above it with
a stated margin. It is not a target, and not a claim that the weight is good.

**Critical platform properties**:

- **Stated basis** — decoded (uncompressed) response-body bytes of the HTML document plus every
  sub-resource that arrived up to the `load` event. A budget whose basis is unstated cannot be read.
- **Two regimes** — an island-free render and a one-island render differ several times over. One
  ceiling covering both would sit above the larger and let a large regression pass on the smaller.
- **A ratchet, not an endorsement** — a change that makes a page lighter lowers the ceiling in the
  same change.

---

## US-ECOCONCEPTION-DEFAULT-RENDER-PAGE-WEIGHT: empirical ceiling on the default render

**As a** business admin,
**I want to** hold the default render of a Sovrium page to a measured, enforced
weight ceiling,
**so that** a payload regression fails a test instead of reaching every visitor
of every app I deploy.

### GIVEN — a Sovrium app booted with no `ECO_*` override

The default posture, per ADR 023: `ECO_LOW_DATA_DEFAULT=off`, so the FULL
variant is served. Two page shapes are weighed, identical except for one
component:

- **Regime A — island-free.** The page body is a single `text` component. The
  browser fetches the HTML document, the compiled stylesheet, and one client
  script. No island mounts and no island chunk is requested.
- **Regime B — one island.** The same shell plus one `tabs` component: the
  lightest interactive island in the catalogue. A tab strip has no editor, no
  chart library and no calendar, so whatever it costs is close to the floor for
  "this page is interactive at all".

### WHEN — a fresh client loads the page

The spec attaches a `response` listener, navigates with `waitUntil: 'load'`,
detaches the listener, then reads every collected body. Recording URL and
content-type synchronously at event time and deferring only the body read is
what makes a response that fires _before_ `load` count even when its body
resolves after; reading bodies inside the handler races the `load` event and
silently under-counts.

### THEN — the measured weight stays under its ceiling

| Regime                | Ceiling     |
| --------------------- | ----------- |
| A — island-free       | 313,500 B   |
| B — one `tabs` island | 1,685,000 B |
| A — stylesheet alone  | 266,500 B   |

Each ceiling sits about 2% above the reading it was set on, stated as
`(ceiling − measured) / measured`. The margin covers cross-platform variance, not run-to-run noise: a
reading is identical across two server boots.

**The stylesheet** is the one an app compiles for itself: the core set plus the recipes of the
component types the app declares (see
[`stylesheet-coverage.md`](../../as-developer/design-system/component-types/stylesheet-coverage.md)).
The pages the engine draws itself — the default home, the not-found page and the error page — place
component types the config never names (container, text, link, badge), so those types are core. Every
row is measured with the suite's pre-compiled default stylesheet set aside (`SOVRIUM_CSS_FILE`
emptied), because that file holds every recipe the binary ships.

**The font** is one `woff2` file, preloaded by the document and served `immutable` for a year, so it
caches apart from the CSS. The mono face is not downloaded, because a browser fetches a face only when
text uses it.

Regime A is mostly its stylesheet: a regression there means the CSS compiler emits more than the
page's component types need. Regime B is mostly island chunks.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-ECO-PAGE-WEIGHT-001        | An island-free default render transfers under 313,500 decoded bytes up to the `load` event, its stylesheet compiled fresh for the app rather than taken from the suite's pre-compiled default — with the render proven real by a visible DOM marker, a non-trivial HTML document, a counted stylesheet, and zero island-chunk requests                                                                                                                                                                                                                                    | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-002        | A default render mounting one `tabs` island transfers under 1,685,000 decoded bytes up to the later of the `load` event and the island's mount, so the chunks a visitor downloads before the tab strip works are counted whenever they arrive, compiled fresh, with the island proven hydrated by clicking the second tab and reading its panel, and at least one island chunk counted                                                                                                                                                                                    | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-003        | An island-free default render fetches the sans face as one woff2 file and never fetches the mono face                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-004        | The preloaded sans face answers 200 as font/woff2 with a one-year immutable cache                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-005        | The default sans face actually loads in the browser                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-006        | The stylesheet an island-free default render is served stays under 266,500 decoded bytes on its own, compiled fresh for the app rather than taken from the suite's pre-compiled default, with exactly one stylesheet counted and floored at 100,000 bytes                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-REGRESSION | Both regimes hold their ceilings in one journey, the island-free stylesheet alone holds its own, AND the regimes remain distinguishable: the one-island render weighs strictly more and issues strictly more requests than the island-free render                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-007        | A default render mounting a `navigation-menu` and a `dropdown-menu` loads only those two islands' chunks once both have mounted, and is served a stylesheet under 160,000 decoded bytes, compiled fresh; the per-island chunk counts are held by `Island Payload Budget`, which freezes each island's count, lets it go down, never up                                                                                                                                                                                                                                    | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-008        | A default render mounting a `navigation-menu` and a `dropdown-menu` declares in its server-rendered `<head>`, as `<link rel="modulepreload">`, exactly the modules the island entry imports statically and the two rendered islands' own chunks, and nothing else: not the entry itself, whose own script retries a stale copy and then reloads the page, a recovery a failed preload of the same file would get ahead of; every such link answers 200, none names a chunk of an island type the page does not render, and an island-free page declares no island preload | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-009        | A data-dense signed-out page (a sidebar of 20 entries, six KPIs, a chart, a grid and a list of 25 records over a 300-row table) is answered with a document of at most 112,500 decoded bytes whose head declares at most 14 `modulepreload` links. A ratchet: the numbers may go down, never up                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-010        | A client that accepts gzip receives a page above 1 KB, a records list, the island entry script and the stylesheet gzip-encoded with `Vary: Accept-Encoding`, each decoding to exactly the bytes a client that accepts no encoding receives unencoded                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-011        | Beside a page answered gzip-encoded to the same client, an event stream, an answer under 1 KB and a font file are answered without a `Content-Encoding`                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-012        | A page answered gzip-encoded carries an `ETag`, and a revalidation with that `ETag` and the same `Accept-Encoding` answers 304                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-013        | On a server started in its own process (the compiled binary where the suite runs against one), a page mounting a `navigation-menu` and a `dropdown-menu` loads only those two islands' chunks and is served a stylesheet under 160,000 decoded bytes, compiled fresh                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-014        | To a client that accepts gzip, a records list fetched in the background by another site's page, a page loaded in another site's frame, and a records list fetched from a sibling subdomain are answered without a `Content-Encoding`, each above 1 KB; the same records list fetched by the app's own page and the same page opened by a top-level navigation from another site are answered gzip-encoded                                                                                                                                                                 | ✅     |
| ADMIN-ECO-PAGE-WEIGHT-015        | The `304` that revalidates a page, a records list or a `GET` webhook names every `Vary` token its `200` names, `Accept-Encoding` included, so a cache that refreshes its stored copy from the `304` keeps the compressed and the plain copies apart                                                                                                                                                                                                                                                                                                                       | ✅     |

### A data-dense page, compression, and the binary (ADMIN-ECO-PAGE-WEIGHT-009 to -015)

**The data-dense page (`-009`).** The two-island page proves the loader takes only what a page
draws; it does not show what a working screen weighs. `-009` weighs one: a sidebar of 20 entries,
six KPIs, a chart, a grid and a list over a 300-row table, answered to a visitor.
The ceilings, 112,500 B and 14 `modulepreload` links, only go down.

**Compression (`-010` to `-012`).** The engine compresses its own answers. A text answer (HTML,
JSON, JavaScript, CSS, SVG) of more than 1 KB is sent gzip-encoded to a client that accepts
gzip, with `Vary: Accept-Encoding`, and decodes to exactly the bytes an unencoded answer
carries. It is never applied to:

- an event stream (`text/event-stream`): each event must reach the browser as it is written;
- an answer under 1 KB, where the framing costs more than it saves;
- a format that is already compressed (fonts, images, archives, PDF);
- an answer that already carries a `Content-Encoding`, whoever set it;
- a `HEAD` request, a `204` or a `304`;
- a request another site's page makes that is not a top-level navigation (`-014`, below).

**Answers to other sites' requests (`-014`, DEC-1636 amendment A2).** An answer is compressed
only when the browser marks the request as coming from the app itself (`Sec-Fetch-Site:
same-origin`), typed by the reader (`none`), or as a top-level navigation (`Sec-Fetch-Mode:
navigate` with `Sec-Fetch-Dest: document`). A background fetch, a script or a page in a frame
requested from another origin, whether `cross-site` or `same-site`, is answered uncompressed, so
an answer holding a reader's records is never compressed for a request another site started. A
visitor arriving from a link elsewhere still gets the compressed page, and a request carrying no
`Sec-Fetch-Site` at all (an older browser, `curl`) is compressed. There is no setting.

**Behind a reverse proxy.** No detection is needed. A proxy that compresses (Caddy's `encode`,
nginx's `gzip`) leaves an answer that already carries a `Content-Encoding` as it is, so nothing is
encoded twice. A proxy that removes `Accept-Encoding` before forwarding gets plain answers and
compresses them itself. Either way the visitor receives one encoding. There is no setting: under
ADR 023 a change that costs the visitor nothing is not an option, and gzip at the default level
costs the server a few milliseconds on the largest page.

**Revalidation (`-012`).** A page served from the anonymous page cache carries a weak `ETag`. A
compressed copy carries one that still revalidates: the browser sends it back with the same
`Accept-Encoding` and receives `304` with no body.

**What `Vary` says (`-010`, `-015`, DEC-1636 amendment A3).** An answer the engine could
compress names `Accept-Encoding` in its `Vary`, whether or not this client took gzip, so a cache
never hands the compressed copy to a client that cannot read it. That holds beside the route's own
tokens (a webhook declaring `Vary: Accept-Language` is sent `Accept-Language, Accept-Encoding`).
An answer the engine never compresses (an event stream, a font, an image, a `HEAD`) need not name
it, and an answer under 1 KB may name it or not. A `304` names every token the `200` it stands for names: a cache refreshes its stored copy's
headers from the `304`, and a `304` that dropped `Accept-Encoding` would let it serve the gzip copy
to a client that asked for none. Specs about a route's own `Vary` read its tokens, never the whole
header.

**The binary (`-013`).** The suite's in-process servers run the engine from source. `-013` boots
the two-island page in its own process, which is the compiled binary wherever the suite runs
against one (CI and the release check), so `-007`'s figures are held on what ships.

### The two-island page: what it loads and why (ADMIN-ECO-PAGE-WEIGHT-007)

- **The loader imports only the page's islands**: here `nav-menu-island` and `menu-island`.
- **The request count is chunk fan-out.** The bundler emits one chunk per distinct set of importers, so
  one island's static closure is many small files. The count is held, ratcheting down only, by
  `Island Payload Budget`'s per-island chunk counts. One shared vendor module would make fewer requests
  and many more bytes (DEC-1269, DEC-1270).
- **The stylesheet** is the core set plus the two islands' recipes.
- **The preload** names the modules the entry imports statically and the two island chunks, never the
  entry itself (`-008`).

`ADMIN-ECO-PAGE-WEIGHT-002` measures up to the later of `load` and the island's mount, so a chunk that
arrives after `load` is counted (DEC-1269). `-007` reads every island module request once both islands
have mounted.

### Why an island loads on demand

There is one island entry module for the whole app, and a browser fetches an ES module's entire static
import closure before evaluating a line of it. A static `import X from './x-island'` in
`island-registry.ts` would therefore be downloaded by every page that mounts any island, with the
libraries it shares (Base UI, react-hook-form, floating-ui). Islands sit behind `import()` instead.
Removing one static import measures almost nothing, because the others hold the shared libraries in the
closure; the saving comes when the whole cluster is on demand.

For the island types a page declares, the server writes `<link rel="modulepreload">` in `<head>`. The
chunk fetch starts while the HTML is parsed, in parallel with the entry module, so a form is
interactive before a reader's first gesture on it: a file chosen in a form that has not mounted would be
lost. Bun names a chunk after the **resolved file**, not the import specifier, so an island module is
never a directory `index`, and the resolver asserts on every boot that a name matches exactly one
emitted chunk.

Two islands stay static: `design-system-frame` and `design-system-preview-shell`. They render `null` and
enhance server-rendered markup, and the preview frame must be sized before a reader meets it.

### Implementation Notes

- **A spec, not a drift check.** Page weight needs a running server and a real browser resolving a
  real module graph. Two build-artifact budgets sit beside it: `Island Payload Budget` (the eager
  static-import closure behind `island-entry.js`) and `Performance Budget Drift` (the whole chunk
  corpus). Neither can see a runtime that fetches beyond its closure, nor a build served with other
  flags than the one it measured.

- **Why not a business app.** A real site is a poor budget target: its HTML and
  images move with every content edit, so a ceiling there would be raised
  routinely until it means nothing; an app behind a sign-in measures a redirect,
  not a page; and the admin console is operator-facing, so it is not what every
  visitor receives.

  A spec-owned config isolates the **engine's** contribution — the bytes that
  ship to every self-hoster's visitors regardless of what any app config says —
  from app content, which legitimately churns and is each app's own business.
  That is the unit a platform budget should guard.

- **Decoded bytes, not on-wire.** A compression layer moves no ceiling here, so a ceiling follows the
  payload alone. The low-data budget (`ADMIN-ECO-LOW-DATA-MODE-005`) measures the same way, through the
  shared `specs/ecoconception/_page-weight.ts`.

- **Up to `load`, not `networkidle`.** `load` is the phase the visitor waits on
  and is an event rather than a heuristic timeout. `networkidle` is
  timing-sensitive and would fold genuinely-deferred chunks into a
  critical-path budget.

- **The island-chunk floor is a COUNT, never bytes.** A hydrating island must request at least one
  chunk however well the bundle is split, so a floor of 1 catches a collapsed measurement without
  punishing an improvement.

- **No `app.eco.*` field, no new env var.** Per ADR 013 D2 this is a platform
  invariant asserted by a test, not a knob. Do not introduce an AppSchema field
  or an `ECO_*` variable for it.

### Implementation References

- **Pattern**: [`docs/architecture/patterns/ecoconception.md`](../../../architecture/patterns/ecoconception.md)
- **Decision**: [`docs/architecture/decisions/023-performance-first-default-ecoconception-opt-in.md`](../../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md)
- **Decision**: [`docs/architecture/decisions/013-ecoconception-as-platform-property.md`](../../../architecture/decisions/013-ecoconception-as-platform-property.md)
- **Render use case**: `src/presentation/render/page/page-document-assembly.tsx`
- **Island runtime** (dominates regime B): `src/presentation/islands/island-client.tsx`, `src/presentation/islands/island-registry.ts`
- **Island preload**: `src/infrastructure/assets/island-preload-manifest.ts` (build-time island-type → chunk map, with the `[name]`-resolution trap), `src/presentation/render/page/island-preload-links.tsx` (the emitted `<link rel="modulepreload">`)
- **Sibling budgets, build-artifact side**: `scripts/drift/check-island-payload-budget.ts` (eager static-import closure), `scripts/drift/check-performance-budget.ts` (chunk corpus, universal payload, cross-chunk duplication)
- **Sibling budget, page side**: [`low-data-mode.md`](low-data-mode.md) — `ADMIN-ECO-LOW-DATA-MODE-005` guards the low-data variant of the same measurement
