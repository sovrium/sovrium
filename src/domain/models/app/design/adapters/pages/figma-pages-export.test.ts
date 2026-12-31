/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  figmaPageDocumentSchema,
  type FigmaPageNode,
} from '@/domain/models/api/admin/design-system/adapter-figma-pages'
import {
  exportFigmaPage,
  figmaBindingsOf,
  figmaPagePathOf,
  type FigmaPageExportInput,
} from './figma-pages-export'

const HASH = 'a'.repeat(64)

/** A page with a translated title, a row of two cards, a button, a greeting and a table. */
const FIGMA_EXPORT_FIXTURE: FigmaPageExportInput = {
  page: 'home',
  nodes: [
    { id: 'home:/components/0', key: 'title', type: 'text', children: [] },
    {
      id: 'home:/components/1',
      key: 'row',
      type: 'flex',
      layout: {
        direction: { value: 'row' },
        gap: { value: '1rem', token: 'spacing.4' },
        padding: { value: '1.5rem', token: 'spacing.6' },
      },
      responsive: { md: { gap: { value: '2rem', token: 'spacing.8' } } },
      children: [
        {
          id: 'home:/components/1/children/0',
          key: 'kpi',
          type: 'card',
          locked: 'template',
          children: [],
        },
      ],
    },
    {
      id: 'home:/components/2',
      type: 'button',
      variant: 'outline',
      size: 'sm',
      content: 'Export',
      children: [],
    },
    { id: 'home:/components/3', type: 'text', children: [] },
    { id: 'home:/components/4', type: 'table', locked: 'island', children: [] },
  ],
  map: [
    {
      id: 'home:/components/0',
      key: 'title',
      type: 'text',
      contentHash: HASH,
      translations: [{ property: 'content', key: '$t:home.title' }],
    },
    { id: 'home:/components/1', key: 'row', type: 'flex', contentHash: HASH },
    {
      id: 'home:/components/1/children/0',
      key: 'kpi',
      type: 'card',
      contentHash: HASH,
      provenance: {
        kind: 'template',
        name: 'stat',
        placement: 'home:/components/1/children/0',
        variables: { label: 'Open', value: '42' },
      },
    },
    { id: 'home:/components/2', type: 'button', contentHash: HASH },
    {
      id: 'home:/components/3',
      type: 'text',
      contentHash: HASH,
      bindings: [
        {
          property: 'content',
          expression: 'Hello, $currentUser.name',
          references: ['currentUser.name'],
        },
      ],
    },
    { id: 'home:/components/4', type: 'table', contentHash: HASH },
  ],
  islands: { 'home:/components/4': { headers: ['title'], rows: [['Sample title 1']] } },
  templates: [
    {
      name: 'stat',
      type: 'card',
      children: [
        { type: 'text', content: '$label' },
        { type: 'text', content: '$value' },
      ],
    },
  ],
  translations: { 'home.title': 'Welcome home' },
  breakpoints: { sm: 640, md: 768, lg: 1024 },
  variables: new Set(['spacing/4', 'spacing/6', 'spacing/8']),
}

const layersOf = (nodes: readonly FigmaPageNode[]): readonly FigmaPageNode[] =>
  nodes.flatMap((node) => [node, ...layersOf(node.children)])

describe('exportFigmaPage', () => {
  const document = exportFigmaPage(FIGMA_EXPORT_FIXTURE)
  const base = document.boards[0]?.nodes ?? []
  const layer = (id: string, nodes = base) => layersOf(nodes).find((l) => l.sovrium?.id === id)

  test('is a document its own contract decodes', () => {
    expect(decodeOrThrow(figmaPageDocumentSchema)(document)).toEqual(document)
    expect(figmaPagePathOf('home')).toBe('adapters/figma/pages/home.figma.json')
  })

  test('draws a base board and one per breakpoint the layout uses', () => {
    expect(document.boards.map((board) => [board.breakpoint, board.width])).toEqual([
      ['base', 375],
      ['md', 768],
    ])
  })

  test('tags every tree node, in drawing order, and stamps each with its hash and key', () => {
    const ids = layersOf(base).flatMap((l) => (l.sovrium?.id === undefined ? [] : [l.sovrium.id]))
    expect(ids).toEqual(
      FIGMA_EXPORT_FIXTURE.nodes.flatMap((n) => [n.id, ...n.children.map((c) => c.id)])
    )
    expect(document.exported[0]).toEqual({
      id: 'home:/components/0',
      key: 'title',
      contentHash: HASH,
    })
    expect(document.exported).toHaveLength(6)
  })

  test('computes auto-layout in px, bound to the token variables, per board', () => {
    expect(layer('home:/components/1')).toMatchObject({
      nodeType: 'FRAME',
      layoutMode: 'HORIZONTAL',
      itemSpacing: 16,
      paddingLeft: 24,
      boundVariables: { itemSpacing: 'spacing/4', paddingLeft: 'spacing/6' },
    })
    expect(layer('home:/components/1', document.boards[1]?.nodes)).toMatchObject({
      itemSpacing: 32,
      paddingLeft: 24,
      boundVariables: { itemSpacing: 'spacing/8' },
    })
  })

  test('draws translated text in the default language and a binding as a sample', () => {
    expect(layer('home:/components/0')).toMatchObject({
      nodeType: 'TEXT',
      characters: 'Welcome home',
    })
    expect(layer('home:/components/3')?.characters).toBe('Hello, [name]')
    expect(JSON.stringify(document)).not.toContain('$')
  })

  test('draws a kit instance with its properties and its label', () => {
    expect(layer('home:/components/2')).toMatchObject({
      nodeType: 'INSTANCE',
      componentProperties: { variant: 'outline', size: 'sm' },
      children: [{ name: 'label', nodeType: 'TEXT', characters: 'Export', children: [] }],
    })
  })

  test('locks a placement, carrying its variables and drawing its template', () => {
    const card = layer('home:/components/1/children/0')
    expect(card).toMatchObject({ nodeType: 'INSTANCE', locked: true })
    expect(card?.componentProperties).toEqual({ label: 'Open', value: '42' })
    expect(card?.children.map((child) => child.characters)).toEqual(['Open', '42'])
  })

  test('locks an island and draws its seeded rows', () => {
    const table = layer('home:/components/4')
    expect(table?.locked).toBe(true)
    expect(layersOf(table?.children ?? []).flatMap((l) => l.characters ?? [])).toEqual([
      'title',
      'Sample title 1',
    ])
  })
})

describe('figmaBindingsOf', () => {
  test('reads the variable names and breakpoint widths off a Figma token file', () => {
    const bindings = figmaBindingsOf({
      spacing: { '4': { $type: 'dimension', $value: { value: 16, unit: 'px' } } },
      breakpoint: { md: { $type: 'dimension', $value: { value: 768, unit: 'px' } } },
    })
    expect([...bindings.variables]).toEqual(['spacing/4', 'breakpoint/md'])
    expect(bindings.breakpoints).toEqual({ md: 768 })
  })

  test('a missing file binds nothing', () => {
    expect([...figmaBindingsOf(undefined).variables]).toEqual([])
  })
})
