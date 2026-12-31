/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema, SchemaAST } from 'effect'
import {
  extractBranchComponentTypes,
  extractLiteralUnion,
  findRendererFindings,
  findStaleAllowListEntries,
  flattenUnionMembers,
  formatFindings,
  formatMirrorDrift,
  loadRegistryTypes,
  loadSchemaComponentTypes,
  RENDERED_BY_PARENT,
  RENDER_TIME_ONLY,
} from './check-component-renderer-drift'

/** The string literals `flattenUnionMembers` reaches, sorted. */
const literals = (ast: SchemaAST.AST): string[] =>
  flattenUnionMembers(ast)
    .filter((member): member is SchemaAST.Literal => SchemaAST.isLiteral(member))
    .map((member) => String(member.literal))
    .sort()

/** A component branch whose struct AST is a plain `Objects` node (v3: `TypeLiteral`). */
const branch = (type: string) => Schema.Struct({ type: Schema.Literal(type) })

/**
 * A component branch whose struct AST carries an ENCODING — the exact shape the
 * real `code` branch has, because one of its fields has a decode-time default.
 *
 * v3 spelled this `optionalWith(S, { default })` and produced a `Transformation`
 * node wrapping the `TypeLiteral`; v4 spells it `withDecodingDefaultKey`, which
 * takes an **Effect** rather than a thunk, and the walker reaches the object node
 * through `SchemaAST.toEncoded` instead of unwrapping `.from` in a loop. The
 * fixture must keep producing a node the walker has to reduce, or the test stops
 * exercising the unwrap it exists to protect.
 */
const transformedBranch = (type: string) =>
  Schema.Struct({
    type: Schema.Literal(type),
    // The NODE SHAPE is the fixture's whole contract (see the block comment
    // above): a bare keyword wrapped by exactly one decoding-default transform
    // is what forces the walker to reduce. `Schema.Finite` inserts a check
    // between the two and changes the shape the test exists to exercise.
    // @effect-diagnostics-next-line schemaNumber:off
    lines: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
  })

const sets = (schema: readonly string[], registry: readonly string[]) =>
  [new Set(schema), new Set(registry)] as const

// =============================================================================
// flattenUnionMembers
// =============================================================================

describe('flattenUnionMembers', () => {
  test('returns a lone literal as a single member', () => {
    expect(literals(Schema.Literal('hero').ast)).toEqual(['hero'])
  })

  test('flattens a flat union of literals', () => {
    expect(literals(Schema.Literals(['flex', 'grid', 'card']).ast)).toEqual([
      'card',
      'flex',
      'grid',
    ])
  })

  test('flattens a NESTED union', () => {
    const nested = Schema.Union([Schema.Literals(['dialog', 'drawer']), Schema.Undefined])

    expect(literals(nested.ast)).toEqual(['dialog', 'drawer'])
  })

  test('unwraps a Refinement to reach the literal underneath', () => {
    const refined = Schema.Literal('toc').pipe(Schema.annotate({ title: 'Toc' }))

    expect(literals(refined.ast)).toEqual(['toc'])
  })

  test('unwraps a Transformation to reach the struct underneath', () => {
    // The `code` branch of the real component union is a Transformation, not a
    // TypeLiteral. Without this unwrap the branch is unreadable and `code`
    // becomes a component type the drift check can never flag.
    const unwrapped = flattenUnionMembers(transformedBranch('code').ast)

    expect(unwrapped).toHaveLength(1)
    expect(SchemaAST.isObjects(unwrapped[0]!)).toBe(true)
  })
})

// =============================================================================
// extractLiteralUnion
// =============================================================================

describe('extractLiteralUnion', () => {
  test('returns every literal of a flat union, sorted and deduplicated', () => {
    const union = Schema.Union([
      Schema.Literal('card'),
      Schema.Literal('hero'),
      Schema.Literal('card'),
    ])

    expect(extractLiteralUnion(union.ast)).toEqual(['card', 'hero'])
  })

  test('ignores non-literal members rather than throwing', () => {
    const union = Schema.Union([Schema.Literal('card'), Schema.String])

    expect(extractLiteralUnion(union.ast)).toEqual(['card'])
  })
})

// =============================================================================
// extractBranchComponentTypes
// =============================================================================

