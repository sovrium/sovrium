# ADR 040: Document Rendering Engines — Bun-Native First, One Env Family per Capability

**Status**: Accepted. The Factur-X / PDF-A priority remains open.
**Amended 2026-10-08 (founder)**: `satori` is removed from D6. The `og` preset renders through
the HTML renderer (D2) instead; see D4 and D6.
**Amended 2026-10-08 (Phase 0 audit)**: Appendix A adds the `RENDERER_PROVIDER=gotenberg` variant
with Chromium JavaScript off and a deny-list that keeps Gotenberg off internal and metadata
addresses; D8 item 10 records the two layers.
**Date**: 2026-10-07
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Performance-First by Default; Ecoconception is Opt-In (ADR-023)](./023-performance-first-default-ecoconception-opt-in.md), [Sovrium Ships as a Free Desktop App (ADR-036)](./036-desktop-app-local-development-environment.md), [Speech-to-Text Through One External Endpoint (ADR-037)](./037-speech-to-text-external-openai-compatible-endpoint.md), [Config Stability on 0.x (ADR-039)](./039-config-stability-on-0x.md), [Ecoconception pattern](../patterns/ecoconception.md), [Pre-launch security checklist](../patterns/pre-launch-security-checklist.md), [Per-app security baseline](../patterns/per-app-security-baseline.md), [Effect conventions](../patterns/effect-conventions.md), [Sovrium Cloud fleet (ADR-041)](./041-sovrium-cloud-fleet-systemd-per-app.md) — the renderer here is the load that sizes a fleet unit's memory cap (spike S0.1)

---

> **What is decided here, and what is not yet built.** On 2026-10-07 `src/` holds no browser
> renderer, no Office converter and no PDF structure library. `file/generatePdf`
> (`action-handlers/file-pdf.ts`) is a hand-rolled writer that strips the HTML to one page of
> Helvetica text and never reads `pageSize`, `orientation`, `margins` or `data`. The env names,
> adapters, dependency list and sandbox rules below are the **contract** the implementation
> phases build against. Every claim marked _measured_ comes from the throwaway spike in the
> Evidence section, run inside `bun build --compile` binaries on 2026-10-07. Every claim marked
> _untested_ is exactly that.

---

## Context

Founder request, 2026-10-07: automations must produce **images** (from HTML or SVG templates),
**DOCX** (from a `.docx` template), **PDF** (from HTML or from Office documents) and **HTML
e-mails**, all filled with database data from **private stored templates**, and must store the
output in app storage (a bucket, a record attachment, or the next step). The goal is to replace
the Google Drive / Docs / Slides flows apps use and to reach parity with
consumer PDF tools for manipulation, starting with **merge**.

Five constraints bound the engine choice before any candidate is compared:

1. **The binary is `bun build --compile`.** It cannot load a native addon (`.node`). `sharp`
   proved it: in the compiled binary it silently returned the original image. Anything inside
   the binary must be **pure JS or WASM**.
