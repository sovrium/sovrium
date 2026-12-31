/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { WEBFLOW_PAGE_MAPPINGS } from './webflow-page-mappings'
import type { MappedNode } from './migrated-page-mapping'

/** Webflow's own element-type vocabulary, pinned byte for byte with its typings. */
const WEBFLOW_TYPINGS = join(
  import.meta.dir,
  ...Array.from({ length: 8 }, () => '..'),
  'scripts',
  'baselines',
  'design-system-adapters',
  'webflow',
  '2.2.2',
  'reference',
  'typings',
  'elements-generated.d.ts.txt'
)

const nodeOf = (row: MappedNode): Record<string, unknown> => ({
  type: row.type,
  key: 'migrated-node',
  ...(row.element === 'source-tag' ? { element: 'h2' } : {}),
  ...(row.element !== undefined && row.element !== 'source-tag' ? { element: row.element } : {}),
  ...(row.holds === 'children' ? { children: [{ type: 'text', content: 'Inside' }] } : {}),
  ...(row.holds === 'content' ? { content: 'Harbour Studio' } : {}),
})

const decodesOnAPage = (node: Record<string, unknown>): boolean =>
  Schema.decodeExit(AppSchema)({
    name: 'migrated',
    pages: [{ name: 'home', path: '/', components: [node] }],
  })._tag === 'Success'

const rows = Object.entries(WEBFLOW_PAGE_MAPPINGS.components)
const nodeRows = rows.flatMap(([name, row]) =>
  row.outcome === 'node' ? [[name, row] as const] : []
)

describe('the Webflow page table', () => {
  test('is the Webflow source', () => {
    expect(WEBFLOW_PAGE_MAPPINGS.source).toBe('webflow')
  })

  test('keys every row by an element type Webflow’s pinned typings declare', () => {
    const typings = readFileSync(WEBFLOW_TYPINGS, 'utf-8')
    for (const [name] of rows) expect(typings, name).toContain(`type: '${name}'`)
  })

  test.each(nodeRows)('%s becomes a node the page schema accepts unbound', (_name, row) => {
    expect(decodesOnAPage(nodeOf(row))).toBe(true)
  })

  test('a heading takes its level from its own tag', () => {
    const heading = WEBFLOW_PAGE_MAPPINGS.components['Heading']
    expect(heading).toMatchObject({ type: 'text', element: 'source-tag' })
  })

  test('a form is one form node; its inputs and messages are absorbed into the extracted form', () => {
    expect(WEBFLOW_PAGE_MAPPINGS.components['FormWrapper']).toMatchObject({ type: 'form' })
    for (const part of ['FormForm', 'FormTextInput', 'FormSuccessMessage', 'FormErrorMessage']) {
      expect(WEBFLOW_PAGE_MAPPINGS.components[part]).toMatchObject({
        outcome: 'absorbed',
        into: 'form',
      })
    }
  })

  test('custom code is not in the table, so it is reported and never carried', () => {
    expect(WEBFLOW_PAGE_MAPPINGS.components['HtmlEmbed']).toBeUndefined()
    expect(WEBFLOW_PAGE_MAPPINGS.components['CustomCode']).toBeUndefined()
  })

  test('reads flex and grid layout onto the container vocabulary plus columns', () => {
    expect(WEBFLOW_PAGE_MAPPINGS.layout['gap']?.property).toBe('gap')
    expect(WEBFLOW_PAGE_MAPPINGS.layout['flex-direction']?.property).toBe('direction')
    expect(WEBFLOW_PAGE_MAPPINGS.layout['grid-template-columns']?.property).toBe('columns')
  })
})
