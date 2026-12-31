/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  GraphColumnSchema,
  GraphDataSourceSchema,
  GraphLanesSchema,
  GraphLaneStationsSchema,
  GraphLayoutSchema,
  GraphReachSchema,
  GraphSelectionModeSchema,
  GraphSelectionSchema,
  GraphSystemSourceSchema,
} from './schema'

describe('GraphSystemSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphSystemSourceSchema)

  test('accepts the full graph binding the one shipped consumer writes', () => {
    const result = decode({
      endpoint: '/api/admin/organisation/graph',
      nodesKey: 'nodes',
      edgesKey: 'edges',
      query: { scope: 'all' },
    })
    expect(result.endpoint).toBe('/api/admin/organisation/graph')
    expect(result.nodesKey).toBe('nodes')
    expect(result.edgesKey).toBe('edges')
    expect(result.query).toEqual({ scope: 'all' })
  })

  test('accepts an endpoint alone — both collection keys default', () => {
    // The defaults are `nodes` / `edges`, which is what the shipped consumer
    // emits, so it could omit them entirely. Proving the endpoint-only shape
    // decodes keeps the documented defaults reachable rather than decorative.
    const result = decode({ endpoint: '/api/admin/organisation/graph' })
    expect(result.endpoint).toBe('/api/admin/organisation/graph')
    expect(result.nodesKey).toBeUndefined()
    expect(result.edgesKey).toBeUndefined()
  })

  test('refuses a missing endpoint and an empty one', () => {
    // A binding with no endpoint has nothing to read; an empty string resolves
    // against the page's own URL, so the drawing would try to read the HTML
    // document as a graph.
    expect(() => decode({ nodesKey: 'nodes' })).toThrow()
    expect(() => decode({ endpoint: '' })).toThrow()
  })

  test('refuses an empty collection key rather than falling back to the default', () => {
    // `''` and "absent" must not mean the same thing: absence takes the
    // documented default, where an empty key is an author error worth naming.
    expect(() => decode({ endpoint: '/api/admin/organisation/graph', nodesKey: '' })).toThrow()
    expect(() => decode({ endpoint: '/api/admin/organisation/graph', edgesKey: '' })).toThrow()
  })
})

describe('GraphDataSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphDataSourceSchema)

  test('accepts the graph binding', () => {
    const result = decode({ system: { endpoint: '/api/admin/organisation/graph' } })
    expect('system' in result ? result.system.endpoint : undefined).toBe(
      '/api/admin/organisation/graph'
    )
  })

  test('refuses a DB-table binding outright', () => {
    // Not an oversight and not a gap. A node-link drawing over DB rows has no
    // defined meaning — nothing in a `tables[]` declaration says which rows are
    // nodes, which are edges, or which two columns of an edge row address a
    // node — so the arm would decode and then draw an empty canvas. This test
    // is the pin on that decision.
    expect(() => decode({ table: 'invoices' })).toThrow()
  })
})

describe('GraphLayoutSchema', () => {
  test('accepts both layouts the renderer draws', () => {
    expect(Schema.decodeSync(GraphLayoutSchema)('layered')).toBe('layered')
    expect(Schema.decodeSync(GraphLayoutSchema)('lanes')).toBe('lanes')
  })

  test('refuses a layout the renderer cannot draw, after the widening as before it', () => {
    // The INVARIANT: the enum is closed because the renderer enumerates the
    // layouts, so a value it cannot draw is refused naming the value. (`lanes`
    // is a drawn layout, so it is not the value tested here.)
    //
    // `radial` and `force` are the two shapes an author reaching past the set
    // would most plausibly write, and neither is drawn.
    expect(() => Schema.decodeUnknownSync(GraphLayoutSchema)('radial')).toThrow()
    expect(() => Schema.decodeUnknownSync(GraphLayoutSchema)('force')).toThrow()
  })
})

