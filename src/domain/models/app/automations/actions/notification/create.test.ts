/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { NotificationCreateActionSchema } from './create'

const decode = Schema.decodeUnknownSync(NotificationCreateActionSchema)

describe('NotificationCreateActionSchema', () => {
  test('should accept a mention notification sent to the people a comment mentions', () => {
    const action = decode({
      name: 'notifyMentioned',
      type: 'notification',
      operator: 'create',
      props: {
        kind: 'mention',
        recipients: '{{trigger.mentions}}',
        source: { table: 'tickets', recordId: '{{trigger.record.id}}' },
        title: '{{trigger.comment.author.name}} mentioned you',
      },
    })
    expect(action.props.kind).toBe('mention')
    expect(action.props.recipients).toBe('{{trigger.mentions}}')
    expect(action.props.source?.table).toBe('tickets')
    expect(action.props.body).toBeUndefined()
  })

  test('should accept a list of recipient templates and a body', () => {
    const action = decode({
      name: 'notifyOwners',
      type: 'notification',
      operator: 'create',
      props: {
        kind: 'reply',
        recipients: ['{{trigger.record.owner}}', '{{trigger.record.reviewer}}'],
        title: 'New reply on {{trigger.record.title}}',
        body: '{{trigger.comment.body}}',
      },
    })
    expect(action.props.recipients).toEqual([
      '{{trigger.record.owner}}',
      '{{trigger.record.reviewer}}',
    ])
    expect(action.props.body).toBe('{{trigger.comment.body}}')
  })

  test('should refuse a notification with no kind, no recipient or no title', () => {
    const base = { name: 'notify', type: 'notification', operator: 'create' }
    expect(() => decode({ ...base, props: { recipients: ['1'], title: 'Hello' } })).toThrow()
    expect(() =>
      decode({ ...base, props: { kind: 'mention', recipients: [], title: 'Hello' } })
    ).toThrow()
    expect(() =>
      decode({ ...base, props: { kind: 'mention', recipients: ['1'], title: '' } })
    ).toThrow()
  })

  test('should refuse a source without its table', () => {
    expect(() =>
      decode({
        name: 'notify',
        type: 'notification',
        operator: 'create',
        props: { kind: 'mention', recipients: ['1'], title: 'Hello', source: { recordId: '4' } },
      })
    ).toThrow()
  })

  test('should refuse an operator the family does not have', () => {
    expect(() =>
      decode({
        name: 'notify',
        type: 'notification',
        operator: 'markRead',
        props: { kind: 'mention', recipients: ['1'], title: 'Hello' },
      })
    ).toThrow()
  })
})
