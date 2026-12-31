/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DocumentGenerateXlsxActionSchema } from './generate-xlsx'

describe('DocumentGenerateXlsxActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentGenerateXlsxActionSchema)
  const base = { name: 'exportWorkbook', type: 'document', operator: 'generateXlsx' } as const
  const output = { filename: 'export.xlsx', key: 'exports/latest.xlsx' }

  test('decodes the single-sheet form with an output', () => {
    const action = decode({ ...base, props: { data: '{{steps.fetchRecords.result}}', output } })
    expect(action.props.output.key).toBe('exports/latest.xlsx')
  })

  test('decodes the multi-sheet form', () => {
    const action = decode({
      ...base,
      props: { output, sheets: [{ name: 'Invoices', data: '{{steps.invoices.result}}' }] },
    })
    expect(action.props.sheets).toHaveLength(1)
  })

  test('requires an output: filename and destination are not its spelling', () => {
    expect(() => decode({ ...base, props: { data: '{{a}}' } })).toThrow()
  })

  test('refuses both data and sheets, and neither', () => {
    expect(() =>
      decode({ ...base, props: { output, data: '{{a}}', sheets: [{ name: 'S', data: '{{b}}' }] } })
    ).toThrow(/exactly one/)
    expect(() => decode({ ...base, props: { output } })).toThrow(/exactly one/)
  })

  test('decodes the template-fill mode: a workbook template and an object of values', () => {
    const action = decode({
      ...base,
      props: {
        template: { asset: 'templates/quote.xlsx' },
        data: { quote: '{{trigger.data}}', lines: '{{steps.fetchLines.result}}' },
        locale: 'fr',
        output,
      },
    })
    expect(action.props.template).toEqual({ asset: 'templates/quote.xlsx' })
    expect(action.props.data).toEqual({
      quote: '{{trigger.data}}',
      lines: '{{steps.fetchLines.result}}',
    })
  })

  test('accepts a template with no data', () => {
    const props = { template: { key: 'forms/blank.xlsx', bucket: 'templates' }, output }
    expect(decode({ ...base, props }).props.template).toBeDefined()
  })

  test('refuses the from-data props beside a template', () => {
    const template = { asset: 'templates/quote.xlsx' }
    expect(() =>
      decode({ ...base, props: { template, output, sheets: [{ name: 'S', data: '{{b}}' }] } })
    ).toThrow(/belong to writing a workbook from rows/)
    expect(() =>
      decode({ ...base, props: { template, output, columns: [{ field: 'name' }] } })
    ).toThrow(/belong to writing a workbook from rows/)
    expect(() => decode({ ...base, props: { template, output, sheetName: 'Quote' } })).toThrow(
      /belong to writing a workbook from rows/
    )
  })

  test('refuses a row list as the values of a template, and an object as rows', () => {
    const template = { asset: 'templates/quote.xlsx' }
    expect(() => decode({ ...base, props: { template, output, data: '{{rows}}' } })).toThrow(
      /not a list of rows/
    )
    expect(() => decode({ ...base, props: { output, data: { rows: '{{rows}}' } } })).toThrow(
      /exactly one/
    )
  })

  test('refuses an inline template, which a workbook cannot be', () => {
    expect(() =>
      decode({ ...base, props: { template: { inline: '{{quote.number}}' }, output } })
    ).toThrow()
  })
})