describe('extractBranchComponentTypes', () => {
  test('reads the `type` discriminant of every union branch', () => {
    const union = Schema.Union([branch('hero'), branch('card'), branch('flex')])

    const extraction = extractBranchComponentTypes(union.ast)

    expect(extraction.types).toEqual(['card', 'flex', 'hero'])
    expect(extraction.branchCount).toBe(3)
    expect(extraction.branchesWithoutDiscriminant).toBe(0)
  })

  test('reads a discriminant that sits behind a Transformation', () => {
    // Regression for the `code` branch: a naive walk returns one fewer readable
    // branch than the union has, and the lost branch's type is silently exempt
    // from the whole check.
    const union = Schema.Union([branch('hero'), transformedBranch('code'), branch('card')])

    const extraction = extractBranchComponentTypes(union.ast)

    expect(extraction.types).toEqual(['card', 'code', 'hero'])
    expect(extraction.branchesWithoutDiscriminant).toBe(0)
  })

  test('counts a branch that declares no `type` property', () => {
    const union = Schema.Union([branch('hero'), Schema.Struct({ label: Schema.String })])

    const extraction = extractBranchComponentTypes(union.ast)

    expect(extraction.types).toEqual(['hero'])
    expect(extraction.branchCount).toBe(2)
    expect(extraction.branchesWithoutDiscriminant).toBe(1)
  })
})

// =============================================================================
// findRendererFindings
// =============================================================================

describe('findRendererFindings', () => {
  test('reports nothing when both sides agree', () => {
    const [schema, registry] = sets(['hero', 'card'], ['hero', 'card'])

    expect(findRendererFindings(schema, registry, new Map(), new Map())).toEqual([])
  })

  test('reports a schema type with no renderer', () => {
    // The `wizard` shape: config validates, the page boots, dispatch falls
    // through to a bare <div>, and nothing goes red.
    const [schema, registry] = sets(['hero', 'wizard'], ['hero'])

    expect(findRendererFindings(schema, registry, new Map(), new Map())).toEqual([
      { direction: 'schema-without-renderer', name: 'wizard' },
    ])
  })

  test('reports a renderer no schema literal can name', () => {
    // The `dropdown` shape: a maintained, reviewed function nothing can call.
    const [schema, registry] = sets(['hero'], ['hero', 'dropdown'])

    expect(findRendererFindings(schema, registry, new Map(), new Map())).toEqual([
      { direction: 'renderer-without-schema', name: 'dropdown' },
    ])
  })

  test('reports BOTH directions in one run', () => {
    const [schema, registry] = sets(['hero', 'wizard'], ['hero', 'dropdown'])

    expect(findRendererFindings(schema, registry, new Map(), new Map())).toEqual([
      { direction: 'schema-without-renderer', name: 'wizard' },
      { direction: 'renderer-without-schema', name: 'dropdown' },
    ])
  })

  test('honors RENDERED_BY_PARENT for a schema type with no renderer', () => {
    const [schema, registry] = sets(['hero', 'tab-panel'], ['hero'])
    const exempt = new Map([['tab-panel', 'consumed by the tabs island']])

    expect(findRendererFindings(schema, registry, exempt, new Map())).toEqual([])
  })

  test('honors RENDER_TIME_ONLY for a renderer with no schema type', () => {
    const [schema, registry] = sets(['hero'], ['hero', 'li'])
    const exempt = new Map([['li', 'synthesized by expandDataSourceChildren']])

    expect(findRendererFindings(schema, registry, new Map(), exempt)).toEqual([])
  })

  test('does not let an exemption cover the OTHER direction', () => {
    // A RENDER_TIME_ONLY entry must not silence a schema type with no renderer,
    // and vice versa — otherwise one exemption disables two guarantees.
    const [schema, registry] = sets(['hero', 'wizard'], ['hero'])
    const wrongList = new Map([['wizard', 'synthesized at render time']])

    expect(findRendererFindings(schema, registry, new Map(), wrongList)).toEqual([
      { direction: 'schema-without-renderer', name: 'wizard' },
    ])
  })
})

// =============================================================================
// findStaleAllowListEntries
// =============================================================================

