/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ACCEPTABLE_FINDING_KINDS, DecisionAcceptanceSchema } from './accepts'
import { DecisionSchema } from './decision'

const decode = Schema.decodeUnknownSync(DecisionAcceptanceSchema)

describe('DecisionAcceptanceSchema', () => {
  test.each([
    ['table', 'price-list'],
    ['form', 'quote-request'],
    ['page', 'pricing'],
    ['bucket', 'brochures'],
  ])('accepts a finding about a %s', (resource, name) => {
    expect(decode({ finding: 'public-write', [resource]: name })).toEqual({
      finding: 'public-write',
      [resource]: name,
    } as never)
  })

  test.each([...ACCEPTABLE_FINDING_KINDS])('accepts the %s kind', (finding) => {
    expect(decode({ finding, table: 'price-list' }).finding).toBe(finding)
  })

  test('refuses a finding kind that is not a permission choice', () => {
    expect(() => decode({ finding: 'single-bridge', table: 'price-list' })).toThrow()
  })

  test('refuses an acceptance that names no resource', () => {
    expect(() => decode({ finding: 'public-write' })).toThrow()
  })

  test('refuses an empty resource name', () => {
    expect(() => decode({ finding: 'open-rung-read', table: '' })).toThrow()
  })
})

describe('DecisionSchema accepts', () => {
  const record = {
    id: 'ADR-004',
    title: 'The quote form is open to anyone',
    status: 'accepted',
    date: '2026-11-20',
    deciders: ['Léa Fontaine'],
    touches: ['forms › quote-request'],
    context: 'Prospects ask for a quote before they have an account.',
    decision: 'The quote form accepts submissions from visitors who are not signed in.',
    consequences: 'Spam is filtered by the form’s own checks; the console stops flagging it.',
  } as const

  test('is optional', () => {
    expect(Schema.decodeSync(DecisionSchema)(record).accepts).toBeUndefined()
  })

  test('round-trips the findings a decision accepts', () => {
    const accepts = [{ finding: 'public-write', form: 'quote-request' }]
    expect(Schema.decodeUnknownSync(DecisionSchema)({ ...record, accepts }).accepts).toEqual(
      accepts as never
    )
  })
})
