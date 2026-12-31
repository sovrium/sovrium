/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps Doc Annotation Census honest.
 *
 * A classifier that stops classifying looks exactly like a schema that got
 * documented, so the classifier is pinned. Enforcing has the opposite failure —
 * a flag flipped in a file that no longer REACHES the verdict reads as a gate
 * from every test that inspects the constant, and permits everything — so
 * enforcement is asserted through `censusPasses`, in both directions over real
 * fixtures, rather than by reading `ENFORCING` alone.
 *
 * Four lines of defence, and the last is the one no unit test usually has:
 *
 *   1. **The classifier**, probed in both directions over synthetic nodes.
 *   2. **The verdict**, driven over real fixtures: a struct carrying one
 *      undescribed property must FAIL the gate, a fully described one must
 *      PASS it.
 *   3. **The corpus**, asserted against the real `AppSchema` so a walk that
 *      lost a subtree fails here with a number rather than in a green run.
 *   4. **The three emitter traps**, MEASURED against the real `effect` on every
 *      run rather than asserted from a note. They document behaviour and do not
 *      fail the gate — but if Effect changes one of them, the advice this gate
 *      prints becomes wrong, and this is the only thing that would say so.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { astOf, type SchemaNode } from '@/domain/models/app/design/type-introspection'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  DOC_ANNOTATION_KEYS,
  ENFORCING,
  censusPasses,
  classifyProperty,
  countKeyInSource,
  formatCensusReport,
  isDiscriminant,
  runDocAnnotationCensus,
  takeCensus,
} from './check-doc-annotation-census'

/** The `ast` of a schema, as the gate reads it. */
const ast = (schema: unknown): SchemaNode => {
  const node = astOf(schema)
  if (node === undefined) throw new Error('probe schema has no ast')
  return node
}

/** The node of ONE property of a struct, as the walk hands it to the classifier. */
const propertyNode = (schema: unknown, name: string): SchemaNode => {
  const found = ast(schema).propertySignatures?.find((entry) => String(entry.name) === name)
  if (found === undefined) throw new Error(`probe struct has no property \`${name}\``)
  return found.type
}

/** The emitted JSON Schema of a probe, as a string to search. */
const emitted = (schema: unknown): string =>
  JSON.stringify(Schema.toJsonSchemaDocument(schema as never).schema)

/** The `description` ON the node itself, ignoring its checks. */
const onNode = (schema: unknown): unknown => ast(schema).annotations?.['description']

describe('the classifier', () => {
  const probe = Schema.Struct({
    described: Schema.optional(Schema.String.pipe(Schema.annotate({ description: 'prose' }))),
    bare: Schema.optional(Schema.String),
    blank: Schema.optional(Schema.String.pipe(Schema.annotate({ description: '   ' }))),
    type: Schema.Literals(['table', 'form']),
    kind: Schema.String,
    constant: Schema.Literal('fixed'),
  })

  test('a described property is described, through the optional wrapper', () => {
    // Every field in this schema is `Schema.optional(...)`, which is a `Union`
    // with `Undefined`. Reading the description off the WRAPPER returns nothing
    // for all 6,778 properties — a census of zero documentation that looks
    // exactly like a schema with none.
    expect(classifyProperty('described', propertyNode(probe, 'described')).verdict).toBe(
      'described'
    )
  })

  test('a bare property is a gap', () => {
    expect(classifyProperty('bare', propertyNode(probe, 'bare')).verdict).toBe('undescribed')
  })

  test('a whitespace-only description is a gap, not prose', () => {
    // The cheapest way to make a census read zero is to satisfy it with a
    // space, and a reader gets nothing from one.
    expect(classifyProperty('blank', propertyNode(probe, 'blank')).verdict).toBe('undescribed')
  })

  test('a CLOSED `type` is an exempt discriminant', () => {
    expect(classifyProperty('type', propertyNode(probe, 'type')).verdict).toBe(
      'exempt-discriminant'
    )
  })

  test('an OPEN `kind` is NOT exempt — the name alone never exempts', () => {
    // The half of the rule that earns its keep. Exempting every property called
    // `type` or `kind` would exempt a free-form string the moment one appears,
    // and that is precisely the option a reader most needs a sentence about.
    expect(classifyProperty('kind', propertyNode(probe, 'kind')).verdict).toBe('undescribed')
    expect(isDiscriminant('kind', ast(Schema.String))).toBe(false)
    expect(isDiscriminant('type', ast(Schema.Literals(['a', 'b'])))).toBe(true)
    expect(isDiscriminant('colour', ast(Schema.Literals(['a', 'b'])))).toBe(false)
  })

  test('a const literal documents itself', () => {
    expect(classifyProperty('constant', propertyNode(probe, 'constant')).verdict).toBe(
      'exempt-const'
    )
  })

  test('a described `Schema.Unknown` is described AND flagged as emitter-dropped', () => {
    const unknown = Schema.Struct({
      opaque: Schema.Unknown.pipe(Schema.annotate({ description: 'an opaque payload' })),
    })
    const record = classifyProperty('opaque', propertyNode(unknown, 'opaque'))
    expect(record.verdict).toBe('described')
    expect(record.emitterDrops).toBe(true)
  })
})

