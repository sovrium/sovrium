/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { exportFigmaPage, type FigmaPageExportInput } from './figma-pages-export'
import { exportPenpotFile, type PenpotArchiveEntry } from './penpot-pages-export'
import { fromPenpot, isPenpotExport, parsePenpotFile } from './penpot-pages-parse'
import type { PageDesignTreeNode } from '@/domain/models/api/admin/design-system/page-design-tree'

const HASH = 'd'.repeat(64)
const SCALE = { spacing: { '4': '1rem', '6': '1.5rem', '8': '2rem' } }

const ROW: PageDesignTreeNode = {
  id: 'home:/components/0',
  type: 'flex',
  layout: {
    direction: { value: 'row-reverse' },
    gap: { value: '1rem', token: 'spacing.4' },
  },
  children: [
    { id: 'home:/components/0/children/0', type: 'button', content: 'One', children: [] },
    { id: 'home:/components/0/children/1', type: 'button', content: 'Two', children: [] },
  ],
}

const FIGMA: FigmaPageExportInput = {
  page: 'home',
  nodes: [ROW],
  map: [ROW, ...ROW.children].map((node) => ({ id: node.id, type: node.type, contentHash: HASH })),
  islands: {},
  templates: [],
  translations: {},
  breakpoints: {},
  variables: new Set(),
}

const exported = (): PenpotArchiveEntry[] => [
  ...exportPenpotFile({
    app: 'desk',
    pages: [{ document: exportFigmaPage(FIGMA), nodes: FIGMA.nodes }],
  }),
]

type Shape = Record<string, unknown>

/** The archive with the shape tagged `id` edited. */
const edited = (id: string, edit: (shape: Shape) => void): PenpotArchiveEntry[] =>
  exported().map((entry) => {
    const value = JSON.parse(entry.text) as Shape
    const tag = (value['pluginData'] as { sovrium?: { id?: string } } | undefined)?.sovrium
    if (tag?.id !== id) return entry
    edit(value)
    return { ...entry, text: JSON.stringify(value) }
  })

const readOnly = (entries: readonly PenpotArchiveEntry[]) => {
  const result = parsePenpotFile(entries, SCALE)
  if (!result.ok) throw new Error(result.error)
  const [page] = result.pages
  if (page === undefined) throw new Error('no page read')
  return page
}

describe('parsePenpotFile', () => {
  test('an unedited export reads back as the tree it was drawn from, stamp and reversed direction kept', () => {
    const page = readOnly(exported())
    expect(page.stamped).toBe(true)
    expect(page.reading.exported).toHaveLength(3)
    const [row] = page.reading.tree.nodes
    expect(row?.id).toBe(ROW.id)
    expect(row?.layout).toEqual({
      direction: { value: 'row-reverse' },
      gap: { value: '1rem', token: 'spacing.4' },
    })
    expect(row?.children.map((child) => [child.id, child.content])).toEqual([
      [ROW.children[0]?.id, 'One'],
      [ROW.children[1]?.id, 'Two'],
    ])
  })

  test('a reordered frame reads in its new order: Penpot lists children from the last in flow', () => {
    const page = readOnly(
      edited(ROW.id, (shape) => {
        shape['shapes'] = (shape['shapes'] as string[]).toReversed()
      })
    )
    expect(page.reading.tree.nodes[0]?.children.map((child) => child.id)).toEqual(
      ROW.children.map((child) => child.id).toReversed()
    )
  })

  test('a gap on the scale reads back to its step, one off it is reported, never approximated', () => {
    const onStep = readOnly(
      edited(ROW.id, (shape) => {
        shape['layoutGap'] = { rowGap: 32, columnGap: 32 }
      })
    )
    expect(onStep.reading.tree.nodes[0]?.layout?.gap).toEqual({ value: '2rem', token: 'spacing.8' })
    const off = readOnly(
      edited(ROW.id, (shape) => {
        shape['layoutGap'] = { rowGap: 13, columnGap: 13 }
      })
    )
    expect(off.reading.tree.nodes[0]?.layout?.gap).toBeUndefined()
    expect(off.reading.offScale).toEqual([
      { node: ROW.id, property: 'layout.gap', value: '13px', nearestToken: 'spacing.4' },
    ])
  })

  test('refuses a board whose shapes are drawn in more than one place, before walking it', () => {
    // A frame listing itself twice: walked naively, every level doubles the work.
    const entries = edited(ROW.id, (shape) => {
      shape['shapes'] = [shape['id'], shape['id']]
    })
    const started = performance.now()
    const result = parsePenpotFile(entries, SCALE)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(result.ok && result.pages).toEqual([])
    expect(result.ok && result.refused.map((finding) => finding.detail)).toEqual([
      'a shape of its board is drawn in more than one place',
    ])
  })

  test('refuses an archive holding an entry that climbs out of it', () => {
    const result = parsePenpotFile([...exported(), { path: '../../evil.json', text: '{}' }], SCALE)
    expect(result).toEqual({
      ok: false,
      error: 'The Penpot file holds an entry outside the archive: "../../evil.json".',
    })
  })

  test('refuses an archive whose manifest is no Penpot export', () => {
    const result = parsePenpotFile([{ path: 'manifest.json', text: '{"type":"other"}' }], SCALE)
    expect(result.ok).toBe(false)
  })

  test('passes over a Penpot page holding no Sovrium board', () => {
    const entries = exported().map((entry) => {
      const value = JSON.parse(entry.text) as Shape
      if (value['name'] !== 'Root Frame') return entry
      return { ...entry, text: JSON.stringify({ ...value, shapes: [] }) }
    })
    const result = parsePenpotFile(entries, SCALE)
    expect(result.ok && result.pages).toEqual([])
    expect(result.ok && result.refused.map((finding) => finding.detail)).toEqual([
      'the Penpot page holds no Sovrium board',
    ])
  })
})

describe('isPenpotExport and fromPenpot', () => {
  test('a source is a Penpot export by its manifest, and reads as the shared page parse', () => {
    const files = exported()
    expect(isPenpotExport(files)).toBe(true)
    expect(isPenpotExport([{ path: 'manifest.json', text: '{}' }])).toBe(false)
    const parse = fromPenpot({ entry: undefined, files }, SCALE)
    expect(parse.format).toBe('penpot')
    expect(parse.pages.map((page) => [page.board, page.tree.page, page.stamped])).toEqual([
      ['home', 'home', true],
    ])
  })
})

describe('parsePenpotFile, deep nesting', () => {
  test('refuses a shape whose text content nests past the bound, before walking it', () => {
    const entries = edited(ROW.children[0]?.id ?? '', (shape) => {
      shape['content'] = JSON.parse(`${'{"children":['.repeat(5000)}{}${']}'.repeat(5000)}`)
    })
    const result = parsePenpotFile(entries, SCALE)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toContain('nested deeper than 1024 levels')
  })
})
