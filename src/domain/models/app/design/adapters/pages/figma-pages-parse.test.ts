/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  pageDesignTreeSchema,
  type PageDesignTreeNode,
} from '@/domain/models/api/admin/design-system/page-design-tree'
import { exportFigmaPage, type FigmaPageExportInput } from './figma-pages-export'
import { effectiveLayoutAt } from './figma-pages-layout'
import {
  isFigmaPageDocument,
  parseFigmaPage,
  type FigmaPageReading,
  type FigmaPageScale,
} from './figma-pages-parse'
import type {
  FigmaPageDocument,
  FigmaPageNode,
} from '@/domain/models/api/admin/design-system/adapter-figma-pages'

const HASH = 'b'.repeat(64)
const SCALE: FigmaPageScale = {
  spacing: { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem' },
}

const ROW: PageDesignTreeNode = {
  id: 'home:/components/0',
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
      id: 'home:/components/0/children/0',
      key: 'kpi',
      type: 'card',
      locked: 'template',
      children: [],
    },
    {
      id: 'home:/components/0/children/1',
      type: 'button',
      variant: 'outline',
      size: 'sm',
      content: 'Export',
      children: [],
    },
  ],
}

const INTRO: PageDesignTreeNode = {
  id: 'home:/components/1',
  type: 'text',
  content: 'Every ticket.',
  children: [],
}

const INPUT: FigmaPageExportInput = {
  page: 'home',
  nodes: [ROW, INTRO],
  map: [ROW, ...ROW.children, INTRO].map((node) => ({
    id: node.id,
    ...(node.key === undefined ? {} : { key: node.key }),
    type: node.type,
    contentHash: HASH,
    ...(node.locked === 'template'
      ? {
          provenance: {
            kind: 'template' as const,
            name: 'stat',
            placement: node.id,
            variables: { label: 'Open' },
          },
        }
      : {}),
  })),
  islands: {},
  templates: [{ name: 'stat', type: 'card', children: [{ type: 'text', content: '$label' }] }],
  translations: {},
  breakpoints: { md: 768 },
  variables: new Set(['spacing/4', 'spacing/6', 'spacing/8']),
}

/** A layer of the cloned document, writable as a designer's edit is. */
type Mutable = { -readonly [K in Exclude<keyof FigmaPageNode, 'children'>]?: FigmaPageNode[K] } & {
  children: Mutable[]
}
type Editable = Omit<FigmaPageDocument, 'boards'> & {
  boards: { breakpoint: string; width: number; nodes: Mutable[] }[]
}

