# lucide-react - Icon Library

## Overview

**Package**: `lucide-react`
**Version**: `^1.94.0`
**Purpose**: SVG icon library for React with ~2,000 icons, used for config-driven icon rendering

> **The geometry moved at 1.47.** A rendered icon element's props carried
> `iconNode` — a bare `[tag, attrs][]` array — up to 1.39. Since 1.47 they carry
> `icon`, a `LucideIconData` OBJECT `{ name, size, node }` whose `node` holds
> that array, and `iconNode` is absent from the element entirely.
> `resolveLucideIconNode` reads `icon.node`.
>
> This is recorded rather than deleted because of how it was caught, and how it
> nearly was not. Reading the old prop returns `undefined` for every name, and
> every icon on the shipped render path — sidebar entries, data components,
> island overlays — renders **blank**, which is indistinguishable from an icon
> nobody configured. `lucide-resolver.test.ts` pins the shape against the real
> package, so 4 tests failed instead: precisely the job its own doc comment
> claims. The package was pinned EXACTLY at `1.39.0` while the resolver was
> fixed, and went back to a caret once it was.
>
> Two further changes at 1.47, both of which the prop move tends to overshadow:
>
> - **`Icon` calls a hook now** (`useLucideContext`), so it must be RENDERED by
>   React rather than called. Nothing calls it — islands render it as JSX
>   through `LucideGlyph`. The resolver's `Component.render({}, null)` probe is
>   unaffected: that is `createLucideIcon`'s own `forwardRef`, whose body only
>   calls `createElement`.
> - **`Icon` got bigger** — see "Bumping this package" for the measurement and
>   the ceiling it moved.
>
> The client half needed **no change**: `iconNode` is still a first-class typed
> prop on `Icon` at 1.47, one arm of a discriminated union with `icon`, and
> `Icon` defaults `icon` from it. Only the RESOLVER's read of an icon
> component's element had to move.

**Usage**: split in two halves by where the code runs — see below. Verify with `rg -l "lucide-react" src`.

| Half                                   | File                                                  | Import shape              | Cost                                         |
| -------------------------------------- | ----------------------------------------------------- | ------------------------- | -------------------------------------------- |
| **Server** (SSR + geometry resolution) | `src/presentation/render/elements/lucide-resolver.ts` | `import * as LucideIcons` | whole icon set — already in the binary, free |
| **Client** (islands)                   | `src/presentation/design/lucide-glyph.tsx`            | `import { Icon }`         | **3,015 bytes** — one shared chunk, at 1.47  |

Two more files import `lucide-react` directly and are neither half: `theme-toggle-component.tsx`
takes two fixed named icons (`Moon`, `Sun`) for a server-rendered control, and
`generated-css-assets.generated.ts` merely mentions the package name in generated text.

The server half has exactly two SSR call sites, both of which emit `<svg>` straight into the HTML
and never reach an island:

- `src/presentation/render/elements/icon-renderer.tsx` — the `icon` element
  of the page schema (re-exported through `interactive-renderers.tsx`, which is where this document
  once claimed the _only_ usage lived)
- `src/presentation/render/markdown/docs-sidebar-nav.tsx` — collection-nav icons in the docs zone

## The design: resolve NAMES on the server, ship GEOMETRY to the browser

An icon name in `AppSchema` is a bare `Schema.optional(Schema.String)` — an **open vocabulary** —
and Sovrium ships a binary that runs configs it has never seen. So the name→component step must be
a runtime lookup, and a runtime lookup means a namespace import read through a computed key:

```typescript
import * as LucideIcons from 'lucide-react'
const component = (LucideIcons as Record<string, unknown>)[kebabToPascalCase(iconName)]
```

**No bundler can prove which key that index reaches, so it retains all ~2,000 icons.** That is fine
on the server (the icon set is in the binary either way) and catastrophic in a browser bundle.

