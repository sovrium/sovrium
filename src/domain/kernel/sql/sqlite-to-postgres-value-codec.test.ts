/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  convertSqliteCell,
  postgresValueKind,
  readsThroughTextCast,
} from './sqlite-to-postgres-value-codec'

describe('postgresValueKind', () => {
  test('reads format_type() spellings, with and without modifiers', () => {
    expect(postgresValueKind('boolean')).toBe('boolean')
    expect(postgresValueKind('timestamp with time zone')).toBe('timestamptz')
    expect(postgresValueKind('timestamp(3) with time zone')).toBe('timestamptz')
    expect(postgresValueKind('timestamp without time zone')).toBe('timestamp')
    expect(postgresValueKind('time without time zone')).toBe('time')
    expect(postgresValueKind('date')).toBe('date')
    expect(postgresValueKind('jsonb')).toBe('json')
    expect(postgresValueKind('text[]')).toBe('array')
    expect(postgresValueKind('numeric(10,2)')).toBe('numeric')
    expect(postgresValueKind('vector(1536)')).toBe('vector')
    expect(postgresValueKind('bigint')).toBe('integer')
    expect(postgresValueKind('double precision')).toBe('float')
    expect(postgresValueKind('character varying(255)')).toBe('text')
    expect(postgresValueKind('tsvector')).toBe('text')
  })

  test('only decimals are read through a text cast', () => {
    expect(readsThroughTextCast('numeric')).toBe(true)
    expect(readsThroughTextCast('float')).toBe(false)
    expect(readsThroughTextCast('integer')).toBe(false)
  })
})