describe('GraphLaneStationsSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphLaneStationsSchema)

  test('accepts the station track of the board of record', () => {
    expect(decode({ kinds: ['step'], label: 'Trigger → steps → writes' })).toEqual({
      kinds: ['step'],
      label: 'Trigger → steps → writes',
    })
  })

  test('refuses either half alone, and an empty kinds list', () => {
    // The `GraphColumnSchema` rule applied to a track: a track with kinds and
    // no heading is an unnamed group in the accessible twin, and a heading over
    // no kinds admits nothing. Neither half alone is a station track.
    expect(() => decode({ kinds: ['step'] })).toThrow()
    expect(() => decode({ label: 'Steps' })).toThrow()
    expect(() => decode({ kinds: [], label: 'Steps' })).toThrow()
  })

  test('carries NO ordering key — station order is the chain, not a field', () => {
    // The sharpest line in the lanes declaration, pinned rather than left to
    // prose. A station's position is the edge that arrives at it, so a `sortBy`
    // here would let a config contradict the graph it was drawn from. The app
    // schema is not `strictKeys`, so the key is STRIPPED rather than refused —
    // which is exactly why this asserts on the decoded result rather than on a
    // throw that would never come.
    const result = decode({ kinds: ['step'], label: 'Steps', sortBy: 'label' })
    expect(result).not.toHaveProperty('sortBy')
  })
})

describe('GraphLanesSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphLanesSchema)

  test('accepts the lanes declaration of the board of record', () => {
    const result = decode({
      kinds: ['automation'],
      label: 'Mechanism',
      stations: { kinds: ['step'], label: 'Trigger → steps → writes' },
      sortBy: 'label',
      sortDirection: 'asc',
    })
    expect(result.kinds).toEqual(['automation'])
    expect(result.stations.label).toBe('Trigger → steps → writes')
    expect(result.sortDirection).toBe('asc')
  })

  test('accepts a spine and a track alone — ordering the lanes is optional', () => {
    // Omitted, the lanes are drawn in the order the endpoint emitted. That is a
    // documented default rather than a decorative one, so the minimal shape has
    // to decode or the default is unreachable.
    const result = decode({
      kinds: ['automation'],
      label: 'Mechanism',
      stations: { kinds: ['step'], label: 'Steps' },
    })
    expect(result.sortBy).toBeUndefined()
  })

  test('refuses a spine with no station track', () => {
    // A spine with no track is a list of lane nodes, which is a `list`. Making
    // `stations` required is what keeps the two components from overlapping.
    expect(() => decode({ kinds: ['automation'], label: 'Mechanism' })).toThrow()
  })

  test('refuses a half-declared spine, and an empty kinds list', () => {
    expect(() =>
      decode({ kinds: ['automation'], stations: { kinds: ['step'], label: 'Steps' } })
    ).toThrow()
    expect(() =>
      decode({ label: 'Mechanism', stations: { kinds: ['step'], label: 'Steps' } })
    ).toThrow()
    expect(() =>
      decode({ kinds: [], label: 'Mechanism', stations: { kinds: ['step'], label: 'Steps' } })
    ).toThrow()
  })

  test('refuses a sortDirection outside the shared closed set', () => {
    expect(() =>
      decode({
        kinds: ['automation'],
        label: 'Mechanism',
        stations: { kinds: ['step'], label: 'Steps' },
        sortDirection: 'descending',
      })
    ).toThrow()
  })
})

