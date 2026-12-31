# Sovrium Templates — design canvas

The design boards of the starter template, `hello-world`, and the generator that draws them: an
**Overview** page (`Main.dc.html`), a **DesignSystem** board, and the first page in light, dark and at
390 px. The console-capture harness (`scripts/harness/console-capture/`, "Template mode") compares the
live template with these boards. The other templates have no board: their design target is described in
[`../README.md`](../README.md#the-starters-boards).

Nothing here is formatted (`.prettierignore`): `project/` is kept byte-identical to what the design
canvas editor reads, and a formatter moves whitespace between inline elements.

| Path                                                                       | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `project/` | The canvas: `canvas.json` (the v3 board index) and one `.dc.html` per board. |
| `generator/gen.mjs` | Builds `project/`. |
| `generator/tokens.mjs`                                                     | Fragment → `sovrium validate` → `sovrium design-system --format json` → shadcn/ui's variables per scheme: the snapshot's defaults (read from the engine's generated module), repainted by the fragment's `design.colors` through `DESIGN_COLOR_VARS`, plus the Sovrium extensions (`--success`, `--primary-subtle`…) under their own names.                                                                   |
| `generator/lib.mjs` · `parts.mjs` | The icons and stylesheets, and one drawing per component type a board draws, stamped `data-kit="<type>"`. Add a drawing here when a scene needs one. |
| `generator/designsystem.mjs` · `overview.mjs`                              | The DesignSystem board (shadcn's variables as the app paints them, the extensions, type, the `--radius` scale, elevation, density) and `Main.dc.html`.                                                                                                                                                                                                                                                                                                             |
| `generator/scenes/<slug>.mjs` | Per template: fixture, boards, `requests` (capabilities a board draws that no config expresses yet) and `questions` (design choices drawn as options). |
| `generator/harness.html` · `measure.mjs` · `heights.json` | The layout harness and the heights it baked. A kit marked `data-spacer` (a spacer that is not content) is exempt from the empty-kit count; a control kit (an input, a select) is never empty. A run inside `data-ec` is one the engine itself paints below AA (a code theme's comments): it is counted apart as an engine finding, never fixed on the board. |
| `generator/frozen.json` | Components drawn exactly as the engine renders them (`liveFrozen`; the code block, light, dark and at 390 px): the markup with its computed styles inlined and its colours mapped back to the role tokens. Read off the live template; never edited by hand. |
| `generator/capture/` | `captures.json` (every capture: the page, the viewport, the element) and `run.mjs`, which re-reads them from a preview with the in-page reader beside it (`freeze.js`). |
| `.gitignore`                                                               | `generator/.build/` — the wrapped fragments and their exports, regenerated on every build.                                                                                                                                                                                                                                                                                                                                                                         |

## Rebuild and measure

From this folder:

```bash
bun generator/gen.mjs              # writes project/; prints sizes, kits per template and any refusal
bun generator/gen.mjs --check      # the same, exit 1 on any refusal (see below)
bun generator/measure.mjs          # overlaps / overflows / empties / leaks / contrast per board
bun generator/measure.mjs --write  # bake measured heights into heights.json, then run gen.mjs again
```

The components of `frozen.json` are re-read from a preview of the template (`bun run app:template
<slug>`), then the canvas rebuilt:

```bash
bun generator/capture/run.mjs --slug <slug> --base http://localhost:<port>
```

`gen.mjs` keeps `createdOnFiles` as it reads it from the committed index (only a first build stamps
the current time). The build refuses: a `data-kit` that names a type absent from the engine's
catalogue (the `catalogue` array of the design-system export); a "· proposed" chip not listed in the
scene's `requests`, or a listed request never drawn; a leak (`{{` outside the accent hole,
`undefined`, `[object Object]`, `NaN`); a board over 150 KB or a total over 12 MB (8 MB soft); a
board path, size or page the v3 index would reject; a board stem used twice (stems carry their
template, `hello-world/HelloWorldHome.dc.html`, because every template has a DesignSystem board).

The harness is the generator's own QA, not a comparison with the live page: it serves `project/`
locally, substitutes each board's `{{accent}}` with its declared default (the runtime is not
available offline), and measures in headless Chromium. Every count (overlaps, overflows, empties,
leaks, contrast) is expected at 0.

**`project/` is the record**, not the canvas a person has open in the editor. The editor's own save
re-serialises the index: it may add keys the generator never wrote (`attachments: {}`) and drop
optional ones (a note's `maxW`), so diff an edited canvas against `project/` before taking anything
back from it.

## Colours: shadcn's variables, as the page paints them

Every colour on a board is a shadcn/ui variable under shadcn's name (`--background`, `--card`,
`--muted`, `--muted-foreground`, `--primary`, `--destructive`, `--border`, `--ring`,
`--chart-1`…`--chart-5`, `--sidebar-*`), or a Sovrium extension under its design key
(`--success`, `--warning`, `--info`, `--primary-subtle`, `--foreground-subtle`,
`--background-inset`…). `tokens.mjs` writes their values per scheme the way the engine
cascades them:

- shadcn's defaults come from the engine's own generated view of the pinned registry snapshot
  (`DEFAULT_SHADCN_LIGHT_VALUES` / `DEFAULT_SHADCN_DARK_VALUES`), so a pin bump reaches the
  boards on the next build;
- a `design.colors` key repaints the variable `DESIGN_COLOR_VARS` names (`background-raised` →
  `--card`, `foreground-muted` → `--muted-foreground`, `error` → `--destructive`);
- a shadcn variable the fragment leaves out of `darkColors` takes shadcn's DARK default (the
  authored light value sits in `:root`, the default dark layer in `html:is(.dark, …)`, which
  wins), never its light value;
- an extension the fragment does not declare falls back to the shadcn variable the ported
  recipes read in its place (`foreground-subtle` → `--muted-foreground`, `primary-subtle` →
  `--accent`).

The in-page reader (`capture/freeze.js`) maps a colour read off the live page to a variable by
probing the page's own utility layer (`var(--color-<name>)`); a colour no variable holds — a code
theme's token, an extension the app does not declare — stays a literal, so the board takes exactly
the colour the page paints.

## What the engine export does not carry

Handled in `tokens.mjs`, so a board says where each value came from:
`darkColors` appear only under the export's `unmappable` extension; `ramps` and `density` are not
exported at all (read from the fragment; the engine does not emit `ramps` either, so the
DesignSystem board shows them only as the source the repaints were picked from);
`letterSpacing` and `elevation` are unmappable (elevation is also under `shadows`). A variable the
fragment does not repaint keeps shadcn's default — the DesignSystem board marks it "shadcn
default".

## Why `parts.mjs` does not use the engine's page stamping

The pages export has its own design canvas adapter
(`src/domain/models/app/design/adapters/pages/claude-design-canvas-export.ts`). The two stamp the same
attribute, `data-kit`, but they are not one function in two places, so `parts.mjs` keeps its own:

- **Different inputs.** The engine stamps a page **the renderer drew**, walking its design tree and
  adding `data-sovrium-id`, variant, size, layout, content and lock attributes plus an export stamp
  an import reads back. `parts.mjs` composes each drawing **by hand** as an HTML string, with the
  `data-kit` written into the markup; there is no design tree and no node identity to stamp, and
  these boards are never imported.
- **Different purposes.** The engine's boards are a round-trip format; these are design proposals,
  including components and chips (`· proposed`) the engine does not render yet.
- **Different runtimes.** The generator is plain `.mjs` run from this docs tree; the adapter is a
  `src/domain` module behind `@/` aliases and Effect Schema types.

Reusing it would mean rebuilding these boards from real page configs through the export, which is a
different generator, not a refactor of this one.

## Fonts

The boards load Geist and Geist Mono from Google Fonts (`css2`). The CDN ban in
`docs/architecture/patterns/theming-architecture.md` (§ Self-hosted fonts) binds the PRODUCT: a
Sovrium app never pulls a family from a third party. It does not bind this canvas, which runs inside
the canvas editor and serves no end user. The product serves the same two faces self-hosted.
