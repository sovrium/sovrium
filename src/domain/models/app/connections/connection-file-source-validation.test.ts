/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { connectionCallIssue, fileSourceIssue } from './connection-file-source-validation'

const connections = [
  {
    name: 'linkedin',
    operations: [
      {
        name: 'send-message',
        params: { chat_id: { type: 'string' }, attachments: { type: 'file' } },
      },
    ],
  },
]

const tables = [
  {
    name: 'devis',
    fields: [
      { name: 'piece_jointe', type: 'single-attachment' },
      { name: 'pieces', type: 'multiple-attachments' },
      { name: 'reference', type: 'single-line-text' },
    ],
  },
]

const webhook = { type: 'webhook' }
const quoteCreated = { type: 'record', table: 'devis' }

const issueFor = (
  attachments: unknown,
  trigger: { type: string; table?: string },
  ...others: ReadonlyArray<{ type: string; table?: string }>
) =>
  fileSourceIssue(
    { connection: 'linkedin', operation: 'send-message', params: { attachments } },
    [trigger, ...others],
    connections,
    tables
  )

describe('fileSourceIssue', () => {
  test('refuses a webhook body value, naming the parameter and the trigger', () => {
    const issue = issueFor('{{trigger.data.body.key}}', webhook)
    expect(issue).toContain("file parameter 'attachments'")
    expect(issue).toContain('trigger')
  })

  test('refuses a manual run input value', () => {
    expect(issueFor('{{trigger.data.key}}', { type: 'manual' })).toBeDefined()
  })

  test('refuses a trigger value that is only part of the template', () => {
    expect(issueFor('devis/{{trigger.data.body.name}}.txt', webhook)).toBeDefined()
  })

  test('refuses a trigger value read through a helper', () => {
    expect(issueFor('{{lowercase trigger.data.body.key}}', webhook)).toBeDefined()
  })

  test('refuses a text field of the trigger record', () => {
    expect(issueFor('{{trigger.data.record.reference}}', quoteCreated)).toBeDefined()
  })

  test('refuses an attachment field embedded in a longer value', () => {
    expect(issueFor('copy/{{trigger.data.record.piece_jointe}}', quoteCreated)).toBeDefined()
  })

  test('refuses an attachment-looking value on a trigger that is not a record trigger', () => {
    expect(issueFor('{{trigger.data.record.piece_jointe}}', webhook)).toBeDefined()
  })

  test('refuses a trigger value inside a non-string value', () => {
    expect(issueFor({ key: '{{trigger.data.body.key}}' }, webhook)).toBeDefined()
  })

  test('accepts an attachment field of the record that started a record trigger', () => {
    expect(issueFor('{{trigger.data.record.piece_jointe}}', quoteCreated)).toBeUndefined()
    expect(issueFor('{{trigger.data.record.pieces}}', quoteCreated)).toBeUndefined()
  })

  test('refuses a record attachment when another trigger of the automation could start the run', () => {
    expect(issueFor('{{trigger.data.record.piece_jointe}}', quoteCreated, webhook)).toBeDefined()
    expect(
      issueFor('{{trigger.data.record.piece_jointe}}', quoteCreated, {
        type: 'record',
        table: 'devis',
      })
    ).toBeUndefined()
  })

  test('accepts a literal key, a data URI and a step output', () => {
    expect(issueFor('devis/devis-2026-118.txt', webhook)).toBeUndefined()
    expect(issueFor('data:text/plain;base64,RGV2aXM=', webhook)).toBeUndefined()
    expect(issueFor('{{upload.key}}', webhook)).toBeUndefined()
  })

  test('ignores a trigger value passed to a parameter that is not a file', () => {
    expect(
      fileSourceIssue(
        {
          connection: 'linkedin',
          operation: 'send-message',
          params: { chat_id: '{{trigger.data.body.chat}}' },
        },
        [webhook],
        connections,
        tables
      )
    ).toBeUndefined()
  })
})

describe('connectionCallIssue', () => {
  test('reports the call check before the file source', () => {
    const issue = connectionCallIssue(
      { triggers: [webhook] },
      { connection: 'linkedin', operation: 'send-mail' },
      { connections: [{ name: 'linkedin', operations: [] }], tables }
    )
    expect(issue).toContain("calls operation 'send-mail'")
  })
})
