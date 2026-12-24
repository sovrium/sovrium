/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Generate every derivation of Sovrium's default design system from the ONE
 * source at {@link SOURCE_PATH}: shadcn/ui's registry, pinned as a snapshot.
 *
 * ## What this replaced
 *
 * The default used to live in three textual copies — the CSS token layer, the
 * island fallback catalogue (`TOKENS`) and the console's inherited-token
 * projection — held in agreement by a gate that compared them to EACH OTHER.
 * Three copies and three pairwise comparisons is a mirror, not a source: the
 * gate could only ever report that they had drifted apart, never which one was
 * right. Now there is one source and three derivations, and `Design Token
 * Drift` compares each derivation back to it.
 *
 * ## Outputs
 *
 * | File | What it carries |
 * |---|---|
 * | `default-design.generated.ts` | flat shadcn and extension `--sv-*` values, `DESIGN_COLOR_VARS`, `COLOR_TO_SV_TOKEN`, role names |
 * | `default-theme-layer.generated.ts` | the CSS blocks |
 * | `tokens.generated.ts` | the `TOKENS` island fallback catalogue |
 * | `inherited-tokens.generated.ts` | the console's inherited-token projection |
 * | `desktop/src/tokens.generated.css` | the desktop shell's light + dark custom properties |
 * | `desktop/src/theme.generated.css` | the desktop shell's `@theme inline` map from token to Tailwind utility |
 *
 * The last two outputs are the odd ones out and say why in their own banners:
 * they are CSS rather than TypeScript, and they land in the desktop shell's
 * tree. The shell is a separate program with its own bundler; since [internal ref] A2
 * it compiles an allow-listed set of the engine's browser-safe recipes and
 * islands from source, but a stylesheet is not a module it can import, and the
 * window around an app must not be a different colour from the app inside it.
 * The custom properties and the `@theme inline` map that turns them into
 * utilities are therefore generated from the same source as the engine's.
 *
 * The four hand-written modules survive as thin re-export shims that keep their
 * own JSDoc — the prose explaining WHY a token exists belongs beside the module
 * a reader imports, not inside a generated file nobody opens.
 *
 * ## Three things that are load-bearing, and why
 *
 * 1. **`SOURCE_PATH` is ONE constant.** It moved twice, each time a one-line
 *    change: from a temporary source in `src/` to the console's design file,
 *    then to the shadcn/ui snapshot manifest. Keeping the read behind a single
 *    name is what made each move a flip rather than a second source of truth —
 *    do not inline the path.
 * 2. **The emitted CSS keeps its spellings.** `V1_ROOT_LIGHT`, `V1_ROOT_DARK`,
 *    `ROLE_TOKEN_BRIDGE`, `V1_ROOT_DENSITY`, `V1_TOKEN_LAYER`,
 *    `NEUTRAL_FLOOR_LAYER` and friends are named by importers, by
 * `[internal ref]` and by the two theme tests. The
 *    `html:is(.dark, [data-theme='dark'])` prefix is load-bearing for
 *    SPECIFICITY (see the source's own comment on that block) and the hex
 *    neutral floor stays hex.
 * 3. **`V1_ROOT_DENSITY` stays separate from `V1_DENSITY_STEP_BLOCKS`.**
 *    Folding the `[data-density='cozy'|'roomy']` blocks into the `:root` block
 *    would make the gate compare `roomy`'s numbers against a catalogue that
 *    mirrors the `:root` default, because the value scan keeps the LAST value
 *    per name. Two consts, one layer.
 *
 * Pure script: file IO plus Prettier. No Effect.
 *
 * Run: `bun run build:default-design`
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatText } from '../lib/format'
import { desktopThemeCss } from './default-design-desktop'
import { RETIRED_SV_ROLE_TWINS, defaultDesignSource } from './shadcn-registry-to-design-source'
import type {
  BlockItem,
  CatalogueItem,
  OrderedScale,
  Scale,
  TokenBlock,
  ValueSpec,
} from './design-source-types'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * The ONE place the source is named: the manifest of the pinned shadcn/ui
 * registry snapshot ([internal ref] D1). `shadcn-registry-to-design-source.ts` reads
 * the snapshot it describes and completes it with the Sovrium remainder
 * (`sovrium-design-remainder.ts`); nothing in the default is typed by hand
 * that the snapshot declares. A default changes by re-pulling the snapshot at
 * a new `shadcn` version, never by editing a value here.
 */
