/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  configDeclarationFamilySchema,
  configDeclarationSchema,
  configDeclarationsResponseSchema,
  configReflectionResponseSchema,
  type ConfigReflectionResponse,
  configDeclarationsQuerySchema,
} from './reflection'

const REFLECTION = {
  appJson: '{\n  "name": "partner-app"\n}',
  declarationCount: 5,
  tableCount: 4,
  pageCount: 1,
  formCount: 0,
  automationCount: 0,
  agentCount: 0,
  bucketCount: 0,
  connectionCount: 0,
  generatedAt: '2026-09-06T10:00:00.000Z',
} satisfies ConfigReflectionResponse

describe('configDeclarationFamilySchema', () => {
  test.each(['tables', 'pages', 'forms', 'automations', 'agents', 'buckets', 'connections'])(
    'accepts the %s family',
    (family) => {
      expect(decodeOrThrow(configDeclarationFamilySchema)(family)).toBe(family)
    }
  )

  test('rejects a family the tree does not walk', () => {
    // A closed set, so a typo in the `family` query param is a decode error
    // naming the seven legal values — not an empty tree an operator reads as
    // "this instance declares nothing".
    expect(() => decodeOrThrow(configDeclarationFamilySchema)('table')).toThrow()
  })
})

describe('configDeclarationSchema', () => {
  test('accepts a table declaration with its field list as the detail', () => {
    const parsed = decodeOrThrow(configDeclarationSchema)({
      family: 'tables',
      label: 'clients',
      detail: 'email · name',
    })
    expect(parsed.label).toBe('clients')
    expect(parsed.detail).toBe('email · name')
  })

  test('accepts a declaration with no second level to show', () => {
    const parsed = decodeOrThrow(configDeclarationSchema)({ family: 'buckets', label: 'invoices' })
    expect(parsed.detail).toBeUndefined()
  })

  test('accepts a present-but-undefined detail', () => {
    // `optionalField`, not `optionalKey`. A TypeScript config writing `detail:
    // undefined` explicitly must not be a 500 on the way out — the
    // exact-optional half rejects a present `undefined`, so a NULL column would
    // become a 500.
    const parsed = decodeOrThrow(configDeclarationSchema)({
      family: 'pages',
      label: '/dashboard',
      detail: undefined,
    })
    expect(parsed.detail).toBeUndefined()
  })
})

describe('configDeclarationsResponseSchema', () => {
  test('accepts a family with declarations', () => {
    const parsed = decodeOrThrow(configDeclarationsResponseSchema)({
      declarations: [{ family: 'tables', label: 'clients' }],
      total: 1,
    })
    expect(parsed.total).toBe(1)
  })

  test('accepts a family the config does not declare', () => {
    const parsed = decodeOrThrow(configDeclarationsResponseSchema)({ declarations: [], total: 0 })
    expect(parsed.declarations).toEqual([])
  })
})

describe('configReflectionResponseSchema', () => {
  test('accepts the record of a four-table instance', () => {
    expect(decodeOrThrow(configReflectionResponseSchema)(REFLECTION)).toEqual(REFLECTION)
  })

  test('accepts an instance that declares nothing at all', () => {
    const parsed = decodeOrThrow(configReflectionResponseSchema)({
      ...REFLECTION,
      appJson: '{}',
      declarationCount: 0,
      tableCount: 0,
      pageCount: 0,
    })
    expect(parsed.declarationCount).toBe(0)
  })

  test('rejects a missing serialized configuration', () => {
    const { appJson: _dropped, ...withoutJson } = REFLECTION
    expect(() => decodeOrThrow(configReflectionResponseSchema)(withoutJson)).toThrow()
  })

  test('keeps every family count FLAT, because the gate that reads one names a single field', () => {
    // `visibility.record` is `{ field, ...operators }` with no path syntax. A
    // nested `counts: { tables: 4 }` would be unreachable by the gate deciding
    // whether the Tables heading renders — and a heading must never stand over
    // an empty box.
    //
    // Also the facts-not-strings rule structural guard: `appJson` is the ONE string here, and
    // it is admitted as a mechanical serialization. A `provenanceText` or an
    // `emptyMessage` would be the console's own words and is refused.
    // `startsLabel` is the one reading admitted beside it, on the same footing
    // as a run's `stepsLabel`: a count read with its plural in the operator's
    // language, which a config cannot pluralise — not a sentence of the console.
    const fields = Object.keys(configReflectionResponseSchema.fields).sort()
    expect(fields).toEqual([
      'agentCount',
      'appJson',
      'automationCount',
      'bucketCount',
      'connectionCount',
      'declarationCount',
      'formCount',
      'generatedAt',
      'pageCount',
      'startsLabel',
      'tableCount',
    ])
  })

  test('carries the ledger start count as one phrase, absent until the read composes it', () => {
    expect(
      decodeOrThrow(configReflectionResponseSchema)({ ...REFLECTION, startsLabel: '18 démarrages' })
        .startsLabel
    ).toBe('18 démarrages')
    expect(() =>
      decodeOrThrow(configReflectionResponseSchema)({ ...REFLECTION, startsLabel: '' })
    ).toThrow()
  })

  test('publishes one count per family the tree walks', () => {
    // The two lists have to agree, or a heading silently gates on `undefined` —
    // which `matchesConditionOperators` coerces to the string "undefined" and
    // never matches, so that family would simply never render with nothing
    // anywhere saying why. The family names are asserted against the schema
    // above; this pins that each has a published count to gate on.
    const families = [
      'tables',
      'pages',
      'forms',
      'automations',
      'agents',
      'buckets',
      'connections',
    ] as const
    const published = Object.keys(configReflectionResponseSchema.fields)
    const missing = families.filter(
      (family) => !published.includes(`${family.replace(/s$/, '')}Count`)
    )
    expect(missing).toEqual([])
  })
})

describe('configDeclarationsQuerySchema', () => {
  test('accepts every family and the omitted one', () => {
    for (const family of [
      'tables',
      'pages',
      'forms',
      'automations',
      'agents',
      'buckets',
      'connections',
    ] as const) {
      expect(decodeOrThrow(configDeclarationsQuerySchema)({ family })).toEqual({ family })
    }
    expect(decodeOrThrow(configDeclarationsQuerySchema)({})).toEqual({})
  })

  test('rejects an unknown family, which the route answers 400', () => {
    expect(decodeSafe(configDeclarationsQuerySchema)({ family: 'table' }).success).toBe(false)
  })
})
