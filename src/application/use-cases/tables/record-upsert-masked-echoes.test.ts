/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { upsertCreateKey } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import { BusinessRuleViolationError, DatabaseError } from '@/domain/errors'
import { maskedForCallers } from '@/domain/models/app/tables/field-read-filter-service'
import { bothJudges, maskJudgeAtWrite } from './record-upsert-masked-echoes'
import type {
  JudgedRows,
  UpsertRuleJudge,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { App } from '@/domain/models/app'

const app = {
  name: 'crm',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'email', type: 'email' },
        { id: 2, name: 'card', type: 'single-line-text' },
      ],
      dataProtection: [{ detect: 'card-number', fields: ['card'], action: 'mask' }],
    },
  ],
} as unknown as App

const scope = {
  app,
  tableName: 'customers',
  linkReader: { role: 'member' },
} as unknown as Parameters<typeof maskJudgeAtWrite>[0]

/** The record another write created while the upsert was judged, as the transaction reads it. */
const created = { id: 7, email: 'lea@atelier.example', card: '4242424242424242' }
const maskedCard = String(
  maskedForCallers(app, 'customers', [{ role: 'member', groups: [] }], created)['card']
)

const judgeFor = (row: Readonly<Record<string, unknown>>, against: readonly string[]) =>
  maskJudgeAtWrite(scope, { rows: [row], judgedAgainst: new Map([[0, new Set(against)]]) })

/** The row at position 0 matching `record` inside the transaction. */
const matching = (record: Readonly<Record<string, unknown>>): JudgedRows => new Map([['0', record]])

const isConflict = (answer: unknown) =>
  answer instanceof DatabaseError && (answer.cause as { code?: string }).code === '40001'

describe('a row the read judged against no record, matching one inside the write', () => {
  test('a masked text sent as the new record reads answers a conflict, so nothing is stored', () => {
    expect(maskedCard).toContain('•')
    const row = { email: 'lea@atelier.example', card: maskedCard }
    expect(isConflict(judgeFor(row, [])?.(matching(created)))).toBe(true)
  })

  test('a masked text edited from it answers a conflict too', () => {
    const row = { email: 'lea@atelier.example', card: `${maskedCard.slice(0, -1)}9` }
    expect(isConflict(judgeFor(row, [])?.(matching(created)))).toBe(true)
  })

  test('a whole new value, or the record the read judged it against, passes', () => {
    const whole = { email: 'lea@atelier.example', card: '5555555555554444' }
    expect(judgeFor(whole, [])?.(matching(created))).toBeUndefined()
    const echoed = { email: 'lea@atelier.example', card: maskedCard }
    expect(judgeFor(echoed, ['7'])?.(matching(created))).toBeUndefined()
  })

  test('a row still matching nothing is a create and passes', () => {
    const row = { email: 'lea@atelier.example', card: maskedCard }
    expect(judgeFor(row, [])?.(new Map([[upsertCreateKey(0), row]]))).toBeUndefined()
  })

  test('no row sending a masked field needs no judge at write', () => {
    expect(maskJudgeAtWrite(scope, { rows: [{ email: 'x' }], judgedAgainst: new Map() })).toBe(
      undefined
    )
  })
})

const refusal = new BusinessRuleViolationError('customers', [{ rule: 'r', message: 'no' }])
const refusing: UpsertRuleJudge = () => refusal
const passing: UpsertRuleJudge = () => undefined

describe('the table rules and the masked-field judgement together', () => {
  test('either alone stands for both, and the first refusal answers', () => {
    expect(bothJudges(undefined, undefined)).toBeUndefined()
    expect(bothJudges(passing, undefined)).toBe(passing)
    expect(bothJudges(undefined, refusing)).toBe(refusing)
    expect(bothJudges(refusing, passing)?.(new Map())).toBe(refusal)
    expect(bothJudges(passing, refusing)?.(new Map())).toBe(refusal)
    expect(bothJudges(passing, passing)?.(new Map())).toBeUndefined()
  })
})