The split that resolves the tension: the server resolves the name to the icon's **geometry** — its
`iconNode`, a plain `[tag, attrs][]` array — and serializes it into `data-island-props` beside the
name. The client imports only lucide's own generic `Icon`, which takes that array as a prop and
draws the `<svg>`. One static named import tree-shakes normally.

```
config: { icon: 'check-circle' }
   │
   ├─ SSR element / docs nav ──► resolveLucideIcon('check-circle') ──► <CheckCircle/> ──► <svg>
   │
   └─ island prop builder ─────► resolveLucideIconNode('check-circle')
                                     │  [['path',{d:'…'}], ['path',{…}]]
                                     ▼
                            data-island-props (JSON)
                                     ▼
                     island ──► <LucideGlyph iconNode={…} name="check-circle"/>
                                     ▼
                            lucide `Icon` ──► <svg class="lucide lucide-check-circle">
```

Reading the geometry back is the one non-obvious step. The barrel re-exports components, not the
geometry constants (they would all collide on one exported name), and `createLucideIcon` returns
a `forwardRef` — so `resolveLucideIconNode` invokes `Component.render({}, null)` (the same call React
makes) and takes `icon.node` off the returned element's props. That reads a documented-but-internal
shape, so it is guarded on every branch, degrades to `undefined` (which every call site already
handles as "unknown icon"), and is pinned against the real package by
`src/presentation/render/elements/lucide-resolver.test.ts` — a lucide upgrade that changes the shape fails a
unit test instead of silently blanking every island icon. That is not hypothetical: it is exactly
what happened at 1.47, when the prop moved from `iconNode` to `icon.node`.

Only `icon.node` is read. A `?? props.iconNode` fallback to the pre-1.47 shape would be unreachable
at the installed version, so it could never be trusted to still work — a dead branch is not a safety
net. The test is the tripwire instead, and it is verified by mutation: reverting the read to the old
prop fails seven of its cases.

### Why not an allowlist, and why not `React.lazy` per icon

Both were built and measured on 2026-09-03 against the real `buildRuntimeAssets`, island-chunk
corpus, raw bytes. The absolute numbers are **frozen at lucide 1.39 and a smaller corpus** — `Icon`
alone is 3,015 bytes at 1.47 — but the ratios between the four variants are the point, and those
hold:

| Variant                                           | chunks    | corpus raw | Δ vs no-lucide floor |
| ------------------------------------------------- | --------- | ---------- | -------------------- |
| no lucide at all (floor probe)                    | 151       | 2,978,906  | —                    |
| **`Icon` + server-serialized geometry** ← shipped | 151       | 2,979,979  | **+1,073**           |
| 29-name static allowlist map                      | 151       | 2,987,452  | +8,546               |
| namespace + computed index (the old shape)        | 151       | 3,647,178  | +668,272             |
| `lucide-react/dynamicIconImports` + `React.lazy`  | **1,944** | 3,807,923  | +829,017             |

`React.lazy` per icon is the "obvious" answer and is **worse than the namespace import** — ~1,800
extra chunks, each with its own module preamble, plus a network round trip per icon.

The allowlist is not merely bigger, it is a **correctness bug**. A name→component map generated at
Sovrium build time from the configs in this repository covers 32 names (three of them deliberately invalid fixtures
testing the fallback) and renders nothing for every other name a user picks. The chunk-size win
would have been real and the regression invisible in CI. Before proposing a build-time allowlist for
a config-driven value, check whether the schema types it as an open string; if it does, the
allowlist is a correctness bug wearing a performance win.

## Client contract

### `LucideGlyph`

```tsx
import { LucideGlyph } from '@/presentation/utils/lucide-glyph'

;<LucideGlyph
  iconNode={item.iconNode} // server-resolved geometry, from data-island-props
  name={item.icon} // kebab-case name — for the CSS class only
  size={16}
/>
```

