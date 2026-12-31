/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SeedCommentsFileSchema, isSeedCommentsFile } from './seed-comments'

const decode = Schema.decodeUnknownSync(SeedCommentsFileSchema)

describe('SeedCommentsFileSchema', () => {
  test('decodes a thread with an authored comment, its reply and a comment the app wrote', () => {
    const file = decode({
      comments: [
        {
          record: '@invoices.inv-1041',
          thread: [
            {
              author: '@user:ada@example.com',
              content: 'Can INV-1041 be paid in two instalments?',
              at: '{{now-2d}}',
              replies: [
                {
                  author: '@user:admin@example.com',
                  content: 'Yes, half now and half on 1 December.',
                },
              ],
            },
            { content: 'Reminder sent to the client.' },
          ],
        },
      ],
    })
    const thread = file.comments[0]?.thread
    expect(thread?.length).toBe(2)
    expect(thread?.[0]?.replies?.[0]?.content).toBe('Yes, half now and half on 1 December.')
    expect(thread?.[1]?.author).toBeUndefined()
  })

  test('refuses a record that is not a seed reference', () => {
    expect(() => decode({ comments: [{ record: '1', thread: [{ content: 'Paid.' }] }] })).toThrow(
      /@<table>\.<key>/
    )
  })

  test('refuses an author that is not an account reference', () => {
    expect(() =>
      decode({
        comments: [
          {
            record: '@invoices.inv-1041',
            thread: [{ author: 'ada@example.com', content: 'Paid.' }],
          },
        ],
      })
    ).toThrow(/@user:<email>/)
  })

  test('refuses an empty thread and an empty comment', () => {
    expect(() => decode({ comments: [{ record: '@invoices.inv-1041', thread: [] }] })).toThrow()
    expect(() =>
      decode({ comments: [{ record: '@invoices.inv-1041', thread: [{ content: '' }] }] })
    ).toThrow()
  })

  test('refuses a reply that carries replies of its own', () => {
    // A reply is decoded as a reply: `replies` under it is not a key it has.
    const decodeStrict = Schema.decodeUnknownSync(SeedCommentsFileSchema, {
      onExcessProperty: 'error',
    })
    expect(() =>
      decodeStrict({
        comments: [
          {
            record: '@invoices.inv-1041',
            thread: [
              {
                content: 'Question',
                replies: [{ content: 'Answer', replies: [{ content: 'Too deep' }] }],
              },
            ],
          },
        ],
      })
    ).toThrow()
  })
})

describe('isSeedCommentsFile', () => {
  test('tells a threads file from a table file named comments', () => {
    expect(isSeedCommentsFile({ comments: [] })).toBe(true)
    expect(isSeedCommentsFile({ records: [] })).toBe(false)
    expect(isSeedCommentsFile({ comments: [], records: [] })).toBe(false)
    expect(isSeedCommentsFile([])).toBe(false)
    expect(isSeedCommentsFile(null)).toBe(false)
  })
})
