/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  PAGE_DESIGN_TREE_FORMAT,
  pageDesignTreeSchema,
  pageExportStampSchema,
  pageNodeIdSchema,
} from './page-design-tree'

const tree = {
  format: PAGE_DESIGN_TREE_FORMAT,
  version: 1,
  page: 'dashboard',
  nodes: [
    {
      id: 'dashboard:/components/0',
      key: 'kpi-row',
      type: 'grid',
      layout: {
        gap: { value: '1rem', token: 'spacing.4' },
        direction: { value: 'row' },
      },
      responsive: { md: { gap: { value: '1.5rem', token: 'spacing.6' } } },
      children: [
        {
          id: 'dashboard:/components/0/children/0',
          type: 'card',
          locked: 'template',
          children: [],
        },
        {
          id: 'dashboard:/components/0/children/1',
          type: 'button',
          variant: 'outline',
          size: 'sm',
          content: 'Export CSV',
          children: [],
        },
      ],
    },
  ],
}

describe('pageNodeIdSchema', () => {
  test('accepts a page name and a JSON Pointer, escapes included', () => {
    for (const id of ['dashboard:/components/0', 'a:/components/1/children/0', 'p:/x~1y']) {
      expect(decodeSafe(pageNodeIdSchema)(id).success).toBe(true)
    }
  })

  test('refuses an id with no pointer, the page root, or a bad escape', () => {
    for (const id of [
      'dashboard',
      'dashboard:',
      'dashboard:/',
      'dashboard:/a~2',
      ':/components/0',
    ]) {
      expect(decodeSafe(pageNodeIdSchema)(id).success).toBe(false)
    }
  })
})

describe('pageDesignTreeSchema', () => {
  test('decodes a tree with layout, responsive values, content and a locked subtree', () => {
    expect(decodeSafe(pageDesignTreeSchema)(tree).success).toBe(true)
  })

  test('refuses a binding or a data source on a node: those live in the node map', () => {
    const [root] = tree.nodes
    const withBinding = { ...tree, nodes: [{ ...root, dataSource: { table: 'tickets' } }] }
    expect(decodeSafe(pageDesignTreeSchema)(withBinding).success).toBe(false)
  })

  test('refuses a layout property outside the six a tool may change', () => {
    const [root] = tree.nodes
    const withColour = {
      ...tree,
      nodes: [{ ...root, layout: { background: { value: '#fff' } } }],
    }
    expect(decodeSafe(pageDesignTreeSchema)(withColour).success).toBe(false)
  })

  test('refuses an unknown locked kind and a non-kebab key', () => {
    const [root] = tree.nodes
    expect(
      decodeSafe(pageDesignTreeSchema)({ ...tree, nodes: [{ ...root, locked: 'form' }] }).success
    ).toBe(false)
    expect(
      decodeSafe(pageDesignTreeSchema)({ ...tree, nodes: [{ ...root, key: 'KPI Row' }] }).success
    ).toBe(false)
  })
})

describe('pageExportStampSchema', () => {
  test('decodes each drawn node with its path id, its key and its content hash', () => {
    const stamp = [
      { id: 'dashboard:/components/0', key: 'kpi-row', contentHash: 'a'.repeat(64) },
      { id: 'dashboard:/components/0/children/0', contentHash: 'b'.repeat(64) },
    ]
    expect(decodeSafe(pageExportStampSchema)(stamp).success).toBe(true)
  })

  test('refuses a short hash and an upper-case hash', () => {
    for (const bad of [
      { id: 'dashboard:/components/0', contentHash: 'abc' },
      { id: 'dashboard:/components/0', contentHash: 'A'.repeat(64) },
    ]) {
      expect(decodeSafe(pageExportStampSchema)([bad]).success).toBe(false)
    }
  })
})
