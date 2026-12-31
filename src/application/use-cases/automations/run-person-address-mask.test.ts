/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  maskByShape,
  maskCommentTriggerAddresses,
  maskRequesterAddress,
  triggerDataWithMaskedAddresses,
} from './run-person-address-mask'
import type { App } from '@/domain/models/app'

const LENA = 'lena.moreau@leave.test'
const HUGO = 'hugo.petit@leave.test'

const commentTriggerData = {
  record: { id: '1', title: 'Two weeks in August' },
  comment: {
    id: 'c1',
    body: `Thank you ${HUGO}, I owe you one.`,
    content: `Thank you ${HUGO}, I owe you one.`,
    author: { id: 'u-lena', email: LENA, name: 'Léna Moreau' },
  },
  threadParticipants: [HUGO],
  mentions: ['u-hugo'],
  mentionedEmails: [HUGO],
  event: 'created',
}

const appWith = (type: string): App =>
  ({
    name: 'leave-desk',
    automations: [{ name: 'on-comment', triggers: [{ type }], actions: [] }],
  }) as unknown as App

describe('maskByShape', () => {
  test('masks the engine expanded person, exactly { id, name, email }', () => {
    expect(maskByShape({ id: 'u1', name: 'Léna', email: LENA })).toEqual({
      id: 'u1',
      name: 'Léna',
      email: 'l•••@leave.test',
    })
  })

  test('leaves an object with any other key set untouched', () => {
    const wider = { id: 'u1', name: 'Léna', email: LENA, image: null }
    expect(maskByShape(wider)).toEqual(wider)
    expect(maskByShape({ id: 'u1', email: LENA })).toEqual({ id: 'u1', email: LENA })
  })
})

describe('maskCommentTriggerAddresses', () => {
  test('masks the thread, the mentioned addresses and the author address', () => {
    const masked = maskCommentTriggerAddresses(commentTriggerData) as typeof commentTriggerData
    expect(masked.threadParticipants).toEqual(['h•••@leave.test'])
    expect(masked.mentionedEmails).toEqual(['h•••@leave.test'])
    expect(masked.comment.author).toEqual({
      id: 'u-lena',
      name: 'Léna Moreau',
      email: 'l•••@leave.test',
    })
  })

  test('masks the author by key even when it carries more than id, name and email', () => {
    const data = {
      comment: { author: { id: 'u-lena', email: LENA, name: 'Léna', image: 'a.png' } },
    }
    const masked = maskCommentTriggerAddresses(data) as typeof data
    expect(masked.comment.author.email).toBe('l•••@leave.test')
    expect(masked.comment.author.image).toBe('a.png')
  })

  test('never touches the comment words, the mention ids or the record', () => {
    const masked = maskCommentTriggerAddresses(commentTriggerData) as typeof commentTriggerData
    expect(masked.comment.body).toBe(commentTriggerData.comment.body)
    expect(masked.comment.content).toBe(commentTriggerData.comment.content)
    expect(masked.mentions).toEqual(['u-hugo'])
    expect(masked.record).toEqual(commentTriggerData.record)
  })

  test('adds no key the trigger data did not carry, and keeps non-objects as they are', () => {
    expect(maskCommentTriggerAddresses({ record: { id: '1' } })).toEqual({ record: { id: '1' } })
    expect(maskCommentTriggerAddresses(null)).toBeNull()
    expect(maskCommentTriggerAddresses('text')).toBe('text')
  })

  test('does not mutate the stored value it is handed', () => {
    maskCommentTriggerAddresses(commentTriggerData)
    expect(commentTriggerData.threadParticipants).toEqual([HUGO])
    expect(commentTriggerData.comment.author.email).toBe(LENA)
  })
})

describe('triggerDataWithMaskedAddresses', () => {
  test('masks the comment addresses of a comment-triggered automation', () => {
    const masked = triggerDataWithMaskedAddresses(
      appWith('comment'),
      'on-comment',
      commentTriggerData
    ) as typeof commentTriggerData
    expect(masked.threadParticipants).toEqual(['h•••@leave.test'])
    expect(masked.mentionedEmails).toEqual(['h•••@leave.test'])
  })

  test('reads lists of addresses by key only on a comment trigger', () => {
    const data = { threadParticipants: [HUGO] }
    expect(triggerDataWithMaskedAddresses(appWith('webhook'), 'on-comment', data)).toEqual(data)
  })
})

describe('maskRequesterAddress', () => {
  const requester = { id: 'u-lena', role: 'member', email: LENA, name: 'Léna Moreau' }

  test('masks the address of the person the run acts for, keeping id, role and name', () => {
    const data = { record: { id: '1' }, requester }
    expect(maskRequesterAddress(data)).toEqual({
      record: { id: '1' },
      requester: { ...requester, email: 'l•••@leave.test' },
    })
    expect(data.requester.email).toBe(LENA)
  })

  test("keeps the system's empty address and data without a requester as they are", () => {
    const system = { requester: { id: 'system', role: 'system', email: '', name: '' } }
    expect(maskRequesterAddress(system)).toEqual(system)
    expect(maskRequesterAddress({ record: { id: '1' } })).toEqual({ record: { id: '1' } })
    expect(maskRequesterAddress(null)).toBeNull()
  })

  test('is applied to the trigger data of every automation, not only comment ones', () => {
    const masked = triggerDataWithMaskedAddresses(appWith('record'), 'on-comment', {
      requester,
    }) as { readonly requester: typeof requester }
    expect(masked.requester.email).toBe('l•••@leave.test')
  })
})
