/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDocument, decodeDocument } from './build-board'
import { allLayers, createFakeFigma } from './fake-figma'
import { BOARD_KEY, TAG_KEY, decodeBoard } from './plugin-data'
import { documentText } from './read-board'
import { SPACING_VARIABLES, exportedDocument } from './test-documents'

describe('decodeDocument', () => {
  test('refuses a file that is not JSON', () => {
    expect(decodeDocument('{')).toEqual({ ok: false, error: 'The file is not JSON.' })
  })

  test('refuses, whole, a document with a field the contract does not name', () => {
    const document = { ...exportedDocument(), comment: 'hi' }
    const decoded = decodeDocument(JSON.stringify(document))
    expect(decoded.ok).toBe(false)
  })

  test('accepts what the CLI exports', () => {
    expect(decodeDocument(documentText(exportedDocument())).ok).toBe(true)
  })
})

describe('buildDocument', () => {
  test('draws one board per breakpoint, side by side, each tagged with its page and breakpoint', async () => {
    const figma = createFakeFigma(SPACING_VARIABLES)
    const built = await buildDocument(figma, exportedDocument())
    expect(built.ok).toBe(true)
    const boards = figma.page.children.flatMap((layer) => {
      const record = decodeBoard(layer.getPluginData(BOARD_KEY))
      return record === undefined ? [] : [{ record, width: layer.width, x: layer.x }]
    })
    expect(boards.map(({ record, width }) => [record.breakpoint, width])).toEqual([
      ['base', 375],
      ['md', 768],
    ])
    expect((boards[1]?.x ?? 0) > (boards[0]?.x ?? 0) + 375).toBe(true)
  })

  test('tags each drawn node with exactly the contract tag, and binds variables by name', async () => {
    const figma = createFakeFigma(SPACING_VARIABLES)
    await buildDocument(figma, exportedDocument())
    const row = allLayers(figma.page.children).find((layer) => layer.name === 'row')
    expect(row?.getPluginData(TAG_KEY)).toBe('{"id":"home:/components/0","type":"flex"}')
    expect(row?.boundVariables['itemSpacing']).toEqual({
      type: 'VARIABLE_ALIAS',
      id: 'VariableID:4',
    })
    expect(row?.['itemSpacing']).toBe(16)
  })

  test('draws a template placement as a locked instance, and an island as a locked frame', async () => {
    const figma = createFakeFigma(SPACING_VARIABLES)
    await buildDocument(figma, exportedDocument())
    const layers = allLayers(figma.page.children).filter((layer) => !layer.id.startsWith('I'))
    const kpi = layers.find((layer) => layer.name === 'kpi')
    const grid = layers.find((layer) => layer.name === 'data-table')
    expect([kpi?.type, kpi?.locked]).toEqual(['INSTANCE', true])
    expect([grid?.type, grid?.locked]).toEqual(['FRAME', true])
  })

  test('refuses a document whose variables the file does not have, and draws nothing', async () => {
    const figma = createFakeFigma([])
    const built = await buildDocument(figma, exportedDocument())
    expect(built).toEqual({
      ok: false,
      error:
        'This file has no local variable named "spacing/4", "spacing/6", "spacing/8". Import the bundle\'s adapters/figma/*.tokens.json with Figma\'s Variables import first; the plugin never creates a variable. Nothing was drawn.',
    })
    expect(figma.page.children).toEqual([])
    expect(figma.mutations.count).toBe(0)
  })

  test('refuses to draw a page already drawn here: it never changes an existing layer', async () => {
    const figma = createFakeFigma(SPACING_VARIABLES)
    await buildDocument(figma, exportedDocument())
    const before = figma.mutations.count
    const again = await buildDocument(figma, exportedDocument())
    expect(again.ok).toBe(false)
    expect(figma.mutations.count).toBe(before)
  })

  test('lists a variable two collections name, and binds the first', async () => {
    const figma = createFakeFigma([
      ...SPACING_VARIABLES,
      { name: 'spacing/4', value: 16, collection: 'collection:2' },
    ])
    const built = await buildDocument(figma, exportedDocument())
    expect(built.ok && built.summary.ambiguousVariables).toEqual(['spacing/4'])
  })
})
