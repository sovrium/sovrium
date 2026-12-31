/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { email, isoDateTime, looseIsoDateOrDateTime } from './formats'

const accepts = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(isoDateTime())(value))

describe('isoDateTime', () => {
  test('accepts an offset-bearing millisecond timestamp', () => {
    expect(accepts('2026-09-03T12:34:56.789Z')).toBe(true)
    expect(accepts('2026-09-03T12:34:56.789+02:00')).toBe(true)
  })

  test('rejects the shapes z.iso.datetime({ offset: true, precision: 3 }) rejected', () => {
    expect(accepts('2026-09-03')).toBe(false)
    expect(accepts('2026-09-03T12:34:56Z')).toBe(false) // no milliseconds
    expect(accepts('2026-09-03T12:34:56.789')).toBe(false) // no offset
    expect(accepts('not a date')).toBe(false)
  })

  test('VALIDATES at runtime while staying invisible to JSON Schema', () => {
    // The whole point of the module. A bare `format` annotation reaches the
    // document but rejects nothing. A regex `check` rejects but also emits
    // `pattern`, changing the published document. Only a filter does both.
    const emitted = Schema.toJsonSchemaDocument(Schema.Struct({ t: isoDateTime() })).schema as {
      properties: { t: Record<string, unknown> }
    }

    expect(emitted.properties.t).toEqual({ type: 'string', format: 'date-time' })
    expect(accepts('nope')).toBe(false)
  })

  test('annotations reach the NODE, not the check', () => {
    // Effect attaches `.annotate()` to whatever it is called on, so annotating a
    // checked schema buries the description inside the filter where the document
    // never sees it. Taking annotations up front is what prevents that.
    const emitted = Schema.toJsonSchemaDocument(
      Schema.Struct({ t: isoDateTime({ description: 'When it happened' }) })
    ).schema as { properties: { t: Record<string, unknown> } }

    expect(emitted.properties.t['description']).toBe('When it happened')
  })
})

const takes = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(looseIsoDateOrDateTime())(value))

describe('looseIsoDateOrDateTime', () => {
  test('accepts a calendar day', () => {
    expect(takes('2026-10-17')).toBe(true)
  })

  test('accepts every date-time looseIsoDateTime accepts', () => {
    expect(takes('2026-10-17T00:00:00Z')).toBe(true)
    expect(takes('2026-10-17T08:30:00.123+02:00')).toBe(true)
    expect(takes('2026-10-17T08:30:00')).toBe(true) // offset optional
  })

  test('rejects anything that is neither', () => {
    expect(takes('17/10/2026')).toBe(false)
    expect(takes('2026-10')).toBe(false)
    expect(takes('2026-10-17T')).toBe(false)
    expect(takes('2026-10-17 08:30:00')).toBe(false)
    expect(takes('last-week')).toBe(false)
  })

  test('publishes its own format, never date-time, so a generated client does not refuse a day', () => {
    const emitted = Schema.toJsonSchemaDocument(
      Schema.Struct({ from: looseIsoDateOrDateTime({ description: 'Start of the period' }) })
    ).schema as { properties: { from: Record<string, unknown> } }

    expect(emitted.properties.from).toEqual({
      type: 'string',
      format: 'date-or-date-time',
      description: 'Start of the period',
    })
  })
})

const fits = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(email())(value))

describe('email', () => {
  test('accepts an address and refuses one longer than 254 characters', () => {
    expect(fits('ada@example.org')).toBe(true)
    expect(fits('ada@localhost')).toBe(false)
    expect(fits(`${'a'.repeat(250)}@example.org`)).toBe(false)
  })

  test('stays invisible to JSON Schema: only the format annotation reaches the document', () => {
    const document = Schema.toJsonSchemaDocument(email())
    expect(JSON.stringify(document)).not.toContain('pattern')
    expect(JSON.stringify(document)).toContain('"format":"email"')
  })
})