export const SOURCE_PATH = 'scripts/baselines/shadcn-registry/manifest.json'

/** The source object, read once per run. */
const SOURCE = defaultDesignSource(REPO_ROOT)

/** Where each derivation lands. Mirrored by `ALWAYS_ON_ASSETS` in the drift gate. */
export const OUTPUT_PATHS = {
  design: 'src/domain/models/app/design/default-design.generated.ts',
  themeLayer: 'src/infrastructure/css/theme/default-theme-layer.generated.ts',
  tokens: 'src/presentation/design/tokens.generated.ts',
  inherited: 'src/domain/models/app/design/inherited-tokens.generated.ts',
  desktopTokens: 'desktop/src/tokens.generated.css',
  desktopTheme: 'desktop/src/theme.generated.css',
} as const

const COPYRIGHT = `/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */`

const banner = (what: string): string => `${COPYRIGHT}

/**
 * ${what}
 *
 * AUTO-GENERATED from \`${SOURCE_PATH}\` — DO NOT EDIT.
 *
 * Regenerate: \`bun run build:default-design\`
 */`

/* ────────────────────────────── CSS emission ────────────────────────────── */

/** Render a {@link ValueSpec} into the CSS text it stands for. */
export const renderValue = (value: ValueSpec): string => {
  if (typeof value === 'string') return value
  return 'ref' in value ? `var(--sv-${value.ref})` : `var(--${value.alias})`
}

/** Render one block's items at the layer's four-space declaration indent. */
const renderItems = (items: readonly BlockItem[]): string =>
  items
    .map((item) => {
      if (item.kind === 'blank') return ''
      if (item.kind === 'comment') return `    ${item.text}`
      return `    ${item.property}: ${renderValue(item.value)};`
    })
    .join('\n')

/** Render a whole block, closing brace at the two-space continuation indent. */
export const renderBlock = (block: TokenBlock): string =>
  `${block.selector} {\n${renderItems(block.items)}\n  }`

/** Render a scale as `--<prefix><key>: <value>;` lines. */
const renderScale = (prefix: string, scale: Scale): string =>
  Object.entries(scale)
    .map(([key, value]) => `    --${prefix}${key}: ${value};`)
    .join('\n')

/** Render an ordered scale (see `OrderedScale` — integer-like keys reorder in a record). */
const renderOrderedScale = (prefix: string, scale: OrderedScale): string =>
  scale.map(([key, value]) => `    --${prefix}${key}: ${value};`).join('\n')

/**
 * Render the platform type ladder into Tailwind's `--text-*` namespace: one
 * size declaration per rung, each followed by its `--line-height` modifier.
 *
 * Size and leading are emitted ADJACENT rather than as two blocks, because
 * Tailwind reads the modifier as part of the same rung and a reader checking
 * one against the other should not have to scroll. Every rung of `fontSizes`
 * must have a `fontSizeLeadings` entry — an unpaired rung falls through to the
 * browser's `normal`, which is the discontinuity the leadings exist to close,
 * so it throws rather than emitting a half-declared rung.
 */
const renderTypeLadder = (sizes: Scale, leadings: Scale): string =>
  Object.entries(sizes)
    .flatMap(([key, size]) => {
      const leading = leadings[key]
      if (leading === undefined) throw new Error(`type rung \`${key}\` has no leading`)
      return [`    --text-${key}: ${size};`, `    --text-${key}--line-height: ${leading};`]
    })
    .join('\n')

const renderFamilies = (families: Readonly<Record<string, { readonly family: string }>>): string =>
  Object.entries(families)
    .map(([key, { family }]) => `    --font-${key}: ${family};`)
    .join('\n')

/** The `@source inline(...)` payload: utilities only, prose dropped. */
const renderSafelist = (items: readonly { kind: string; name?: string }[]): string =>
  items
    .filter((item): item is { kind: 'utility'; name: string } => item.kind === 'utility')
    .map((item) => item.name)
    .join(' ')

/* ──────────────────────── value resolution (for TOKENS) ─────────────────── */

