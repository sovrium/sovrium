/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeSafe, decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  organisationBlastRadiusSchema,
  organisationFindingSchema,
  organisationFindingsBySeveritySchema,
} from './findings'

const finding = {
  id: 'f_public_write_invoices',
  kind: 'public-write',
  severity: 'critical',
  blastRadius: 'unbounded',
  subjects: ['invoices'],
  message: 'The widest write in the app is unauthenticated.',
  nodes: ['table:invoices'],
} as const

const decodeFinding = decodeSafe(organisationFindingSchema)

describe('organisationFindingSchema', () => {
  test('a finding with every field decodes unchanged', () => {
    expect(decodeOrThrow(organisationFindingSchema)(finding)).toEqual(finding)
  })

  test('a kind or a severity outside the closed sets is rejected', () => {
    expect(decodeFinding({ ...finding, kind: 'private-read' }).success).toBe(false)
    expect(decodeFinding({ ...finding, severity: 'info' }).success).toBe(false)
  })

  test('an empty `subjects`, `nodes` or `message` is rejected — a producer bug, not a quieter finding', () => {
    expect(decodeFinding({ ...finding, subjects: [] }).success).toBe(false)
    expect(decodeFinding({ ...finding, nodes: [] }).success).toBe(false)
    expect(decodeFinding({ ...finding, nodes: [''] }).success).toBe(false)
    expect(decodeFinding({ ...finding, message: '' }).success).toBe(false)
  })

  test('an excess key is rejected — the `strictKeys` gate', () => {
    expect(decodeFinding({ ...finding, email: 'lea@example.com' }).success).toBe(false)
  })
})

describe('organisationBlastRadiusSchema', () => {
  const decode = decodeSafe(organisationBlastRadiusSchema)

  test('a non-negative integer and the `unbounded` literal decode', () => {
    expect(decode(0).success).toBe(true)
    expect(decode(7).success).toBe(true)
    expect(decode('unbounded').success).toBe(true)
  })

  test('a negative, fractional or other-string radius is rejected', () => {
    expect(decode(-1).success).toBe(false)
    expect(decode(1.5).success).toBe(false)
    expect(decode('infinite').success).toBe(false)
  })
})

describe('organisationFindingsBySeveritySchema', () => {
  const decode = decodeSafe(organisationFindingsBySeveritySchema)

  test('three non-negative counts decode', () => {
    expect(decode({ critical: 0, warning: 2, notice: 1 }).success).toBe(true)
  })

  test('a missing, negative or excess count is rejected', () => {
    expect(decode({ critical: 0, warning: 2 }).success).toBe(false)
    expect(decode({ critical: -1, warning: 2, notice: 1 }).success).toBe(false)
    expect(decode({ critical: 0, warning: 2, notice: 1, info: 0 }).success).toBe(false)
  })
})
