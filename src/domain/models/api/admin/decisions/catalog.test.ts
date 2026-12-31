/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeSafe, decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { decisionRecordSchema, decisionsCatalogResponseSchema } from './catalog'

/**
 * Unit tier for `GET /api/admin/decisions`'s wire contract.
 *
 * What this tier can see that the E2E specs cannot: the REJECTIONS, and the
 * deliberate NON-rejections. `handleGetDecisions` runs `decodeSafe` over the
 * body it is about to publish and answers **500** when it fails, so every
 * refusal below is a producer bug the schema stops from reaching a client —
 * a shape no HTTP caller can ask for, because there is no request schema to
 * ask with.
 *
 * The non-rejections matter just as much, and they are the half a reader gets
 * wrong first. This schema is the WIRE contract, not the config one: the
 * register has already been through `DecisionsSchema` at boot, lineage rules
 * included, so re-checking them here would duplicate a rule that has run and
 * would answer 500 for a register the engine accepted. The last `describe`
 * below pins that division of labour, so a later "the response should validate
 * lineage too" change has to argue with a test rather than with a comment.
 */

/** A well-formed record — the minimum the schema demands, every key present. */
const RECORD = {
  id: 'ADR-007',
  title: 'Postgres for the shared instance',
  status: 'accepted',
  date: '2026-06-01',
  deciders: ['Léa Fontaine', 'Marc Olivier'],
  touches: ['engine › DATABASE_URL'],
  context: 'Fourteen accounts write to the app.',
  decision: 'DATABASE_URL points at a managed Postgres.',
  consequences: 'Backups are the provider’s.',
}

/** A superseded record and the one that replaced it, both ends authored. */
const SUPERSEDED = { ...RECORD, id: 'ADR-002', status: 'superseded', supersededBy: 'ADR-007' }
const REPLACEMENT = { ...RECORD, id: 'ADR-007', supersedes: 'ADR-002' }
const PROPOSED = { ...RECORD, id: 'ADR-011', status: 'proposed', date: '2026-09-04' }

/** A register holding one of each status, with the counts that describe it. */
const populated = {
  decisions: [SUPERSEDED, REPLACEMENT, PROPOSED],
  total: 3,
  accepted: 1,
  proposed: 1,
  superseded: 1,
}

/** The app that declares no register: 200 with an empty list and four zeroes. */
const empty = { decisions: [], total: 0, accepted: 0, proposed: 0, superseded: 0 }

describe('decisionsCatalogResponseSchema', () => {
  test('accepts a populated register — three records and the four counts', () => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)(populated)

    expect(result.decisions).toHaveLength(3)
    expect(result.total).toBe(3)
    expect(result.accepted).toBe(1)
    expect(result.proposed).toBe(1)
    expect(result.superseded).toBe(1)
    expect(result.decisions[0]?.title).toBe('Postgres for the shared instance')
    expect(result.decisions[0]?.deciders).toEqual(['Léa Fontaine', 'Marc Olivier'])
    expect(result.decisions[0]?.touches).toEqual(['engine › DATABASE_URL'])
  })

  test('accepts the empty register — never a 404, and never a missing count', () => {
    // An operator who declared no decisions is not an error case. The console's
    // empty state is drawn from this body, so the four counts have to be
    // present and zero rather than absent.
    const result = decodeOrThrow(decisionsCatalogResponseSchema)(empty)

    expect(result.decisions).toEqual([])
    expect(result.total).toBe(0)
    expect(result.accepted).toBe(0)
    expect(result.proposed).toBe(0)
    expect(result.superseded).toBe(0)
  })

  test('preserves the DECLARED order rather than sorting', () => {
    // Ordering is a reading choice that belongs to the surface making it, and
    // the file's own order cannot be recovered once the endpoint has sorted.
    // Newest-last here, so a date sort would visibly reorder these three.
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [
        { ...RECORD, id: 'ADR-012', date: '2026-09-04' },
        { ...RECORD, id: 'ADR-002', date: '2026-02-27' },
        { ...RECORD, id: 'ADR-031', date: '2026-11-19' },
      ],
    })

    expect(result.decisions.map((decision) => decision.id)).toEqual([
      'ADR-012',
      'ADR-002',
      'ADR-031',
    ])
  })

  test('the four counts are FLAT siblings of `decisions`, never a `totals` object', () => {
    // A console `kpi` binds `$record.accepted`, which cannot reach into a
    // nested object: `$record.totals.accepted` prints the literal
    // `[object Object].accepted` at status 200, which no status check catches.
    // Assert the shape, so a later "let us group the counts" refactor fails
    // here rather than silently on the page.
    const result = decodeOrThrow(decisionsCatalogResponseSchema)(populated)

    for (const key of ['total', 'accepted', 'proposed', 'superseded'] as const) {
      expect(typeof result[key]).toBe('number')
    }

    const nested = Object.entries(result).filter(
      ([key, value]) => key !== 'decisions' && typeof value === 'object' && value !== null
    )
    expect(nested).toEqual([])
  })
})