describe('GraphColumnSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphColumnSchema)

  test('accepts the three columns of the board of record', () => {
    expect(decode({ kinds: ['person', 'agent'], label: 'Principals', groupBy: 'kind' })).toEqual({
      kinds: ['person', 'agent'],
      label: 'Principals',
      groupBy: 'kind',
    })
    expect(decode({ kinds: ['role', 'team', 'open'], label: 'Grant sources' }).label).toBe(
      'Grant sources'
    )
    expect(
      decode({
        kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'],
        label: 'Resources',
        groupBy: 'family',
      }).groupBy
    ).toBe('family')
  })

  test('refuses each required half alone — a column is `kinds` AND `label`', () => {
    // The `MatrixCellFlagSchema` rule applied to a whole column. `kinds` with
    // no `label` is an unnamed group in the accessible twin; `label` with no
    // `kinds` is a heading over an unbounded partition that would draw every
    // node a second time. Neither has a valid reading, so neither is
    // expressible — which is the one place this schema departs from
    // `MatrixAxisSchema`'s optional-everywhere shape.
    expect(() => decode({ kinds: ['person'] })).toThrow()
    expect(() => decode({ label: 'Principals' })).toThrow()
    expect(() => decode({})).toThrow()
  })

  test('refuses an empty `kinds` list and an empty kind inside it', () => {
    // `kinds: []` reads as "admit nothing", which is a column spelled as a
    // filter that excludes everything — an author who wrote it meant something
    // else, and unlike a single axis there is no "admit everything" reading to
    // fall back on.
    expect(() => decode({ kinds: [], label: 'Principals' })).toThrow()
    expect(() => decode({ kinds: [''], label: 'Principals' })).toThrow()
  })

  test('refuses an empty label and an empty groupBy rather than treating them as absent', () => {
    expect(() => decode({ kinds: ['person'], label: '' })).toThrow()
    expect(() => decode({ kinds: ['person'], label: 'Principals', groupBy: '' })).toThrow()
    expect(() => decode({ kinds: ['person'], label: 'Principals', sortBy: '' })).toThrow()
  })

  test('accepts the ordering keys, so a column is not left in the endpoint’s own order', () => {
    // The guard against reading correctly by LUCK. The shipped endpoint happens
    // to emit its roles already descending — `admin` (80), `member` (40),
    // `viewer` (10) — so a column drawn in source order reads right and would
    // invert silently the day the resolver changed, with nothing red. `matrix`
    // carries the same guard on its column axis for the same reason.
    const result = decode({
      kinds: ['role', 'team', 'open'],
      label: 'Grant sources',
      sortBy: 'level',
      sortDirection: 'desc',
    })
    expect(result.sortBy).toBe('level')
    expect(result.sortDirection).toBe('desc')
  })

  test('refuses a sort direction outside the shared closed set', () => {
    // `SortDirectionSchema` is the SHARED node from `components/data-source.ts`
    // rather than a graph-specific one: it carries no `identifier`, so reusing
    // it leaks no other type's name into this one's documentation, and one
    // word for one concept beats a third enum.
    expect(() =>
      decode({ kinds: ['role'], label: 'Grant sources', sortDirection: 'descending' })
    ).toThrow()
  })

  test('keeps the graph vocabulary OPEN — an unknown node kind and field decode', () => {
    // The boundary this schema exists to defend. `person` and `family` are
    // `/api/admin/organisation/graph`'s words, not the platform's; closing them
    // would mean a second endpoint with a different node vocabulary could not
    // be drawn at all. A kind nobody has heard of must therefore decode.
    const result = decode({ kinds: ['spacecraft'], label: 'Fleet', groupBy: 'tonnage' })
    expect(result.kinds).toEqual(['spacecraft'])
    expect(result.groupBy).toBe('tonnage')
  })
})

describe('GraphSelectionModeSchema', () => {
  test('accepts `single` and refuses an undefined second behaviour', () => {
    // Closed for the plain reason the renderer gives: it implements one
    // selection behaviour. `multiple` is not merely unbuilt, it is UNDEFINED —
    // two selected nodes leave the reach set ambiguous between the union and
    // the intersection of their reaches.
    expect(Schema.decodeSync(GraphSelectionModeSchema)('single')).toBe('single')
    expect(() => Schema.decodeUnknownSync(GraphSelectionModeSchema)('multiple')).toThrow()
  })
})

describe('GraphReachSchema', () => {
  test('accepts all three directions and refuses a fourth', () => {
    // Closed because a traversal DIRECTION is platform vocabulary — every
    // directed graph has one — where the edges being walked carry the bound
    // graph's own words.
    for (const reach of ['downstream', 'upstream', 'both'] as const) {
      expect(Schema.decodeSync(GraphReachSchema)(reach)).toBe(reach)
    }
    expect(() => Schema.decodeUnknownSync(GraphReachSchema)('sideways')).toThrow()
  })
})