const camelToKebab = (camel: string): string =>
  camel
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
    .toLowerCase()

const declsOf = (block: TokenBlock) =>
  block.items.filter((item): item is Extract<BlockItem, { kind: 'decl' }> => item.kind === 'decl')

/** One declaration as the resolver keeps it. */
interface DeclEntry {
  readonly raw: ValueSpec
  readonly islandFallback?: string
}

/** Every declaration of `blocks`, keyed by full property; later wins, as the cascade does. */
const declMap = (blocks: readonly TokenBlock[]): ReadonlyMap<string, DeclEntry> =>
  new Map(
    blocks.flatMap((block) =>
      declsOf(block).map(
        (decl) =>
          [
            decl.property,
            {
              raw: decl.value,
              ...(decl.islandFallback === undefined ? {} : { islandFallback: decl.islandFallback }),
            },
          ] as const
      )
    )
  )

/**
 * The LIGHT-mode declarations: the v1 block (ramps and the shadcn variables),
 * then the role bridge, then the density root.
 */
export const lightDecls = (): ReadonlyMap<string, DeclEntry> =>
  declMap([SOURCE.v1.light, SOURCE.roleBridge, SOURCE.density.root])

/** The DARK-mode declarations: the light ones, overlaid by the dark block. */
export const darkDecls = (): ReadonlyMap<string, DeclEntry> =>
  new Map([...lightDecls(), ...declMap([SOURCE.v1.dark])])

/**
 * Resolve a value spec down to the literal it computes to, against `decls`.
 * A `{ ref }` reads `--sv-<ref>`, an `{ alias }` reads `--<alias>`.
 */
export const resolveIn = (
  spec: ValueSpec,
  decls: ReadonlyMap<string, DeclEntry>,
  depth = 0
): string => {
  if (depth > 12) throw new Error(`token reference cycle at depth ${depth}`)
  if (typeof spec === 'string') return spec
  const property = 'ref' in spec ? `--sv-${spec.ref}` : `--${spec.alias}`
  const next = decls.get(property)
  if (next === undefined) throw new Error(`${property} is referenced but never declared`)
  return resolveIn(next.raw, decls, depth + 1)
}

/** The extension `--sv-*` light map, keyed without the prefix. */
export const lightSvValues = (): ReadonlyMap<string, DeclEntry> =>
  new Map(
    [...lightDecls()]
      .filter(([property]) => property.startsWith('--sv-'))
      .map(([property, entry]) => [property.slice('--sv-'.length), entry] as const)
  )

/** A shadcn variable's resolved value in `decls`. */
const shadcnValue = (name: string, decls: ReadonlyMap<string, DeclEntry>): string =>
  resolveIn({ alias: name }, decls)

/**
 * A scale value with the radius base substituted and the product computed:
 * `calc(var(--radius, 0.625rem) * 0.8)` becomes `0.5rem`, so a flat view (the
 * island catalogue, the console projection, the desktop shell) carries a
 * literal a parser reads.
 */
const literalScale = (value: string): string =>
  value
    .replace(/var\(--radius(?:,\s*[^)]+)?\)/g, shadcnValue('radius', lightDecls()))
    .replace(
      /^calc\(\s*([\d.]+)([a-z]+)\s*\*\s*([\d.]+)\s*\)$/,
      (_match, size: string, unit: string, factor: string) =>
        `${Number((Number(size) * Number(factor)).toFixed(4))}${unit}`
    )

/** Every non-colour scale flattened to its emitted `--<name>` spelling, literal. */
export const scaleValues = (): ReadonlyMap<string, string> => {
  const { scales } = SOURCE
  const out = new Map<string, string>()
  for (const [key, { family }] of Object.entries(scales.fontFamilies))
    out.set(`font-${key}`, family)
  const add = (prefix: string, scale: Scale) => {
    for (const [key, value] of Object.entries(scale))
      out.set(`${prefix}${key}`, literalScale(value))
  }
  add('text-', scales.fontSizes)
  for (const [key, value] of Object.entries(scales.fontSizeLeadings)) {
    out.set(`text-${key}--line-height`, value)
  }
  add('font-weight-', scales.fontWeights)
  add('line-height-', scales.lineHeights)
  add('letter-spacing-', scales.letterSpacings)
  for (const [key, value] of scales.spacings) out.set(`spacing-${key}`, value)
  add('radius-', scales.radii)
  add('shadow-', scales.shadows)
  add('duration-', scales.durations)
  add('ease-', scales.easings)
  return out
}