describe('the walk', () => {
  test('a synthetic tree is counted exactly, in every bucket', () => {
    const census = takeCensus(
      ast(
        Schema.Struct({
          described: Schema.optional(Schema.String.pipe(Schema.annotate({ description: 'p' }))),
          bare: Schema.optional(Schema.String),
          type: Schema.Literals(['a']),
          constant: Schema.Literal('k'),
        })
      )
    )
    expect(census.properties).toBe(4)
    expect(census.described).toBe(1)
    expect(census.undescribed).toBe(1)
    expect(census.exemptDiscriminant).toBe(1)
    expect(census.exemptConst).toBe(1)
    expect(census.gaps).toEqual(['bare'])
  })

  test('nested paths are dotted and array elements carry `[]`', () => {
    const census = takeCensus(
      ast(Schema.Struct({ outer: Schema.Array(Schema.Struct({ inner: Schema.String })) }))
    )
    expect(census.gaps).toContain('outer[].inner')
  })

  test('the `defaultNote` and `howTo` counters read the AST, not the source', () => {
    const census = takeCensus(
      ast(
        Schema.Struct({
          x: Schema.String.pipe(
            Schema.annotate({ description: 'd', defaultNote: 'UTC', howTo: 'set it' })
          ),
        })
      )
    )
    expect(census.defaultNote).toBe(1)
    expect(census.howTo).toBe(1)
  })

  test('a cyclic schema terminates — identity, not path', () => {
    // A `Suspend` referring back to its own struct is how `PageComponent` is
    // declared. A path-keyed walk does not return; this one visits each node
    // once, which is the whole reason the unit is a DEFINITION.
    interface Node {
      readonly label?: string
      readonly children?: readonly Node[]
    }
    const NodeSchema: Schema.Codec<Node> = Schema.Struct({
      label: Schema.optional(Schema.String),
      children: Schema.optional(Schema.Array(Schema.suspend(() => NodeSchema))),
    })
    const census = takeCensus(ast(NodeSchema))
    expect(census.properties).toBeGreaterThan(0)
    expect(census.properties).toBeLessThan(10)
  })
})

describe('written-but-unreachable', () => {
  test('a source count of a key that appears nowhere is zero', () => {
    expect(countKeyInSource('thisKeyDoesNotExist', [])).toBe(0)
  })

  test('the scan counts `<key>:` occurrences across the files it is given', () => {
    const here = import.meta.path
    // This file writes `defaultNote:` inside its own probes, so the scan finds
    // them — which is the point: the counter is a plain source count, and the
    // gate compares it against what the AST can reach.
    expect(countKeyInSource('defaultNote', [here])).toBeGreaterThan(0)
  })
})

