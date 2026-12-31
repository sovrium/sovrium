/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DECISION_STATUSES, DecisionSchema, DecisionsSchema } from './decision'

const decode = Schema.decodeUnknownSync(DecisionSchema)
const decodeRegister = Schema.decodeUnknownSync(DecisionsSchema)

const VALID = {
  id: 'ADR-007',
  title: 'Postgres for the shared instance',
  status: 'accepted',
  date: '2026-06-01',
  deciders: ['Léa Fontaine', 'Basile'],
  touches: ['engine › DATABASE_URL'],
  context: 'Fourteen accounts write to the app.',
  decision: 'DATABASE_URL points at a managed Postgres.',
  consequences: 'Backups are the provider’s.',
} as const

describe('DecisionSchema', () => {
  test('accepts a well-formed record', () => {
    expect(decode(VALID)).toEqual({ ...VALID, deciders: [...VALID.deciders] } as never)
  })

  test.each([...DECISION_STATUSES])('accepts the %s status', (status) => {
    expect(decode({ ...VALID, status }).status).toBe(status)
  })

  test('rejects a status outside the closed set', () => {
    expect(() => decode({ ...VALID, status: 'draft' })).toThrow()
  })

  // The console's "newest first" is a string comparison: chronological for ISO
  // calendar days and silently wrong for anything else.
  test.each(['01/06/2026', '2026-6-1', 'June 1 2026', '2026-06-01T00:00:00Z'])(
    'rejects the date %s',
    (date) => {
      expect(() => decode({ ...VALID, date })).toThrow()
    }
  )

  test('keeps deciders an array, even for one name', () => {
    expect(decode({ ...VALID, deciders: ['Basile'] }).deciders).toEqual(['Basile'])
  })

  test('rejects deciders given as a joined string', () => {
    expect(() => decode({ ...VALID, deciders: 'Léa Fontaine, Basile' })).toThrow()
  })

  test('rejects an empty deciders list — a decision nobody took', () => {
    expect(() => decode({ ...VALID, deciders: [] })).toThrow()
  })

  // The register's central design decision: a decision outlives what it
  // decided, so `touches` is display text and is never resolved.
  test('accepts a touches entry naming nothing the config declares', () => {
    const parsed = decode({
      ...VALID,
      touches: ['engine › DATABASE_URL', 'tables › quotes', 'auth'],
    })
    expect(parsed.touches).toEqual(['engine › DATABASE_URL', 'tables › quotes', 'auth'])
  })

  test('accepts an empty touches list — a decision about nothing in particular', () => {
    expect(decode({ ...VALID, touches: [] }).touches).toEqual([])
  })

  // Pinning `^ADR-\d{3}$` would refuse three conventions teams actually use.
  test.each(['ADR-007', 'DEC-083', 'OPS-092', 'RFC-12', '7'])('accepts the id %s', (id) => {
    expect(decode({ ...VALID, id }).id).toBe(id)
  })

  test.each(['context', 'decision', 'consequences', 'title'])(
    'rejects an empty %s — the part is what makes it a record',
    (field) => {
      expect(() => decode({ ...VALID, [field]: '' })).toThrow()
    }
  )
})

describe('DecisionsSchema', () => {
  test('accepts an empty register', () => {
    expect(decodeRegister([])).toEqual([])
  })

  test('preserves declared order rather than sorting', () => {
    const register = decodeRegister([
      { ...VALID, id: 'ADR-012', date: '2026-09-04' },
      { ...VALID, id: 'ADR-002', date: '2026-02-27' },
    ])
    expect(register.map((entry) => entry.id)).toEqual(['ADR-012', 'ADR-002'])
  })

  test('refuses a duplicated id', () => {
    expect(() => decodeRegister([VALID, { ...VALID, title: 'Another' }])).toThrow(/ADR-007/)
  })

  test('refuses a dangling supersededBy', () => {
    expect(() =>
      decodeRegister([{ ...VALID, status: 'superseded', supersededBy: 'ADR-099' }])
    ).toThrow(/ADR-099/)
  })

  test('accepts a well-formed supersession pair', () => {
    expect(
      decodeRegister([
        { ...VALID, id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-007' },
        { ...VALID, id: 'ADR-007', supersedes: 'ADR-002' },
      ])
    ).toHaveLength(2)
  })
})
