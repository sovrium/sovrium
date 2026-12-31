/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { operationBodyIssue } from './operation-body-validation'
import type { ConnectionOperation } from './operations'

const operation = (body: ConnectionOperation['body']): ConnectionOperation => ({
  name: 'store-document',
  method: 'POST',
  path: '/documents',
  params: {
    file: { in: 'body', type: 'string', required: true },
    reference: { in: 'query', type: 'string' },
  },
  body,
})

describe('operationBodyIssue', () => {
  test('should accept a raw body reading a body parameter', () => {
    expect(
      operationBodyIssue(
        'archive',
        operation({ kind: 'raw', contentType: 'text/plain', file: '{{params.file}}' })
      )
    ).toBeUndefined()
  })

  test('should leave a field-encoded body alone', () => {
    expect(operationBodyIssue('archive', operation('json'))).toBeUndefined()
  })

  test('should refuse a body with both content and file, naming the operation', () => {
    const issue = operationBodyIssue(
      'archive',
      operation({ kind: 'raw', contentType: 'text/plain', content: 'x', file: '{{params.file}}' })
    )
    expect(issue).toContain("operation 'store-document'")
    expect(issue).toContain('both content and file')
  })

  test('should refuse a part with neither content nor file', () => {
    const issue = operationBodyIssue(
      'archive',
      operation({ kind: 'multipart-related', parts: [{ contentType: 'application/json' }] })
    )
    expect(issue).toContain('body part 1 declares neither')
  })

  test('should refuse a placeholder naming an undeclared or non-body parameter', () => {
    const undeclared = operationBodyIssue(
      'archive',
      operation({ kind: 'raw', contentType: 'application/json', content: '{{params.title}}' })
    )
    expect(undeclared).toContain('{{params.title}}')
    const nonBody = operationBodyIssue(
      'archive',
      operation({ kind: 'raw', contentType: '{{params.reference}}', content: 'x' })
    )
    expect(nonBody).toContain('{{params.reference}}')
  })
})

const sendMessage = (
  body: ConnectionOperation['body'],
  attachments: Record<string, unknown>
): ConnectionOperation =>
  ({
    name: 'send-message',
    method: 'POST',
    path: '/messages',
    params: { text: { in: 'body', type: 'string' }, attachments },
    body,
  }) as unknown as ConnectionOperation

describe('operationBodyIssue — file parameters', () => {
  test('should accept a file part in a multipart body and a base64 file in a json body', () => {
    expect(
      operationBodyIssue('linkedin', sendMessage('multipart', { in: 'body', type: 'file' }))
    ).toBeUndefined()
    expect(
      operationBodyIssue(
        'linkedin',
        sendMessage('json', { in: 'body', type: 'file', encoding: 'base64' })
      )
    ).toBeUndefined()
  })

  test('should refuse a file parameter outside the body, naming it', () => {
    const issue = operationBodyIssue(
      'linkedin',
      sendMessage('multipart', { in: 'query', type: 'file' })
    )
    expect(issue).toContain("operation 'send-message'")
    expect(issue).toContain("'attachments'")
  })

  test('should refuse encoding on another type', () => {
    expect(
      operationBodyIssue(
        'linkedin',
        sendMessage('multipart', { in: 'body', type: 'string', encoding: 'base64' })
      )
    ).toContain('encoding')
  })

  test('should refuse a file part in a json or form body', () => {
    for (const body of ['json', 'form', undefined] as const) {
      expect(
        operationBodyIssue('linkedin', sendMessage(body, { in: 'body', type: 'file' }))
      ).toContain("'attachments'")
    }
  })
})