describe('the lineage fields follow the `optionalField` convention', () => {
  test('decode an ABSENT key — a decision in no supersession chain', () => {
    const result = decodeOrThrow(decisionRecordSchema)(RECORD)

    expect(result.supersedes).toBeUndefined()
    expect(result.supersededBy).toBeUndefined()
    expect('supersedes' in result).toBe(false)
  })

  test('decode a PRESENT key holding `undefined` — the NULL-column shape', () => {
    // `optionalKey` would answer this with `Expected string at ["supersedes"]`,
    // and the producer reaches the encoder with `undefined` wherever a record
    // carries no lineage. `optionalField` is `Schema.optional`, which takes all
    // three cases, and this is the case that separates the two halves.
    const result = decodeOrThrow(decisionRecordSchema)({ ...RECORD, supersedes: undefined })

    expect(result.supersedes).toBeUndefined()
    expect('supersedes' in result).toBe(true)
  })

  test('reject `null` — the helper widens to `undefined` and deliberately no further', () => {
    const result = decodeSafe(decisionRecordSchema)({ ...RECORD, supersedes: null })
    expect(result.success).toBe(false)
  })

  test('accept a well-formed supersession pair, both ends authored', () => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [SUPERSEDED, REPLACEMENT],
      total: 2,
      proposed: 0,
    })

    expect(result.decisions[0]?.supersededBy).toBe('ADR-007')
    expect(result.decisions[1]?.supersedes).toBe('ADR-002')
  })

  test('ENCODE a present-`undefined` back out, rather than throwing', () => {
    // The response direction counts too: a NULL column reaches the encoder as
    // `undefined`, and the exact-optional half fails there. Pin the encode
    // side, because the decode test above cannot see it.
    const encoded = Schema.encodeUnknownSync(decisionRecordSchema)({
      ...RECORD,
      supersedes: undefined,
    })

    expect(encoded).toMatchObject({ id: 'ADR-007', status: 'accepted' })
  })
})

