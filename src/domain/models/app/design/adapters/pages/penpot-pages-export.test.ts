/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { exportFigmaPage, type FigmaPageExportInput } from './figma-pages-export'
import { exportPenpotFile, type PenpotExportInput } from './penpot-pages-export'
import { PENPOT_ROOT_FRAME_ID } from './penpot-pages-format'
import type { PageDesignTreeNode } from '@/domain/models/api/admin/design-system/page-design-tree'

const HASH = 'c'.repeat(64)

const ROW: PageDesignTreeNode = {
  id: 'home:/components/0',
  key: 'row',
  type: 'flex',
  layout: {
    direction: { value: 'row' },
    gap: { value: '1rem', token: 'spacing.4' },
    padding: { value: '1.5rem', token: 'spacing.6' },
    justify: { value: 'space-between' },
  },
  children: [
    {
      id: 'home:/components/0/children/0',
      type: 'button',
      variant: 'outline',
      content: 'One',
      children: [],
    },
    { id: 'home:/components/0/children/1', type: 'button', content: 'Two', children: [] },
  ],
}

const INTRO: PageDesignTreeNode = {
  id: 'home:/components/1',
  type: 'text',
  content: 'Every ticket.',
  children: [],
}

const FIGMA: FigmaPageExportInput = {
  page: 'home',
  nodes: [ROW, INTRO],
  map: [ROW, ...ROW.children, INTRO].map((node) => ({
    id: node.id,
    type: node.type,
    contentHash: HASH,
  })),
  islands: {},
  templates: [],
  translations: {},
  breakpoints: {},
  variables: new Set(),
}

const INPUT: PenpotExportInput = {
  app: 'desk',
  pages: [{ document: exportFigmaPage(FIGMA), nodes: FIGMA.nodes }],
}

type Shape = Record<string, unknown>
const shapesOf = (input: PenpotExportInput = INPUT): Shape[] =>
  exportPenpotFile(input)
    .filter((entry) => /\/pages\/[^/]+\/[^/]+\.json$/.test(entry.path))
    .map((entry) => JSON.parse(entry.text) as Shape)
const taggedAs = (id: string): Shape | undefined =>
  shapesOf().find(
    (shape) =>
      (shape['pluginData'] as { sovrium?: { id?: string } } | undefined)?.sovrium?.id === id
  )

describe('exportPenpotFile', () => {
  test('writes the manifest, the file record, and per page its record and every shape, in path order', () => {
    const entries = exportPenpotFile(INPUT)
    const paths = entries.map((entry) => entry.path)
    expect(paths).toEqual(paths.toSorted())
    expect(paths).toContain('manifest.json')
    const manifest = JSON.parse(entries.find((entry) => entry.path === 'manifest.json')?.text ?? '')
    expect(manifest).toMatchObject({ type: 'penpot/export-files', version: 1 })
    const pageRecord = entries.find((entry) => /\/pages\/[^/]+\.json$/.test(entry.path))
    expect(JSON.parse(pageRecord?.text ?? '')).toMatchObject({ name: 'home', index: 0 })
  })

  test('is the same bytes every time', () => {
    expect(exportPenpotFile(INPUT)).toEqual(exportPenpotFile(INPUT))
  })

  test('hangs one board, carrying the page and its stamp, under the root frame', () => {
    const shapes = shapesOf()
    const root = shapes.find((shape) => shape['id'] === PENPOT_ROOT_FRAME_ID)
    const board = shapes.find((shape) => shape['id'] === (root?.['shapes'] as string[])[0])
    const tag = (board?.['pluginData'] as { sovrium: { page: string; stamp: string } }).sovrium
    expect(tag.page).toBe('home')
    expect(JSON.parse(tag.stamp)).toHaveLength(4)
  })

  test('draws a container as a flex frame on the token scale, in px, its children last in flow first', () => {
    const row = taggedAs(ROW.id)
    expect(row).toMatchObject({
      type: 'frame',
      layout: 'flex',
      layoutFlexDir: 'row',
      layoutGap: { rowGap: 16, columnGap: 16 },
      layoutPadding: { p1: 24, p2: 24, p3: 24, p4: 24 },
      layoutJustifyContent: 'space-between',
      pluginData: { sovrium: { id: ROW.id, type: 'flex' } },
    })
    const [first, second] = ROW.children.map((child) => taggedAs(child.id)?.['id'])
    expect(row?.['shapes']).toEqual([second, first])
  })

  test('tags a kit component with its variant, and draws its text as an untagged label', () => {
    const button = taggedAs(ROW.children[0]?.id ?? '')
    expect(button?.['pluginData']).toEqual({
      sovrium: { id: ROW.children[0]?.id, type: 'button', variant: 'outline' },
    })
    const label = shapesOf().find((shape) => shape['parentId'] === button?.['id'])
    expect(label).toMatchObject({ type: 'text', name: 'label' })
    expect(label?.['pluginData']).toBeUndefined()
  })

  test('draws a text node as a Penpot text, root to paragraph to leaf', () => {
    expect(taggedAs(INTRO.id)?.['content']).toMatchObject({
      type: 'root',
      children: [
        {
          type: 'paragraph-set',
          children: [{ type: 'paragraph', children: [{ text: 'Every ticket.' }] }],
        },
      ],
    })
  })
})
