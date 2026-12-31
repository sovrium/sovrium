/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The BUILT `code.js`, run the way Figma runs it: one script, in a context
 * holding only `figma`, `__html__` and `console` — no DOM, no `fetch`, no
 * `setTimeout`, no Bun or Node global — then driven through the UI messages.
 * It proves the bundle loads in a bare sandbox and that the entry wiring in
 * `code.ts` does what the unit tests assume. Figma's real sandbox is still
 * the one check this cannot replace (README, "Verified, and what needs Figma").
 */

import { describe, expect, test } from 'bun:test'
import { runInNewContext } from 'node:vm'
import { bundle } from '../build'
import { allLayers, createFakeFigma } from './fake-figma'
import type { CodeMessage, UiMessage } from './messages'
import { documentText } from './read-board'
import { SPACING_VARIABLES, exportedDocument } from './test-documents'

const sandboxed = async () => {
  const code = await bundle('code.ts')
  const figma = createFakeFigma(SPACING_VARIABLES)
  const posted: CodeMessage[] = []
  const shown: unknown[] = []
  const ui: {
    onmessage?: (message: UiMessage) => Promise<void>
    postMessage: (m: CodeMessage) => void
  } = { postMessage: (message) => posted.push(message) }
  const api = Object.assign(Object.create(figma) as object, {
    ui,
    showUI: (...args: unknown[]) => shown.push(args),
    viewport: { scrollAndZoomIntoView: () => undefined },
  })
  Object.defineProperty(figma.page, 'findAll', {
    value: (predicate: (node: { readonly id: string }) => boolean) =>
      allLayers(figma.page.children).filter(predicate),
  })
  runInNewContext(code, { figma: api, __html__: '<html></html>', console })
  const send = async (message: UiMessage) => {
    await ui.onmessage?.(message)
    return posted.at(-1)
  }
  return { figma, shown, send }
}

describe('the built code.js in a bare sandbox', () => {
  test('shows its UI, draws an imported page, and exports it back unchanged', async () => {
    const { shown, send } = await sandboxed()
    expect(shown).toHaveLength(1)
    const text = documentText(exportedDocument())
    expect(await send({ type: 'import', fileName: 'home.figma.json', text })).toMatchObject({
      type: 'imported',
      summary: { page: 'home', boards: 2, warnings: [] },
    })
    expect(await send({ type: 'export' })).toEqual({
      type: 'exported',
      files: [{ fileName: 'home.figma.json', text }],
      warnings: [],
    })
    expect(await send({ type: 'check' })).toMatchObject({
      type: 'checked',
      report: { findings: [] },
    })
  })

  test('selects what the check found, and changes nothing else', async () => {
    const { figma, send } = await sandboxed()
    await send({
      type: 'import',
      fileName: 'home.figma.json',
      text: documentText(exportedDocument()),
    })
    const [first] = figma.page.children
    if (first === undefined) throw new Error('nothing drawn')
    const before = figma.mutations.count
    await send({ type: 'select', layerIds: [first.id] })
    expect(figma.page.selection.map((layer) => layer.id)).toEqual([first.id])
    expect(figma.mutations.count).toBe(before)
  })

  test('answers a file that is not a page document with an error, and draws nothing', async () => {
    const { figma, send } = await sandboxed()
    expect(
      await send({ type: 'import', fileName: 'x.json', text: '{"format":"other"}' })
    ).toMatchObject({
      type: 'error',
    })
    expect(figma.page.children).toEqual([])
  })
})
