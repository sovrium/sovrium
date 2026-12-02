# DESIGN.md for Design Agents

`sovrium design-system --format design-md` writes the `DESIGN.md` design agents read, from your config. An agent reworking a page then starts from the colours, type and radii your app really paints.

```bash
sovrium design-system app.yaml --format design-md                      # print it
sovrium design-system app.yaml --format design-md --output DESIGN.md   # write it and its records
```

The default `sovrium design-system` brief is a different file, for a model writing copy and pages. Keep both under different names if you use both.

## What the file holds

The front matter has seven keys:

| Key           | What Sovrium writes                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `name`        | the app's `name`                                                                                             |
| `description` | the app's `description`, or a sentence naming the app                                                        |
| `colors`      | every colour the app paints in the light scheme, under its token name (`primary`, `background`, `signature`) |
| `typography`  | the type rungs, named by role (below)                                                                        |
| `rounded`     | the radius ladder, `none` to `full`                                                                          |
| `spacing`     | the spacing steps                                                                                            |
| `components`  | the shadcn/ui components drawn from those tokens: `button-primary`, `card`, `input` and the like             |

Type rungs are written under the format's role names:

| Role       | Rung      |
| ---------- | --------- |
| `display`  | `display` |
| `headline` | `h1`      |
| `title`    | `h2`      |
| `body`     | `body`    |
| `label`    | `caption` |

Other rungs keep their own name (`lead`, `h3`). Only rungs you declare are written, so an app with no `design.typeScale.steps` has an empty `typography`.

The body has eight sections in a fixed order: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts.

## The sidecar and the records beside it

`.impeccable/design.json` holds what the front matter cannot: each colour's dark value and whether you declared it, the faces, shadows, durations, easings and breakpoints.

With `--output`, these are also written, once, for you to complete by hand:

- One surface brief per zone, `.impeccable/surfaces/<slug>.md`, naming that zone's page files and its Mode: Operate, Read, Persuade or Experience.
- `PRODUCT.md`, the product record: platform, stack, purpose, name and voice. Users and evidence are marked as not recorded.

Zones come from `design.zones`; see **Design System**.

:::details When a surface brief is missing or has no Mode

- Zones whose pages share one file get no brief, and the command names them. Split the pages into their own files with `$ref`.
- The Mode is guessed from the zone's name (`product`, `admin` are Operate; `docs`, `blog` are Read; `gallery` is Experience; `marketing`, `pricing` are Persuade), then its pattern (`/app/*` Operate, `/docs/*` Read). When neither says, the brief asks you to fill it in.

:::

## Regenerating it

Run the same command again whenever `design` changes, by hand, in a pre-commit hook or in CI. The same config always gives the same bytes.

Write by hand only inside a section's narrative block. Text there survives the next export; text anywhere else is replaced.

```markdown
<!-- sovrium:narrative:begin section="colors" -->

### Roles

- **Signature** marks one accent per viewport, never a fill.

<!-- sovrium:narrative:end -->
```

:::details When the command refuses to write

- A `DESIGN.md` it did not write (no generated marker under the front matter) is never overwritten. Pass `--force` to replace it.
- `--mode` and `--pages` are refused with this format.

:::

## In the bundle

`--format bundle` carries the same file and sidecar under `adapters/design-md/`, without the briefs or `PRODUCT.md`. Copy that folder to a project's root to hand it to an agent.