/**
 * The declaration a Sovrium role name reads: its own `--sv-<role>` extension
 * token, or, for a role retired in P10, the shadcn variable that replaced it
 * (`bg-raised` → `--card`).
 */
const roleDecl = (role: string, decls: ReadonlyMap<string, DeclEntry>): DeclEntry | undefined => {
  const twin = RETIRED_SV_ROLE_TWINS[role]
  return twin === undefined ? decls.get(`--sv-${role}`) : decls.get(`--${twin}`)
}

/**
 * The island fallback catalogue, keyed by its camelCase `TOKENS` name: an
 * extension `--sv-*` role, else a shadcn variable, else a scale.
 */
export const tokenCatalogueValues = (): ReadonlyMap<string, string> => {
  const light = lightDecls()
  const scales = scaleValues()
  const out = new Map<string, string>()
  for (const item of SOURCE.tokenCatalogue) {
    if (item.kind !== 'token') continue
    const kebab = camelToKebab(item.key)
    const entry = light.get(`--sv-${kebab}`) ?? light.get(`--${kebab}`)
    if (entry !== undefined) {
      out.set(item.key, entry.islandFallback ?? literalScale(resolveIn(entry.raw, light)))
      continue
    }
    const scale = scales.get(kebab)
    if (scale === undefined) {
      throw new Error(
        `token catalogue key \`${item.key}\` (--sv-${kebab} / --${kebab}) has no counterpart in ` +
          `the source. Either declare it in a block or a scale, or drop the catalogue entry — ` +
          `a catalogue key with no source is exactly the mirror this generator exists to delete.`
      )
    }
    out.set(item.key, scale)
  }
  return out
}

/* ──────────────────────────── file: theme layer ─────────────────────────── */

/**
 * A TypeScript string literal for `value`.
 *
 * `JSON.stringify` rather than a hand-rolled quote swap: it escapes the
 * backslash too, and a partial escape is exactly the `js/incomplete-sanitization`
 * shape `sovrium/no-partial-escape` refuses. Prettier normalises the quotes
 * afterwards, so the double-quoted form costs nothing.
 */
const tsString = (value: string): string => JSON.stringify(value)

/**
 * The non-colour `@theme` registrations — type ladder, spacing, radii, shadows,
 * motion — one declaration per line at the layer's four-space indent. Shared by
 * the engine's token layer and the desktop shell's theme map, so the utilities
 * the shell compiles from the engine's recipes resolve to the same rungs.
 */
const nonColorThemeLines = (): readonly string[] => {
  const s = SOURCE
  return [
    '    /* ---------- Typography ---------- */',
    renderFamilies(s.scales.fontFamilies),
    '',
    renderTypeLadder(s.scales.fontSizes, s.scales.fontSizeLeadings),
    '',
    renderScale('font-weight-', s.scales.fontWeights),
    '',
    renderScale('line-height-', s.scales.lineHeights),
    '',
    renderScale('letter-spacing-', s.scales.letterSpacings),
    '',
    '    /* ---------- Spacing ---------- */',
    renderOrderedScale('spacing-', s.scales.spacings),
    '',
    '    /* ---------- Radii ---------- */',
    renderScale('radius-', s.scales.radii),
    '',
    '    /* ---------- Shadows ---------- */',
    renderScale('shadow-', s.scales.shadows),
    '',
    '    /* ---------- Motion ---------- */',
    renderScale('duration-', s.scales.durations),
    '',
    renderScale('ease-', s.scales.easings),
  ]
}

