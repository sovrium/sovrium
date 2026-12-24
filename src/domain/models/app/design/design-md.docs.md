# DESIGN.md for Design Agents

> Export the design system as the DESIGN.md design agents read: token front matter, eight fixed sections, a sidecar, surface briefs and a PRODUCT.md.

Use when the person asks: "write a DESIGN.md for the AI designer", "let a design agent rework our pages", "keep DESIGN.md in sync with our colours", "give the agent our product brief".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system app.yaml --format design-md                      # print it
sovrium design-system app.yaml --format design-md --output DESIGN.md   # write it and its records
```

Write by hand only inside a section's narrative block: text there survives the next export, text anywhere else is replaced.

```markdown
<!-- sovrium:narrative:begin section="colors" -->

- **Signature** marks one accent per viewport, never a fill.

<!-- sovrium:narrative:end -->
```

## Constraints

- The default `sovrium design-system` brief is a different file, for a model writing copy and pages. Keep both under different names if you use both.
- The front matter has seven keys: `name` (the app's `name`), `description` (the app's `description`, or a sentence naming the app), `colors` (every colour the app paints in the light scheme, under its token name), `typography` (the type rungs), `rounded` (the radius ladder, `none` to `full`), `spacing` (the spacing steps) and `components` (the shadcn/ui components drawn from those tokens: `button-primary`, `card`, `input` and the like).
- Type rungs are written under the format's role names: `display` is the rung `display`, `headline` is `h1`, `title` is `h2`, `body` is `body`, `label` is `caption`. Other rungs keep their own name (`lead`, `h3`). Only rungs you declare are written, so an app with no `design.typeScale.steps` has an empty `typography`.
- The body has eight sections in a fixed order: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts.
- `.impeccable/design.json`, the sidecar, holds what the front matter cannot: each colour's dark value and whether you declared it, the faces, shadows, durations, easings and breakpoints.
- The same config always gives the same bytes. Run the command again whenever `design` changes, by hand, in a pre-commit hook or in CI.
- Refused: overwriting a `DESIGN.md` it did not write (no generated marker under the front matter). Pass `--force` to replace it.
- Refused with this format: `--mode` and `--pages`.
- `--format bundle` carries the same file and sidecar under `adapters/design-md/`, without the briefs or `PRODUCT.md`. Copy that folder to a project's root to hand it to an agent.

## Constraints on the records beside it

- With `--output`, these are also written, once, for you to complete by hand: one surface brief per zone of `design.zones`, `.impeccable/surfaces/<slug>.md`, naming that zone's page files and its Mode (Operate, Read, Persuade or Experience); and `PRODUCT.md`, the product record (platform, stack, purpose, name and voice), with users and evidence marked as not recorded.
- Zones whose pages share one file get no brief, and the command names them. Split the pages into their own files with `$ref`.
- The Mode is guessed from the zone's name (`product`, `admin` are Operate; `docs`, `blog` are Read; `gallery` is Experience; `marketing`, `pricing` are Persuade), then its pattern (`/app/*` Operate, `/docs/*` Read). When neither says, the brief asks you to fill it in.

## Prove it live

`sovrium design-system app.yaml --format design-md --output DESIGN.md` exits 0; `DESIGN.md` opens with front matter holding your `primary` colour, and a second run leaves it byte for byte the same.
