/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileExtractTextActionSchema } from './extract-text'

describe('FileExtractTextActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileExtractTextActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'extractResume',
      type: 'file',
      operator: 'extractText',
      props: {
        source: '{{steps.uploadFile.result.key}}',
      },
    })
    expect(result.operator).toBe('extractText')
    expect(result.props.source).toBe('{{steps.uploadFile.result.key}}')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'extractDocs',
      type: 'file',
      operator: 'extractText',
      props: {
        source: 'documents/report.pdf',
        format: 'markdown',
      },
    })
    expect(result.props.format).toBe('markdown')
  })

  test('accepts plain format', () => {
    const result = decode({
      name: 'extractPlain',
      type: 'file',
      operator: 'extractText',
      props: {
        source: 'files/contract.docx',
        format: 'plain',
      },
    })
    expect(result.props.format).toBe('plain')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'extractText',
        props: {},
      })
    ).toThrow()
  })

  test('rejects invalid format', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'extractText',
        props: { source: 'file.pdf', format: 'html' },
      })
    ).toThrow()
  })

  test('rejects wrong operator', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'generatePdf',
        props: { source: 'file.pdf' },
      })
    ).toThrow()
  })
})