const themeLayerFile = (): string => {
  const s = SOURCE
  const colorSafelist = renderSafelist(s.safelist.colorUtilities)
  const fontSafelist = renderSafelist(s.safelist.fontUtilities)

  const nonColor = ['@theme {', ...nonColorThemeLines(), '  }'].join('\n')

  const floorNonColor = [
    '@theme {',
    renderFamilies(s.neutralFloor.scales.fontFamilies),
    '',
    renderTypeLadder(s.neutralFloor.scales.fontSizes, s.neutralFloor.scales.fontSizeLeadings),
    '',
    renderScale('font-weight-', s.neutralFloor.scales.fontWeights),
    '',
    renderScale('line-height-', s.neutralFloor.scales.lineHeights),
    '',
    renderScale('radius-', s.neutralFloor.scales.radii),
    '',
    renderScale('shadow-', s.neutralFloor.scales.shadows),
    '  }',
  ].join('\n')

  const stepBlocks = s.density.steps.map(renderBlock).join('\n\n  ')

  return `${banner('The default CSS token layer — every block Sovrium emits for an app that declares no design.')}

const CANONICAL_COLOR_UTILITIES = ${tsString(colorSafelist)}

const CANONICAL_FONT_UTILITIES = ${tsString(fontSafelist)}

export const V1_THEME_COLOR_REGISTRATIONS = \`${renderBlock(s.colorRegistrations)}\`

const V1_THEME_NONCOLOR_REGISTRATIONS = \`${nonColor}\`

export const V1_ROOT_LIGHT = \`${renderBlock(s.v1.light)}\`

export const V1_ROOT_DARK = \`${renderBlock(s.v1.dark)}\`

export const V1_ROOT_DENSITY = \`${renderBlock(s.density.root)}\`

const V1_DENSITY_STEP_BLOCKS = \`${stepBlocks}\`

export const V1_DENSITY_LAYER = \`\${V1_ROOT_DENSITY}

  \${V1_DENSITY_STEP_BLOCKS}\`

export const V1_TOKEN_LAYER = \`@source inline("\${CANONICAL_COLOR_UTILITIES} \${CANONICAL_FONT_UTILITIES}");

  \${V1_THEME_COLOR_REGISTRATIONS}

  \${V1_THEME_NONCOLOR_REGISTRATIONS}

  \${V1_ROOT_LIGHT}

  \${V1_ROOT_DARK}

  \${V1_DENSITY_LAYER}\`

export const V1_THEME_REGISTRATIONS = \`@source inline("\${CANONICAL_COLOR_UTILITIES} \${CANONICAL_FONT_UTILITIES}");

  \${V1_THEME_COLOR_REGISTRATIONS}

  \${V1_THEME_NONCOLOR_REGISTRATIONS}\`

export const ROLE_TOKEN_BRIDGE = \`${renderBlock(s.roleBridge)}\`

export const NEUTRAL_FLOOR_ROOT_LIGHT = \`${renderBlock(s.neutralFloor.light)}\`

export const NEUTRAL_FLOOR_ROOT_DARK = \`${renderBlock(s.neutralFloor.dark)}\`

const NEUTRAL_FLOOR_NONCOLOR = \`${floorNonColor}\`

export const NEUTRAL_FLOOR_LAYER = \`@source inline("\${CANONICAL_COLOR_UTILITIES} \${CANONICAL_FONT_UTILITIES}");

  \${V1_THEME_COLOR_REGISTRATIONS}

  \${NEUTRAL_FLOOR_NONCOLOR}

  \${NEUTRAL_FLOOR_ROOT_LIGHT}

  \${NEUTRAL_FLOOR_ROOT_DARK}

  \${V1_DENSITY_LAYER}\`
`
}

/* ────────────────────────────── file: tokens ────────────────────────────── */

const tokensFile = (): string => {
  const values = tokenCatalogueValues()
  const body = SOURCE.tokenCatalogue
    .map((item: CatalogueItem) => {
      if (item.kind === 'blank') return ''
      if (item.kind === 'comment') return item.text
      const value = values.get(item.key)
      if (value === undefined) throw new Error(`no value resolved for token \`${item.key}\``)
      const trailing = item.trailing === undefined ? '' : ` ${item.trailing}`
      return `${item.key}: ${tsString(value)},${trailing}`
    })
    .join('\n')

  return `${banner('The island fallback catalogue — the LITERAL every prestyled island inlines beside its `--sv-*` override hook.')}

export const TOKENS = {
${body}
} as const

/** @public Design-token key vocabulary. */
export type TokenKey = keyof typeof TOKENS
`
}

/* ───────────────────────────── file: inherited ──────────────────────────── */