describe('the three annotation traps, MEASURED', () => {
  test('TRAP 1 — annotate AFTER a `makeFilter` check reaches NO node and NO document', () => {
    // This is the trap that ate several hundred descriptions. It is still a
    // trap for the PUBLISHED document — `emitted(after)` has no place to put
    // the prose — but it is no longer a census gap: the annotation lands on
    // `ast.checks[0]`, and ADR-035 reads a node's checks after the node. The
    // assertion below is therefore about the NODE and the DOCUMENT only, and
    // the `describedViaCheck` counter is what keeps the divergence visible.
    const filter = Schema.makeFilter((value: string) => value.length > 0)
    const before = Schema.String.pipe(
      Schema.annotate({ description: 'BEFORE' }),
      Schema.check(filter)
    )
    const after = Schema.String.pipe(
      Schema.check(filter),
      Schema.annotate({ description: 'AFTER' })
    )

    expect(onNode(before)).toBe('BEFORE')
    expect(emitted(before)).toContain('BEFORE')

    expect(onNode(after)).toBeUndefined()
    expect(emitted(after)).not.toContain('AFTER')
  })

  test('TRAP 1b — after a STRUCTURAL check it survives to the document, merged into the node', () => {
    // The same placement, a different fate — which is why "annotate after a check"
    // cannot be described with one sentence. It is still off the node, and still
    // reachable through the node's checks, so the census counts it described and
    // prints it under `described-via-check`. Effect merges non-colliding check
    // constraints into the node, so the prose sits on the emitted node itself:
    // `{"type":"string","minLength":1,"description":"AFTERLEN"}`.
    const after = Schema.String.pipe(
      Schema.check(Schema.isMinLength(1)),
      Schema.annotate({ description: 'AFTERLEN' })
    )
    expect(onNode(after)).toBeUndefined()
    expect(emitted(after)).not.toContain('allOf')
    expect(emitted(after)).toContain('"description":"AFTERLEN"')
  })

  test('TRAP 2 — annotate must precede `withDecodingDefault`, or the prose is dropped', () => {
    const first = Schema.Struct({
      x: Schema.String.pipe(
        Schema.annotate({ description: 'BEFORE-WD' }),
        Schema.withDecodingDefault(Effect.succeed('d'))
      ),
    })
    const last = Schema.Struct({
      x: Schema.String.pipe(
        Schema.withDecodingDefault(Effect.succeed('d')),
        Schema.annotate({ description: 'AFTER-WD' })
      ),
    })
    expect(emitted(first)).toContain('BEFORE-WD')
    expect(emitted(last)).not.toContain('AFTER-WD')
  })

  test('TRAP 3 — an annotation on a `Schema.Undefined` union member is dropped', () => {
    // So a marker cannot be put where it logically belongs. `optional-field.ts`
    // and `schema-defaults.ts` both annotate the DEFINED member for this
    // reason; see the Effect doc's "two emission facts".
    const onUndefined = Schema.Union([
      Schema.String,
      Schema.Undefined.pipe(Schema.annotate({ description: 'ON-UNDEF' })),
    ])
    const onDefined = Schema.Union([
      Schema.String.pipe(Schema.annotate({ description: 'ON-STR' })),
      Schema.Undefined,
    ])
    expect(emitted(onUndefined)).not.toContain('ON-UNDEF')
    expect(emitted(onDefined)).toContain('ON-STR')
  })

  test('`Schema.Unknown` drops every annotation; `Any` and `Never` do NOT', () => {
    // Narrower than the note this came from, which pairs `Never` with
    // `Unknown`. Measured here so the gate's EMITTER_DROPPING_TAGS list stays
    // the measurement rather than the prose.
    expect(emitted(Schema.Unknown.pipe(Schema.annotate({ description: 'U' })))).not.toContain('"U"')
    expect(emitted(Schema.Any.pipe(Schema.annotate({ description: 'A' })))).toContain('"A"')
    expect(emitted(Schema.Never.pipe(Schema.annotate({ description: 'N' })))).toContain('"N"')
  })

  test('`defaultNote` and `howTo` reach the AST and never the document', () => {
    const schema = Schema.String.pipe(Schema.annotate({ defaultNote: 'UTC', howTo: 'set it' }))
    expect(ast(schema).annotations?.['defaultNote']).toBe('UTC')
    expect(emitted(schema)).not.toContain('UTC')
    expect(emitted(schema)).not.toContain('set it')
  })
})

