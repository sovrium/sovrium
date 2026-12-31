/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { templateBodySchema } from './template'
import {
  deriveTemplateContextPaths,
  TEMPLATE_CONTEXT_PATHS,
  templateContextPathsFor,
} from './template-context-service'

/**
 * Parity: the props a handler renders ITSELF as template text, written out by
 * hand here, against the table derived from the schema. A new template-bearing
 * prop that is added to a handler but not annotated (so the generic pass would
 * pre-render it), or annotated but forgotten here, breaks this test.
 */
const HANDLER_TEMPLATE_PROPS: Readonly<Record<string, ReadonlyArray<string>>> = {
  'document/generatePdf': ['template.inline', 'header.inline', 'footer.inline'],
  'document/generateImage': ['template.inline'],
  'email/send': ['template.inline', 'text.inline', 'subject.inline'],
}

describe('templateContext paths derived from the action union', () => {
  test('match the props each handler renders itself', () => {
    const derived = Object.fromEntries(
      [...TEMPLATE_CONTEXT_PATHS].map(([key, paths]) => [key, paths.map((p) => p.path).sort()])
    )
    const expected = Object.fromEntries(
      Object.entries(HANDLER_TEMPLATE_PROPS).map(([key, paths]) => [key, [...paths].sort()])
    )
    expect(derived).toEqual(expected)
  })

  test('carry the escaping mode of each prop', () => {
    expect(templateContextPathsFor('email', 'send')).toContainEqual({
      path: 'text.inline',
      context: 'text',
    })
    expect(templateContextPathsFor('email', 'send')).toContainEqual({
      path: 'template.inline',
      context: 'html',
    })
  })

  test('an action with no template text has none', () => {
    expect(templateContextPathsFor('http', 'post')).toEqual([])
    expect(templateContextPathsFor('ref', undefined)).toEqual([])
  })

  test('walk optional wrappers, nested structs and unions', () => {
    const union = Schema.Union([
      Schema.Struct({
        type: Schema.Literal('x'),
        operator: Schema.Literals(['a', 'b']),
        props: Schema.Struct({
          plain: Schema.String,
          nested: Schema.optional(
            Schema.Struct({ deep: Schema.Union([Schema.Struct({ t: templateBodySchema('xml') })]) })
          ),
        }),
      }),
    ])
    const table = deriveTemplateContextPaths(union.ast)
    expect(table.get('x/a')).toEqual([{ path: 'nested.deep.t', context: 'xml' }])
    expect(table.get('x/b')).toEqual([{ path: 'nested.deep.t', context: 'xml' }])
  })
})