const record = (entries: readonly (readonly [string, string])[]): string =>
  entries.map(([key, value]) => `  ${tsString(key)}: ${tsString(value)},`).join('\n')

const inheritedFile = (): string => {
  const s = SOURCE
  const light = lightDecls()

  const colorEntries = s.inherited.colorRoleNames.map((role) => {
    const sv = s.legacyAliases[role] ?? role
    const entry = roleDecl(sv, light)
    if (entry === undefined)
      throw new Error(`inherited role \`${role}\` maps to unknown --sv-${sv} (and no shadcn twin)`)
    return [role, entry.islandFallback ?? resolveIn(entry.raw, light)] as const
  })

  const shadowEntries = Object.entries(s.scales.shadows).filter(([key]) => key !== 'none')
  const fontStacks = Object.entries(s.inherited.fontStacks)
    .map(
      ([key, stack]) => `  ${key}: [\n${stack.map((f) => `    ${tsString(f)},`).join('\n')}\n  ],`
    )
    .join('\n')

  return `${banner("The console's inherited-token projection — what an app SHIPS when it declares nothing.")}

export const INHERITED_COLOR_TOKENS: Readonly<Record<string, string>> = {
${record(colorEntries)}
}

export const INHERITED_RADIUS_TOKENS: Readonly<Record<string, string>> = {
${record(Object.entries(s.scales.radii).map(([k, v]) => [k, literalScale(v)] as const))}
}

export const INHERITED_DURATION_TOKENS: Readonly<Record<string, string>> = {
${record(Object.entries(s.scales.durations))}
}

export const INHERITED_SHADOW_TOKENS: Readonly<Record<string, string>> = {
${record(shadowEntries)}
}

export const INHERITED_EASING_TOKENS: Readonly<Record<string, string>> = {
${record(Object.entries(s.scales.easings))}
}

export const INHERITED_FONT_TOKENS: Readonly<Record<string, readonly string[]>> = {
${fontStacks}
}

export const PLATFORM_TYPE_LADDER: readonly (readonly [string, number, number])[] = [
${s.inherited.platformTypeLadder.map(([u, size, leading]) => `  [${tsString(u)}, ${size}, ${leading}],`).join('\n')}
]

export const INHERITED_SPACING_TOKENS: Readonly<Record<string, string>> = {}

export const INHERITED_BREAKPOINT_TOKENS: Readonly<Record<string, string>> = {
${record(Object.entries(s.inherited.breakpoints))}
}

`
}

/* ───────────────────────────── file: design ─────────────────────────────── */

