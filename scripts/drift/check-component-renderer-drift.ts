#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Component Renderer Drift Checker
 *
 * Detects the two halves of ONE defect: a page-component type and its renderer
 * that do not agree on whether the other exists.
 *
 *   schema -> renderer   a `type:` AppSchema accepts, that `COMPONENT_REGISTRY`
 *                        has no entry for. Config validates, the page boots, and
 *                        `dispatchComponentType` silently falls through to a bare
 *                        `<div>`. Nothing is red; the component simply is not the
 *                        thing the author asked for.
 *   renderer -> schema   a renderer registered under a key no schema literal can
 *                        ever produce. A maintained, reviewed, sometimes tested
 *                        function that nothing can call.
 *
 * They are the same bug read from opposite ends, which is why one check owns both
 * directions.
 *
 * Runs inside the `scripts/quality/check-drift.ts` orchestrator, and standalone via
 * `bun run scripts/drift/check-component-renderer-drift.ts`.
 *
 * WHY THIS IMPORTS BOTH SIDES INSTEAD OF PARSING THEM
 * ---------------------------------------------------
 * `scripts/drift/check-permission-evaluator-drift.ts` parses its source text; this one
 * does not, and the difference is load-bearing.
 *
 * `COMPONENT_REGISTRY` is assembled from EIGHT object spreads plus ~14 inline
 * keys, and one of those spreads (`islandComponents`) re-spreads four more
 * modules. A static extractor would have to *model* that aggregation — and the
 * first time the model and the runtime disagreed, this check would go quietly
 * green while the registry was wrong. That is precisely the defect one level up.
 * `Object.keys()` on the imported registry observes the object
 * `dispatchComponentType` actually indexes, so there is no model to drift.
 *
 * The schema side is imported for the same reason and one more: `ComponentSchema`
 * is built by `buildComponentUnion`, which injects `children` into container
 * types at construction time. Only the built union knows what shipped.
 *
 * Cost of importing both: ~0.19s. Parsing would be faster and wrong.
 *
 * FOUR THINGS THE WALK MUST GET RIGHT
 * -----------------------------------
 * 1. **Unwrap `Refinement` / `Transformation` before reading `propertySignatures`.**
 *    A naive branch walk returns one fewer branch than exists: the `code` branch
 *    is a `Transformation`, not a `TypeLiteral`, so its `type` discriminant is
 *    invisible without unwrapping — and an invisible component type is one this
 *    check can never flag.
 * 2. **Check the `ComponentTypeSchema` mirror FIRST, and stop on drift.**
 *    `ComponentTypeSchema` is a HAND-WRITTEN restatement of the `allComponents`
 *    list that `ComponentSchema` is built from. If the two disagree, every
 *    downstream number is untrustworthy, so the mirror gap is reported alone
 *    rather than buried under renderer findings derived from a half-known schema.
 * 3. **Floors (`MIN_EXPECTED_*`).** If extraction silently breaks, the diff is
 *    ~90 component types "missing their renderer" — a tooling bug that reads as
 *    a product catastrophe and would be acted on as one. Fail loudly instead.
 * 4. **Stale allow-list entries are themselves drift.** An exemption that no
 *    longer describes anything real is the same defect one level up: a
 *    maintained line nothing consults. All four shapes are detected.
 *
 * WHAT IT DELIBERATELY DOES **NOT** CHECK (echoed by `log()` on every run, so a
 * green result is never mistaken for "the render path is verified"):
 *   1. **The island half is NOT covered.** A registered renderer that emits
 *      `data-island="x"` for an `x` absent from `ISLANDS`
 *      (`src/presentation/islands/island-registry.ts`) still mounts nothing. The
 *      SSR skeleton renders, the page looks plausible, and the interactive
 *      component never appears. That is the same class of defect one layer down,
 *      and this check does not see it.
 *   2. **Presence only, never behaviour.** A renderer registered under the right
 *      key that ignores every prop its schema branch declares passes here.
 *   3. **Only page components.** Table field types, automation triggers and
 *      actions are separate vocabularies with their own dispatches, uncovered.
 *   4. **Render-time reachability is not proven.** A type with a renderer may
 *      still be unreachable because no parent ever composes it.
 *
 * Usage:
 *   bun run scripts/drift/check-component-renderer-drift.ts [--quiet] [--list]
 *
 * Options:
 *   --quiet  suppress the success line (drift still prints)
 *   --list   print the schema types and registry keys, sorted, and exit
 *
 * Exit codes: 0 both directions agree, 1 drift, 2 unexpected error.
 */