| Prop       | Type      | Purpose                                                                          |
| ---------- | --------- | -------------------------------------------------------------------------------- |
| `iconNode` | `unknown` | The geometry. Shape-checked by `isLucideIconNode`; anything else renders nothing |
| `name`     | `string?` | Reproduces lucide's `lucide-<name>` class — **not** used to resolve anything     |
| `size`     | `number?` | Forwarded to `Icon`                                                              |
| …rest      |           | Forwarded to `Icon` (`className`, `aria-*`, `data-testid`, …)                    |

`LucideGlyph` returns `null` for absent or malformed geometry — the same "no icon" outcome
`resolveLucideIcon` gave for an unknown name, so every call site keeps its existing fallback.

### The `lucide-<name>` class contract is asserted by a spec

`createLucideIcon` emits `<svg class="lucide lucide-<kebab-name>">`, and lucide's generic `Icon`
emits only `lucide`. `LucideGlyph` therefore re-adds `lucide-<name>` from the `name` prop, because
`specs/pages/layout/markdown-pages/collection-nav-section-icons.spec.ts` locates icons as
`svg.lucide-compass`. Dropping the `name` prop from a call site breaks that spec, not the rendering.

### Geometry is validated, not trusted

`isLucideIconNode` (`src/presentation/design/lucide-icon-node.ts`) restricts the tag of each drawing
primitive to lucide's own set — `circle`, `ellipse`, `line`, `path`, `polygon`, `polyline`, `rect`.
The server wrote the value, so this is not a trust boundary in the usual sense; the point is that the
geometry is DATA arriving from the document, and data that becomes elements gets a shape check.

## Regression guards

Two mechanical guards, neither of which existed when the 668 KB regression shipped:

1. **`CORPUS_FORBIDDEN`** in `scripts/drift/check-performance-budget.ts` — libraries that must appear in
   ZERO island chunks. Markers are icon-NAME string literals no minifier reaches; the threshold is
   2-of-4 so one deliberate named icon import is not a false positive. For an ABSENCE assertion the
   marker risk inverts (the danger is a marker that can never match), so it was proved by mutation:
   re-adding the namespace import fires both the named finding and the lowered corpus budget.
2. **`sovrium/no-island-icon-set-import`** (`eslint/rules/no-island-icon-set-import.ts`, enabled for
   `src/presentation/islands/**` from `eslint/ecoconception.config.ts`) — fails at the offending
   line rather than after a bundle build. It bans importing `lucide-resolver` from an island, and
   bans every `lucide-react` import shape except `import { Icon }`.

Why both: the ESLint rule is fast and points at the cause, but it is purely syntactic and cannot see
a _transitive_ reach — `admin-sidebar-island` paid the full 668 KB by importing `MenuIsland`, while
passing zero icons. `CORPUS_FORBIDDEN` measures the built artifact and catches exactly that.

**`Island Payload Budget` did not catch it and, in its original form, could not**: it measured only
the EAGER static-import closure from `island-entry.js`, and lucide sat one `import()` boundary
beyond. That closure read the same before and after the fix. It now also budgets each lazy island's
own transitive closure — see the header of `scripts/drift/check-island-payload-budget.ts`.

## Icon names

Names in the app schema are **kebab-case**, matching lucide's URL naming; `kebabToPascalCase`
converts to the component name.

| Kebab-case (schema) | PascalCase (component) |
| ------------------- | ---------------------- |
| `check-circle`      | `CheckCircle`          |
| `arrow-right`       | `ArrowRight`           |
| `x`                 | `X`                    |
| `settings`          | `Settings`             |

Full icon reference: https://lucide.dev/icons/

### Fallback behaviour

| Surface                                    | Unknown name renders                                   |
| ------------------------------------------ | ------------------------------------------------------ |
| SSR `icon` element (`icon-renderer.tsx`)   | an empty `<svg data-testid="icon-{name}">` placeholder |
| Docs collection nav (`DocsSidebarNav.tsx`) | nothing (the label renders alone)                      |
| Island (`LucideGlyph`)                     | nothing — no `iconNode` was serialized                 |

