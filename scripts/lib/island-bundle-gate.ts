/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The BUNDLE-GATE side of `scripts/drift/check-island-drift.ts`.
 *
 * `ISLAND_COMPONENT_TYPES` (src/presentation/render/registry/island-component-types.ts) is
 * read by `render-page` to decide whether to BUILD the island bundle, and by
 * `DynamicPage` to decide whether to inject
 * `<script src="/assets/islands/${entry}">`. A member of that set with no island
 * behind it makes every page carrying the type download a hydration script that
 * mounts nothing.
 *
 * This module owns the extraction, the vocabulary translation and the one-way
 * comparison; the check itself owns the report and the wiring. The split is not
 * cosmetic — `check-island-drift.ts` sits against the 760-line `scripts/**` cap,
 * and the gate is a self-contained third concern rather than more of the
 * marker/registry argument the check is built around.
 *
 * WHY IT PARSES INSTEAD OF IMPORTING
 * ----------------------------------
 * Importing this particular module would not throw — it is a bare `new Set([…])`
 * with no imports of its own, unlike `island-registry.ts`, whose import reaches
 * `document`. Parsing anyway keeps ONE rule in the family rather than two, and
 * keeps the check free of any `src/` module graph, which matters because
 * `check-drift.ts:255` runs every pure-read check concurrently in one Bun
 * process.
 *
 * EVERY FAILURE MODE IS A THROW, AND THE DIRECTION IS WHY
 * ------------------------------------------------------
 * The finding direction here is "gate type with no island". An extractor that
 * reads FEWER members therefore produces FEWER findings and reports GREEN — the
 * silent-coverage-loss shape. So a spread, a non-literal member, a duplicate, a
 * changed construction or a member count under the floor all throw;
 * `runOne` in `check-drift.ts` turns a throw into a loud failed result.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ts from 'typescript'

/** Repository root — this file lives at `scripts/lib/`. */
const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The gate source — parsed, never imported (see the header). */
export const COMPONENT_TYPES_FILE = join(
  REPO_ROOT,
  'src/presentation/render/registry/island-component-types.ts'
)

/** The exported binding this module reads out of {@link COMPONENT_TYPES_FILE}. */
export const COMPONENT_TYPES_NAME = 'ISLAND_COMPONENT_TYPES'

/**
 * Floor below which extraction is treated as broken rather than as a finding.
 *
 * Deliberately the slackest floor in this check family. The gate set is a
 * population that can SHRINK on purpose — a component-type merge removes gate
 * entries by design — so a floor set close to the measurement would fail on
 * success. It guards a broken `new Set([...])` walk, nothing else.
 * `check-island-drift.ts --list` prints the members.
 */
export const MIN_EXPECTED_COMPONENT_TYPES = 20

/**
 * Gate members whose island is registered under a DIFFERENT spelling, mapped to
 * the `ISLANDS` key they gate.
 *
 * The two sets speak two vocabularies: the gate holds SCHEMA COMPONENT TYPE
 * literals, and `ISLANDS` holds kebab-case registry KEYS. They coincide for
 * every member today, which is why this table is EMPTY.
 *
 * WHY A TABLE AND NOT A camelCase -> kebab NORMALISER. A normaliser is a
 * WIDENING: it would make `dataTable` — a typo no schema literal spells —
 * resolve cleanly onto the real `table` island and pass, which is precisely
 * the false green this assertion exists to remove. The set of legitimate
 * spelling splits is small, closed, and each member is a decision someone took;
 * a table makes each one visible and, like the two allow-lists in
 * `check-island-drift.ts`, STALENESS-CHECKED.
 *
 * Every entry MUST name why the two spellings differ. An entry whose type has
 * left the gate, or whose type is now itself an `ISLANDS` key, is reported as
 * stale. An entry whose mapped key is absent from `ISLANDS` is NOT stale — it is
 * the ordinary finding, because the gate is then promising a hydration script
 * for something nothing can mount.
 *
 * EMPTY IS A HEALTHY END STATE, NOT A DISABLED ONE. It once held exactly two
 * entries, both camelCase schema literals: `commentCount` (registry
 * `comment-count`) and `pageSearch` (registry `page-search`). The catalogue
 * reshape retired both type names — `commentCount` into `comments` with
 * `display: count`, `pageSearch` into `search-input` with `scope: page` — and
 * each merge removed its own entry in the commit that made it stale, which is
 * what the staleness check is for.
 *
 * The `search-input` case is worth keeping in mind before adding an entry back:
 * the registry KEY was renamed to follow the type rather than translated. The
 * island FILE is still `search/page-search-island.tsx`, because file names are
 * load-bearing for the payload ceilings and never move; only the key followed.
 * Renaming the key is the better fix whenever it is available, because it
 * removes the split instead of describing it.
 */
