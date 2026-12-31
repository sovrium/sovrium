/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseFigmaPage,
  type FigmaPageScale,
} from '@/domain/models/app/design/adapters/pages/figma-pages-parse'
import { buildDocument, decodeDocument } from './build-board'
import { allLayers, createFakeFigma, type FakeFigma, type FakeNode } from './fake-figma'
import { documentText, readBoards } from './read-board'
import { SPACING_VARIABLES, exportedDocument, handWrittenDocument } from './test-documents'
import type { FigmaPageDocument } from '@/domain/models/api/admin/design-system/adapter-figma-pages'

const SCALE: FigmaPageScale = {
  spacing: { '2': '0.5rem', '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem' },
}

/** Draw a document in a fresh fake file, through the same text path the UI uses. */
const drawn = async (document: FigmaPageDocument): Promise<FakeFigma> => {
  const figma = createFakeFigma(SPACING_VARIABLES)
  const decoded = decodeDocument(documentText(document))
  if (!decoded.ok) throw new Error(decoded.error)
  const built = await buildDocument(figma, decoded.document)
  if (!built.ok) throw new Error(built.error)
  expect(built.summary.warnings).toEqual([])
  return figma
}

const exportedFrom = async (figma: FakeFigma): Promise<FigmaPageDocument> => {
  const read = await readBoards(figma)
  expect(read.warnings).toEqual([])
  const [page] = read.pages
  if (page === undefined) throw new Error('nothing was read back')
  return page.document
}

const layerNamed = (figma: FakeFigma, name: string): FakeNode => {
  const found = allLayers(figma.page.children).find(
    (layer) => layer.name === name && !layer.id.startsWith('I')
  )
  if (found === undefined) throw new Error(`no layer named ${name}`)
  return found
}

describe('document → Figma → document', () => {
  test("the CLI's own export reads back identical, stamp included", async () => {
    const document = exportedDocument()
    const back = await exportedFrom(await drawn(document))
    expect(back).toStrictEqual(document)
    expect(documentText(back)).toBe(documentText(document))
  })

  test('every contract field the export does not use yet reads back identical too', async () => {
    const document = handWrittenDocument()
    expect(await exportedFrom(await drawn(document))).toStrictEqual(document)
  })

  test('the read-back document parses, in the CLI, to the same reading as the original', async () => {
    const document = exportedDocument()
    const back = await exportedFrom(await drawn(document))
    expect(parseFigmaPage(documentText(back), SCALE)).toStrictEqual(
      parseFigmaPage(documentText(document), SCALE)
    )
  })

  test('reading back changes nothing in the file', async () => {
    const figma = await drawn(exportedDocument())
    const before = figma.mutations.count
    await readBoards(figma)
    await readBoards(figma)
    expect(figma.mutations.count).toBe(before)
  })
})

describe("the designer's edits reach the document", () => {
  test('a changed gap, an unlocked placement and a renamed text are written back', async () => {
    const figma = await drawn(exportedDocument())
    const row = layerNamed(figma, 'row')
    row.itemSpacing = 24
    const kpi = layerNamed(figma, 'kpi')
    kpi.locked = false
    const back = await exportedFrom(figma)
    const base = back.boards[0]?.nodes[0]
    expect(base?.itemSpacing).toBe(24)
    // A raw value written over a bound field unbinds it, so only the padding stays bound.
    expect(base?.boundVariables).toEqual({
      paddingTop: 'spacing/6',
      paddingRight: 'spacing/6',
      paddingBottom: 'spacing/6',
      paddingLeft: 'spacing/6',
    })
    expect(base?.children[0]?.locked).toBe(false)
  })

  test('a text edited inside an instance is read off the instance, not its main component', async () => {
    const figma = await drawn(exportedDocument())
    const label = allLayers(figma.page.children).find(
      (layer) =>
        layer.id.startsWith('I') && layer.type === 'TEXT' && layer['characters'] === 'Export'
    )
    if (label === undefined) throw new Error('no instance label')
    label['characters'] = 'Download'
    const back = await exportedFrom(figma)
    const button = back.boards[0]?.nodes[0]?.children[1]
    expect(button?.nodeType).toBe('INSTANCE')
    expect(button?.children[0]?.characters).toBe('Download')
    // The sublayer's tag still comes through its main component's layer.
    expect(button?.sovrium).toEqual({ id: 'home:/components/0/children/1', type: 'button' })
  })

  test("an instance's property set in Figma's panel is written back by its plain name", async () => {
    const figma = await drawn(exportedDocument())
    const instance = allLayers(figma.page.children).find(
      (layer) => layer.type === 'INSTANCE' && layer.name === 'button'
    )
    if (instance === undefined) throw new Error('no button instance')
    instance['componentProperties'] = {
      'variant#1:0': { type: 'TEXT', value: 'ghost' },
      'size#2:0': { type: 'TEXT', value: 'sm' },
    }
    const back = await exportedFrom(figma)
    expect(back.boards[0]?.nodes[0]?.children[1]?.componentProperties).toEqual({
      variant: 'ghost',
      size: 'sm',
    })
  })

  test('a layer the designer added is written with the auto layout they gave it, untagged', async () => {
    const figma = await drawn(exportedDocument())
    const added = figma.createFrame() as unknown as FakeNode
    added.name = 'note'
    added['layoutMode'] = 'HORIZONTAL'
    added['itemSpacing'] = 12
    ;(layerNamed(figma, 'row') as unknown as { appendChild(child: unknown): void }).appendChild(
      added
    )
    const back = await exportedFrom(figma)
    expect(back.boards[0]?.nodes[0]?.children.at(-1)).toEqual({
      name: 'note',
      nodeType: 'FRAME',
      layoutMode: 'HORIZONTAL',
      itemSpacing: 12,
      children: [],
    })
  })

  test('a value the contract cannot carry is reported and left out, never folded into a near one', async () => {
    const figma = await drawn(exportedDocument())
    const row = layerNamed(figma, 'row')
    row.layoutMode = 'GRID'
    row.primaryAxisAlignItems = 'SPACE_EVENLY'
    const read = await readBoards(figma)
    const node = read.pages[0]?.document.boards[0]?.nodes[0]
    expect(node?.layoutMode).toBeUndefined()
    expect(node?.primaryAxisAlignItems).toBeUndefined()
    expect(read.warnings).toEqual([
      '"row": layoutMode GRID has no place in the page document; left out.',
      '"row": primaryAxisAlignItems SPACE_EVENLY has no place in the page document; left out.',
    ])
  })
})
