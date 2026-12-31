/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { FIGMA_PAGE_DOCUMENT_FORMAT, figmaPageDocumentSchema } from './adapter-figma-pages'

const kpiRow = {
  name: 'kpi-row',
  nodeType: 'FRAME',
  sovrium: { id: 'dashboard:/components/1', type: 'flex' },
  layoutMode: 'HORIZONTAL',
  itemSpacing: 16,
  paddingTop: 24,
  paddingRight: 24,
  paddingBottom: 24,
  paddingLeft: 24,
  boundVariables: { itemSpacing: 'spacing/4' },
  children: [
    {
      name: 'stat-card',
      nodeType: 'INSTANCE',
      sovrium: { id: 'dashboard:/components/1/children/0', type: 'card' },
      locked: true,
      children: [],
    },
  ],
}

const document = {
  format: FIGMA_PAGE_DOCUMENT_FORMAT,
  version: 1,
  page: 'dashboard',
  variables: ['light.tokens.json', 'dark.tokens.json'],
  boards: [
    { breakpoint: 'base', width: 390, nodes: [kpiRow] },
    { breakpoint: 'md', width: 768, nodes: [{ ...kpiRow, itemSpacing: 32 }] },
  ],
  exported: [
    { id: 'dashboard:/components/1', contentHash: 'c'.repeat(64) },
    { id: 'dashboard:/components/1/children/0', contentHash: 'd'.repeat(64) },
  ],
}

describe('figmaPageDocumentSchema', () => {
  test('decodes a page drawn at its base width and at one breakpoint', () => {
    expect(decodeSafe(figmaPageDocumentSchema)(document).success).toBe(true)
  })

  test('decodes a kit component the designer added, tagged with a type and no id', () => {
    const added = {
      name: 'Badge',
      nodeType: 'INSTANCE',
      sovrium: { type: 'badge' },
      componentProperties: { variant: 'secondary' },
      children: [{ name: 'label', nodeType: 'TEXT', characters: 'Beta', children: [] }],
    }
    const edited = {
      ...document,
      boards: [{ breakpoint: 'base', width: 390, nodes: [kpiRow, added] }],
    }
    expect(decodeSafe(figmaPageDocumentSchema)(edited).success).toBe(true)
  })

  test('refuses a layer carrying a binding or a visibility rule', () => {
    const smuggled = {
      ...document,
      boards: [
        {
          breakpoint: 'base',
          width: 390,
          nodes: [{ ...kpiRow, visibility: { roles: ['admin'] } }],
        },
      ],
    }
    expect(decodeSafe(figmaPageDocumentSchema)(smuggled).success).toBe(false)
  })

  test('refuses a negative spacing and an unknown auto-layout direction', () => {
    for (const bad of [{ itemSpacing: -4 }, { layoutMode: 'GRID' }]) {
      const broken = {
        ...document,
        boards: [{ breakpoint: 'base', width: 390, nodes: [{ ...kpiRow, ...bad }] }],
      }
      expect(decodeSafe(figmaPageDocumentSchema)(broken).success).toBe(false)
    }
  })

  test('refuses a document without its export stamp, or a stamp with a short hash', () => {
    const { exported: _stamp, ...unstamped } = document
    expect(decodeSafe(figmaPageDocumentSchema)(unstamped).success).toBe(false)
    expect(
      decodeSafe(figmaPageDocumentSchema)({
        ...document,
        exported: [{ id: 'dashboard:/components/1', contentHash: 'abc' }],
      }).success
    ).toBe(false)
  })

  test('decodes an absolutely positioned layer and the two sizing modes, so the import can report it', () => {
    const floating = {
      name: 'Help bubble',
      nodeType: 'FRAME',
      sovrium: { id: 'dashboard:/components/2', type: 'card' },
      layoutPositioning: 'ABSOLUTE',
      layoutSizingHorizontal: 'FIXED',
      layoutSizingVertical: 'HUG',
      children: [],
    }
    const drawn = {
      ...document,
      boards: [
        {
          breakpoint: 'base',
          width: 390,
          nodes: [{ ...kpiRow, layoutSizingHorizontal: 'FILL' }, floating],
        },
      ],
    }
    expect(decodeSafe(figmaPageDocumentSchema)(drawn).success).toBe(true)
  })

  test('refuses a sizing or positioning value the plugin API does not have', () => {
    for (const bad of [{ layoutSizingHorizontal: 'STRETCH' }, { layoutPositioning: 'FIXED' }]) {
      const broken = {
        ...document,
        boards: [{ breakpoint: 'base', width: 390, nodes: [{ ...kpiRow, ...bad }] }],
      }
      expect(decodeSafe(figmaPageDocumentSchema)(broken).success).toBe(false)
    }
  })
})