export const TYPE_TO_ISLAND_KEY: ReadonlyMap<string, GateSplit> = new Map(
  [
    'organization-api-keys',
    'organization-people',
    'organization-settings',
    'organization-switcher',
  ].map((type) => [
    type,
    {
      islandKey: 'organization',
      reason:
        'the blocks of a customer organisation share one registry key, whose loader picks the ' +
        'block: the registry is downloaded by every page with an island, and a key per block ' +
        'would cost them all',
    },
  ])
)

/** One entry of {@link TYPE_TO_ISLAND_KEY}: where it points, and why it exists. */
export interface GateSplit {
  readonly islandKey: string
  readonly reason: string
}

/** A gate member that resolves to no `ISLANDS` key. */
export interface GateFinding {
  readonly name: string
  /** The key it resolved to — equal to `name` unless a split translated it. */
  readonly islandKey: string
}

/** A {@link TYPE_TO_ISLAND_KEY} entry that no longer describes a real split. */
export interface GateStaleEntry {
  readonly name: string
  readonly reason: string
}

/** Strip parens / `as` / `satisfies` / `!` down to the underlying expression. */
const unwrap = (node: ts.Expression | undefined): ts.Expression | undefined => {
  let current = node
  while (
    current !== undefined &&
    (ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current))
  ) {
    current = current.expression
  }
  return current
}

/**
 * Every member of the `ISLAND_COMPONENT_TYPES` set literal, sorted.
 *
 * THROWS on a spread, a non-literal member, a duplicate, a missing declaration,
 * a shape that is not `new Set([...])`, or a count under the floor — see the
 * header for why every one of these must be loud rather than lossy. Pure.
 */
