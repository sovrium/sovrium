# Document Rendering Libraries (P0, P1)

## Overview

**Package**: `@resvg/resvg-wasm`, `@cantoo/pdf-lib`, `juice`
**Version**: @resvg/resvg-wasm 2.6.2, @cantoo/pdf-lib 2.11.1, juice 12.2.9 (all exact pins, set by ADR-040 D6)
**Purpose**: the in-binary libraries of the document-generation waves — SVG → PNG rasterisation and the PDF object model (P0), e-mail CSS inlining (P1)
**Decision**: [ADR-040 — Document rendering engines](../../architecture/decisions/040-document-rendering-engines.md) (D1, D4, D5, D6, E2)
**Full Reference**: https://github.com/yisibl/resvg-js · https://github.com/cantoo-scribe/pdf-lib · https://github.com/Automattic/juice

All three are pure JS/WASM: `bun build --compile` cannot carry a native addon, which is why
resvg's native binding and `sharp` are out (ADR-040). Everything else in this area is a Bun
built-in first (`Bun.Image`, `Bun.WebView`, `Bun.XML`, `HTMLRewriter`); these exist because
no built-in covers them. `@embedpdf/pdfium` is P2 and is **not** in the tree. `satori` is
left out: the `og` preset renders through the HTML renderer, and the ASCII trap below is why.

| Package             | Wave | Licence (transitives)                                                                   | Δ `--minify`, empty program | Δ production flags, full CLI | Consumer today                                                    |
| ------------------- | ---- | --------------------------------------------------------------------------------------- | --------------------------- | ---------------------------- | ----------------------------------------------------------------- |
| `@resvg/resvg-wasm` | P0   | MPL-2.0, no dependencies                                                                | +2.38 MiB                   | +2.41 MiB                    | `src/infrastructure/assets/svg-rasterizer-live.ts` via its loader |
| `@cantoo/pdf-lib`   | P0   | MIT (tslib 0BSD, culori MIT, fflate MIT, node-html-better-parser MIT)                   | +0.58 MiB                   | +1.32 MiB                    | `src/infrastructure/export/pdf-*`                                 |
| `juice`             | P1   | MIT (cheerio MIT, postcss MIT, htmlparser2 MIT, css-select BSD-2-Clause, boolbase ISC…) | +0.50 MiB (`juice/client`)  | +0.99 MiB (`juice/client`)   | none — staged in `knip.config.ts` `ignoreDependencies`            |

Measured 2026-10-07 on darwin-arm64 (Bun 1.4.2). "Production flags" are `build-binary.ts`'s
(`--minify --sourcemap --define`); the embedded source map is why each package costs more
there. **The shipped binary does not grow until a production path imports a package**: Bun
bundles only what an import reaches.

## Known trap: one non-ASCII byte doubles the binary

`bun build --compile` stores each JavaScript chunk as an 8-bit string **only if the whole
chunk is ASCII**; otherwise it stores the **entire chunk** as UTF-16
(`vendor/bun/src/standalone_graph/StandaloneModuleGraph.rs`, `encode_text_module`). The CLI
is one ~38 MiB chunk. Bun's printer escapes non-ASCII in string literals, so today the chunk
is pure ASCII, but a preserved legal comment (`/*! … */`, `@license`) is copied verbatim. A
single `©` there makes the whole CLI chunk UTF-16: about **+38 MiB on disk**, and twice the
memory for the source text the runtime holds.

**Where it was found: satori, rejected for it.** `css-background-parser`, a dependency of
`satori@0.36.0`, opens with `Copyright © 2015`. _Measured_ on the full CLI with production
flags: 153,951,090 bytes → 195,082,482 bytes (**+39.2 MiB**) with satori's loader imported,
against +1.72 MiB when an in-memory `onLoad` plugin rewrote that one character. satori is
left out rather than change the binary build for it (it also pins `fflate` 0.7.3, which carries
GHSA-px8p-9vwx-vf98).

**Before adding any dependency that reaches the compiled CLI:**

1. Measure the full-CLI delta, not only an empty program: the doubling scales with the CLI.
   A delta far above the package's own bundled size is this trap.
2. Diagnose by searching the binary for a known CLI string (`drizzle`, say) encoded as
   UTF-16LE; it is absent from a healthy binary.
3. Find the byte: bundle with `bun build <entry> --target=bun --minify --outdir <dir>` and
   list the non-ASCII characters of the output. Today's CLI bundle has none.

**Not guarded.** No gate detects a UTF-16 chunk and none holds a binary-size ceiling, so a
dependency carrying the trap lands silently. The fixes, if a dependency is ever worth it, are
a `Bun.build({ compile, plugins })` build with an ASCII-only `onLoad` for legal comments
(prototyped: without plugins the API build is byte-identical in size to the CLI build), or a
`bun patch` of the one package (which adds a `patches/` directory every install then needs).

## The WASM embedding pattern

The one sanctioned way to put a `.wasm` payload in the binary:

```ts
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import WASM_PATH from '@resvg/resvg-wasm/index_bg.wasm' with { type: 'file' }

await initWasm(await Bun.file(WASM_PATH).arrayBuffer())
```

- `with { type: 'file' }` makes the bundler embed the bytes and return a **path**: the real
  `node_modules/` path in dev, `/$bunfs/root/index_bg-<hash>.wasm` in the compiled binary.
  Only ever hand it to `Bun.file()` — never parse, split or compare it.
- The `*.wasm` module type is declared once, in `src/infrastructure/assets/wasm-payloads.d.ts`.
  PDFium at P2 reuses it.