describe('convertSqliteCell', () => {
  test('NULL stays NULL for every kind', () => {
    expect(convertSqliteCell('boolean', null)).toEqual({ ok: true, value: undefined })
    expect(convertSqliteCell('json', null)).toEqual({ ok: true, value: undefined })
  })

  test('booleans come from 0 and 1, as numbers or safe integers', () => {
    expect(convertSqliteCell('boolean', 1n)).toEqual({ ok: true, value: 'true' })
    expect(convertSqliteCell('boolean', 0)).toEqual({ ok: true, value: 'false' })
    expect(convertSqliteCell('boolean', 2n).ok).toBe(false)
    expect(convertSqliteCell('boolean', 'yes').ok).toBe(false)
  })

  test('instants from epoch milliseconds are UTC', () => {
    expect(convertSqliteCell('timestamptz', 1_759_680_000_000n)).toEqual({
      ok: true,
      value: '2025-10-05T16:00:00.000Z',
    })
  })

  test('instants from text without a zone are read as UTC, never local time', () => {
    expect(convertSqliteCell('timestamptz', '2026-11-14 07:45:00')).toEqual({
      ok: true,
      value: '2026-11-14T07:45:00.000Z',
    })
    expect(convertSqliteCell('timestamptz', '2026-11-14T07:45:00.000Z')).toEqual({
      ok: true,
      value: '2026-11-14T07:45:00.000Z',
    })
    expect(convertSqliteCell('timestamptz', '2026-11-14T09:45:00+02:00')).toEqual({
      ok: true,
      value: '2026-11-14T07:45:00.000Z',
    })
  })

  test('a timestamp without zone drops the Z but keeps the UTC wall clock', () => {
    expect(convertSqliteCell('timestamp', 1_759_680_000_000)).toEqual({
      ok: true,
      value: '2025-10-05T16:00:00.000',
    })
  })

  test('an instant that is not one is a problem, not NULL', () => {
    expect(convertSqliteCell('timestamptz', 'tomorrow')).toEqual({
      ok: false,
      problem: 'is not a date and time',
    })
  })

  test('dates and times are ISO text', () => {
    expect(convertSqliteCell('date', '2026-11-14')).toEqual({ ok: true, value: '2026-11-14' })
    expect(convertSqliteCell('date', '14/11/2026').ok).toBe(false)
    expect(convertSqliteCell('time', '07:45:00')).toEqual({ ok: true, value: '07:45:00' })
    expect(convertSqliteCell('time', 'morning').ok).toBe(false)
  })

  test('JSON must parse, and keeps its exact text', () => {
    expect(convertSqliteCell('json', '{"tiers":3,"fragile":true}')).toEqual({
      ok: true,
      value: '{"tiers":3,"fragile":true}',
    })
    expect(convertSqliteCell('json', 'tiers: 3, fragile')).toEqual({
      ok: false,
      problem: 'is not valid JSON',
    })
    expect(convertSqliteCell('json', '"a\\u0000b"').ok).toBe(false)
  })

  test('the JSON null is JSON', () => {
    expect(convertSqliteCell('json', 'null')).toEqual({ ok: true, value: 'null' })
  })

  test('lists become PostgreSQL array literals, quoting what needs it', () => {
    expect(convertSqliteCell('array', '["gluten-free","gift"]')).toEqual({
      ok: true,
      value: '{"gluten-free","gift"}',
    })
    expect(convertSqliteCell('array', '["say \\"hi\\"","a\\\\b",null]')).toEqual({
      ok: true,
      value: '{"say \\"hi\\"","a\\\\b",NULL}',
    })
    expect(convertSqliteCell('array', 'gift').ok).toBe(false)
  })

  test('a list the sign-in library stored encoded twice becomes the same array literal', () => {
    const stored = JSON.stringify(JSON.stringify(['http://127.0.0.1:33418/callback']))
    expect(convertSqliteCell('array', stored)).toEqual({
      ok: true,
      value: '{"http://127.0.0.1:33418/callback"}',
    })
    expect(convertSqliteCell('array', JSON.stringify('gift')).ok).toBe(false)
  })

  test('durations are seconds', () => {
    expect(convertSqliteCell('interval', 5400n)).toEqual({ ok: true, value: '5400 seconds' })
    expect(convertSqliteCell('interval', '1h30').ok).toBe(false)
  })

  test('decimals keep the text SQLite rendered', () => {
    expect(convertSqliteCell('numeric', '1284.6')).toEqual({ ok: true, value: '1284.6' })
    expect(convertSqliteCell('numeric', '0.30000000000000004')).toEqual({
      ok: true,
      value: '0.30000000000000004',
    })
    expect(convertSqliteCell('numeric', 'n/a').ok).toBe(false)
  })

  test('a long run of digits that is not a number is refused in linear time', () => {
    const started = performance.now()
    expect(convertSqliteCell('numeric', `${'1'.repeat(200_000)}x`).ok).toBe(false)
    expect(convertSqliteCell('numeric', `${'1'.repeat(200_000)}.5e3`).ok).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('integers keep their full width', () => {
    expect(convertSqliteCell('integer', 9_007_199_254_740_993n)).toEqual({
      ok: true,
      value: '9007199254740993',
    })
    expect(convertSqliteCell('integer', 1.5).ok).toBe(false)
  })

  test('blobs stay bytes, and embeddings become pgvector text', () => {
    const bytes = new Uint8Array([0, 1, 255])
    expect(convertSqliteCell('bytea', bytes)).toEqual({ ok: true, value: bytes })
    expect(convertSqliteCell('bytea', 'text').ok).toBe(false)
    const floats = new Uint8Array(new Float32Array([0.5, -1, 2]).buffer)
    expect(convertSqliteCell('vector', floats)).toEqual({ ok: true, value: '[0.5,-1,2]' })
    expect(convertSqliteCell('vector', new Uint8Array([1, 2, 3])).ok).toBe(false)
  })

  test('points, UUIDs and text', () => {
    expect(convertSqliteCell('point', '(2.35,48.85)')).toEqual({ ok: true, value: '(2.35,48.85)' })
    expect(convertSqliteCell('point', 'Paris').ok).toBe(false)
    expect(convertSqliteCell('uuid', '0e7b8c1a-4c3e-4f6a-9d2b-1a2b3c4d5e6f').ok).toBe(true)
    expect(convertSqliteCell('uuid', 'not-a-uuid').ok).toBe(false)
    expect(convertSqliteCell('uuid', 'D9894BA2F39C6A15B22415C8F670B552')).toEqual({
      ok: true,
      value: 'd9894ba2-f39c-6a15-b224-15c8f670b552',
    })
    expect(convertSqliteCell('uuid', 'd9894ba2f39c6a15b22415c8f670b55').ok).toBe(false)
    expect(convertSqliteCell('text', 42n)).toEqual({ ok: true, value: '42' })
    expect(convertSqliteCell('text', new Uint8Array([1])).ok).toBe(false)
  })
})