import { SchemaAST } from 'effect'
import { ComponentSchema, ComponentTypeSchema } from '@/domain/models/app/pages/components'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { COMPONENT_REGISTRY } from '@/presentation/render/registry/component-registry'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

/** The property name that discriminates the component union. */
const DISCRIMINANT = 'type'

/**
 * Floors below which extraction is treated as broken rather than as a finding.
 *
 * Set well under the real counts so ordinary growth and ordinary pruning never
 * trip them, but a structural break — an Effect AST shape change, a registry
 * refactor that stops exporting a plain object — always does. Without them, such
 * a break emits a report claiming that every component type lost its renderer.
 *
 * The run prints both real counts on its own scope line.
 *
 * THESE ARE ANTI-TOOLING-BUG FLOORS, NOT BUDGETS. Neither says the catalogue
 * ought to be that large; each says "a count this low means the extractor
 * stopped extracting". So a floor is lowered in the SAME change-set that
 * legitimately shrinks its population, and raised never — raising one to track
 * growth would turn a break-detector into a size ratchet nobody agreed to.
 *
 * `MIN_EXPECTED_RENDERERS` is 70: far enough under the real count that retiring
 * a few types never trips it, and far above any plausible extractor failure,
 * which empties the set outright.
 *
 * `MIN_EXPECTED_SCHEMA_TYPES` is 80 deliberately. The two populations move
 * together — a retired type loses its literal and its renderer in the same
 * commit — so keeping one floor high preserves a second, independent witness: if
 * the schema side alone dives under 80, that is an AST walk that broke, not a
 * catalogue that shrank.
 */
const MIN_EXPECTED_SCHEMA_TYPES = 80
const MIN_EXPECTED_RENDERERS = 70

/**
 * Component types that ARE schema-authored but deliberately have NO entry in
 * `COMPONENT_REGISTRY`, because a PARENT renderer consumes them structurally
 * instead of dispatching them.
 *
 * The justification is data, not a comment, because the check verifies it: an
 * entry naming something that is no longer a schema type, or that has since
 * gained its own renderer, is reported as stale. Every entry must name the file
 * that consumes it.
 *
 * IT IS EMPTY. A tab panel, for one, is data on its parent (`tabs.panels[]`,
 * with the panel bodies in the parent's `children`, index-aligned), not a
 * component type.
 *
 * An empty map is a healthy end state, not a disabled one: `RENDER_TIME_ONLY`
 * below stays populated, and both allow-lists in `check-island-drift.ts` are
 * empty by design. A type earns an entry here only by being consumed
 * structurally by a parent, and such a shape is better as DATA on the parent
 * than as a component type nobody can draw.
 */
export const RENDERED_BY_PARENT: ReadonlyMap<string, string> = new Map()

/**
 * Component types that HAVE a renderer but are never schema-authored, because
 * the renderer synthesizes them at render time and injects them into the tree.
 *
 * Same contract as `RENDERED_BY_PARENT`: each entry must name its synthesizer,
 * and an entry whose renderer is gone — or whose name has since become a real
 * schema type — is reported as stale.
 *
 * `command-palette` is not listed: it is appended to every page by
 * `render-page`, and it is also a schema type an author may place. Being
 * synthesized is not what earns a place here; being UNAUTHORABLE is.
 */
export const RENDER_TIME_ONLY: ReadonlyMap<string, string> = new Map([
  [
    'favorites-button',
    'synthesized by `buildFavoritesButton` in src/presentation/render/resolve/data-source-resolver.ts:331 ' +
      'and injected into single-record-bound containers, so every detail page gets a star ' +
      'toggle bound to the host record. Also listed in SYNTHESIZED_COMPONENT_TYPES ' +
      '(src/presentation/render/registry/synthesized-component-types.ts:24).',
  ],
  [
    'li',
    'synthesized by `expandDataSourceChildren` in src/presentation/render/resolve/data-source-resolver.ts:305, ' +
      'which wraps each record of a data-bound list in an `li` before substituting record vars. ' +
      'Authors write the list, never its rows.',
  ],
])

