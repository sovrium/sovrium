/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DocumentGenerateDocxActionSchema } from './generate-docx'

describe('DocumentGenerateDocxActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentGenerateDocxActionSchema)
  const base = { name: 'fillContract', type: 'document', operator: 'generateDocx' } as const

  test('decodes a template from an asset and one from a bucket', () => {
    const output = { filename: 'contract.docx' }
    const fromAsset = decode({
      ...base,
      props: { template: { asset: 'templates/contract.docx' }, output },
    })
    const fromBucket = decode({
      ...base,
      props: {
        template: { key: 'contract.docx', bucket: 'templates' },
        data: { client: '{{trigger.data}}' },
        output,
      },
    })
    expect(fromAsset.props.template).toEqual({ asset: 'templates/contract.docx' })
    expect(fromBucket.props.data).toEqual({ client: '{{trigger.data}}' })
  })

  test('refuses an inline template, which a binary format cannot be', () => {
    expect(() =>
      decode({
        ...base,
        props: { template: { inline: '{{client.name}}' }, output: { filename: 'a.docx' } },
      })
    ).toThrow()
  })

  test('takes a locale', () => {
    const props = { template: { asset: 't.docx' }, locale: 'de', output: { filename: 'a.docx' } }
    expect(decode({ ...base, props }).props.locale).toBe('de')
  })
})