- **No base64 inlining** (ADR-040 D6, and the ecoconception R1 rule).
- `initWasm` throws on a second call; the loader memoises the instantiation and clears the
  memo on failure.

✅ Correct — lazy, once, from `$bunfs`:

```ts
const { loadResvg } = await import('@/infrastructure/assets/resvg-wasm')
const Resvg = await loadResvg()
const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng()
```

❌ Incorrect:

```ts
import wasm from '@resvg/resvg-wasm/index_bg.wasm' // no attribute: Bun tries to instantiate it
await initWasm(fetch(new URL('index_bg.wasm', import.meta.url))) // network/URL load, breaks in $bunfs
await initWasm(Buffer.from(WASM_BASE64, 'base64')) // inlined payload, +33 % size
```

### Proof

A probe compiled with `build-binary.ts`'s flags, wrapping `src/cli/index.ts` and calling the
loader behind an argv switch, rasterised an SVG (64×32, first pixel `[255,0,0,255]`) and
merged two PDFs into five pages, run from a directory with no `node_modules` and with the
worktree's `index_bg.wasm` renamed away. `strings` on the binary shows the embedded path
`/$bunfs/root/index_bg-904m1xk3.wasm`. The loader's unit test
(`src/infrastructure/assets/resvg-wasm.test.ts`) covers the dev half.

## juice (P1, e-mail CSS inlining)

- **Import `juice/client` only.** It is the synchronous `juice(html)`, built on
  `cheerio/slim` (htmlparser2, no undici, no parse5). The package root additionally bundles
  `web-resource-inliner` (`juiceResources`, `juiceFile`, `inlineExternal`), which can fetch
  remote resources and reads the filesystem. _Measured_: zero `web-resource-inliner` code in
  a `juice/client` bundle (three hits for the package root), and zero `fetch` calls with a
  remote `<link>`, `@import`, `url()` and `<img>` under a network-denying sandbox — those
  URLs pass through unchanged, so stripping them stays the sanitiser's job (ADR-040 D8).
- `postcss` is shared with what the CLI already bundles, which is why its full-CLI delta
  (+0.41 MiB without the source map) is under its empty-program one. Its bundle is pure
  ASCII: it does not trip the trap above.
- **Why not `HTMLRewriter`** — re-measured 2026-10-07 with a ~90-line in-house prototype
  (class, tag, id, descendant/child, `:first-child`/`:nth-*`, specificity, `!important`,
  `@media` kept). It matched juice element for element on a transactional template and ran
  ~7× faster (0.8 ms vs 5.4 ms on 27 KiB), but it cannot match `+`, `~`, `:last-child`,
  `:last-of-type` or `:only-child` in a streaming pass, and the parity work it would still
  need — the `width`/`height`/`bgcolor`/`align`/`valign` attributes Outlook-class clients
  read, CSS-variable resolution, `!important` stripping — is the part of juice that is not
  small. The D1 verdict (`HTMLRewriter` insufficient) stands.

## What the consumers (ADR-040 Phase 2 and P1) must do

1. **Import lazily.** Reach the resvg loader through `await import()` inside the render
   path, never from a module on the `sovrium start` boot path — the first call reads and
   compiles 2.4 MiB of WebAssembly.
2. **Wrap it in Effect** at the adapter: `Effect.tryPromise({ try: loadResvg, catch: … })`
   with a typed error (E2). The loader deliberately has no port and no Layer.
3. **Fonts.** resvg-wasm has no system-font access: text renders only with
   `font: { fontBuffers: [...] }`. Pass the embedded font buffers (static weights; see
   § Self-hosted fonts in `docs/architecture/patterns/theming-architecture.md`) or text
   silently disappears.
4. **Remote images are never fetched** by resvg (`imagesToResolve()` lists them), nor by
   `juice/client`; keep it that way — resolving an `href` is an SSRF surface (ADR-040 D8).
5. **Free WASM memory**: call `.free()` on the `Resvg` instance and the rendered image once
   the PNG bytes are out, or memory grows per render.
6. **`juice`**: delete its `ignoreDependencies` entry in `knip.config.ts` in the change-set
   that adds the first `juice/client` import (Knip's redundancy hint is non-fatal).
7. **Output format**: PNG from resvg, then `Bun.Image` for JPEG/WebP; never AVIF for a social
   card.

## Licence notice

MPL-2.0 is file-level copyleft: unmodified use inside the BSL binary is fine, provided the
notice names the package and points at its source. That notice is
`licenses/MPL-2.0-resvg-wasm.txt`. juice's tree is MIT, ISC and BSD-2-Clause only; one of its
packages, `boolbase`, publishes no licence file and is attributed from
`licenses/supplements/fb55-boolbase.txt` (`scripts/lib/third-party-license-supplements.ts`).

The text reaches users through `sovrium licenses` (embedded in the binary), the `licenses/`
folder of the repository and the desktop bundle; `Third-Party License Drift` fails a
production dependency under MPL with no file and no `THIRD_PARTY_NOTICES` row
(`scripts/build/generate-embedded-licenses.ts`), and one with no licence text at all.

## Troubleshooting

| Symptom                                                               | Cause                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Already initialized. The initWasm() function can be used only once.` | `initWasm` called outside the loader. Use `loadResvg()`.         |
| `Wasm has not been initialized`                                       | `new Resvg()` before `await loadResvg()` resolved.               |
| `Cannot find module '…/index_bg.wasm'` in typecheck                   | `wasm-payloads.d.ts` not in the program (it lives under `src/`). |
| PNG renders with no text                                              | No `fontBuffers` passed (see point 3 above).                     |
| The binary grew by ~40 MB after adding a dependency                   | A non-ASCII byte reached the CLI chunk (the trap above).         |