describe('rejections a producer bug would otherwise publish', () => {
  test('rejects a status outside the closed set', () => {
    // `draft` is a plausible fourth state and is not one. The console groups
    // the register by status, so a fourth value renders under no heading.
    const result = decodeSafe(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [{ ...RECORD, status: 'draft' }],
    })
    expect(result.success).toBe(false)
  })

  test.each(['accepted', 'proposed', 'superseded'])('accepts the %s status', (status) => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [{ ...RECORD, status }],
    })
    expect(result.decisions[0]?.status).toBe(status as never)
  })

  test.each([
    ['NaN — the 2026-07-25 poisoned-scalar shape', Number.NaN],
    ['positive infinity', Number.POSITIVE_INFINITY],
    ['a numeric STRING, which `??`-guarded arithmetic never catches', '3'],
  ])('rejects a count that is %s', (_label, total) => {
    // A count is reduced from rows the driver has already `Number()`d, so an
    // unusable one arrives as NaN rather than undefined and `?? 0` does not
    // catch it. `Schema.Finite` is what stands between that and a published
    // `"total": null` — JSON.stringify renders NaN as null.
    const result = decodeSafe(decisionsCatalogResponseSchema)({ ...populated, total })
    expect(result.success).toBe(false)
  })

  test('rejects `deciders` given as a joined string', () => {
    // Two names joined are structurally indistinguishable from a correct
    // value until something iterates them, at which point they yield characters
    // instead of names.
    const result = decodeSafe(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [{ ...RECORD, deciders: 'Léa Fontaine, Marc Olivier' }],
    })
    expect(result.success).toBe(false)
  })

  test('rejects a missing `decisions` key — absence must not decode as empty', () => {
    const { decisions: _dropped, ...withoutDecisions } = empty
    const result = decodeSafe(decisionsCatalogResponseSchema)(withoutDecisions)
    expect(result.success).toBe(false)
  })

  test('rejects a bare record where the list belongs', () => {
    const result = decodeSafe(decisionsCatalogResponseSchema)({ ...populated, decisions: RECORD })
    expect(result.success).toBe(false)
  })

  test('rejects a record missing one of the four Nygard parts', () => {
    const { consequences: _dropped, ...incomplete } = RECORD
    const result = decodeSafe(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [incomplete],
    })
    expect(result.success).toBe(false)
  })
})

describe('what the WIRE contract deliberately leaves to the boot-time schema', () => {
  /**
   * Every case here is refused by `DecisionsSchema` when the config is decoded
   * at boot, and ACCEPTED here on purpose. The register reaching this encoder
   * has already passed those rules, so repeating them would turn one rule into
   * two that can disagree — and the disagreement would surface as a 500 on a
   * register the engine itself accepted.
   *
   * These are pinned rather than merely uncovered: a later change that tightens
   * the wire schema to match the config one is a real decision about where
   * validation lives, and it should have to edit a test that says so.
   */

  test('a lineage link naming an undeclared id decodes — `danglingLinkViolations` owns it', () => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [{ ...RECORD, status: 'superseded', supersededBy: 'ADR-099' }],
      total: 1,
      accepted: 0,
      proposed: 0,
      superseded: 1,
    })
    expect(result.decisions[0]?.supersededBy).toBe('ADR-099')
  })

  test('a one-sided pair decodes — `oneSidedLinkViolations` owns it', () => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [SUPERSEDED, { ...RECORD, id: 'ADR-007' }],
      total: 2,
      proposed: 0,
    })
    expect(result.decisions).toHaveLength(2)
  })

  test('a duplicated id decodes — `duplicateIdViolations` owns it', () => {
    const result = decodeOrThrow(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [RECORD, RECORD],
      total: 2,
      accepted: 2,
      proposed: 0,
      superseded: 0,
    })
    expect(result.decisions.map((decision) => decision.id)).toEqual(['ADR-007', 'ADR-007'])
  })

  test.each([
    ['a non-ISO date', { date: '01/06/2026' }],
    ['an empty title', { title: '' }],
    ['an empty deciders list', { deciders: [] }],
  ])('%s decodes — the record-level checks are boot-time', (_label, override) => {
    const result = decodeSafe(decisionsCatalogResponseSchema)({
      ...populated,
      decisions: [{ ...RECORD, ...override }],
    })
    expect(result.success).toBe(true)
  })

  test('a NEGATIVE count decodes — `Schema.Finite` bounds the value, not its sign', () => {
    // This schema accepts a negative or a fractional count, unlike the sibling
    // `adminAttentionResponseSchema`. The difference is pinned, so tightening
    // it is a deliberate change.
    const result = decodeSafe(decisionsCatalogResponseSchema)({ ...populated, total: -1 })
    expect(result.success).toBe(true)
  })
})