describe('over the real schema', () => {
  test('the corpus is big, and every bucket adds up', () => {
    const census = takeCensus(astOf(AppSchema))
    expect(census.properties).toBeGreaterThan(3400)
    expect(
      census.described + census.undescribed + census.exemptDiscriminant + census.exemptConst
    ).toBe(census.properties)
  })

  test(
    'every anti-vacuity fixture and every floor passes over the real tree',
    () => {
      // The end-to-end run, which is also what proves the fixtures and floors are
      // reachable at all. Now that the gate enforces, `ok` is a real assertion
      // and not a tautology: AppSchema must still carry prose on every option.
      const outcome = runDocAnnotationCensus()
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toContain('0 undescribed')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('the gate ENFORCES, and the flag actually reaches the verdict', () => {
    // Half of this is the flipped ratchet the file header promised. The other
    // half is the failure the flip introduced: a constant set to `true` in a
    // file whose verdict no longer reads it is indistinguishable, from an
    // assertion on the constant, from a gate that works. So drive the verdict.
    expect(ENFORCING).toBe(true)
    expect(censusPasses(takeCensus(astOf(AppSchema)))).toBe(true)
  })

  test('ONE undescribed property FAILS the gate, and prose PASSES it', () => {
    // The canary in both directions, over the real classifier rather than a
    // hand-built census object — a struct whose only difference is a sentence.
    const withGap = takeCensus(
      ast(
        Schema.Struct({
          documented: Schema.optional(
            Schema.String.pipe(Schema.annotate({ description: 'has prose' }))
          ),
          undocumented: Schema.optional(Schema.String),
        })
      )
    )
    expect(withGap.undescribed).toBe(1)
    expect(censusPasses(withGap)).toBe(false)

    const described = takeCensus(
      ast(
        Schema.Struct({
          documented: Schema.optional(
            Schema.String.pipe(Schema.annotate({ description: 'has prose' }))
          ),
          alsoDocumented: Schema.optional(
            Schema.String.pipe(Schema.annotate({ description: 'also has prose' }))
          ),
        })
      )
    )
    expect(described.undescribed).toBe(0)
    expect(censusPasses(described)).toBe(true)
  })

  test('the three report-only classes gate NOTHING, even while enforcing', () => {
    // The flip was scoped to the `undescribed` count alone. A census with a
    // via-check description, an emitter-dropped one and an unreachable
    // `defaultNote` is still a PASS — each is a divergence between two readers
    // or a placement bug in a named file, not an option without prose.
    const reportOnlyOnly = takeCensus(
      ast(
        Schema.Struct({
          viaCheck: Schema.optional(
            Schema.Int.pipe(Schema.annotate({ description: 'on the check' }))
          ),
          opaque: Schema.Unknown.pipe(Schema.annotate({ description: 'emitter drops this' })),
        })
      )
    )
    expect(reportOnlyOnly.describedViaCheck).toBe(1)
    expect(reportOnlyOnly.emitterDropped).toBe(1)
    expect(reportOnlyOnly.undescribed).toBe(0)
    expect(censusPasses(reportOnlyOnly)).toBe(true)
  })

  test('the annotation keys ADR-035 names are the ones the census reads', () => {
    expect([...DOC_ANNOTATION_KEYS]).toEqual(['description', 'defaultNote', 'howTo'])
  })
})

describe('the report', () => {
  test('names the distinct paths and the written-but-unreachable counts', () => {
    const report = formatCensusReport(
      {
        nodes: 10,
        properties: 4,
        described: 1,
        undescribed: 2,
        exemptDiscriminant: 1,
        exemptConst: 0,
        emitterDropped: 0,
        describedViaCheck: 0,
        defaultNote: 0,
        howTo: 0,
        gaps: ['a.b', 'a.b'],
        astOnly: [],
      },
      [{ key: 'howTo', inSource: 16, reachable: 7 }]
    )
    expect(report).toContain('1 distinct path spelling')
    expect(report).toContain('16 in source, 7 reachable')
    // The headline now says ENFORCING, while the reachability block beneath it
    // still says REPORT-ONLY. Both are asserted, because the two labels mean
    // opposite things and a reader who conflates them mis-reads the whole run.
    expect(report).toContain('(ENFORCING)')
    expect(report).toContain('REPORT-ONLY — annotation(s) WRITTEN in the schema source')
    expect(report.startsWith('✗')).toBe(false)
  })
})

/**
 * The `checks[]` fallback (ADR-035).
 *
 * `Schema.Finite` and `Schema.Int` are CHECKS on a `Number`, so prose written
 * the way an author naturally writes it lands on the check.
 */
describe('a description carried by a check', () => {
  test('`Schema.Int` really is a check, and `annotate` lands on it', () => {
    // The measurement the rule rests on. If a future Effect makes `Int` a node
    // of its own, this fails and the rule can be reconsidered rather than
    // silently over-counting.
    const schema = Schema.Int.pipe(Schema.annotate({ description: 'ON-CHECK' }))
    expect(onNode(schema)).toBeUndefined()
    expect(ast(schema)._tag).toBe('Number')
    expect(ast(schema).checks?.[0]?.annotations?.['description']).toBe('ON-CHECK')
  })

  test('the classifier counts it described, and flags where it was found', () => {
    const probe = Schema.Struct({
      viaCheck: Schema.optional(Schema.Int.pipe(Schema.annotate({ description: 'ON-CHECK' }))),
      onNode: Schema.optional(Schema.String.pipe(Schema.annotate({ description: 'ON-NODE' }))),
    })
    const viaCheck = classifyProperty('viaCheck', propertyNode(probe, 'viaCheck'))
    expect(viaCheck.verdict).toBe('described')
    expect(viaCheck.describedViaCheck).toBe(true)

    const direct = classifyProperty('onNode', propertyNode(probe, 'onNode'))
    expect(direct.verdict).toBe('described')
    expect(direct.describedViaCheck).toBeUndefined()
  })

  test('a check with no description does NOT rescue a bare node', () => {
    // The direction that would make the rule worthless. `Schema.Finite` carries
    // an `expected` annotation of its own ("a finite number") — reading that as
    // prose would report the whole schema as documented.
    const probe = Schema.Struct({ bare: Schema.optional(Schema.Finite) })
    expect(classifyProperty('bare', propertyNode(probe, 'bare')).verdict).toBe('undescribed')
  })

  test('`defaultNote` and `howTo` resolve through checks too', () => {
    // All three prose keys, or the pair that disagreed would be the one nobody
    // re-read — the same reason `describedBy` in the walker reads one list.
    const census = takeCensus(
      astOf(
        Schema.Struct({
          x: Schema.optional(
            Schema.Int.pipe(Schema.annotate({ defaultNote: 'UTC', howTo: 'set it' }))
          ),
        })
      )
    )
    expect(census.defaultNote).toBe(1)
    expect(census.howTo).toBe(1)
  })

  test('the real schema reports the class rather than hiding it', () => {
    const census = takeCensus(astOf(AppSchema))
    expect(census.describedViaCheck).toBeGreaterThan(100)
    expect(formatCensusReport(census)).toContain('described by a CHECK')
  })
})