const designFile = (): string => {
  const s = SOURCE
  const light = lightDecls()
  const dark = darkDecls()
  const flat = [...lightSvValues().entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, entry]) => [name, resolveIn(entry.raw, light)] as const)
  const shadcnIn = (decls: typeof light) =>
    s.shadcnNames
      .filter((name) => decls.has(`--${name}`))
      .map((name) => [name, resolveIn({ alias: name }, decls)] as const)
  const chart = shadcnIn(light).filter(([name]) => /^chart-\d+$/.test(name))

  return `${banner('Flat, resolved views over the default design — the shapes other modules and gates read.')}

/**
 * Every \`--sv-*\` token and the LITERAL it computes to in light mode, with every
 * \`var()\` indirection resolved. This is the shape a gate can compare against,
 * which the CSS text never was.
 */
export const DEFAULT_SV_LIGHT_VALUES: Readonly<Record<string, string>> = {
${record(flat)}
}

/**
 * Every shadcn/ui variable the snapshot declares and its LIGHT literal, chart
 * hues as \`#rrggbb\`. The value layer the engine speaks (ADR-045 D12).
 */
export const DEFAULT_SHADCN_LIGHT_VALUES: Readonly<Record<string, string>> = {
${record(shadcnIn(light))}
}

/** The same variables in the DARK scheme. */
export const DEFAULT_SHADCN_DARK_VALUES: Readonly<Record<string, string>> = {
${record(shadcnIn(dark))}
}

/**
 * The chart series palette, slot by slot — the snapshot's \`--chart-1\` …
 * \`--chart-5\` as six-digit hex, the spelling \`deriveOptionChipColors\` parses
 * and \`Chart Palette Drift\` compares.
 */
export const DEFAULT_CHART_COLORS: Readonly<Record<string, string>> = {
${record(chart)}
}

/**
 * \`design.colors\` key → the shadcn/ui variable it repaints. Each shadcn
 * colour name maps to itself; a Sovrium author key with a shadcn twin maps to
 * the twin (\`background-raised\` → \`card\`).
 */
export const DESIGN_COLOR_VARS: Readonly<Record<string, string>> = {
${record(Object.entries(s.designColorVars))}
}

/**
 * The tokens whose ISLAND fallback literal deliberately differs from what the
 * layer's own \`var()\` chain resolves to — each one an explicit
 * \`islandFallback\` in the design source.
 *
 * This is the frozen set, on the \`eslint-suppressions.json\` precedent: it is
 * what lets \`Design Token Drift\` tolerate the nineteen measured divergences
 * while failing on the twentieth. Without it a value mismatch and a declared
 * exception are indistinguishable, and the gate reports both and passes both.
 */
export const DEFAULT_ISLAND_FALLBACKS: Readonly<Record<string, string>> = {
${record(
  [...lightSvValues().entries()]
    .filter(([, v]) => v.islandFallback !== undefined)
    .flatMap(([k, v]) => (v.islandFallback === undefined ? [] : [[k, v.islandFallback] as const]))
    .sort(([a], [b]) => (a < b ? -1 : 1))
)}
}

/**
 * Every non-colour scale token and its literal, under the \`--<name>\` spelling
 * the \`@theme\` block registers. The companion to
 * {@link DEFAULT_SV_LIGHT_VALUES}: together they cover every value the island
 * catalogue mirrors, which is what lets \`Design Token Drift\` compare the WHOLE
 * catalogue instead of just its colour half.
 */
export const DEFAULT_SCALE_VALUES: Readonly<Record<string, string>> = {
${record([...scaleValues().entries()].sort(([a], [b]) => (a < b ? -1 : 1)))}
}

/**
 * The author-key -> Sovrium EXTENSION-token map: a \`design.colors\` key with
 * no shadcn twin and the \`--sv-*\` role it repaints (\`primary-hover\`,
 * \`success\`, \`destructive-foreground\` …). It is no longer an alias bridge:
 * a key with a shadcn twin repaints the shadcn variable through
 * {@link DESIGN_COLOR_VARS}, and the \`--sv-*\` alias layer left in P10
 * (plan §6.5). Keep it a plain inline object literal, which is what the gates
 * that read it parse.
 */
export const COLOR_TO_SV_TOKEN: Readonly<Record<string, string>> = {
${record(Object.entries(s.legacyAliases).filter(([, role]) => RETIRED_SV_ROLE_TWINS[role] === undefined))}
}

/** The colour roles the console publishes, in order. */
export const DEFAULT_COLOR_ROLE_NAMES: readonly string[] = [
${s.inherited.colorRoleNames.map((n) => `  ${tsString(n)},`).join('\n')}
]
`
}

/* ─────────────────────────── file: desktop tokens ───────────────────────── */

/** The properties the dark block redeclares: the overrides, not a second source. */
const darkOverrides = (): readonly string[] =>
  [...new Set(declsOf(SOURCE.v1.dark).map((decl) => decl.property))].filter((property) =>
    property.startsWith('--')
  )

/** Sort entries by name. */
const byName = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number =>
  a < b ? -1 : 1

/** A custom property, as opposed to a plain declaration like `color-scheme`. */
const isVariable = (property: string): boolean => property.startsWith('--')

/**
 * The desktop shell's custom properties: the shadcn variables and the
 * extension `--sv-*` roles resolved to literals, in both modes, plus the
 * mode-independent scales.
 *
 * Three decisions worth stating, because each is the kind that gets "tidied"
 * later:
 *
 * 1. **The spellings are the ENGINE's**, not a desktop namespace: shadcn's
 *    variable names (`--background`, `--primary` …), the extension `--sv-*`
 *    roles, and the `--text-*` / `--spacing-*` / `--font-*` / `--radius-*`
 *    scale names Tailwind registers. The shell and the app it frames address
 *    the same variable by the same name, which is the whole point of shipping
 *    this file.
 * 2. **Values are RESOLVED to literals**, not emitted as `var()` chains. The
 *    engine's chains exist so an operator's `app.design` can override a rung at
 *    runtime; the shell has no such surface — its settings page is machine
 *    settings, never app config — so a chain here would only be an indirection
 *    with nothing at the other end.
 * 3. **`prefers-color-scheme`, not a class.** The engine keys dark mode off
 *    `html:is(.dark, [data-theme='dark'])` because an app's operator chooses.
 *    The shell follows the OS, because the window is chrome and chrome that
 *    disagrees with the desktop around it looks broken.
 */