/** The scope limits echoed on every run (see the header block). */
const SCOPE_NOTES: readonly string[] = [
  'the island half — a renderer emitting a `data-island` name absent from ISLANDS still mounts nothing',
  'renderer behaviour (presence of a registry entry only, never what it renders)',
  'only page components (field types, automation triggers/actions are separate vocabularies)',
  'render-time reachability (a type with a renderer may still be composed by nobody)',
]

// =============================================================================
// Types
// =============================================================================

/** One side of the schema <-> renderer disagreement. */
export interface RendererFinding {
  readonly direction: 'schema-without-renderer' | 'renderer-without-schema'
  readonly name: string
}

/** An allow-list entry that no longer describes anything real. */
export interface StaleAllowListEntry {
  readonly list: 'RENDERED_BY_PARENT' | 'RENDER_TIME_ONLY'
  readonly name: string
  readonly reason: string
}

/** What the union walk recovered, plus the diagnostics the floors need. */
export interface BranchExtraction {
  readonly types: readonly string[]
  readonly branchCount: number
  /** Branches whose `type` discriminant yielded no string literal. */
  readonly branchesWithoutDiscriminant: number
}

// =============================================================================
// Pure helpers (unit-tested)
// =============================================================================

/**
 * Flatten a possibly-nested union into its leaf members, unwrapping refinements
 * and transformations on the way down.
 *
 * The unwrapping is the load-bearing part, not the recursion: the `code` branch
 * of `ComponentSchema` is a `Transformation` wrapping its `TypeLiteral`, so
 * without `unwrap` the walk finds 88 readable branches out of 89 and `code`
 * becomes a component type this check can never flag. Pure.
 */
export const flattenUnionMembers = (ast: SchemaAST.AST): readonly SchemaAST.AST[] => {
  // EFFECT 4 — a MODEL change, not a rename; see the note in
  // `check-docs-schema-vocabulary.ts`. The `code` branch is still the fixture
  // that proves this line works: without unwrapping, the walk finds 88 of 89
  // component branches and `code` silently stops being flaggable.
  const unwrap = (node: SchemaAST.AST): SchemaAST.AST => SchemaAST.toEncoded(node)

  const leaves: SchemaAST.AST[] = []
  const visit = (node: SchemaAST.AST): void => {
    const unwrapped = unwrap(node)
    if (SchemaAST.isUnion(unwrapped)) {
      for (const member of unwrapped.types) visit(member)
      return
    }
    leaves.push(unwrapped)
  }

  visit(ast)
  return leaves
}

/**
 * Every string literal a union of literals accepts. Used for the
 * `ComponentTypeSchema` mirror, which is a flat union of `Schema.Literal`s. Pure.
 */
export const extractLiteralUnion = (root: SchemaAST.AST): readonly string[] => {
  const values = new Set<string>()
  for (const member of flattenUnionMembers(root)) {
    if (SchemaAST.isLiteral(member) && typeof member.literal === 'string') {
      values.add(member.literal)
    }
  }
  return [...values].sort()
}

/**
 * Walk a discriminated union of component structs and return the `type` literal
 * each branch declares, plus the counts the caller needs to tell "the schema
 * shrank" from "the extractor broke". Pure.
 */
export const extractBranchComponentTypes = (root: SchemaAST.AST): BranchExtraction => {
  const types = new Set<string>()
  const branches = flattenUnionMembers(root)
  let branchesWithoutDiscriminant = 0

  for (const branch of branches) {
    if (!SchemaAST.isObjects(branch)) {
      branchesWithoutDiscriminant += 1
      continue
    }

    let found = false
    for (const property of branch.propertySignatures) {
      if (property.name !== DISCRIMINANT) continue
      for (const member of flattenUnionMembers(property.type)) {
        if (SchemaAST.isLiteral(member) && typeof member.literal === 'string') {
          types.add(member.literal)
          found = true
        }
      }
    }
    if (!found) branchesWithoutDiscriminant += 1
  }

  return {
    types: [...types].sort(),
    branchCount: branches.length,
    branchesWithoutDiscriminant,
  }
}

/**
 * Both directions of the schema <-> renderer disagreement, with allow-listed
 * names removed. Pure.
 */
export const findRendererFindings = (
  schemaTypes: ReadonlySet<string>,
  registryTypes: ReadonlySet<string>,
  renderedByParent: ReadonlyMap<string, string>,
  renderTimeOnly: ReadonlyMap<string, string>
): readonly RendererFinding[] => {
  const findings: RendererFinding[] = []

  for (const name of [...schemaTypes].sort()) {
    if (registryTypes.has(name)) continue
    if (renderedByParent.has(name)) continue
    findings.push({ direction: 'schema-without-renderer', name })
  }

  for (const name of [...registryTypes].sort()) {
    if (schemaTypes.has(name)) continue
    if (renderTimeOnly.has(name)) continue
    findings.push({ direction: 'renderer-without-schema', name })
  }

  return findings
}

