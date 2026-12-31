/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Data, Effect, Exit } from 'effect'
import { BusinessRuleViolationError } from '@/domain/errors/business-rule-violation-error'
import { UniqueConstraintViolationError } from '@/domain/errors/unique-constraint-violation-error'
import { settleChatCreate, withRuleRefusal } from './chat-write-gate'

/** A failure that is not a business rule's refusal. */
class DatabaseDown extends Data.TaggedError('DatabaseDown') {}

describe('settleChatCreate', () => {
  test('a written create resolves to its id', async () => {
    const result = await Effect.runPromise(
      settleChatCreate('invoices', Effect.succeed({ id: '7' }))
    )
    expect(result).toEqual({ kind: 'created', id: '7' })
  })

  test("a business rule's refusal resolves to the rule's message, not a failed turn", async () => {
    const refusal = new BusinessRuleViolationError('invoices', [
      { rule: 'needs-amount', field: 'amount', message: 'An invoice needs an amount.' },
    ])
    const result = await Effect.runPromise(settleChatCreate('invoices', Effect.fail(refusal)))
    expect(result).toEqual({
      kind: 'refused',
      message: 'No record was created in "invoices". An invoice needs an amount.',
    })
  })

  test('a taken value resolves to the field it was refused in, not a failed turn', async () => {
    const taken = new UniqueConstraintViolationError(
      'Unique constraint violation',
      undefined,
      'email'
    )
    const result = await Effect.runPromise(
      settleChatCreate('contacts', Effect.fail(taken), { email: 'jane@press.example' })
    )
    expect(result).toEqual({ kind: 'taken', fieldName: 'email' })
  })

  test('any other failure still fails the turn', async () => {
    const exit = await Effect.runPromiseExit(
      settleChatCreate('invoices', Effect.fail(new DatabaseDown()))
    )
    expect(Exit.isFailure(exit)).toBe(true)
  })
})

describe('withRuleRefusal', () => {
  test("appends the rule's message to the summary when a rule refused", () => {
    expect(withRuleRefusal('No record was created.', 'Needs an amount.')).toBe(
      'No record was created. Needs an amount.'
    )
  })

  test('leaves the summary alone when no rule refused', () => {
    expect(withRuleRefusal('Updated 1 record(s).', undefined)).toBe('Updated 1 record(s).')
  })
})