describe('findStaleAllowListEntries', () => {
  test('reports nothing when every entry still describes a real asymmetry', () => {
    const [schema, registry] = sets(['hero', 'tab-panel'], ['hero', 'li'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map([['tab-panel', 'consumed by the tabs island']]),
      new Map([['li', 'synthesized by expandDataSourceChildren']])
    )

    expect(stale).toEqual([])
  })

  test('shape 1 — a RENDERED_BY_PARENT name no longer in the schema', () => {
    const [schema, registry] = sets(['hero'], ['hero'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map([['tab-panel', 'consumed by the tabs island']]),
      new Map()
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.list).toBe('RENDERED_BY_PARENT')
    expect(stale[0]!.name).toBe('tab-panel')
    expect(stale[0]!.reason).toContain('names nothing')
  })

  test('shape 2 — a RENDER_TIME_ONLY name no longer in the registry', () => {
    const [schema, registry] = sets(['hero'], ['hero'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map(),
      new Map([['li', 'synthesized by expandDataSourceChildren']])
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.list).toBe('RENDER_TIME_ONLY')
    expect(stale[0]!.reason).toContain('names nothing')
  })

  test('shape 3 — a RENDERED_BY_PARENT name that is now genuinely rendered', () => {
    // It gained its own registry entry, so the exemption silences nothing and is
    // pure maintenance cost.
    const [schema, registry] = sets(['hero', 'tab-panel'], ['hero', 'tab-panel'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map([['tab-panel', 'consumed by the tabs island']]),
      new Map()
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.reason).toContain('now has its own entry in COMPONENT_REGISTRY')
  })

  test('shape 4 — a name that exists on neither side', () => {
    const [schema, registry] = sets(['hero'], ['hero'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map([['typoo', 'a name nobody ever had']]),
      new Map()
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.reason).toContain('names nothing')
  })

  test('a RENDERED_BY_PARENT name that became render-time-only is flagged', () => {
    // Present in the registry, gone from the schema: the entry is in the wrong
    // list, and while it sits there the renderer->schema direction is silenced.
    const [schema, registry] = sets(['hero'], ['hero', 'tab-panel'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map([['tab-panel', 'consumed by the tabs island']]),
      new Map()
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.reason).toContain('no longer a schema component type')
  })

  test('a RENDER_TIME_ONLY name that became schema-authored is flagged', () => {
    const [schema, registry] = sets(['hero', 'li'], ['hero', 'li'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map(),
      new Map([['li', 'synthesized by expandDataSourceChildren']])
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.reason).toContain('now a schema-authored component type')
  })

  test('a RENDER_TIME_ONLY name whose renderer is gone but whose type exists is flagged', () => {
    const [schema, registry] = sets(['hero', 'li'], ['hero'])

    const stale = findStaleAllowListEntries(
      schema,
      registry,
      new Map(),
      new Map([['li', 'synthesized by expandDataSourceChildren']])
    )

    expect(stale).toHaveLength(1)
    expect(stale[0]!.reason).toContain('no longer registered in COMPONENT_REGISTRY')
  })
})

// =============================================================================
// Report formatting
// =============================================================================

describe('formatMirrorDrift', () => {
  test('names both sides of the disagreement', () => {
    const report = formatMirrorDrift(['card', 'hero'], ['card', 'wizard'])

    expect(report).toContain('ComponentTypeSchema has drifted')
    expect(report).toContain('hero')
    expect(report).toContain('wizard')
    expect(report).toContain('Fix the mirror first')
  })
})

describe('formatFindings', () => {
  test('states the clean result when there is nothing to report', () => {
    expect(formatFindings([], [])).toContain('no drift')
  })

  test('explains the schema-without-renderer direction and its remedies', () => {
    const report = formatFindings([{ direction: 'schema-without-renderer', name: 'wizard' }], [])

    expect(report).toContain('SCHEMA WITHOUT RENDERER')
    expect(report).toContain('wizard')
    expect(report).toContain('RENDERED_BY_PARENT')
    expect(report).toContain('bun run scripts/drift/check-component-renderer-drift.ts')
  })

  test('explains the renderer-without-schema direction and its remedies', () => {
    const report = formatFindings([{ direction: 'renderer-without-schema', name: 'dropdown' }], [])

    expect(report).toContain('RENDERER WITHOUT SCHEMA')
    expect(report).toContain('dropdown')
    expect(report).toContain('RENDER_TIME_ONLY')
  })

  test('reports stale allow-list entries alongside the mismatches', () => {
    const report = formatFindings(
      [],
      [{ list: 'RENDER_TIME_ONLY', name: 'li', reason: 'names nothing.' }]
    )

    expect(report).toContain('STALE ALLOW-LIST ENTRIES')
    expect(report).toContain("RENDER_TIME_ONLY['li']")
  })
})

// =============================================================================
// The allow-lists themselves, against the live sources
// =============================================================================

describe('allow-list invariants', () => {
  test('every entry cites the src/ file that consumes or synthesizes it', () => {
    // "Trust me" is not a justification: the entry has to say where the type is
    // actually handled, or the next reader cannot re-verify it.
    for (const [name, justification] of [...RENDERED_BY_PARENT, ...RENDER_TIME_ONLY]) {
      expect(justification.length, `${name} justification`).toBeGreaterThan(40)
      expect(justification, `${name} justification`).toContain('src/')
    }
  })

  test('the two allow-lists are disjoint', () => {
    for (const name of RENDERED_BY_PARENT.keys()) {
      expect(RENDER_TIME_ONLY.has(name), `${name} in both lists`).toBe(false)
    }
  })

  test('no entry is stale against the live schema and registry', () => {
    // The exemptions are claims about the current tree; this is the assertion
    // that keeps them from rotting into folklore.
    const { types: schemaTypes, mirrorDrift } = loadSchemaComponentTypes()
    expect(mirrorDrift).toBeNull()

    const stale = findStaleAllowListEntries(
      schemaTypes,
      loadRegistryTypes(),
      RENDERED_BY_PARENT,
      RENDER_TIME_ONLY
    )

    expect(stale).toEqual([])
  })
})
