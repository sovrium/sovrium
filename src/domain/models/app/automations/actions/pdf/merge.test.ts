/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageRangesSchema, PdfMergeActionSchema } from './merge'

describe('PageRangesSchema', () => {
  const decode = Schema.decodeUnknownSync(PageRangesSchema)

  test.each(['3', '1-3', '5-', '3,1-2', '1,4-6,9-', '{{trigger.data.pages}}'])(
    'accepts %s',
    (pages) => {
      expect(decode(pages)).toBe(pages)
    }
  )

  test.each(['0', '1-0', '-3', '1,,2', 'a-b', '1 - 3', '', 'page {{n}}', '{{a}}-{{b}}'])(
    'refuses %s',
    (pages) => {
      expect(() => decode(pages)).toThrow(/comma list/)
    }
  )
})

describe('PdfMergeActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfMergeActionSchema)
  const base = { name: 'buildClientFile', type: 'pdf', operator: 'merge' } as const
  const output = { filename: 'client-file.pdf' }

  test('decodes a written list mixing references and page selections', () => {
    const action = decode({
      ...base,
      props: {
        inputs: [
          { step: 'renderCover' },
          {
            file: { record: { table: 'clients', id: '{{trigger.data.id}}', field: 'contract' } },
            pages: '1-3',
          },
          { key: 'legal/terms.pdf', bucket: 'library' },
        ],
        output,
      },
    })
    expect(Array.isArray(action.props.inputs) && action.props.inputs).toHaveLength(3)
  })

  test('decodes one template resolving to the list at run time', () => {
    const action = decode({ ...base, props: { inputs: '{{steps.renderLabels.results}}', output } })
    expect(action.props.inputs).toBe('{{steps.renderLabels.results}}')
  })

  test('refuses an empty list and a malformed page selection', () => {
    expect(() => decode({ ...base, props: { inputs: [], output } })).toThrow()
    expect(() =>
      decode({ ...base, props: { inputs: [{ file: 'a.pdf', pages: 'first' }], output } })
    ).toThrow()
  })
})