/**
 * Detect allow-list entries that no longer describe a real asymmetry.
 *
 * A stale exemption is the same defect one level up — a maintained line that
 * nothing consults — so it is reported rather than tolerated. Four shapes:
 *
 *   - the name is absent from BOTH sides (never existed, or removed everywhere)
 *   - a `RENDERED_BY_PARENT` name is no longer a schema type
 *   - a `RENDERED_BY_PARENT` name now has its own renderer (genuinely rendered)
 *   - a `RENDER_TIME_ONLY` name is no longer registered (its renderer is gone)
 *
 * Plus the mirror of the last one: a `RENDER_TIME_ONLY` name that has since
 * become schema-authorable is no longer render-time-only. Pure.
 */
export const findStaleAllowListEntries = (
  schemaTypes: ReadonlySet<string>,
  registryTypes: ReadonlySet<string>,
  renderedByParent: ReadonlyMap<string, string>,
  renderTimeOnly: ReadonlyMap<string, string>
): readonly StaleAllowListEntry[] => {
  const stale: StaleAllowListEntry[] = []

  for (const name of renderedByParent.keys()) {
    const inSchema = schemaTypes.has(name)
    const inRegistry = registryTypes.has(name)

    if (!inSchema && !inRegistry) {
      stale.push({
        list: 'RENDERED_BY_PARENT',
        name,
        reason:
          'names nothing — absent from both the component schema and COMPONENT_REGISTRY ' +
          '(a typo, or a type removed from both sides). Delete the entry.',
      })
    } else if (!inSchema) {
      stale.push({
        list: 'RENDERED_BY_PARENT',
        name,
        reason:
          'is no longer a schema component type, so no config can produce it. ' +
          'It now belongs in RENDER_TIME_ONLY (if a synthesizer emits it) or nowhere.',
      })
    } else if (inRegistry) {
      stale.push({
        list: 'RENDERED_BY_PARENT',
        name,
        reason:
          'now has its own entry in COMPONENT_REGISTRY, so it is dispatched like any ' +
          'other type and needs no exemption. Delete the entry.',
      })
    }
  }

  for (const name of renderTimeOnly.keys()) {
    const inSchema = schemaTypes.has(name)
    const inRegistry = registryTypes.has(name)

    if (!inSchema && !inRegistry) {
      stale.push({
        list: 'RENDER_TIME_ONLY',
        name,
        reason:
          'names nothing — absent from both COMPONENT_REGISTRY and the component schema ' +
          '(a typo, or a renderer that has since been deleted). Delete the entry.',
      })
    } else if (!inRegistry) {
      stale.push({
        list: 'RENDER_TIME_ONLY',
        name,
        reason:
          'is no longer registered in COMPONENT_REGISTRY. If a synthesizer still emits it, ' +
          'the renderer is missing and pages get a bare <div>; if not, delete the entry.',
      })
    } else if (inSchema) {
      stale.push({
        list: 'RENDER_TIME_ONLY',
        name,
        reason:
          'is now a schema-authored component type, so it is not render-time-only. ' +
          'Delete the entry — the pairing is checked normally from here on.',
      })
    }
  }

  return stale
}

/**
 * Format the mirror-drift report. Reported ALONE and before anything else:
 * `ComponentTypeSchema` is a hand-written restatement of the same list
 * `ComponentSchema` is built from, so while the two disagree the schema side of
 * every renderer comparison is only partly known. Pure.
 */
