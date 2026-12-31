/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { NOTION_PAGE_MAPPINGS } from './notion-page-mappings'
import type { MappedNode } from './migrated-page-mapping'

const nodeOf = (row: MappedNode): Record<string, unknown> => ({
  type: row.type,
  key: 'migrated-node',
  ...(row.element !== undefined && row.element !== 'source-tag' ? { element: row.element } : {}),
  ...(row.holds === 'children' ? { children: [{ type: 'text', content: 'Inside' }] } : {}),
  ...(row.holds === 'content' ? { content: 'Onboarding checklist' } : {}),
  ...((row.requires ?? []).includes('triggerLabel') ? { triggerLabel: 'Before day one' } : {}),
})

const decodesOnAPage = (node: Record<string, unknown>): boolean =>
  Schema.decodeExit(AppSchema)({
    name: 'migrated',
    pages: [{ name: 'home', path: '/', components: [node] }],
  })._tag === 'Success'

const nodeRows = Object.entries(NOTION_PAGE_MAPPINGS.components).flatMap(([name, row]) =>
  row.outcome === 'node' ? [[name, row] as const] : []
)

describe('the Notion page table', () => {
  test('is the Notion source', () => {
    expect(NOTION_PAGE_MAPPINGS.source).toBe('notion')
  })

  test.each(nodeRows)('%s becomes a node the page schema accepts unbound', (_name, row) => {
    expect(decodesOnAPage(nodeOf(row))).toBe(true)
  })

  test('maps the blocks the plan names', () => {
    expect(NOTION_PAGE_MAPPINGS.components['heading_1']).toMatchObject({
      type: 'text',
      element: 'h1',
    })
    expect(NOTION_PAGE_MAPPINGS.components['callout']).toMatchObject({ type: 'alert' })
    expect(NOTION_PAGE_MAPPINGS.components['toggle']).toMatchObject({
      type: 'collapsible',
      requires: ['triggerLabel'],
    })
    expect(NOTION_PAGE_MAPPINGS.components['divider']).toMatchObject({ type: 'separator' })
    expect(NOTION_PAGE_MAPPINGS.components['code']).toMatchObject({ type: 'code' })
    expect(NOTION_PAGE_MAPPINGS.components['column_list']).toMatchObject({ type: 'grid' })
    expect(NOTION_PAGE_MAPPINGS.components['image']).toMatchObject({ type: 'image' })
  })

  test('an inline database is left behind for the data migration', () => {
    expect(NOTION_PAGE_MAPPINGS.components['child_database']).toMatchObject({
      outcome: 'left-behind',
    })
  })

  test('lists, mentions and synced blocks are not in the table, so they are reported', () => {
    for (const block of [
      'bulleted_list_item',
      'numbered_list_item',
      'to_do',
      'mention',
      'synced_block',
      'equation',
    ]) {
      expect(NOTION_PAGE_MAPPINGS.components[block]).toBeUndefined()
    }
  })
})
