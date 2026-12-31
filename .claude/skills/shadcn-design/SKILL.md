---
name: shadcn-design
description: Sovrium's design system is shadcn/ui (base-nova on Base UI, Geist), read from a pinned registry snapshot. Use when generating, mocking, or reviewing any Sovrium surface, template or component, to stay on shadcn's names and anatomy and on the four customisation keys. Points at ui.shadcn.com; ships no values of its own.
argument-hint: '[code | mock | review] <surface or file>'
user-invocable: true
---

# shadcn-design

The binary's design system is **shadcn/ui, 100 %**: the **base-nova** style on **Base UI**
primitives, with base-nova's **Geist** preset (Geist on `--font-sans`, Geist Mono on
`--font-mono`). The values are read from a pinned snapshot of shadcn's registry, never typed by
hand. There is no Sovrium design language, no brand tier model and no Sovrium-specific token
layer to learn: if shadcn does it one way, that is the way.

Governing decision:
[ADR-045](../../../docs/architecture/decisions/045-shadcn-as-the-design-system.md).

## Usage

```
/shadcn-design code   <surface>      # config or code for a Sovrium surface
/shadcn-design mock   <surface>      # throwaway static HTML mock
/shadcn-design review <surface|file> # audit a surface or diff against this contract
```

With no argument, ask which surface (console, template, app config, component) and whether it
is a one-off or production.

## Where the answers are

- **Component names, anatomy, variants, states**: <https://ui.shadcn.com/docs> (the component
  page for each name, with the Base UI flavour selected). A component's name in config is
  shadcn's name, spelled as shadcn spells it.
- **A component's source**: `https://ui.shadcn.com/r/styles/base-nova/<name>.json`. The pinned
  snapshot holds the style, the colours, the font and the registry indexes (names, dependencies,
  file paths), never a component's code.
- **Blocks** (login, sidebar, dashboard, chart compositions): <https://ui.shadcn.com/blocks>.
  The library's blocks mirror them under shadcn's own ids.
- **Tokens**: shadcn's `globals.css` variable names (`--background`, `--foreground`,
  `--primary`, `--primary-foreground`, `--muted`, `--muted-foreground`, `--border`, `--ring`,
  `--chart-1` to `--chart-5`, `--sidebar-*`, `--radius`) and the utilities that read them
  (`bg-primary`, `text-muted-foreground`, `border-border`).
- **How the values reach the binary**: the "default design source" section of
  [`theming-architecture.md`](../../../docs/architecture/patterns/theming-architecture.md):
  a `shadcn-registry/` snapshot under `scripts/baselines/`, a transformer, the existing
  generator, five derivations, one drift gate.
- **Copy**: [`voice-and-microcopy.md`](../../../docs/architecture/patterns/voice-and-microcopy.md)
  decides what the words say. It is the one Sovrium doctrine that survives, and it is about
  copy, never about how a surface looks.

## The customisation contract

An app customises everything through four keys, and nothing else:

| Key                 | Scope                                                       |
| ------------------- | ----------------------------------------------------------- |
| `design`            | global values: colours, radius, fonts, density, dark mode   |
| `design.components` | per component type: its parts, variants and defaults        |
| `classes`           | named class recipes an app reuses                           |
| `className`         | one element                                                 |

Sovrium's own products get their brand this way, like any customer. The operator console has
no brand and no scale of its own: it declares no `design`, and the host app's `design` reaches it
whole, sizes included, as it reaches every page the instance serves
([ADR-045](../../../docs/architecture/decisions/045-shadcn-as-the-design-system.md) D12.2,
A5). With no host `design` it draws on the engine's default, whose text
ladder is Tailwind's (`text-sm` 14px, `text-2xl` 24px).

## Modes

- **code**: use shadcn's component names and parts; reach for a token through a shadcn utility,
  never a raw value; put an app's character in its `design` key, a component's in
  `design.components`. A type with no shadcn counterpart (kanban, timeline, map…) still takes
  shadcn's anatomy: its slots, `data-slot` attributes, spacing and states.
- **mock**: start from the shadcn component or block page and its base-nova output; load Geist
  self-hosted or fall back to the system stack, never from a font CDN.
- **review**: report each finding against the shadcn component page it departs from, or the
  customisation key that should have carried it.

## With Impeccable

The vendored `impeccable` skill reads a surface; this contract decides it. The verb policy is
`product-surface-pilot`'s (its "Impeccable (Standing Policy)" section); in short:

- **Config-only verbs** (`polish`, `layout`, `typeset` on the existing ladder, `distill`,
  `quieter`, `adapt`, `clarify`, `extract`, `harden`, `onboard`, `shape`) land as one of the four
  keys, `pages` or a `$t:` key, never as CSS, a component or an engine default.
- **Banned**: `live`, `generate`, `animate`, `delight`, `overdrive`, and any comp-led new work
  (`new-work`, `craft`, `visualize`). shadcn is already the visual world.
- **`document` and `extract` never touch a generated `DESIGN.md`** or its
  `.impeccable/design.json`. A stale value is fixed at its source, then `bun run build:design-md`
  (root) or `bun run build:template-design-records` (templates).
- **Assessment A**: `/impeccable critique` or `/impeccable audit`, read against the surface's
  Mode and this contract. **Assessment B**: `bun run design:review --url <url> --app <config>`,
  which judges the page against that app's own `DESIGN.md`.

## Do not

- Invent or reintroduce a Sovrium brand element: no tiers, no accent budget, no "colour means
  consequence" rule, no derived design language. shadcn's defaults decide those questions,
  including a destructive button that is red at rest.
- Write a new `--sv-*` variable, a `withVarFallback('sv-…')` reader or a `COLOR_TO_SV_TOKEN`
  entry. `--sv-*` survives only as a temporary alias layer during the port.
- Hand-edit a `*.generated.*` design file or the registry snapshot. A different default is a
  different pinned registry version.
- Quote the retired doctrine (ADR-024, the deleted design-language, fonts and brand records) as
  a reason. ADR-024 is superseded in full.
- Import a Radix primitive by name, or the `cn` npm package: Sovrium's `cn()` is its own.
- Load a font from a CDN, anywhere.
- Port a part and leave unsaid what upstream inherits. The engine's base layer gives every `<a>`
  the primary ink, and its components layer gives every `select`, `textarea` and `input` (checkbox
  and radio aside) a box and a focus ring. Spell the ink on a link; on a bare control reset
  border, background, padding and ring, or the part looks wrong only in Sovrium.
- Wrap the provenance notice of a file adapted from shadcn. `Shadcn Provenance` reads
  `Adapted from shadcn/ui <item> (https://ui.shadcn.com), registry commit <sha>.` on ONE line, in
  a second comment block under the licence header, and wants the same commit in the file's row of
  `scripts/baselines/shadcn-provenance.json`. A notice it cannot read, in a file with no row,
  passes silently.
