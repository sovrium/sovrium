/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DocumentGeneratePdfActionSchema } from './generate-pdf'

describe('DocumentGeneratePdfActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentGeneratePdfActionSchema)
  const base = { name: 'renderInvoice', type: 'document', operator: 'generatePdf' } as const

  test('decodes a full page setup', () => {
    const action = decode({
      ...base,
      props: {
        template: { asset: 'templates/invoice.html' },
        data: { invoice: '{{trigger.data}}' },
        pageSize: 'A3',
        orientation: 'landscape',
        margins: { top: '20mm', left: '0.5in' },
        header: { inline: '<div>{{invoice.customer}}</div>' },
        footer: { inline: '<div>Page {{pageNumber}} of {{totalPages}}</div>' },
        allowRemoteAssets: true,
        output: { filename: 'invoice.pdf', bucket: 'invoices' },
      },
    })
    expect(action.props.pageSize).toBe('A3')
    expect(action.props.margins?.left).toBe('0.5in')
  })

  test('requires a template and an output', () => {
    expect(() => decode({ ...base, props: { output: { filename: 'a.pdf' } } })).toThrow()
    expect(() => decode({ ...base, props: { template: { inline: '<p>x</p>' } } })).toThrow()
  })

  test('refuses an unknown page size and a unitless margin', () => {
    const template = { inline: '<p>x</p>' }
    const output = { filename: 'a.pdf' }
    expect(() => decode({ ...base, props: { template, output, pageSize: 'A0' } })).toThrow()
    expect(() => decode({ ...base, props: { template, output, margins: { top: '20' } } })).toThrow(
      /page length/
    )
  })

  test('takes a locale, literal or templated', () => {
    const template = { inline: '<p>{{t "invoice.title"}}</p>' }
    const output = { filename: 'a.pdf' }
    expect(decode({ ...base, props: { template, output, locale: 'fr' } }).props.locale).toBe('fr')
    const templated = decode({
      ...base,
      props: { template, output, locale: '{{trigger.data.lang}}' },
    })
    expect(templated.props.locale).toBe('{{trigger.data.lang}}')
  })
})
