/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileUploadActionSchema } from './upload'

describe('FileUploadActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileUploadActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testUpload',
      type: 'file',
      operator: 'upload',
      props: {
        source: '{{fetchFile.result}}',
      },
    })
    expect(result.operator).toBe('upload')
    expect(result.props.source).toBe('{{fetchFile.result}}')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'fullUpload',
      type: 'file',
      operator: 'upload',
      props: {
        source: 'https://example.com/file.pdf',
        path: 'uploads/documents/report.pdf',
        contentType: 'application/pdf',
      },
    })
    expect(result.props.path).toBe('uploads/documents/report.pdf')
    expect(result.props.contentType).toBe('application/pdf')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'upload',
        props: {},
      })
    ).toThrow()
  })

  test('decodes headers for an authenticated URL source', () => {
    const result = decode({
      name: 'storeAttachment',
      type: 'file',
      operator: 'upload',
      props: {
        source: 'https://api.example.com/v1/messages/msg_1/attachments/att_1',
        headers: { 'X-API-KEY': '$env.UNIPILE_API_KEY', Accept: 'application/octet-stream' },
        path: 'linkedin/attachments/att_1.pdf',
      },
    })
    expect(result.props.headers).toEqual({
      'X-API-KEY': '$env.UNIPILE_API_KEY',
      Accept: 'application/octet-stream',
    })
  })

  test('rejects a header value that is not a string', () => {
    expect(() =>
      decode({
        name: 'storeAttachment',
        type: 'file',
        operator: 'upload',
        props: { source: 'https://api.example.com/file', headers: { 'X-Retries': 3 } },
      })
    ).toThrow()
  })

  test('decodes a bucket the file is stored in', () => {
    const result = decode({
      name: 'storeAttachment',
      type: 'file',
      operator: 'upload',
      props: { source: 'https://api.example.com/file', bucket: 'message-attachments' },
    })
    expect(result.props.bucket).toBe('message-attachments')
  })

  test('rejects an empty bucket name', () => {
    expect(() =>
      decode({
        name: 'storeAttachment',
        type: 'file',
        operator: 'upload',
        props: { source: 'https://api.example.com/file', bucket: '' },
      })
    ).toThrow()
  })
})