export const extractComponentTypes = (source: string): readonly string[] => {
  const sourceFile = ts.createSourceFile(
    'island-component-types.ts',
    source,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TS
  )

  const types: string[] = []
  const seen = new Set<string>()
  let located = false

  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === COMPONENT_TYPES_NAME
    ) {
      const initializer = unwrap(node.initializer)
      if (
        initializer === undefined ||
        !ts.isNewExpression(initializer) ||
        !ts.isIdentifier(initializer.expression) ||
        initializer.expression.text !== 'Set'
      ) {
        throw new Error(
          `${COMPONENT_TYPES_NAME} is no longer initialized as \`new Set([...])\`. This check ` +
            `parses the literal (see scripts/lib/island-bundle-gate.ts), which is only sound ` +
            `while the member list is COMPLETE and syntactic. Update extractComponentTypes, or ` +
            `switch this side of the check to a runtime source.`
        )
      }
      const elements = unwrap((initializer.arguments ?? [])[0])
      if (elements === undefined || !ts.isArrayLiteralExpression(elements)) {
        throw new Error(
          `${COMPONENT_TYPES_NAME} is constructed from something other than an inline array ` +
            `literal, so its members are not statically visible. Update extractComponentTypes in ` +
            `scripts/lib/island-bundle-gate.ts.`
        )
      }
      located = true
      for (const element of elements.elements) {
        if (ts.isSpreadElement(element)) {
          throw new Error(
            `${COMPONENT_TYPES_NAME} contains an array SPREAD. The member set is no longer ` +
              `statically complete, which is the precondition this check parses under — and a ` +
              `partial read would go GREEN by reporting fewer gate types. Inline the spread, or ` +
              `switch this side to a runtime source.`
          )
        }
        const value = unwrap(element)
        if (
          value === undefined ||
          !(ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
        ) {
          throw new Error(
            `${COMPONENT_TYPES_NAME} contains a member of kind ` +
              `${value === undefined ? 'unknown' : ts.SyntaxKind[value.kind]} that ` +
              `extractComponentTypes cannot read. Update scripts/lib/island-bundle-gate.ts ` +
              `rather than letting the gate set shrink silently.`
          )
        }
        if (seen.has(value.text)) {
          throw new Error(
            `${COMPONENT_TYPES_NAME} lists '${value.text}' twice (a Set silently dedupes it, so ` +
              `nothing else would ever say so).`
          )
        }
        seen.add(value.text)
        types.push(value.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  if (!located) {
    throw new Error(
      `could not locate \`${COMPONENT_TYPES_NAME}\` as a \`new Set([...])\` in ` +
        `src/presentation/render/registry/island-component-types.ts. The gate moved or changed shape; ` +
        `update extractComponentTypes in scripts/lib/island-bundle-gate.ts. NOTHING on this side ` +
        `is checked until it is fixed.`
    )
  }
  if (types.length < MIN_EXPECTED_COMPONENT_TYPES) {
    throw new Error(
      `extracted only ${types.length} member(s) from ${COMPONENT_TYPES_NAME} (expected at least ` +
        `${MIN_EXPECTED_COMPONENT_TYPES}). That is an extraction failure, not a gate that shrank ` +
        `— and it would go green, because fewer gate types mean fewer findings. Update ` +
        `extractComponentTypes in scripts/lib/island-bundle-gate.ts.`
    )
  }

  return [...types].sort()
}

/** The gate side: the component types that trigger the island hydration script. */
export const loadComponentTypes = async (): Promise<readonly string[]> =>
  extractComponentTypes(await readFile(COMPONENT_TYPES_FILE, 'utf8'))

/**
 * Gate members that resolve to no `ISLANDS` key.
 *
 * ONE direction only, and the asymmetry is the point. The gate is documented as
 * "a SMALLER subset of ISLANDS", so an `ISLANDS` key with no gate entry is the
 * normal case for every nested, enhancement and chrome island — not a finding,
 * and not decidable from these two sets. A GATE entry with no island is the
 * decidable half. Pure.
 */
export const findGateFindings = (
  componentTypes: readonly string[],
  islandKeys: ReadonlySet<string>,
  typeToIslandKey: ReadonlyMap<string, GateSplit>
): readonly GateFinding[] =>
  [...componentTypes]
    .sort()
    .map((name) => ({ name, islandKey: typeToIslandKey.get(name)?.islandKey ?? name }))
    .filter(({ islandKey }) => !islandKeys.has(islandKey))

/**
 * {@link TYPE_TO_ISLAND_KEY} entries that no longer describe a real split.
 *
 * Same contract as the two allow-lists in `check-island-drift.ts`: a stale
 * exemption is the same defect one level up — a maintained line nothing
 * consults — so it is reported rather than tolerated. Pure.
 */
export const findStaleGateEntries = (
  componentTypes: ReadonlySet<string>,
  islandKeys: ReadonlySet<string>,
  typeToIslandKey: ReadonlyMap<string, GateSplit>
): readonly GateStaleEntry[] => {
  const stale: GateStaleEntry[] = []
  for (const [name, { islandKey }] of typeToIslandKey) {
    if (!componentTypes.has(name)) {
      stale.push({
        name,
        reason:
          `is no longer a member of ${COMPONENT_TYPES_NAME}, so nothing gates on it and the ` +
          'spelling split it describes no longer exists. Delete the entry.',
      })
    } else if (islandKeys.has(name)) {
      stale.push({
        name,
        reason:
          `is now itself an ISLANDS key, so the two spellings coincide and the translation to ` +
          `'${islandKey}' is dead. Delete the entry.`,
      })
    }
  }
  return stale
}