export const formatMirrorDrift = (
  branchTypes: readonly string[],
  mirrorTypes: readonly string[]
): string => {
  const branchSet = new Set(branchTypes)
  const mirrorSet = new Set(mirrorTypes)
  const missingFromMirror = branchTypes.filter((name) => !mirrorSet.has(name))
  const missingFromUnion = mirrorTypes.filter((name) => !branchSet.has(name))

  return [
    'Component Renderer Drift: ComponentTypeSchema has drifted from the component union.',
    '',
    '  `ComponentTypeSchema` (src/domain/models/app/pages/components/component-types/index.ts)',
    '  is a HAND-WRITTEN mirror of the `allComponents` list that `buildComponentUnion` turns',
    '  into `ComponentSchema`. The two disagree:',
    '',
    ...(missingFromMirror.length > 0
      ? [
          `    in the component union but NOT in ComponentTypeSchema (${missingFromMirror.length}):`,
          `      ${missingFromMirror.join(', ')}`,
        ]
      : []),
    ...(missingFromUnion.length > 0
      ? [
          `    in ComponentTypeSchema but NOT in the component union (${missingFromUnion.length}):`,
          `      ${missingFromUnion.join(', ')}`,
        ]
      : []),
    '',
    '  Fix the mirror first. Until the two lists agree, the schema side of the renderer',
    '  comparison is only partly known, so this check reports nothing else.',
    '',
    '  Re-run: bun run scripts/drift/check-component-renderer-drift.ts',
  ].join('\n')
}

/** Format the findings report (both directions plus stale exemptions). Pure. */
export const formatFindings = (
  findings: readonly RendererFinding[],
  stale: readonly StaleAllowListEntry[]
): string => {
  if (findings.length === 0 && stale.length === 0) {
    return 'Every component type has a renderer, and every renderer has a component type (no drift).'
  }

  const schemaSide = findings.filter((f) => f.direction === 'schema-without-renderer')
  const rendererSide = findings.filter((f) => f.direction === 'renderer-without-schema')

  const lines: string[] = [
    `Component Renderer Drift: ${findings.length} type/renderer mismatch(es)` +
      (stale.length > 0 ? ` and ${stale.length} stale allow-list entry(ies).` : '.'),
    '',
  ]

  if (schemaSide.length > 0) {
    lines.push(
      `  SCHEMA WITHOUT RENDERER (${schemaSide.length}) — AppSchema accepts these \`type:\` values,`,
      '  but COMPONENT_REGISTRY has no entry for them. The config validates, the page boots,',
      '  and dispatchComponentType falls through to a bare <div>. Nothing goes red; the',
      '  component is simply not what the author asked for.',
      '',
      ...schemaSide.map((f) => `    -> ${f.name}`),
      '',
      '  Fix by EITHER registering a renderer in',
      '  src/presentation/render/registry/, OR removing the type from',
      '  the schema, OR (if a PARENT renderer consumes it structurally) adding it to',
      '  RENDERED_BY_PARENT in this file WITH a justification naming that parent.',
      ''
    )
  }

  if (rendererSide.length > 0) {
    lines.push(
      `  RENDERER WITHOUT SCHEMA (${rendererSide.length}) — COMPONENT_REGISTRY registers these keys,`,
      '  but no schema literal can produce them, so no config can ever reach the renderer.',
      '  It is maintained, reviewed, possibly tested code that nothing can call.',
      '',
      ...rendererSide.map((f) => `    -> ${f.name}`),
      '',
      '  Fix by EITHER adding the type to the component schema, OR deleting the renderer,',
      '  OR (if it is synthesized at render time) adding it to RENDER_TIME_ONLY in this',
      '  file WITH a justification naming the synthesizer.',
      ''
    )
  }

  if (stale.length > 0) {
    lines.push(
      `  STALE ALLOW-LIST ENTRIES (${stale.length}) — an exemption that no longer describes`,
      '  anything real is the same defect one level up: a maintained line nothing consults.',
      '',
      ...stale.map((entry) => `    -> ${entry.list}['${entry.name}'] ${entry.reason}`),
      ''
    )
  }

  lines.push('  Re-run: bun run scripts/drift/check-component-renderer-drift.ts')
  return lines.join('\n')
}

// =============================================================================
// Live-source shell
// =============================================================================

/**
 * The schema side, read from the built `ComponentSchema` union and cross-checked
 * against its hand-written `ComponentTypeSchema` mirror.
 *
 * `mirrorDrift` is non-null when the two disagree; the caller must report it and
 * stop rather than continue with a half-known schema.
 */
