/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileDownloadActionSchema } from './download'

describe('FileDownloadActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileDownloadActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'testDownload',
      type: 'file',
      operator: 'download',
      props: {
        key: 'uploads/documents/report.pdf',
      },
    })
    expect(result.operator).toBe('download')
    expect(result.props.key).toBe('uploads/documents/report.pdf')
  })

  test('decodes with template variable key', () => {
    const result = decode({
      name: 'dynamicDownload',
      type: 'file',
      operator: 'download',
      props: {
        key: '{{previousStep.result.key}}',
      },
    })
    expect(result.props.key).toBe('{{previousStep.result.key}}')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'test',
        type: 'file',
        operator: 'download',
        props: {},
      })
    ).toThrow()
  })
})
