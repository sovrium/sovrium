# shadcn/ui - The Design System

## Overview

**Style**: base-nova, on Base UI primitives, with base-nova's `font-geist` preset
**Package**: `shadcn`
**Version**: 4.24.1 — exact devDependency pin (the CLI is tooling; nothing under `src/` imports
it). The snapshot's `manifest.json` records the same version, and Shadcn Registry Drift holds the
two equal
**Purpose**: Sovrium's native design system, 100 %: component names, anatomy, variants, states
and the default token values
**Decision**: [ADR-045](../../architecture/decisions/045-shadcn-as-the-design-system.md)
**Full Reference**: https://ui.shadcn.com/docs

shadcn/ui is not a package Sovrium installs and imports. It is a registry of component source and
design tokens. Sovrium takes three things from it, each in its own way:

| What                                 | How it arrives                                     | Where it lives                                                                  |
| ------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| The default token values             | a pinned **snapshot** of the registry, transformed | `scripts/baselines/shadcn-registry/` (its `README.md` names each file's source) |
| Component source (recipes, parts)    | **copied** and adapted, file by file               | `src/presentation/` (recipes, islands, render)                                  |
| The runtime libraries shadcn targets | **depended on** as npm packages                    | `package.json`                                                                  |

The default values come from the snapshot through the transformer
(`scripts/build/shadcn-registry-to-design-source.ts`).

## The snapshot

A pinned copy of shadcn's registry items for base-nova, re-pulled only in the commit that bumps
the `shadcn` devDependency:

```
scripts/baselines/shadcn-registry/
  manifest.json          version, item URL, sha256 per file, pull date
  index.json             the base-nova style
  colors/neutral.json    the base colour (light and dark)
  font-geist.json        the font preset
  tailwind.css           shadcn/tailwind.css (variants and utilities)
  registry.json          base-nova's block list (the 27 mirrored Blocks)
  new-york-v4/registry.json, the new-york calendar index   gallery blocks base-nova lacks
```

It is a `scripts/baselines/` artefact held by a gate, not a `vendor/` subtree (ADR-031 does not
apply): it is data the build reads, never source anyone reads for implementation detail.

## The transformer and the generator

```
snapshot ──► scripts/build/shadcn-registry-to-design-source.ts ──► typed design source
         ──► scripts/build/generate-default-design.ts             ──► five derivations
```

The transformer turns the snapshot into the typed source object the existing generator already
consumes; the five derivations (the generated theme layer, the island fallback catalogue, the
console's inherited tokens, the flat resolved view for gates, and the desktop shell's copy) keep
their shape. `bun run build:default-design` runs both. **Never hand-edit a derivation or the
snapshot**: a different default is a different pinned registry version.

Variable names follow shadcn's `globals.css` exactly (`--background`, `--primary`,
`--primary-foreground`, `--muted-foreground`, `--border`, `--ring`, `--chart-1` … `--chart-5`,
`--sidebar-*`, `--radius`). The Sovrium-only `--sv-*` names survive the port only as a temporary
alias layer, listed with a `deleteBy` release and deleted at the end of the programme. Detail:
[theming-architecture.md](../../architecture/patterns/theming-architecture.md), "The default
design source".

## The anatomy rule

- **A shadcn name is spelled as shadcn spells it**, in config, in docs and in code. Every one of
  shadcn's component names is reachable from config.
- **A type with no shadcn counterpart takes shadcn's anatomy** (ADR-045 D7): its slots, its
  `data-slot` attributes, its spacing and its states. `kanban`, `timeline`, `map` and the other
  Sovrium-only types are redesigned in that anatomy; Sovrium-only features (grouping, inline
  editing, views, export…) are additional parts in the same anatomy, never a parallel one.
- **`data-slot` is added beside** Sovrium's existing `data-*` contract names, never instead of
  them, so specs and selectors keep working.
- **One variant mechanism**: class-variance-authority, not hand `Record<Variant, string>` maps.
- **Sovrium's own `cn()`** (`src/presentation/design/class-merge.ts`) stays; the `cn` npm package
  is not adopted.

## Copied vs depended-on