describe('GraphSelectionSchema', () => {
  const decode = Schema.decodeUnknownSync(GraphSelectionSchema)

  test('accepts the selection the board of record declares', () => {
    const result = decode({ mode: 'single', reach: 'downstream' })
    expect(result.mode).toBe('single')
    expect(result.reach).toBe('downstream')
  })

  test('accepts a mode alone — `reach` defaults to downstream', () => {
    const result = decode({ mode: 'single' })
    expect(result.mode).toBe('single')
    expect(result.reach).toBeUndefined()
  })

  test('refuses a reach with no mode', () => {
    // `selection`'s ABSENCE is what says the drawing is not selectable, so
    // `mode` is what says it is. A reach with no mode asks for a highlight
    // without saying what gets selected — the same half-declared shape a
    // column is refused for.
    expect(() => decode({ reach: 'downstream' })).toThrow()
    expect(() => decode({})).toThrow()
  })
})

/**
 * Which of a struct's properties carry a `description` on the NODE itself.
 *
 * It is the reason every leaf in `schema.ts` is written `annotate(...)` BEFORE
 * `pipe(check(...))` rather than the other way round.
 * `Schema.String.pipe(Schema.check(...), Schema.annotate({ description }))` —
 * the spelling `chart/data-source.ts` uses — lands the description on the
 * CHECK, where the node carries `null`. `schemaOptionTree` reads
 * `annotationOf(node, 'description')`, so that spelling publishes a blank
 * Description column on the design-system console's Configuration table.
 *
 * It reads the property signature's type node DIRECTLY, so it sees the REQUIRED
 * leaves only — an optional property's node is the `Schema.optional` wrapper,
 * and the description sits one level inside it. This probe returns `['kinds',
 * 'label']` on a struct whose three other keys are all annotated. That is a
 * limit of these three lines and not a defect in the schema — the console's own
 * reader unwraps the optional first, which is why the shipped `matrix`
 * publishes descriptions for optional fields too. Both assertions below are
 * therefore about required leaves, which is what their title says and why
 * `matrix` next door spells its own the same way.
 */
const describedKeys = (schema: { readonly ast: unknown }): readonly string[] =>
  (
    schema.ast as {
      readonly propertySignatures: readonly {
        readonly name: PropertyKey
        readonly type: { readonly annotations?: Readonly<Record<string, unknown>> }
      }[]
    }
  ).propertySignatures
    .filter((property) => property.type.annotations?.['description'] !== undefined)
    .map((property) => String(property.name))

describe('schema annotations survive on the NODE, not on the check', () => {
  test('the required leaves publish their description on the node — pinning the annotate-then-check order', () => {
    expect(describedKeys(GraphSystemSourceSchema)).toContain('endpoint')
    expect(describedKeys(GraphColumnSchema)).toEqual(['kinds', 'label'])
  })
})

describe('an unrecognised key is DROPPED, not refused', () => {
  /**
   * Observed behaviour, pinned rather than endorsed.
   *
   * `Schema.Struct` is not `strictKeys` here — the wire schemas under
   * `src/domain/models/api/` set that annotation and the app schema does not —
   * so a `rowsKey` written on a graph binding by an author reaching for the
   * shared rows-list vocabulary is silently discarded. The drawing still
   * renders, from the default `edges`, and nothing anywhere says the key was
   * ignored.
   *
   * It is pinned here because a reader of the DB-table refusal above would
   * otherwise reasonably assume the refusal covers both shapes. It does not:
   * the DB-table arm is genuinely refused, and a stray key is merely lost.
   */
  test('a shared-vocabulary key on the graph binding is stripped rather than rejected', () => {
    const result = Schema.decodeUnknownSync(GraphSystemSourceSchema)({
      endpoint: '/api/admin/organisation/graph',
      rowsKey: 'items',
    })
    expect(result).toEqual({ endpoint: '/api/admin/organisation/graph' })
    expect('rowsKey' in result).toBe(false)
  })
})