const desktopTokensFile = (): string => {
  const light = lightDecls()
  const dark = darkDecls()
  const scales = scaleValues()

  // Resolution happens OUTSIDE the template literals below. A non-null
  // assertion inside one reads as an exclamation mark in emitted text to the
  // terminal-language scan, which cannot tell a type-level `!` from a shouted
  // sentence — and the fix it wants is the one that is better code anyway.
  const lightLines = [...light.entries()]
    .filter(([property]) => isVariable(property))
    .sort(byName)
    .map(([property, entry]) => `  ${property}: ${literalScale(resolveIn(entry.raw, light))};`)
    .join('\n')

  const scaleLines = [...scales.entries()]
    .sort(byName)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join('\n')

  const darkLines = darkOverrides()
    .map((property) => [property, dark.get(property)] as const)
    .flatMap(([property, entry]) => (entry === undefined ? [] : [[property, entry] as const]))
    .sort(byName)
    .map(([property, entry]) => `    ${property}: ${resolveIn(entry.raw, dark)};`)
    .join('\n')

  return `/*
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 *
 * The desktop shell's design tokens — light and dark.
 *
 * AUTO-GENERATED from \`${SOURCE_PATH}\` — DO NOT EDIT.
 * Regenerate: \`bun run build:default-design\`
 *
 * Why this file exists at all: the shell is a separate program with its own
 * bundler. It compiles an allow-listed set of the engine's recipes from source
 * (ADR-092 A2), but not the engine's stylesheet, so the values those recipes
 * name arrive here. Without a generated copy the window around an app would be
 * a different colour from the app inside it, and the drift would be invisible
 * until someone looked at both at once.
 */

:root {
  color-scheme: light;

${lightLines}

${scaleLines}
}

/*
 * The OS decides, not the app. The engine keys dark mode off a class because an
 * operator's config chooses it per app; the shell is chrome, and chrome that
 * disagrees with the desktop around it reads as a bug.
 */
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;

${darkLines}
  }
}
`
}

/* ─────────────────────────── file: desktop theme ────────────────────────── */

/** The shell's `@theme inline` map: the engine's registrations, rendered by `default-design-desktop.ts`. */
const desktopThemeFile = (): string =>
  desktopThemeCss({
    sourcePath: SOURCE_PATH,
    colourLines: renderBlock(SOURCE.colorRegistrations).split('\n').slice(1, -1),
    scaleLines: nonColorThemeLines(),
  })

/* ──────────────────────────────── driver ────────────────────────────────── */

// Formatted with the repository formatter (bun fmt, [internal ref]). `ignore: 'none'`
// because `*.generated.ts` is in .prettierignore, yet these files have always
// been written formatted: the extension picks the language (the desktop tokens
// are CSS).
const write = async (relative: string, contents: string): Promise<void> => {
  const target = join(REPO_ROOT, relative)
  writeFileSync(target, formatText(contents, target, { ignore: 'none' }))
}

export const generateDefaultDesign = async (): Promise<readonly string[]> => {
  await write(OUTPUT_PATHS.design, designFile())
  await write(OUTPUT_PATHS.themeLayer, themeLayerFile())
  await write(OUTPUT_PATHS.tokens, tokensFile())
  await write(OUTPUT_PATHS.inherited, inheritedFile())
  await write(OUTPUT_PATHS.desktopTokens, desktopTokensFile())
  await write(OUTPUT_PATHS.desktopTheme, desktopThemeFile())
  return Object.values(OUTPUT_PATHS)
}

if (import.meta.main) {
  const written = await generateDefaultDesign()
  console.log(`Default design generated from ${SOURCE_PATH}:`)
  for (const file of written) console.log(`  ${file}`)
}
