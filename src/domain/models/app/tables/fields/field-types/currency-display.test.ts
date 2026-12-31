/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  CurrencyCodeSchema,
  CurrencyNegativeFormatSchema,
  CurrencyPrecisionSchema,
  CurrencySymbolPositionSchema,
  CurrencyThousandsSeparatorSchema,
} from './currency-display'

describe('CurrencyCodeSchema', () => {
  const decode = Schema.decodeUnknownSync(CurrencyCodeSchema)

  test('should accept an ISO 4217 three-letter uppercase code', () => {
    expect(decode('EUR')).toBe('EUR')
    expect(decode('USD')).toBe('USD')
    expect(decode('JPY')).toBe('JPY')
  })

  test('should reject a lowercase code', () => {
    expect(() => decode('eur')).toThrow()
  })

  test('should reject a code that is not three characters', () => {
    expect(() => decode('EU')).toThrow()
    expect(() => decode('EURO')).toThrow()
  })

  test('should reject digits and symbols', () => {
    expect(() => decode('E1R')).toThrow()
    expect(() => decode('€€€')).toThrow()
  })
})

describe('CurrencyPrecisionSchema', () => {
  const decode = Schema.decodeUnknownSync(CurrencyPrecisionSchema)

  test('should accept the documented 0-10 range at both ends', () => {
    expect(decode(0)).toBe(0)
    expect(decode(10)).toBe(10)
  })

  test('should reject values outside 0-10', () => {
    expect(() => decode(-1)).toThrow()
    expect(() => decode(11)).toThrow()
  })

  test('should reject a non-integer', () => {
    expect(() => decode(2.5)).toThrow()
  })
})

describe('CurrencySymbolPositionSchema', () => {
  test('should accept only the two declared positions', () => {
    const decode = Schema.decodeUnknownSync(CurrencySymbolPositionSchema)
    expect(decode('before')).toBe('before')
    expect(decode('after')).toBe('after')
    expect(() => decode('above')).toThrow()
  })
})

describe('CurrencyNegativeFormatSchema', () => {
  test('should accept only the two declared negative formats', () => {
    const decode = Schema.decodeUnknownSync(CurrencyNegativeFormatSchema)
    expect(decode('minus')).toBe('minus')
    expect(decode('parentheses')).toBe('parentheses')
    expect(() => decode('brackets')).toThrow()
  })
})

describe('CurrencyThousandsSeparatorSchema', () => {
  test('should accept only the four declared separators', () => {
    const decode = Schema.decodeUnknownSync(CurrencyThousandsSeparatorSchema)
    // `as const` so the loop variable keeps the literal type `decode` returns;
    // a widened `string` makes `toBe` reject its own argument.
    for (const value of ['comma', 'period', 'space', 'none'] as const) {
      expect(decode(value)).toBe(value)
    }
    expect(() => decode('apostrophe')).toThrow()
  })
})

/**
 * These definitions are shared by `currency-field.ts` and `formula` rather than
 * copied. Sharing them is only safe if it is invisible to the published JSON
 * Schema, and one way silently breaks it: a refinement pipeline whose
 * `Schema.annotate` does not come LAST loses its `description`, rewriting text
 * every published doc page quotes.
 *
 * So this asserts the annotation survived the refinements, not merely that one
 * exists somewhere in the pipeline.
 */
/**
 * `Schema.toJsonSchemaDocument` returns a `{dialect, schema, definitions}`
 * DOCUMENT WRAPPER rather than a bare JSON Schema, and hoists named subschemas
 * into `definitions` — so `document.schema` is frequently a lone `$ref`. It is
 * resolved here: returning the wrapper's `schema` verbatim would assert against
 * `{$ref}` and pass vacuously on `undefined`.
 *
 * Every check is rendered as an `allOf` branch, which holds the annotation
 * attached to that check:
 *
 * { type: 'string', allOf: [ {minLength:3}, {pattern:'…', description:'…'} ] }
 *
 * Merging the branches keeps this test on its question — that the annotation
 * survives the refinement pipeline — while the *reachability* question is
 * answered where it belongs, against the published artifact.
 */
const jsonSchemaOf = (schema: Schema.Top): Record<string, unknown> => {
  const document = Schema.toJsonSchemaDocument(schema)
  const root = document.schema as unknown as Record<string, unknown>
  const ref = root['$ref']
  const resolved =
    typeof ref === 'string'
      ? ((document.definitions as Record<string, unknown>)[ref.replace('#/$defs/', '')] as
          Record<string, unknown> | undefined)
      : root
  if (resolved === undefined) throw new Error(`unresolvable $ref in test helper: ${String(ref)}`)

  const allOf = resolved['allOf']
  if (!Array.isArray(allOf)) return resolved
  return allOf.reduce<Record<string, unknown>>(
    (acc, branch) => (typeof branch === 'object' && branch !== null ? { ...acc, ...branch } : acc),
    resolved
  )
}

describe('published annotations survive the refinement pipelines', () => {
  test('the currency code keeps its description and examples through length + pattern', () => {
    const json = jsonSchemaOf(CurrencyCodeSchema)
    expect(json['description']).toBe('ISO 4217 three-letter currency code (e.g., USD, EUR, GBP)')
    expect(json['examples']).toEqual(['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD'])
  })

  test('precision keeps its description through the Int + range refinements', () => {
    const json = jsonSchemaOf(CurrencyPrecisionSchema)
    expect(json['description']).toBe(
      'Number of decimal places (0-10, default: 2 for most currencies)'
    )
  })

  test('each literal set keeps its description', () => {
    expect(jsonSchemaOf(CurrencySymbolPositionSchema)['description']).toBe(
      'Position of currency symbol relative to the amount'
    )
    expect(jsonSchemaOf(CurrencyNegativeFormatSchema)['description']).toBe(
      'Format for displaying negative amounts'
    )
    expect(jsonSchemaOf(CurrencyThousandsSeparatorSchema)['description']).toBe(
      'Character used to separate thousands. When omitted, amounts are grouped in the page language (a comma in the records API); `none` switches grouping off'
    )
  })
})