2. **[ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1** — operator-side compute is
   never gated. Document generation is operator-side compute, so it is free.
3. **[ADR-023](./023-performance-first-default-ecoconception-opt-in.md)** — performance-first by
   default; nothing heavy is added to the default path when an operator does not use it.
4. **[ADR-036](./036-desktop-app-local-development-environment.md)** — the desktop app does not
   ship a sidecar. Whatever it renders, it renders with what is on the user's machine.
5. **Licences.** The engine is BSL 1.1 today and may become open source sooner; nothing in this
   area may bind the binary to the AGPL.

A browser is the only engine that renders arbitrary HTML/CSS to PDF faithfully (page setup,
headers and footers, page counters, web fonts). LibreOffice is the only free engine that
converts Office documents to PDF faithfully. Neither can live inside the binary, so both are
**external processes** the operator points Sovrium at — the pattern
[ADR-037](./037-speech-to-text-external-openai-compatible-endpoint.md) set for speech.

---

## Decisions

### D1 — Bun-native first

**A Bun built-in is the default implementation. A third-party package, or in-house code, is
admitted only where a Bun built-in is missing or proven insufficient by the spike, and the gap is
named in the dependency table (D6).** Founder rule, 2026-10-07.

| Job                                                  | Bun built-in                                         | Verdict (_measured_ unless said)                                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drive a browser for HTML → PDF / PNG                 | `Bun.WebView` (`backend: 'chrome'`) + raw `cdp()`    | **Primary renderer adapter** (D2). Covers every renderer job the spike tested                                                                                   |
| Parse / rewrite OOXML (`word/document.xml`, sheets…) | `Bun.XML.parse(…, { compact: false })` + `stringify` | **Base of the in-house OOXML engine** (D5). Round-trip is byte-identical after the prolog                                                                       |
| Asset inlining, remote-URL stripping before render   | `HTMLRewriter`                                       | **Adopted** for elements and attributes. Gap: it does not parse CSS, so `url()` inside `<style>` and `style=""` needs a separate pass                           |
| CSS inlining for e-mail                              | `HTMLRewriter`                                       | **Insufficient**: no selector matching against a stylesheet, no cascade or specificity. `juice` stays (P1)                                                      |
| Markdown templates → HTML                            | `Bun.markdown.html`                                  | **Adopted**. Raw HTML passes through by default → render with `noHtmlBlocks` / `noHtmlSpans`, or sanitize with `sanitizeRichTextHTML` (S2)                      |
| Raster convert / resize                              | `Bun.Image`                                          | **Adopted** (already the runtime transform). Gaps: no crop (cover/contain) → upstream request; no raw-RGBA input → a 24-bit BMP header wraps pdfium output (D4) |
| Compressed ZIP entries (method 8)                    | `Bun.deflateSync` / `inflateSync`                    | **Adopted**: `deflateSync` emits raw DEFLATE, as ZIP needs                                                                                                      |
| ZIP container                                        | `Bun.Archive`                                        | **Insufficient**: tar only. The in-house `buildStoredZip` / `readZipEntries` stay and gain deflate on write                                                     |
| `soffice` process (`OFFICE_PROVIDER=soffice`)        | `Bun.spawn`                                          | Adopted (_untested_ beyond the API's existing use in the CLI)                                                                                                   |
| Sample data assets                                   | `Bun.YAML` / `Bun.JSON5` / `Bun.JSONL`               | Adopted (present in the compiled binary, _measured_)                                                                                                            |
| SVG → PNG                                            | none (`Bun.Image` does not decode SVG)               | `@resvg/resvg-wasm`                                                                                                                                             |
| PDF structure (merge, split, pages, stamp, forms)    | none                                                 | `@cantoo/pdf-lib`                                                                                                                                               |
| PDF page → image                                     | none                                                 | `@embedpdf/pdfium` (WASM)                                                                                                                                       |
| Layout an HTML subset to SVG without a browser (OG)  | none                                                 | **Not adopted** (founder, 2026-10-08): the `og` preset renders through the HTML renderer (D2); `satori` was removed (D6)                                        |

### D2 — `RENDERER_*`: one env family for HTML → PDF / image

A `DocumentRenderer` application port, implemented by swappable adapters, each a `Layer.effect`
acquiring with `Effect.acquireRelease` (E3). Specs assert the **output**, never the adapter.

| Variable                    | Meaning                                                                                                      | Default                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `RENDERER_PROVIDER`         | `webview` \| `puppeteer` \| `gotenberg` \| `off`                                                             | `webview` when a Chrome is found, else off |
| `RENDERER_CHROME_PATH`      | Local Chrome / Chromium / `chrome-headless-shell` executable, spawned by the adapter                         | Bun's auto-detection, then unset           |
| `RENDERER_CDP_URL`          | `http://host:port` or `ws://…` of a running Chrome (sidecar). Mutually exclusive with `RENDERER_CHROME_PATH` | unset                                      |
| `RENDERER_URL`              | Gotenberg base URL when `RENDERER_PROVIDER=gotenberg` (the same client `OFFICE_*` uses)                      | `OFFICE_URL` when set                      |
| `RENDERER_TIMEOUT_MS`       | Per-render ceiling, navigation through `printToPDF`                                                          | `30000`                                    |
| `RENDERER_MAX_PAGES`        | Refuse a PDF above this page count                                                                           | `200`                                      |
| `RENDERER_MAX_OUTPUT_BYTES` | Refuse an output above this size                                                                             | `52428800` (50 MB)                         |
| `RENDERER_CONCURRENCY`      | Renders in flight per process; the rest queue                                                                | `2`                                        |

The names and the defaults of the four limits were signed by the founder on 2026-10-07.

- **`webview` is the primary adapter** (`Bun.WebView`, `backend: { type: 'chrome', path | url }`).
  It needs no npm dependency: Bun speaks CDP itself. This **supersedes the earlier
  puppeteer-primary choice** under D1, because the spike found no concrete gap (Evidence E1):
  `Page.printToPDF` with A3 landscape, header/footer and `pageNumber`/`totalPages`; `Fetch`
  interception; script execution off; screenshots; spawn **and** connect; six parallel views in
  one process; linux-arm64, darwin-arm64 and darwin-x64.
- **`puppeteer` stays in the contract as a fallback value**, but `puppeteer-core` is **not added**
  until a WebView gap is proven with evidence. Known costs it would retire: WebView is marked
  `@experimental`; it has no `networkidle0` (the adapter waits on `Page.lifecycleEvent` /
  `document.fonts.ready` itself — the latter _measured_ working under disabled scripts); one
  Chrome per process (the first view's `path`/`argv` win). None of these blocks a P0 action.
- **`gotenberg`** posts HTML to Gotenberg's Chromium route — for an operator who already runs
  Gotenberg for `OFFICE_*` and wants one sidecar. It needs the full `gotenberg/gotenberg:8` image:
  the `8-libreoffice` variant has no Chromium module (its `--help` lists no `chromium` flag).
- **The WebKit backend is NOT a renderer.** `cdp()` throws `WebView.cdp() requires backend:
"chrome"` (_measured_), so a WebKit view can neither print a PDF nor intercept a request. It
  may screenshot only trusted, already-inlined content; it is never used for a template render.
- **Desktop ruling** (founder, 2026-10-07). The macOS desktop app renders HTML → PDF / image
  through **the user's installed Chrome or Edge**, auto-detected. When neither is found, HTML →
  PDF / image is off and every such action returns a clear `renderer_unavailable` refusal, never
  a crash. SVG → image, DOCX filling and the `pdf/*` actions need no browser and keep working.
  There is **no WebKit rendering path for documents**.
- **Threading.** The Chrome backend can only be constructed on the main thread. Automations run
  as Effect fibers on the main thread — `src/` creates no `Worker` (grep on 2026-10-07) — so the
  constraint holds today. A future move of automations to a `Worker` must keep the renderer on
  the main thread and message it.
- **Sidecar discovery.** Chrome refuses any HTTP **or WebSocket** request whose `Host` header is
  neither an IP address nor `localhost` (_measured_: `500 Host header is specified and is not an
IP address or localhost`; WebSocket close `1002`). The adapter therefore resolves the
  hostname of `RENDERER_CDP_URL` to an IP before discovery and connection. A compose service name
  only works through that resolution.

### D3 — `OFFICE_*`: one env family for DOCX / XLSX / PPTX → PDF

| Variable              | Meaning                                                                                      | Default                    |
| --------------------- | -------------------------------------------------------------------------------------------- | -------------------------- |
| `OFFICE_PROVIDER`     | `gotenberg` \| `soffice`                                                                     | unset — conversion is off  |
| `OFFICE_URL`          | Gotenberg base URL (recommended image `gotenberg/gotenberg:8-libreoffice`, pinned by digest) | unset                      |
| `OFFICE_SOFFICE_PATH` | A user-installed LibreOffice `soffice` binary, run headless with `Bun.spawn`                 | auto-detection, then unset |
| `OFFICE_TIMEOUT_MS`   | Per-conversion ceiling                                                                       | `120000`                   |

- **`gotenberg` is primary** for servers: one HTTP call
  (`POST /forms/libreoffice/convert`, _measured_ against `gotenberg/gotenberg:8-libreoffice`).
- **`soffice` is the fallback** for the desktop app (ADR-036 forbids shipping a sidecar) and the
  only route for Office ↔ Office conversion. Each conversion gets a fresh `-env:UserInstallation`
  profile directory, deleted afterwards.
- **Empty = off**, with a typed error naming the variable — the ADR-037 pattern.

### D4 — Images by job, never one engine for all

| Job                                       | Engine                                                      | Output                                                  |
| ----------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------- |
| Convert / resize an existing raster       | `Bun.Image`                                                 | PNG / JPEG / WebP                                       |
| SVG template → raster (incl. visx charts) | `@resvg/resvg-wasm`, in-engine                              | PNG, then `Bun.Image` for JPEG / WebP                   |
| OG / social card (P1)                     | the renderer's screenshot (D2), `satori` removed (D6)       | PNG / JPEG — **never AVIF** (the social-card carve-out) |
| Arbitrary HTML → image                    | the renderer's screenshot (D2)                              | PNG / JPEG / WebP                                       |
| PDF page → image (P2)                     | `@embedpdf/pdfium` → RGBA → 24-bit BMP header → `Bun.Image` | PNG / JPEG / WebP                                       |

- **Never `sharp`, never `@napi-rs/canvas`**, never any `.node` addon. `unpdf` cannot render
  pages (it needs a native canvas), so it stays the text-extraction library.
- **Known `Bun.Image` gaps**: no crop (cover/contain) — an upstream Bun request, not a
  dependency; AVIF on Linux only through slow WASM, so background jobs only. A Linux runtime
  transform still emits WebP (ecoconception R1).

### D5 — PDF structure via a maintained `pdf-lib` fork; Office templates via an in-house engine

- **`@cantoo/pdf-lib`** (MIT, pure JS) for merge, split, page selection, rotation, stamps,
  watermarks, form fill — and, unlike the other maintained fork, **encryption** for the P2
  `pdf/protect`. Upstream `pdf-lib` 1.17.1 has had no release since 2022. `@pdfme/pdf-lib` also
  passed the merge test and is the named alternate.
- **OOXML fill is in-house**, on `Bun.XML` (tree form) for every XML part and on
  `readZipEntries` / `buildStoredZip` (`action-handlers/file/zip*.ts`) for the container:
  normalise split runs, expand loops and conditionals on the tree, stringify, re-prepend the
  `<?xml …?>` prolog (`Bun.XML` never represents it), re-zip. Spike-gated by the founder: more
  than five days on run normalisation falls back to docxtemplater core.

### D6 — Dependencies to add (not added by this ADR)

Sizes are the compiled-binary delta over an empty program, `--minify`, measured on
darwin-arm64 / linux-x64 (base 59.3 MiB / 77.5 MiB). Licences include every transitive dependency.

| Package (exact pin)       | Wave | Δ binary | Licence (transitives)                                                  | Why no Bun built-in                         |
| ------------------------- | ---- | -------- | ---------------------------------------------------------------------- | ------------------------------------------- |
| `@resvg/resvg-wasm@2.6.2` | P0   | +2.4 MiB | MPL-2.0 (no deps)                                                      | `Bun.Image` does not decode SVG             |
| `@cantoo/pdf-lib@2.11.1`  | P0   | +0.6 MiB | MIT (tslib 0BSD, culori MIT, fflate MIT, node-html-better-parser MIT)  | no PDF object model in Bun                  |
| `juice@12.2.0`            | P1   | +0.5 MiB | MIT (cheerio, postcss, web-resource-inliner… all MIT/ISC/BSD)          | `HTMLRewriter` has no CSS cascade           |
| `@embedpdf/pdfium@2.15.1` | P2   | +4.6 MiB | MIT wrapper + PDFium BSD-3-Clause                                      | no PDF rasteriser in Bun                    |
| `puppeteer-core@25.12.0`  | —    | +0.7 MiB | Apache-2.0 (ws, chromium-bidi, devtools-protocol, zod… MIT/Apache/BSD) | **not added**: `Bun.WebView` covers it (D2) |

- **P0 total: about +3.0 MiB**; everything listed through P2: about +8.2 MiB.
- **`satori` removed (founder, 2026-10-08).** It was pinned here at P1 (`satori@0.36.0`,
  +2.0 MiB) for the `og` preset; that preset renders through the HTML renderer (D2) instead.
  The +2.0 MiB was itself wrong. `bun build --compile` stores a JS chunk as 8-bit text only
  when the whole chunk is ASCII, and as UTF-16 otherwise. One `©` in a legal comment of a
  satori dependency (`css-background-parser`) made the whole ~38 MiB CLI chunk UTF-16:
  _measured_ +39.2 MiB on the full CLI with production flags, against +1.72 MiB once that one
  character is rewritten. It also pinned `fflate` 0.7.3, which carries GHSA-px8p-9vwx-vf98.
  The trap applies to any future dependency; see
  `docs/infrastructure/documents/rendering-libraries.md`.
- **MPL-2.0** (`resvg-wasm`) is file-level copyleft: unmodified use inside the BSL
  binary is fine; the third-party notice must name it and point at its source.
- `juice` pulls `web-resource-inliner`, which can fetch remote resources through
  `juice.juiceResources`. Only the synchronous inliner, imported from `juice/client`, is allowed:
  that entry does not bundle `web-resource-inliner` at all (_measured_ 2026-10-07), and the
  wrapper is the one call site.
- WASM embedding: `import wasm from '<pkg>/<file>.wasm' with { type: 'file' }` then
  `Bun.file(wasm).arrayBuffer()` — loads from `$bunfs` inside the compiled binary (_measured_ for
  all four WASM payloads). No base64 inlining.

### D7 — Licence rules for this area

- **Allowed as a separate, unmodified process**: Gotenberg (MIT), LibreOffice (MPL-2.0), Chrome /
  Chromium / `chrome-headless-shell` (BSD-3-Clause plus bundled licences).
- **Banned**: Ghostscript and MuPDF (AGPL), in-process or as a sidecar Sovrium documents. PDF
  compression (P2) goes through an external process that is not one of them, or not at all.
- **HEIC is skipped**: the free decoder is LGPL and the format is patent-encumbered.

### D8 — The sandbox

A template is author-controlled; the data in it is not. Once a real browser renders it,
Handlebars output becomes an HTML-injection and SSRF surface. Every render follows these rules:

1. **Navigation is synthetic.** The adapter navigates a fresh view to a reserved URL
   (`https://render.sovrium.invalid/…`) and fulfils it through CDP `Fetch` with the document and a
   `Content-Security-Policy: script-src 'none'` header. `data:` URLs are a fallback only.
2. **JavaScript is off**: `Emulation.setScriptExecutionDisabled` **and** the CSP header. Both are
   _measured_ to stop an inline script; the probe has a positive control.
3. **Every sub-request is intercepted.** Assets resolve from `assets` or inline `data:`;
   `file://` is always refused; anything else fails with `BlockedByClient` unless the action sets
   `allowRemoteAssets: true`, in which case the **adapter** fetches it through
   `validateOutboundUrl` / `guardedFetch` (`src/infrastructure/egress/`) and fulfils the request —
   the browser never opens a socket of its own.
4. **An `HTMLRewriter` pre-pass** inlines `assets` as `data:` URIs and strips remote `src`,
   `srcset`, `<link>`, `<script>`, `<iframe>`, `<object>`, `<embed>` before the browser sees the
   page. CSS `url()` (in `<style>` and `style=""`) needs its own pass, since `HTMLRewriter` does
   not parse CSS (_measured_).
5. **Header and footer templates** are rendered by Chrome outside the page: they are escaped
   Handlebars output, never raw.
6. **Limits**: `RENDERER_TIMEOUT_MS`, `RENDERER_MAX_PAGES`, `RENDERER_MAX_OUTPUT_BYTES`,
   `RENDERER_CONCURRENCY`; a fresh view per render, closed in the release step.
7. **Office inputs are untrusted too** (Phase 0 audit). A DOCX/XLSX/PPTX sent to LibreOffice can
   carry external relationships (`TargetMode="External"`), `INCLUDETEXT` / `INCLUDEPICTURE`
   fields or OLE objects that make **the sidecar** fetch a URL. So (a) the sidecar network has
   **no outbound route** (Appendix A, `internal: true`), and (b) the engine strips external
   relationships and those field codes from every OOXML part **before** conversion.
8. **Untrusted Handlebars** (templates from buckets): an isolated engine per render, escaping
   **on** (raw HTML only via `{{{safeHtml}}}` → `sanitizeRichTextHTML`, S2), `knownHelpersOnly`,
   no `regex` / `matchAll` / `log` helpers, and a **bounded LRU** compile cache keyed by content
   hash (the current cache in `template-engine.ts` is unbounded).
9. **Zip-bomb guards** on every container read: entry count, per-entry and total inflated size.
10. **`RENDERER_PROVIDER=gotenberg` has two layers.** Sovrium cannot intercept Gotenberg's
    requests, so items 1 and 3 do not apply. The first layer is the HTML itself: Sovrium sanitizes
    what it sends to Gotenberg (active elements, `<meta http-equiv>` including refresh, `<link>`s
    that load anything, CSS `@import` and non-`data:` `url()` references) and puts a no-network
    Content-Security-Policy ahead of the template's first byte. The second layer is the Gotenberg
    process flags in Appendix A (JavaScript off, every URL but its own working files denied,
    private and public IPs denied) plus the network with no egress route.

### D9 — Default Docker image unchanged; compose recipes for the sidecars

The default `Dockerfile` ships no browser and no LibreOffice. An operator who wants documents adds
a `chrome-headless-shell` sidecar and/or a Gotenberg sidecar (Appendix A). Nothing is gated
(ADR-020): the recipe is documentation, not a paid tier.

---

## Consequences

- **ADR-020**: every document action is free; the sidecars are the operator's compute.
- **ADR-023**: an operator who never sets `RENDERER_*` / `OFFICE_*` pays nothing at runtime — the
  WASM payloads are loaded lazily on first use, and the binary grows by about 3 MiB at P0.
  Ecoconception: renders queue behind `RENDERER_CONCURRENCY`; one Chrome per process is reused
  across views; `chrome-headless-shell` is the recommended (lighter) build.
- **ADR-036**: the desktop app renders with the user's own Chrome or Edge and converts with the
  user's own LibreOffice, or reports the capability as off (`renderer_unavailable` /
  `office_unavailable`). It ships neither, and it has no WebKit document path.
- **ADR-039**: removing `file/generatePdf` without a deprecation window is recorded as an
  exception in ADR-039 (D2b), not as a precedent.
- **Erasure (S5).** A generated file has no uploader, so account erasure keyed on
  `uploaded_by_id` never reaches it. The contract is therefore: **an output is either attached to
  a record** (`attachTo` — erased by the record-purge road with the record) **or temporary**
  (swept by the temp-key road). An output written to a bucket with neither is the operator's,
  like any automation-written file, and the per-app baseline says so. If Phase 2 adds a table that
  references a user, it gets its verdict in `account-purge-coverage.ts` in the same change.
- **Phase 2 follow-up for the toolchain**: `eslint/rules/no-partial-escape.ts` (lines 63, 192) and
  its test (line 90) cite `file-pdf.ts:31` as a control case; that file is deleted in Phase 2, so
  the citation moves to a surviving file in the same change-set.
- **Typed errors**: `renderer_unavailable`, `office_unavailable`, `render_limit_exceeded`,
  `render_timeout` — each naming the env variable or limit concerned.

## Alternatives rejected

1. **`puppeteer-core` as the primary adapter** (the founder's first choice). Superseded by D1: the
   spike found no WebView gap a P0 action needs, and the built-in costs no dependency.
2. **WebKit (`Bun.WebView` default backend) for the desktop.** No CDP, so no PDF and no request
   interception: it cannot be sandboxed (_measured_).
3. **A browser or LibreOffice inside the binary.** Not possible in `--compile`, and +100–400 MB.
4. **Gotenberg as the single contract.** One vendor URL as the API would make the desktop app,
   which cannot run it, a second-class citizen. It is one adapter of two env families instead.
5. **`sharp`, `@napi-rs/canvas`, `node-canvas`.** Native addons; `sharp` already failed silently
   in the compiled binary.
6. **Ghostscript / MuPDF for compression and rasterisation.** AGPL.
7. **docxtemplater as the first choice.** Kept only as the spike-gated fallback (D5); `Bun.XML`
   round-trips OOXML byte-identically, which removes the main reason to adopt it.

---

## Evidence — spike of 2026-10-07

Throwaway code, never wired into `src/`. One program
exercised every candidate; it was compiled with `bun build --compile` (Bun 1.4.2) per target and
run as the compiled binary. A probe HTTP server counted every request, so "zero hits" is
measured against a positive control that **did** hit it.

### E1 — Renderer

Chrome: Playwright's Chromium 1243 and `chrome-headless-shell` 1243 on macOS, Chromium 1223 in
`mcr.microsoft.com/playwright:v1.60.0-noble` on linux-arm64, `chromedp/headless-shell` (Chromium 155) as a sidecar.

| Test                                                                                      | darwin-arm64         | darwin-x64 (Rosetta) | linux-arm64                     | linux-x64 | windows-x64 |
| ----------------------------------------------------------------------------------------- | -------------------- | -------------------- | ------------------------------- | --------- | ----------- |
| `puppeteer-core` launch local Chrome, `page.pdf` A3 landscape + header/footer, screenshot | works                | works                | works                           | untested  | untested    |
| `puppeteer-core` connect `ws://` (spawned shell, sidecar by IP)                           | works                | —                    | works                           | untested  | untested    |
| `Bun.WebView` chrome spawn + `cdp('Page.printToPDF')` + `Fetch`                           | works                | works                | works                           | untested  | untested    |
| `Bun.WebView` chrome connect `ws://` (local shell; sidecar **by IP**)                     | works                | —                    | works                           | untested  | untested    |
| `Bun.WebView` chrome connect to sidecar **by DNS name**                                   | —                    | —                    | **fails** (WS 1002, Host check) | —         | —           |
| `Bun.WebView` WebKit: screenshot / `cdp()`                                                | works / **fails**    | works / **fails**    | n/a                             | n/a       | n/a         |
| 6 parallel WebView renders in one process, `document.fonts.ready`                         | works (414 ms total) | —                    | —                               | —         | —           |

Every passing render: 3 pages, first page 1191.1 × 841.9 pt (A3 landscape), header on every
page, footer `Page 1/3`…`Page 3/3` (checked with `pdftotext`), **0 sandbox hits / 1 control
hit**, inline script **not** run with interception + CSP + scripts disabled, and run on the
JS-on control page.

### E2 — In-binary libraries (WASM loaded from `$bunfs`)

| Test                                                                | darwin-arm64 | darwin-x64 | linux-arm64 | linux-x64 | windows-x64 |
| ------------------------------------------------------------------- | ------------ | ---------- | ----------- | --------- | ----------- |
| `@resvg/resvg-wasm` SVG → PNG 800×400, remote `<image>` not fetched | works        | works      | works       | untested  | untested    |
| `satori` (standalone + `yoga.wasm`) → SVG → resvg PNG 1200×630 ‡    | works        | works      | works       | untested  | untested    |
| `@cantoo/pdf-lib` merge 2 + 3 pages → 5                             | works        | works      | works       | untested  | untested    |
| `@pdfme/pdf-lib` merge 2 + 3 pages → 5                              | works        | works      | works       | untested  | untested    |
| `@hyzyla/pdfium` page → RGBA → BMP → `Bun.Image` PNG                | works        | works      | works       | untested  | untested    |
| `@embedpdf/pdfium` page count + render → PNG                        | works        | works      | works       | untested  | untested    |
| `juice` inline, no remote fetch                                     | works        | works      | works       | untested  | untested    |

A 32-bit `BITMAPV4` BMP is refused by `Bun.Image` (`decode failed`); a 24-bit
`BITMAPINFOHEADER` BMP is accepted — that is the wrapper D4 uses.

‡ The spike measured that `satori` works, not what it costs: it was removed on 2026-10-08
(D6) after its compiled-binary cost was re-measured.

### E3 — Bun built-ins on a real Word document

A Word-authored `.docx` (14 parts, 1359 elements and 223 runs in `word/document.xml`, 35 `xmlns`
attributes, `mc:Ignorable`, 55 `xml:space="preserve"`):

- `Bun.XML.parse(…, { compact: false })` → `stringify` is **byte-identical** to the source for 10
  of 12 XML parts once the prolog is removed; the other two differ only by `<a></a>` → `<a/>`.
  Re-parse is deep-equal; namespaces, `mc:Ignorable` and `xml:space` survive. The prolog is never
  emitted and must be re-prepended.
- A text change on the tree, re-zipped with `buildStoredZip` and re-read with `readZipEntries`,
  was converted to PDF by Gotenberg 8 (LibreOffice) — HTTP 200, the changed text present.
- `Bun.deflateSync` produces raw DEFLATE (52 638 → 7 587 bytes) and round-trips.
- `HTMLRewriter` inlined an asset as a `data:` URI and stripped five remote references; a
  `url()` inside `<style>` survived. `Bun.markdown.html` rendered headings, bold and a GFM table
  and **passed `<script>` through** with default options.

### What was not tested, said plainly

- **linux-x64 at runtime**: Docker Desktop on this arm64 host emulates x86-64 without AVX, and the
  compiled binary — the baseline build included — segfaults at start under that emulator. The
  binary builds; a real x64 host (the CI runner) must run the spike before Phase 2 relies on it.
- **windows-x64**: the binary builds (110.6 MB); nothing ran.
- **The `soffice` provider**: not run.
- **Real font fidelity** (web fonts in `assets`, CJK), **large documents** (hundreds of pages),
  and memory under `RENDERER_CONCURRENCY` > 6.

---

## Appendix A — Compose recipe

The renderer and the converter sit on an **internal** network with no outbound route; only
Sovrium is also on the default network. Pin both images by digest when this is published.

```yaml
services:
  sovrium:
    image: ghcr.io/sovrium/sovrium:latest # the default image, unchanged
    environment:
      RENDERER_PROVIDER: webview
      RENDERER_CDP_URL: http://renderer:9222 # resolved to an IP by the adapter (D2)
      OFFICE_PROVIDER: gotenberg
      OFFICE_URL: http://office:3000
    networks: [default, render]

  renderer:
    image: chromedp/headless-shell:latest # pin by digest
    networks: [render]
    read_only: true
    tmpfs: [/tmp]
    shm_size: 512m
    mem_limit: 1g

  office:
    image: gotenberg/gotenberg:8-libreoffice # pin by digest
    command:
      - gotenberg
      - --api-timeout=120s
      # defence in depth behind `internal: true` — flags read off `gotenberg --help`, 8-libreoffice
      - --libreoffice-deny-list=.*
      - --libreoffice-deny-private-ips
      - --libreoffice-deny-public-ips
      - --api-download-from-deny-list=.*
      - --webhook-deny-list=.*
    networks: [render]
    mem_limit: 2g

networks:
  render:
    internal: true # no egress: an OOXML external relationship cannot reach anything
```

**Variant — one Gotenberg for both (`RENDERER_PROVIDER=gotenberg`).** HTML rendering needs the
full `gotenberg/gotenberg:8` image (`8-libreoffice` has no Chromium module). Replace the `renderer`
and `office` services with this one, and set `RENDERER_URL` (or let it default to `OFFICE_URL`):

```yaml
services:
  office:
    image: gotenberg/gotenberg:8 # full image, pin by digest
    command:
      - gotenberg
      - --api-timeout=120s
      # Chromium: no script, and no URL but Gotenberg's own working files
      - --chromium-disable-javascript
      - --chromium-deny-list=^(?!file:///tmp/).*
      - --chromium-deny-private-ips
      - --chromium-deny-public-ips
      # LibreOffice, downloadFrom and webhooks: as above
      - --libreoffice-deny-list=.*
      - --libreoffice-deny-private-ips
      - --libreoffice-deny-public-ips
      - --api-download-from-deny-list=.*
      - --webhook-deny-list=.*
    networks: [render]
    mem_limit: 2g
```

Two traps in the Chromium deny-list. Gotenberg writes the submitted HTML under `/tmp` and loads it
as `file:///tmp/…` (its default deny-list is `^file:(?!//\/tmp/).*`), so a bare `.*` would refuse
the document itself; the lookahead keeps that one path open and denies everything else. And
**do not use `--chromium-allow-list`** for this: per `gotenberg --help`, an allow-list match
**bypasses** `--chromium-deny-private-ips` / `--chromium-deny-public-ips`, so a loose pattern
would reopen the metadata address.

Measured pieces: on a Docker `--internal` network a container's HTTPS request to the internet
times out (curl exit 28); Gotenberg `8-libreoffice` boots healthy with exactly the `office` flags of the first recipe;
`chromedp/headless-shell` served CDP to the spike binary by IP.

The variant's Chromium flags were _measured_ on 2026-10-08 against `gotenberg/gotenberg:8`
(`sha256:f29984bd1e22…`, Docker 28.4 under Colima): every flag name above is listed by
`gotenberg --help`; the container boots healthy (Chromium and LibreOffice both `up`) with exactly
the variant's flags; `POST /forms/chromium/convert/html` returns a PDF of the page; an inline script that
rewrites the text does **not** run (positive control: without `--chromium-disable-javascript` it
does); and an `<img>` on `http://169.254.169.254/latest/meta-data/` and one on a public HTTPS host
are both logged as `matches the expression from the denied list`. A plain-text file still converts through
`/forms/libreoffice/convert` under the same flags. That probe ran on Docker's default bridge network,
not an `internal` one, so it tests the flags, not the network.