export const loadSchemaComponentTypes = (): {
  readonly types: ReadonlySet<string>
  readonly branchCount: number
  readonly mirrorDrift: string | null
} => {
  const extraction = extractBranchComponentTypes(ComponentSchema.ast)

  if (extraction.branchesWithoutDiscriminant > 0) {
    throw new Error(
      `${extraction.branchesWithoutDiscriminant} of ${extraction.branchCount} component union ` +
        `branch(es) yielded no \`type\` literal. A branch this walk cannot read is a component ` +
        `type this check can never flag — update extractBranchComponentTypes in ` +
        `scripts/drift/check-component-renderer-drift.ts to match the current Effect AST shape.`
    )
  }

  assertFloor({
    check: 'check-component-renderer-drift',
    name: 'component type(s) extracted from ComponentSchema',
    actual: extraction.types.length,
    min: MIN_EXPECTED_SCHEMA_TYPES,
    why:
      'That is an extraction failure, not a schema that shrank — reporting it as drift would ' +
      'claim ~90 components lost their renderer. Update extractBranchComponentTypes in ' +
      'scripts/drift/check-component-renderer-drift.ts.',
  })

  const mirror = extractLiteralUnion(ComponentTypeSchema.ast)
  const mirrorSet = new Set(mirror)
  const branchSet = new Set(extraction.types)
  const agrees =
    mirror.length === extraction.types.length &&
    extraction.types.every((name) => mirrorSet.has(name)) &&
    mirror.every((name) => branchSet.has(name))

  return {
    types: branchSet,
    branchCount: extraction.branchCount,
    mirrorDrift: agrees ? null : formatMirrorDrift(extraction.types, mirror),
  }
}

/** The renderer side: the keys `dispatchComponentType` actually indexes. */
export const loadRegistryTypes = (): ReadonlySet<string> => {
  const keys = Object.keys(COMPONENT_REGISTRY)

  assertFloor({
    check: 'check-component-renderer-drift',
    name: 'COMPONENT_REGISTRY key(s)',
    actual: keys.length,
    min: MIN_EXPECTED_RENDERERS,
    why:
      'The registry is no longer a plain aggregated object, or a spread stopped resolving — fix ' +
      'the import in scripts/drift/check-component-renderer-drift.ts rather than treating this ' +
      'as drift.',
  })

  return new Set(keys)
}

// =============================================================================
// Entry points
// =============================================================================

/**
 * Run the component-renderer drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runComponentRendererDrift = (): DriftOutcome => {
  const { types: schemaTypes, branchCount, mirrorDrift } = loadSchemaComponentTypes()
  const registryTypes = loadRegistryTypes()

  // Announce the scope limits on EVERY run, pass or fail. The orchestrator only
  // surfaces `report` on failure, so a silent pass here would read as "the render
  // path is verified" — which is emphatically not what this checks.
  scopeNote(
    'component-renderer-drift',
    `  Component Renderer Drift scope — ${schemaTypes.size} schema component type(s) ` +
      `(${branchCount} union branch(es)) vs ${registryTypes.size} COMPONENT_REGISTRY key(s); ` +
      `${RENDERED_BY_PARENT.size} rendered-by-parent + ${RENDER_TIME_ONLY.size} render-time-only ` +
      `exemption(s); not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  // The mirror is checked FIRST and terminates the run: while ComponentTypeSchema
  // and the component union disagree, the schema side is only partly known and
  // every renderer finding derived from it is unreliable.
  if (mirrorDrift !== null) {
    return { ok: false, report: mirrorDrift }
  }

  const findings = findRendererFindings(
    schemaTypes,
    registryTypes,
    RENDERED_BY_PARENT,
    RENDER_TIME_ONLY
  )
  const stale = findStaleAllowListEntries(
    schemaTypes,
    registryTypes,
    RENDERED_BY_PARENT,
    RENDER_TIME_ONLY
  )

  return {
    ok: findings.length === 0 && stale.length === 0,
    report: formatFindings(findings, stale),
  }
}

const main = (): void => {
  const quiet = process.argv.includes('--quiet')
  const list = process.argv.includes('--list')

  if (list) {
    const { types } = loadSchemaComponentTypes()
    const registry = loadRegistryTypes()
    console.log(`Schema component types (${types.size}):`)
    console.log(`  ${[...types].sort().join(' ')}`)
    console.log('')
    console.log(`COMPONENT_REGISTRY keys (${registry.size}):`)
    console.log(`  ${[...registry].sort().join(' ')}`)
    process.exit(0)
  }

  const outcome = runComponentRendererDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }

  if (!quiet) {
    console.log(outcome.report)
    scopeNote('component-renderer-drift', `Not covered: ${SCOPE_NOTES.join('; ')}.`)
  }
}

if (import.meta.main) {
  try {
    main()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-component-renderer-drift failed: ${message}`)
    process.exit(2)
  }
}