### Accessibility (SSR `icon` element)

- Without `ariaLabel`: `aria-hidden="true"` (decorative)
- With `ariaLabel`: `role="img"` + `aria-label="{value}"`

### `icon` element props

| Prop          | Type     | Default          | Description                                       |
| ------------- | -------- | ---------------- | ------------------------------------------------- |
| `name`        | `string` | required         | Kebab-case Lucide icon name (e.g. `check-circle`) |
| `size`        | `number` | `24`             | SVG width/height in pixels                        |
| `color`       | `string` | `'currentColor'` | SVG stroke color                                  |
| `strokeWidth` | `number` | `2`              | SVG stroke width                                  |
| `ariaLabel`   | `string` | —                | Accessible label; if set, adds `role="img"`       |
| `className`   | `string` | —                | CSS classes forwarded to the SVG element          |

## Best practices

1. **Use kebab-case names in app schema** — matches lucide's URL naming, converts to PascalCase
   automatically.
2. **From an island, render `LucideGlyph`** with server-resolved geometry. Never import
   `lucide-resolver`, and never namespace-import `lucide-react` — both restore the 668 KB, and the
   ESLint rule above rejects them.
3. **From the server, `resolveLucideIcon` is the right call** — the namespace import there is free.
4. **Adding an icon to a new island** means adding `resolveLucideIconNode(name)` to that island's
   props builder (`island-data-components.tsx` / `island-overlay-props-builders.ts`), then passing
   the geometry AND the name through to `LucideGlyph`.
5. **Set `ariaLabel` for meaningful icons** — decorative icons default to `aria-hidden="true"`.
6. **Verify icon names at https://lucide.dev/icons/** before using them in schema config.

## Bumping this package

A `lucide-react` bump moves the client bundle, because `lucide-glyph.tsx` is reachable from island
code. Three consequences in the same change-set:

- `src/presentation/render/elements/lucide-resolver.test.ts` pins the `forwardRef` geometry shape
  against the real package — if the bump changes it, that test fails first, which is the point.
- Island chunk content hashes move, so `embedded-runtime-assets.generated.ts` goes stale and
  `Generated Assets Drift` fails. Regenerate and commit it:
  `bun run scripts/build/build-runtime-assets.ts && bun run scripts/build/generate-embedded-runtime-assets.ts`.
- **A bump can move `ISLAND_MOUNT_CEILINGS`, and `Icon`'s own weight is not fixed.** Run
  `bun run scripts/drift/check-island-payload-budget.ts --table` and
  `bun run scripts/drift/check-performance-budget.ts` after rebuilding.

The 1.39 -> 1.47 bump is the worked example. Upstream's `Icon` gained a React context read and moved
onto a shared attribute/class build pipeline, taking the lucide island chunk from ~1.5 KB to 3,015
bytes. Measured on this tree with both builds full:

| island               |    1.39 |    1.47 |      Δ |
| -------------------- | ------: | ------: | -----: |
| `sidebar-disclosure` |  13,667 |  15,146 | +1,479 |
| `kpi-island`         |  27,662 |  29,141 | +1,479 |
| `menu-island`        | 223,615 | 225,094 | +1,479 |

**The identical delta across all three is the diagnostic.** It says the shared `Icon` module grew,
rather than one island's icon import going wrong — which is the failure this package is most prone
to, and the thing to rule out BEFORE touching a ceiling. Check the import shape first (a single
named `Icon`, ~3 KB, against the 668 KB a namespace import costs); raise a ceiling only with the
before/after measured and a reason written inline. Only `sidebar-disclosure-island` crossed, and it
was raised to 17,000 on the ~12% headroom precedent its row already documents.

## References

- Lucide icons browser: https://lucide.dev/icons/
- lucide-react GitHub: https://github.com/lucide-icons/lucide
