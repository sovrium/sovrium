/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ChangeArgumentsSchema } from '@/domain/models/api/config'
import { readAppParts } from './edit-operation-app-parts-service'
import { wholeChoices, wholeListFirst } from './edit-operation-whole-choices-service'

const KINDS = ['Email', 'Call', 'By hand']

describe('wholeChoices', () => {
  test.each([
    ['alone, last', ['Letter'], ['Email', 'Call', 'By hand', 'Letter']],
    ['after a choice, right after it', ['Email', 'Letter'], ['Email', 'Letter', 'Call', 'By hand']],
    ['first, right before the next', ['Letter', 'Call'], ['Email', 'Letter', 'Call', 'By hand']],
    [
      'two together, together',
      ['Call', 'Fax', 'Post'],
      ['Email', 'Call', 'Fax', 'Post', 'By hand'],
    ],
    [
      'on both sides, each on its side',
      ['Fax', 'Call', 'Post'],
      ['Email', 'Fax', 'Call', 'Post', 'By hand'],
    ],
    ['beside a respelled one', ['call', 'Letter'], ['Email', 'call', 'Letter', 'By hand']],
    ['twice, once', ['Letter', 'letter'], ['Email', 'Call', 'By hand', 'Letter']],
    [
      'in another order, in the order offered',
      ['Call', 'Email', 'Fax'],
      ['Email', 'Fax', 'Call', 'By hand'],
    ],
  ])('a new choice sent %s', (_, said, whole) => {
    expect(wholeChoices(KINDS, said)).toEqual(whole)
  })
})

const detailOf = (name: string, options: readonly string[]) => {
  const field = { id: 1, name: 'kind', label: 'Kind', type: 'single-select', options }
  const parts = readAppParts({
    tables: [{ id: 1, name, label: name.slice(0, -1), labelPlural: name, fields: [field] }],
  })
  const [entity] = parts.entities
  const input = { text: '', parts, roles: [], signIn: true }
  return { input, entity: entity!, field: entity!.fields[0]! }
}

/** The answer to `said` when 2 records of each detail hold what it leaves out. */
const answered = (
  said: readonly string[],
  options: readonly string[],
  filled: readonly string[] = []
): string => {
  const detail = detailOf('Steps', options)
  const details = [detail, ...(filled.length === 0 ? [] : [detailOf('Messages', filled)])]
  const losses = details.map((each) => ({
    detail: each,
    after: {},
    dropped: (each.field.raw['options'] as string[]).filter((option) => !said.includes(option)),
    lost: 2,
  }))
  const plan = wholeListFirst({ detail, said, losses }, [])
  const answer = plan.kind === 'count' ? plan.then([2, 2]) : plan
  return answer.kind === 'answer' ? answer.result.summary : ''
}
const numbered = (count: number, words = 'Choice') =>
  Array.from({ length: count }, (_, at) => `${words} ${at + 1}`)

describe('wholeListFirst', () => {
  test('the list holds what only a filled detail offers', () => {
    expect(answered(['Letter'], ['Email'], ['Email', 'Fax'])).toContain('["Email","Letter","Fax"]')
  })

  test.each([12, 18, 26])('with %i choices, the call is kept whole and the rest goes', (count) => {
    const summary = answered(['Letter'], numbered(count))
    const call: unknown = JSON.parse(/\{.*\}/.exec(summary)?.[0] ?? '{}')
    expect(Schema.is(ChangeArgumentsSchema)(call)).toBe(true)
    expect(call).toHaveProperty('value', [...numbered(count), 'Letter'])
    expect(summary).toEndWith('Nothing was changed.')
    expect(new TextEncoder().encode(summary).length).toBeLessThanOrEqual(500)
  })

  test('a list too long to show is never shown cut: the answer says how many to send', () => {
    expect(answered(['Letter'], numbered(20, 'A rather long name of a choice'))).toBe(
      '2 steps hold choices this list leaves out. To add Letter, send 21 choices in one list: every one Kind offers now, and what is new. Nothing was changed.'
    )
  })

  test('a list past the most a call takes says to take one out first', () => {
    expect(answered(['Z'], numbered(50))).toBe(
      '2 steps hold choices this list leaves out. A list holds 50 choices at most, and Kind would have 51: take one out first, in a call of its own. Nothing was changed.'
    )
  })
})
