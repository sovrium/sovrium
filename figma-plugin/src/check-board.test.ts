/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildDocument } from './build-board'
import { checkBoards, scaleOfVariables } from './check-board'
import { allLayers, createFakeFigma, type FakeFigma, type FakeNode } from './fake-figma'
import { SPACING_VARIABLES, exportedDocument } from './test-documents'

const drawn = async (): Promise<FakeFigma> => {
  const figma = createFakeFigma(SPACING_VARIABLES)
  const built = await buildDocument(figma, exportedDocument())
  if (!built.ok) throw new Error(built.error)
  return figma
}

/** The n-th layer of that name, outside instances. */
const nth = (figma: FakeFigma, name: string, index = 0): FakeNode => {
  const found = allLayers(figma.page.children).filter(
    (layer) => layer.name === name && !layer.id.startsWith('I')
  )[index]
  if (found === undefined) throw new Error(`no layer ${name} #${index}`)
  return found
}

/** Every layer's own values, plugin data and bindings, in tree order. */
const stateOf = (figma: FakeFigma): string =>
  JSON.stringify(
    allLayers(figma.page.children).map((layer) => [
      Object.entries(layer).filter(
        ([, value]) => typeof value !== 'object' && typeof value !== 'function'
      ),
      [...layer.pluginData],
      layer.boundVariables,
      layer.children.map((child) => child.id),
    ])
  )

describe('checkBoards', () => {
  test('an unedited export has no finding', async () => {
    const report = await checkBoards(await drawn())
    expect(report).toEqual({ findings: [], spacingSteps: SPACING_VARIABLES.length, warnings: [] })
  })

  test('an off-scale gap is named with the nearest token and its Figma variable, on the board it is drawn on', async () => {
    const figma = await drawn()
    const base = nth(figma, 'row', 0)
    const md = nth(figma, 'row', 1)
    base.itemSpacing = 13
    md.itemSpacing = 30
    const report = await checkBoards(figma)
    expect(report.findings).toEqual([
      {
        kind: 'off-scale',
        page: 'home',
        breakpoint: 'base',
        layerId: base.id,
        layerName: 'row',
        property: 'gap',
        value: '13px',
        nearestToken: 'spacing.3',
        nearestVariable: 'spacing/3',
      },
      {
        kind: 'off-scale',
        page: 'home',
        breakpoint: 'md',
        layerId: md.id,
        layerName: 'row',
        property: 'gap',
        value: '30px',
        nearestToken: 'spacing.8',
        nearestVariable: 'spacing/8',
      },
    ])
  })

  test('a layer with no Sovrium tag is listed as no kit component, where the import would list it', async () => {
    const figma = await drawn()
    const sticker = figma.createRectangle() as unknown as FakeNode
    sticker.name = 'sticker'
    ;(nth(figma, 'row') as unknown as { appendChild(child: unknown): void }).appendChild(sticker)
    const report = await checkBoards(figma)
    expect(report.findings).toEqual([
      {
        kind: 'not-a-kit-component',
        page: 'home',
        breakpoint: 'base',
        layerId: sticker.id,
        layerName: 'sticker',
      },
    ])
  })

  test('what a locked placement draws inside is never reported: it is the template, not the designer', async () => {
    const figma = await drawn()
    const report = await checkBoards(figma)
    expect(report.findings.filter((finding) => finding.kind === 'not-a-kit-component')).toEqual([])
  })

  test('the check changes no layer (ADR-022 A13 bound 11)', async () => {
    const figma = await drawn()
    nth(figma, 'row').itemSpacing = 13
    const before = figma.mutations.count
    const snapshot = stateOf(figma)
    await checkBoards(figma)
    expect(figma.mutations.count).toBe(before)
    expect(stateOf(figma)).toBe(snapshot)
  })

  test('with no spacing variable in the file, the check says so rather than calling every value off the scale', async () => {
    const figma = createFakeFigma([])
    const report = await checkBoards(figma)
    expect(report.spacingSteps).toBe(0)
  })
})

describe('scaleOfVariables', () => {
  test("reads spacing/* FLOAT variables in their collection's default mode, first collection first", async () => {
    const figma = createFakeFigma([
      { name: 'spacing/4', value: 16, collection: 'a' },
      { name: 'spacing/4', value: 99, collection: 'b' },
      { name: 'radius/md', value: 10 },
    ])
    expect(await scaleOfVariables(figma, await figma.variables.getLocalVariablesAsync())).toEqual({
      spacing: { '4': '16px' },
    })
  })
})
