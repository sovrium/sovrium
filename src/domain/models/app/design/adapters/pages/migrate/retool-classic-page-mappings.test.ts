/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { RETOOL_CLASSIC_PAGE_MAPPINGS } from './retool-classic-page-mappings'
import type { MappedNode } from './migrated-page-mapping'

/** The literal value a kit key needs when a row says the node requires it. */
const REQUIRED_SAMPLES: Readonly<Record<string, unknown>> = {
  items: [{ term: 'Plan', detail: 'Team' }],
  triggerLabel: 'Shipping details',
}

/** The node a row draws, filled the way its `holds` and `requires` say. */
const nodeOf = (row: MappedNode): Record<string, unknown> => ({
  type: row.type,
  key: 'migrated-node',
  ...(row.element !== undefined && row.element !== 'source-tag' ? { element: row.element } : {}),
  ...(row.holds === 'children' ? { children: [{ type: 'text', content: 'Inside' }] } : {}),
  ...(row.holds === 'content' ? { content: 'Quarterly revenue' } : {}),
  ...Object.fromEntries((row.requires ?? []).map((key) => [key, REQUIRED_SAMPLES[key]])),
})

const decodesOnAPage = (node: Record<string, unknown>): boolean =>
  Schema.decodeExit(AppSchema)({
    name: 'migrated',
    pages: [{ name: 'home', path: '/', components: [node] }],
  })._tag === 'Success'

const typeOf = (name: string) => {
  const row = RETOOL_CLASSIC_PAGE_MAPPINGS.components[name]
  return row?.outcome === 'node' ? row.type : undefined
}

const nodeRows = Object.entries(RETOOL_CLASSIC_PAGE_MAPPINGS.components).flatMap(([name, row]) =>
  row.outcome === 'node' ? [[name, row] as const] : []
)

describe('the Retool classic page table', () => {
  test('is the Retool classic source', () => {
    expect(RETOOL_CLASSIC_PAGE_MAPPINGS.source).toBe('retool-classic')
  })

  test.each(nodeRows)('%s becomes a node the page schema accepts unbound', (_name, row) => {
    expect(decodesOnAPage(nodeOf(row))).toBe(true)
  })

  test('maps the components the plan names, and a form stays an unbound form node', () => {
    expect(typeOf('Table')).toBe('table')
    expect(typeOf('Container')).toBe('container')
    expect(typeOf('TabbedContainer')).toBe('tabs')
    expect(typeOf('Form')).toBe('form')
    expect(typeOf('KeyValue')).toBe('description-list')
    expect(typeOf('Text')).toBe('text')
    expect(typeOf('Button')).toBe('button')
    expect(typeOf('Stack')).toBe('flex')
  })

  test('holds no row for a component that draws from data or code, so it is reported', () => {
    for (const name of ['Chart', 'ListView', 'GridView', 'CustomComponent', 'HTML', 'IFrame']) {
      expect(RETOOL_CLASSIC_PAGE_MAPPINGS.components[name]).toBeUndefined()
    }
  })

  test('a key-value list needs literal pairs, never an empty placeholder', () => {
    const row = RETOOL_CLASSIC_PAGE_MAPPINGS.components['KeyValue']
    expect(row?.outcome === 'node' ? row.requires : undefined).toEqual(['items'])
    expect(decodesOnAPage({ type: 'description-list', items: [] })).toBe(false)
  })
})