/** The exported document, edited as a designer would, then parsed. */
const parsed = (edit: (document: Editable) => void = () => {}): FigmaPageReading => {
  const document = structuredClone(exportFigmaPage(INPUT)) as Editable
  edit(document)
  const result = parseFigmaPage(JSON.stringify(document), SCALE)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

const walk = (nodes: Mutable[]): Mutable[] => nodes.flatMap((n) => [n, ...walk(n.children)])
const on = (document: Editable, board: number, id: string): Mutable => {
  const found = walk(document.boards[board]?.nodes ?? []).find((n) => n.sovrium?.id === id)
  if (found === undefined) throw new Error(`no layer ${id}`)
  return found
}

describe('parseFigmaPage', () => {
  test('an unedited export reads back as the design tree it was drawn from', () => {
    const reading = parsed()
    expect(decodeOrThrow(pageDesignTreeSchema)(reading.tree)).toEqual(reading.tree)
    // Each other board reads as the layout that APPLIES on it, the cascade included.
    expect(reading.tree.nodes).toEqual([
      { ...ROW, responsive: { md: effectiveLayoutAt(ROW, 'md', ['md']) ?? {} } },
      INTRO,
    ])
    expect(reading.exported.map((entry) => entry.id)).toEqual([
      'home:/components/0',
      'home:/components/0/children/0',
      'home:/components/0/children/1',
      'home:/components/1',
    ])
    expect(reading.variables).toEqual({ 'home:/components/0/children/0': { label: 'Open' } })
    expect(reading.offScale).toEqual([])
    expect(reading.notAKitComponent).toEqual([])
  })

  test('reads a length on the scale as its token, preferring the bound variable', () => {
    const reading = parsed((document) => {
      Object.assign(on(document, 0, ROW.id), { itemSpacing: 24, boundVariables: {} })
      Object.assign(on(document, 1, ROW.id), { itemSpacing: 20 })
    })
    const row = reading.tree.nodes[0]
    expect(row?.layout?.gap).toEqual({ value: '1.5rem', token: 'spacing.6' })
    // 20px is on no declared step, but is Tailwind's own 0.25rem multiple.
    expect(row?.responsive?.['md']?.gap).toEqual({ value: '1.25rem' })
  })

  test('reports a value off the scale with its nearest token, and leaves it out', () => {
    const reading = parsed((document) => {
      Object.assign(on(document, 0, ROW.id), {
        paddingTop: 13,
        paddingRight: 13,
        paddingBottom: 13,
        paddingLeft: 13,
      })
      Object.assign(on(document, 1, ROW.id), { itemSpacing: 33 })
    })
    expect(reading.offScale).toEqual([
      { node: ROW.id, property: 'layout.padding', value: '13px', nearestToken: 'spacing.3' },
      { node: ROW.id, property: 'responsive.md.gap', value: '33px', nearestToken: 'spacing.8' },
    ])
    expect(reading.tree.nodes[0]?.layout?.padding).toBeUndefined()
  })

  test('reports unequal paddings as off the scale', () => {
    const reading = parsed((document) => {
      Object.assign(on(document, 0, ROW.id), { paddingTop: 8 })
    })
    expect(reading.offScale).toEqual([
      { node: ROW.id, property: 'layout.padding', value: '8px 24px 24px 24px' },
    ])
  })

  test('reads text, variant and size, and order, off the base board', () => {
    const reading = parsed((document) => {
      const base = document.boards[0]?.nodes ?? []
      Object.assign(on(document, 0, INTRO.id), { characters: 'All tickets.' })
      Object.assign(on(document, 0, 'home:/components/0/children/1'), {
        componentProperties: { variant: 'destructive', size: 'lg' },
      })
      base.reverse()
    })
    expect(reading.tree.nodes.map((node) => node.id)).toEqual([INTRO.id, ROW.id])
    expect(reading.tree.nodes[0]?.content).toBe('All tickets.')
    expect(reading.tree.nodes[1]?.children[1]).toMatchObject({
      variant: 'destructive',
      size: 'lg',
      content: 'Export',
    })
  })

  test('gives a new kit node, and a duplicated one, a new id, and refuses a non-kit layer', () => {
    const reading = parsed((document) => {
      const base = document.boards[0]?.nodes ?? []
      base.push(
        {
          name: 'Button',
          nodeType: 'INSTANCE',
          sovrium: { type: 'button' },
          componentProperties: { variant: 'secondary' },
          children: [{ name: 'label', nodeType: 'TEXT', characters: 'Assign', children: [] }],
        },
        structuredClone(on(document, 0, INTRO.id)),
        { name: 'Hero illustration', nodeType: 'RECTANGLE', width: 320, children: [] }
      )
    })
    expect(reading.tree.nodes.slice(2)).toEqual([
      { id: 'home:/new/0', type: 'button', variant: 'secondary', content: 'Assign', children: [] },
      { id: 'home:/new/1', type: 'text', content: 'Every ticket.', children: [] },
    ])
    expect(reading.notAKitComponent).toEqual([
      { name: 'Hero illustration', nodeType: 'RECTANGLE', index: 4 },
    ])
  })

  test('reads through a non-kit layer, keeping the tagged layers inside it', () => {
    const reading = parsed((document) => {
      const base = document.boards[0]?.nodes ?? []
      const intro = base.splice(1, 1)
      base.push({ name: 'Group 1', nodeType: 'GROUP', children: intro })
    })
    expect(reading.tree.nodes.map((node) => node.id)).toEqual([ROW.id, INTRO.id])
    expect(reading.notAKitComponent).toEqual([{ name: 'Group 1', nodeType: 'GROUP', index: 1 }])
  })

  test("reads a locked layer as its box: a placement's variables and its drawing", () => {
    const untouched = parsed()
    const reading = parsed((document) => {
      const card = on(document, 0, 'home:/components/0/children/0')
      Object.assign(card, { componentProperties: { label: 'Closed' } })
      const [label] = card.children
      if (label !== undefined) Object.assign(label, { characters: 'Shut' })
    })
    const id = 'home:/components/0/children/0'
    expect(reading.variables[id]).toEqual({ label: 'Closed' })
    expect(reading.drawings[id]).not.toBe(untouched.drawings[id])
    expect(reading.tree.nodes[0]?.children[0]).toEqual(ROW.children[0])
  })

  test("reads the page's components in a placement's slots as its children, outside its drawing", () => {
    // GIVEN: A panel placement whose template draws a label, its `actions` slot
    // above its default slot, each filled by one page node
    const panelId = 'settings:/components/0'
    const heading: PageDesignTreeNode = {
      id: `${panelId}/children/0`,
      type: 'text',
      content: 'Settings',
      children: [],
    }
    const save: PageDesignTreeNode = {
      id: `${panelId}/slots/actions/0`,
      type: 'button',
      content: 'Save',
      children: [],
    }
    const panel: PageDesignTreeNode = {
      id: panelId,
      type: 'card',
      locked: 'template',
      children: [heading, save],
    }
    const input: FigmaPageExportInput = {
      ...INPUT,
      page: 'settings',
      nodes: [panel],
      map: [panel, heading, save].map((node) => ({
        id: node.id,
        type: node.type,
        contentHash: HASH,
        ...(node === panel
          ? { provenance: { kind: 'template' as const, name: 'panel', placement: panelId } }
          : {}),
      })),
      templates: [
        {
          name: 'panel',
          type: 'card',
          children: [
            { type: 'text', content: 'Desk settings' },
            { type: 'flex', children: '$slots.actions' },
            { type: 'container', children: '$children' },
          ],
        },
      ],
    }
    const read = (edit: (document: Editable) => void) => {
      const document = structuredClone(exportFigmaPage(input)) as Editable
      edit(document)
      const result = parseFigmaPage(JSON.stringify(document), SCALE)
      if (!result.ok) throw new Error(result.error)
      return result.value
    }

    // WHEN: The drawing is read unedited, then with the heading retitled
    const untouched = read(() => {})
    const edited = read((document) => {
      Object.assign(on(document, 0, heading.id), { characters: 'Preferences' })
    })

    // THEN: The slotted nodes are the placement's children, by their own ids
    expect(untouched.tree.nodes[0]?.children.map((child) => child.id)).toEqual([
      save.id,
      heading.id,
    ])
    expect(edited.tree.nodes[0]?.children[1]?.content).toBe('Preferences')

    // AND: The placement's own drawing does not change with a slotted edit
    expect(edited.drawings[panelId]).toBe(untouched.drawings[panelId])
  })

  test('refuses a file that is not JSON, or not the plugin document', () => {
    expect(parseFigmaPage('{', SCALE).ok).toBe(false)
    const strict = parseFigmaPage(JSON.stringify({ ...exportFigmaPage(INPUT), extra: true }), SCALE)
    expect(strict.ok).toBe(false)
    const noBase = parseFigmaPage(JSON.stringify({ ...exportFigmaPage(INPUT), boards: [] }), SCALE)
    expect(noBase).toEqual({
      ok: false,
      error: 'The Figma page document of "home" has no base board.',
    })
  })
})

describe('isFigmaPageDocument', () => {
  test('recognises the document by its format identifier', () => {
    expect(isFigmaPageDocument(exportFigmaPage(INPUT))).toBe(true)
    expect(isFigmaPageDocument({ format: 'other' })).toBe(false)
    expect(isFigmaPageDocument(null)).toBe(false)
  })
})

describe('parseFigmaPage, wide boards', () => {
  test('reads a board of fifty thousand layers side by side, each on its own id', () => {
    // Rebuilding the id map and the read lists per layer would make this quadratic:
    // past Bun's test timeout here, and minutes for a document near the size bound.
    const nodes: readonly PageDesignTreeNode[] = Array.from({ length: 50_000 }, (_, index) => ({
      id: `home:/components/${index}`,
      type: 'button',
      content: 'Go',
      children: [],
    }))
    const document = exportFigmaPage({
      ...INPUT,
      nodes,
      map: nodes.map((node) => ({ id: node.id, type: node.type, contentHash: HASH })),
    })
    const parsed = parseFigmaPage(JSON.stringify(document), SCALE)
    const read = parsed.ok ? parsed.value.tree.nodes : []
    expect(read.map((node) => node.id)).toEqual(nodes.map((node) => node.id))
  })
})

describe('parseFigmaPage, deep nesting', () => {
  test('refuses a document nested past the bound, rather than overflowing the decode', () => {
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`
    const text = JSON.stringify({ ...exportFigmaPage(INPUT), variables: 'DEEP' }).replace(
      '"DEEP"',
      deep
    )
    expect(parseFigmaPage(text, SCALE)).toEqual({
      ok: false,
      error: 'The Figma page document nests deeper than 1024 levels.',
    })
  })
})
