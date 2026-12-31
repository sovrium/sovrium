/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectDecisionRegisterViolations } from './decisions-validation'

const record = (partial: Readonly<Record<string, unknown>>) =>
  ({ id: 'ADR-001', status: 'accepted', ...partial }) as {
    readonly id: string
    readonly status: string
    readonly supersedes?: string
    readonly supersededBy?: string
  }

/** A well-formed two-record supersession, both ends authored and agreeing. */
const PAIR = [
  record({ id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-007' }),
  record({ id: 'ADR-007', status: 'accepted', supersedes: 'ADR-002' }),
]

describe('collectDecisionRegisterViolations', () => {
  test('a well-formed register has no violations', () => {
    expect(collectDecisionRegisterViolations(PAIR)).toEqual([])
  })

  test('an empty register has no violations', () => {
    expect(collectDecisionRegisterViolations([])).toEqual([])
  })

  test('a register with no lineage at all has no violations', () => {
    expect(
      collectDecisionRegisterViolations([record({ id: 'ADR-005' }), record({ id: 'ADR-010' })])
    ).toEqual([])
  })

  test('two records claiming one id are refused, naming it once', () => {
    const violations = collectDecisionRegisterViolations([
      record({ id: 'ADR-005' }),
      record({ id: 'ADR-005' }),
    ])
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('ADR-005')
  })

  test('a link naming an undeclared id is refused, naming that id', () => {
    const [violation] = collectDecisionRegisterViolations([
      record({ id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-099' }),
    ])
    expect(violation).toContain('ADR-099')
  })

  // An operator handed only one id still has to go looking for the other.
  test('a one-sided link is refused, naming both ends', () => {
    const [violation] = collectDecisionRegisterViolations([
      record({ id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-007' }),
      record({ id: 'ADR-007', status: 'accepted' }),
    ])
    expect(violation).toContain('ADR-002')
    expect(violation).toContain('ADR-007')
  })

  test('a record naming itself is refused', () => {
    const [violation] = collectDecisionRegisterViolations([
      record({ id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-002' }),
    ])
    expect(violation).toContain('itself')
  })

  test('supersededBy on a record that is not superseded is refused', () => {
    const [violation] = collectDecisionRegisterViolations([
      record({ id: 'ADR-002', status: 'accepted', supersededBy: 'ADR-007' }),
      record({ id: 'ADR-007', status: 'accepted', supersedes: 'ADR-002' }),
    ])
    expect(violation).toContain('ADR-002')
    expect(violation).toContain('accepted')
  })

  // The honest record of a decision that was abandoned rather than replaced.
  test('a superseded record with no supersededBy is ALLOWED', () => {
    expect(
      collectDecisionRegisterViolations([record({ id: 'ADR-002', status: 'superseded' })])
    ).toEqual([])
  })

  test('a two-record supersession cycle is refused', () => {
    const violations = collectDecisionRegisterViolations([
      record({
        id: 'ADR-002',
        status: 'superseded',
        supersedes: 'ADR-007',
        supersededBy: 'ADR-007',
      }),
      record({
        id: 'ADR-007',
        status: 'superseded',
        supersedes: 'ADR-002',
        supersededBy: 'ADR-002',
      }),
    ])
    expect(violations.some((violation) => violation.includes('cycle'))).toBe(true)
  })

  test('a three-record cycle is refused too', () => {
    const violations = collectDecisionRegisterViolations([
      record({ id: 'A', status: 'superseded', supersedes: 'B' }),
      record({ id: 'B', status: 'superseded', supersedes: 'C' }),
      record({ id: 'C', status: 'superseded', supersedes: 'A' }),
    ])
    expect(violations.some((violation) => violation.includes('cycle'))).toBe(true)
  })

  // A chain is not a cycle: three decisions replacing one another in order is
  // the shape the register exists to record.
  test('a straight three-record chain is ALLOWED', () => {
    expect(
      collectDecisionRegisterViolations([
        record({ id: 'A', status: 'superseded', supersededBy: 'B' }),
        record({ id: 'B', status: 'superseded', supersedes: 'A', supersededBy: 'C' }),
        record({ id: 'C', status: 'accepted', supersedes: 'B' }),
      ])
    ).toEqual([])
  })
})
