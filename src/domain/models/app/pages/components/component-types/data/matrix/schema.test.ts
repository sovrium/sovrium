/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  MatrixAxisSchema,
  MatrixCellFlagSchema,
  MatrixCellSchema,
  MatrixDataSourceSchema,
  MatrixGlyphSchema,
  MatrixSortDirectionSchema,
  MatrixSystemSourceSchema,
} from './schema'

describe('MatrixSystemSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(MatrixSystemSourceSchema)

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
    // The defaults are `nodes` / `edges`, so the shipped consumer could omit
    // them entirely. Proving the endpoint-only shape decodes is what keeps the
    // documented defaults reachable rather than decorative.
    const result = decode({ endpoint: '/api/admin/organisation/graph' })
    expect(result.endpoint).toBe('/api/admin/organisation/graph')
    expect(result.nodesKey).toBeUndefined()
    expect(result.edgesKey).toBeUndefined()
  })

  test('refuses a missing endpoint and an empty one', () => {
    // A binding with no endpoint has nothing to read; an empty string resolves
    // to the page's own URL, which would render the HTML document as a graph.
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

describe('MatrixDataSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(MatrixDataSourceSchema)

  test('accepts the graph binding', () => {
    const result = decode({ system: { endpoint: '/api/admin/organisation/graph' } })
    expect('system' in result ? result.system.endpoint : undefined).toBe(
      '/api/admin/organisation/graph'
    )
  })

  test('refuses a DB-table binding outright', () => {
    // NOT an oversight and not a gap: a matrix over DB rows has no defined
    // meaning — nothing in a table says which rows are the axes — so the arm
    // would decode and then render nothing. Refusing here is what stops that
    // silence. This test is the pin on that decision.
    expect(() => decode({ table: 'invoices' })).toThrow()
  })
})

describe('MatrixSortDirectionSchema', () => {
  test('accepts both directions and refuses a third', () => {
    // Closed because a direction is PLATFORM vocabulary — every ordered thing
    // has one — where the field being sorted is the bound graph's own word.
    expect(Schema.decodeSync(MatrixSortDirectionSchema)('asc')).toBe('asc')
    expect(Schema.decodeSync(MatrixSortDirectionSchema)('desc')).toBe('desc')
    expect(() => Schema.decodeUnknownSync(MatrixSortDirectionSchema)('descending')).toThrow()
  })
})

describe('MatrixAxisSchema', () => {
  const decode = Schema.decodeUnknownSync(MatrixAxisSchema)

  test('accepts the row axis of the board of record', () => {
    const result = decode({
      kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'],
      groupBy: 'family',
    })
    expect(result.kinds).toEqual(['table', 'page', 'form', 'bucket', 'agent-resource'])
    expect(result.groupBy).toBe('family')
  })

  test('accepts the column axis of the board of record, ordered descending', () => {
    const result = decode({
      kinds: ['role', 'team', 'open'],
      sortBy: 'level',
      sortDirection: 'desc',
    })
    expect(result.sortBy).toBe('level')
    expect(result.sortDirection).toBe('desc')
  })

  test('accepts EVERY key on EITHER axis — the two are one shape', () => {
    // The symmetry `KanbanSwimlanesSchema` has too. A grid that groups its
    // columns and sorts its rows is a config change, not a schema change, so
    // the same struct has to take the whole vocabulary both ways.
    const grouped = decode({
      kinds: ['role'],
      groupBy: 'family',
      sortBy: 'level',
      sortDirection: 'asc',
    })
    expect(grouped.groupBy).toBe('family')
    expect(grouped.sortBy).toBe('level')
  })

  test('accepts an empty axis declaration — every key is optional', () => {
    expect(decode({})).toEqual({})
  })

  test('keeps the graph vocabulary OPEN — an unknown node kind and field decode', () => {
    // The boundary this schema exists to defend. `family` and `level` are
    // `/api/admin/organisation/graph`'s words, not the platform's; closing them
    // would mean a second endpoint with a different node vocabulary could not
    // be drawn at all. A kind nobody has heard of must therefore decode.
    const result = decode({ kinds: ['spacecraft'], groupBy: 'fleet', sortBy: 'tonnage' })
    expect(result.kinds).toEqual(['spacecraft'])
    expect(result.groupBy).toBe('fleet')
  })

  test('refuses an empty `kinds` list and an empty kind inside it', () => {
    // `kinds: []` reads as "admit nothing", which is an empty grid spelled as a
    // filter — absence already means "admit everything", so the empty array has
    // no reading of its own.
    expect(() => decode({ kinds: [] })).toThrow()
    expect(() => decode({ kinds: [''] })).toThrow()
  })

  test('refuses an empty groupBy / sortBy rather than treating it as absent', () => {
    expect(() => decode({ groupBy: '' })).toThrow()
    expect(() => decode({ sortBy: '' })).toThrow()
  })
})

describe('MatrixGlyphSchema', () => {
  test('accepts the three the renderer draws and refuses a fourth', () => {
    // Closed because the renderer enumerates them: an unrecognised glyph is a
    // cell it has no drawing for, and decoding it would ship an empty grid.
    for (const glyph of ['quadrant', 'filled', 'ops-label'] as const) {
      expect(Schema.decodeSync(MatrixGlyphSchema)(glyph)).toBe(glyph)
    }
    expect(() => Schema.decodeUnknownSync(MatrixGlyphSchema)('sparkle')).toThrow()
  })
})

describe('MatrixCellFlagSchema', () => {
  const decode = Schema.decodeUnknownSync(MatrixCellFlagSchema)

  test('accepts a field paired with the word the twin uses for it', () => {
    const result = decode({ field: 'viaOpenRung', label: 'granted through the open rung' })
    expect(result.field).toBe('viaOpenRung')
    expect(result.label).toBe('granted through the open rung')
  })

  test('refuses each half alone', () => {
    // A `field` with no `label` is a mark a screen-reader user cannot read; a
    // `label` with no `field` is a word attached to nothing. Neither
    // half has a valid reading, so neither is expressible.
    expect(() => decode({ field: 'viaOpenRung' })).toThrow()
    expect(() => decode({ label: 'granted through the open rung' })).toThrow()
  })
})

describe('MatrixCellSchema', () => {
  const decode = Schema.decodeUnknownSync(MatrixCellSchema)

  test('accepts the cell declaration of the board of record', () => {
    const result = decode({
      from: 'edges',
      kind: 'grant',
      glyph: 'quadrant',
      opsField: 'ops',
      flag: { field: 'viaOpenRung', label: 'granted through the open rung' },
    })
    expect(result.kind).toBe('grant')
    expect(result.glyph).toBe('quadrant')
    expect(result.opsField).toBe('ops')
    expect(result.flag?.field).toBe('viaOpenRung')
  })

  test('accepts an empty cell declaration — every key is optional', () => {
    expect(decode({})).toEqual({})
  })

  test('keeps the edge vocabulary OPEN', () => {
    // `grant` and `ops` are the bound graph's words. A different graph naming
    // its edges `uses` and carrying its letters on `perms` must decode.
    const result = decode({ kind: 'uses', opsField: 'perms' })
    expect(result.kind).toBe('uses')
    expect(result.opsField).toBe('perms')
  })

  test('refuses a glyph the renderer cannot draw', () => {
    expect(() => decode({ glyph: 'sparkle' })).toThrow()
  })

  test('refuses empty open-string keys', () => {
    expect(() => decode({ from: '' })).toThrow()
    expect(() => decode({ kind: '' })).toThrow()
    expect(() => decode({ opsField: '' })).toThrow()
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
    expect(describedKeys(MatrixSystemSourceSchema)).toContain('endpoint')
    expect(describedKeys(MatrixCellFlagSchema)).toEqual(['field', 'label'])
  })
})

describe('an unrecognised key is DROPPED, not refused', () => {
  /**
   * Observed behaviour, pinned rather than endorsed.
   *
   * `Schema.Struct` is not `strictKeys` here — the wire schemas under
   * `src/domain/models/api/` set that annotation and the app schema does not —
   * so a `rowsKey` written on a matrix binding by an author reaching for the
   * shared rows-list vocabulary is silently discarded. The grid still renders,
   * from the default `edges`, and nothing anywhere says the key was ignored.
   *
   * It is pinned here because a reader of the override test above would
   * otherwise reasonably assume the refusal covers both shapes. It does not:
   * the DB-table arm is genuinely refused, and a stray key is merely lost.
   */
  test('a shared-vocabulary key on the graph binding is stripped rather than rejected', () => {
    const result = Schema.decodeUnknownSync(MatrixSystemSourceSchema)({
      endpoint: '/api/admin/organisation/graph',
      rowsKey: 'items',
    })
    expect(result).toEqual({ endpoint: '/api/admin/organisation/graph' })
    expect('rowsKey' in result).toBe(false)
  })
})
