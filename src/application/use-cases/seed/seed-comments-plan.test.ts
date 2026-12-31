/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { commentAuthorRefusals, countSeedComments, withSeedComments } from './seed-comments-plan'
import type { LoadedSeedComments } from './seed-comments-plan'
import type { SeedPlanResult } from './seed-plan'

const RUN_AT = new Date('2026-12-14T10:00:00.000Z')

const planned: SeedPlanResult = {
  ok: true,
  warnings: [],
  plan: {
    order: ['orders'],
    tables: [
      {
        name: 'orders',
        fileName: 'orders.yaml',
        records: [{ key: 'ord-1043', fields: {} }],
        mergeOn: [],
        manyToManyFields: [],
        inScope: true,
      },
    ],
  },
}

const threads = (comments: LoadedSeedComments['threads']): readonly LoadedSeedComments[] => [
  { fileName: 'comments.yaml', threads: comments },
]

describe('withSeedComments', () => {
  test('settles each date, author and reply of a thread on a declared record', () => {
    const result = withSeedComments(
      planned,
      threads([
        {
          record: '@orders.ord-1043',
          thread: [
            {
              content: 'Can this ship before Friday?',
              author: '@user:camille@shop.example',
              at: '{{today-2d}}',
              replies: [{ content: 'Yes, it leaves on Thursday.' }],
            },
          ],
        },
      ]),
      RUN_AT
    )
    if (!result.ok) throw new Error(result.errors.join('\n'))
    const [thread] = result.plan.comments ?? []
    expect(thread?.table).toBe('orders')
    expect(thread?.key).toBe('ord-1043')
    expect(thread?.comments[0]?.author).toBe('camille@shop.example')
    expect(thread?.comments[0]?.at.toISOString()).toBe('2026-12-12T00:00:00.000Z')
    expect(thread?.comments[0]?.replies[0]?.author).toBeUndefined()
    expect(thread?.comments[0]?.replies[0]?.at.getTime()).toBe(RUN_AT.getTime())
    expect(countSeedComments(thread?.comments ?? [])).toBe(2)
  })

  test('refuses a record no seed file declares, naming the file, the thread and the reference', () => {
    const result = withSeedComments(
      planned,
      threads([{ record: '@orders.ord-1045', thread: [{ content: 'Customer called.' }] }]),
      RUN_AT
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]).toContain('comments.yaml, thread 1 (@orders.ord-1045)')
  })

  test('refuses a date that is neither a relative token nor an instant', () => {
    const result = withSeedComments(
      planned,
      threads([
        { record: '@orders.ord-1043', thread: [{ content: 'Noted.', at: 'last Tuesday' }] },
      ]),
      RUN_AT
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]).toContain('at "last Tuesday" is not a date')
  })

  test('passes a refused plan through, its refusals first', () => {
    const refused: SeedPlanResult = { ok: false, errors: ['orders.yaml: broken'] }
    expect(withSeedComments(refused, threads([]), RUN_AT)).toBe(refused)
  })
})

describe('commentAuthorRefusals', () => {
  test('names the thread and the email of an author no account has, case-insensitively', () => {
    const result = withSeedComments(
      planned,
      threads([
        {
          record: '@orders.ord-1043',
          thread: [
            { content: 'Question', author: '@user:Camille@shop.example' },
            { content: 'Answer', author: '@user:iness@shop.example' },
          ],
        },
      ]),
      RUN_AT
    )
    if (!result.ok) throw new Error(result.errors.join('\n'))
    const refusals = commentAuthorRefusals(
      result.plan.comments ?? [],
      new Set(['camille@shop.example'])
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('comments.yaml, thread 1 (@orders.ord-1043)')
    expect(refusals[0]).toContain('iness@shop.example')
  })
})