| Kind        | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Copied      | Source to adapt, not a dependency to pin (ADR-045 D10). Each adapted file carries the Sovrium BSL header first, then a separate block with the MIT notice and the shadcn registry commit it was adapted from. One `MIT-shadcn-ui.txt` under `licenses/` and one `THIRD_PARTY_NOTICES` row cover them and the snapshot.                                                                                                                                   |
| Depended-on | shadcn's runtime libraries replace Sovrium's own implementations wholesale (recharts, cmdk, embla-carousel-react, react-day-picker, input-otp, react-resizable-panels, class-variance-authority), and each swap deletes what it replaces in the same phase. sonner is the written exception (ADR-045 A3): the vanilla `[data-toast]` toaster keeps sonner's anatomy and the package is not a dependency. They are MIT, or Apache-2.0 without a `NOTICE`. |
| Never       | A Radix primitive imported by name (cmdk's transitive Radix dialog is accepted, never imported); the `cn` package; `date-fns` outside the react-day-picker wrapper.                                                                                                                                                                                                                                                                                      |

## Gates

Three gates read shadcn directly.

| #   | Gate                   | Holds                                                                                                                                                                                                                                                                                                                                                       | Status                                            |
| --- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 8   | Shadcn Registry Drift  | The `shadcn` devDependency equals `manifest.json`'s version; each snapshot file's sha256 equals the manifest's; the five derivations are byte-equal to a fresh transformer and generator run. `bun run pull:shadcn-registry` re-pulls in a version-bump commit only (`--dry-run` adds a report-only freshness diff). Offline, the hashes are still checked. | Enforcing                                         |
| 9   | Shadcn Reference Drift | For every shadcn name: the fragment carries `Reference: shadcn/ui <Name>`, the purpose line names the shadcn term, a library block or catalogue specimen uses the literal; every library entry citing a shadcn block cites an id in the snapshot's block lists.                                                                                             | Enforcing (since P10)                             |
| 10  | Console Block Parity   | Each console block copy matches the library block it was installed from (the `sovrium-library: block/<slug>@<version>#<sha256-12>` marker), with bindings masked.                                                                                                                                                                                           | Planned; enforcing from the first console install |

Alongside them: copied-source provenance (every copied file and snapshot file has a notice and a
row), the shadcn token contract (every variable resolves in light, dark, `baseline: 'replace'`
and `ECO_DESIGN_LAYER=off`), the dependency allow-list in `eslint/infrastructure.config.ts`, and
the existing Design Token Drift, re-keyed to shadcn's names.

## Customisation contract

An app customises everything through `design` (global values), `design.components` (per type),
`classes` (named recipes) and `className` (one element). Sovrium's own products get their brand
this way, like any customer. The operator console
declares no `design` and inherits the host's, sizes included
([ADR-045](../../architecture/decisions/045-shadcn-as-the-design-system.md) D12.2, restored by A5
on 2026-11-29). With no host `design` it draws on the engine's default, whose text ladder is
Tailwind's (`text-sm` 14px, `text-2xl` 24px; DEC-1689 point 9).

## Troubleshooting

| Symptom                                          | Cause and fix                                                                                                        |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| A generated design file differs from a fresh run | Someone edited a derivation. Revert it and change the source (the pinned version), then `build:default-design`.      |
| A snapshot hash mismatch                         | The snapshot was edited by hand. Re-pull with `bun run pull:shadcn-registry` only in a `shadcn` version-bump commit. |
| A class like `bg-card` paints nothing            | The utility reads a variable the layer does not emit. Check the name against shadcn's `globals.css`.                 |
| A recipe still reads `var(--sv-…)`               | Not yet ported; it works through the alias layer until its family is ported, then reads the shadcn name.             |

## References

- [ADR-045](../../architecture/decisions/045-shadcn-as-the-design-system.md): the decision
- [Base UI](./base-ui.md): shadcn's default primitive library
- [Tailwind CSS](./tailwind.md): the programmatic compiler the derivations feed
- shadcn/ui docs: https://ui.shadcn.com/docs · Blocks: https://ui.shadcn.com/blocks
