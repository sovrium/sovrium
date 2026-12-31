/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TEMPLATE_CONTEXT_ANNOTATION } from '../../template'
import {
  BinaryTemplateSourceSchema,
  DocumentOutputSchema,
  FileRefSchema,
  HtmlTemplateSourceSchema,
  fileRefListSchema,
  templateSourceSchema,
} from './shared'

describe('templateSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(HtmlTemplateSourceSchema)

  test('accepts the three sources', () => {
    expect(decode({ asset: 'templates/invoice.html' })).toEqual({ asset: 'templates/invoice.html' })
    expect(decode({ key: 'letterheads/{{trigger.data.lang}}.html', bucket: 'templates' })).toEqual({
      key: 'letterheads/{{trigger.data.lang}}.html',
      bucket: 'templates',
    })
    expect(decode({ inline: '<h1>{{invoice.number}}</h1>' })).toEqual({
      inline: '<h1>{{invoice.number}}</h1>',
    })
  })

  test('refuses an asset path that leaves the project', () => {
    expect(() => decode({ asset: '../secrets/invoice.html' })).toThrow()
  })

  test('marks only the inline text with the escaping mode, so the generic pass skips it', () => {
    // The derived skip table reads this annotation; a source whose `inline`
    // lost it would be pre-rendered with no escaping.
    const textSource = templateSourceSchema('text')
    const members = (
      textSource.ast as unknown as {
        types: readonly {
          propertySignatures: readonly {
            name: string
            type: { annotations?: Record<string, unknown> }
          }[]
        }[]
      }
    ).types
    const contexts = members.flatMap((member) =>
      member.propertySignatures.map((property) => [
        property.name,
        property.type.annotations?.[TEMPLATE_CONTEXT_ANNOTATION],
      ])
    )
    expect(contexts).toEqual([
      ['asset', undefined],
      ['key', undefined],
      ['bucket', undefined],
      ['inline', 'text'],
    ])
  })
})

describe('BinaryTemplateSourceSchema', () => {
  test('refuses an inline binary template', () => {
    expect(() =>
      Schema.decodeUnknownSync(BinaryTemplateSourceSchema)({ inline: 'PK...' })
    ).toThrow()
  })
})

describe('FileRefSchema', () => {
  const decode = Schema.decodeUnknownSync(FileRefSchema)

  test.each([
    ['a storage key', 'legal/terms-2026.pdf'],
    ['a bucket file', { key: 'terms.pdf', bucket: 'library' }],
    ['a previous step', { step: 'renderCover' }],
    ['an asset', { asset: 'legal/terms.pdf' }],
    [
      'a record attachment',
      { record: { table: 'clients', id: '{{trigger.data.id}}', field: 'contract' } },
    ],
    ['a URL', { url: 'https://files.example.com/terms.pdf' }],
  ])('accepts %s', (_label, ref) => {
    expect(decode(ref)).toEqual(ref)
  })

  test('refuses a negative or fractional attachment index', () => {
    expect(() => decode({ record: { table: 't', id: '1', field: 'f', index: -1 } })).toThrow()
    expect(() => decode({ record: { table: 't', id: '1', field: 'f', index: 0.5 } })).toThrow()
  })
})

describe('fileRefListSchema', () => {
  const decode = Schema.decodeUnknownSync(fileRefListSchema(FileRefSchema))

  test('accepts a written list or one template resolving to a list', () => {
    expect(decode([{ step: 'a' }, 'b.pdf'])).toHaveLength(2)
    expect(decode('{{steps.renderLabels.results}}')).toBe('{{steps.renderLabels.results}}')
  })

  test('refuses an empty written list', () => {
    expect(() => decode([])).toThrow()
  })
})

describe('DocumentOutputSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentOutputSchema)

  test('needs only a filename', () => {
    expect(decode({ filename: 'badge.png' })).toEqual({ filename: 'badge.png' })
  })

  test('accepts a bucket, a key, an ifExists policy and an attachment target', () => {
    const output = decode({
      filename: 'contract.docx',
      bucket: 'contracts',
      key: 'contracts/{{trigger.data.id}}.docx',
      ifExists: 'suffix',
      attachTo: {
        table: 'contracts',
        record: '{{trigger.data.id}}',
        field: 'document',
        mode: 'replace',
      },
    })
    expect(output.attachTo?.mode).toBe('replace')
  })

  test('refuses an unknown ifExists policy and an unknown attachment mode', () => {
    expect(() => decode({ filename: 'a.pdf', ifExists: 'rename' })).toThrow()
    expect(() =>
      decode({
        filename: 'a.pdf',
        attachTo: { table: 't', record: '1', field: 'f', mode: 'merge' },
      })
    ).toThrow()
  })
})
