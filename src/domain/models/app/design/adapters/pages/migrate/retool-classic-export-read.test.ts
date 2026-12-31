/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readRetoolClassicExport,
  resolveAppPath,
  TOOLSCRIPT_VERSIONS,
  type RetoolApp,
  type RetoolExportRead,
} from './retool-classic-export-read'

const encoder = new TextEncoder()

const files = (record: Readonly<Record<string, string>>) =>
  Object.entries(record).map(([path, text]) => ({ path, bytes: encoder.encode(text) }))

const METADATA = JSON.stringify({
  toolscriptVersion: '1.0.0',
  version: '43.0.9',
  appTemplate: { rootScreen: 'orders', version: '4.67.0' },
})

const SCREEN = `<Screen id="orders" title="Orders" urlSlug="" uuid="1">
  <SqlQueryUnified id="getOrders" query={include("../lib/getOrders.sql", "string")} />
  <JavascriptQuery id="refresh" />
  <Frame id="$main" type="main">
    <Text id="heading" value="Orders" />
  </Frame>
</Screen>`

/** The pinned export's layout: an App including a screen file and a header file. */
const app = (overrides: Readonly<Record<string, string>> = {}) =>
  files({
    'main.rsx':
      '<App>\n  <Include src="./src/orders.rsx" />\n  <Include src="./header.rsx" />\n</App>',
    'src/orders.rsx': SCREEN,
    'header.rsx': '<Frame id="$header" type="header"><Navigation id="navigation1" /></Frame>',
    'metadata.json': METADATA,
    'lib/getOrders.sql': 'select * from orders',
    '.positions/.orders.positions.json': JSON.stringify({ heading: { col: 2, width: 8 } }),
    '.positions/.global_positions.json': JSON.stringify({ navigation1: { height: 1, width: 12 } }),
    ...overrides,
  })

const opened = (result: RetoolExportRead): RetoolApp => {
  if (!result.ok) throw new Error(result.reason)
  return result.app
}

const reasonOf = (result: RetoolExportRead): string => (result.ok ? '' : result.reason)

describe('readRetoolClassicExport: the app', () => {
  const read = opened(readRetoolClassicExport(app()))

  test('reads each screen with the file it was included from', () => {
    expect(read.screens.map(({ id, title, file }) => ({ id, title, file }))).toEqual([
      { id: 'orders', title: 'Orders', file: 'src/orders.rsx' },
    ])
    expect(read.screens[0]?.urlSlug).toBeUndefined()
  })

  test('reads a screen’s main frame components, and its queries as data with their files', () => {
    expect(read.screens[0]?.components.map((element) => element.type)).toEqual(['Text'])
    expect(read.screens[0]?.queries).toEqual([
      { id: 'getOrders', type: 'SqlQueryUnified', file: 'lib/getOrders.sql' },
      { id: 'refresh', type: 'JavascriptQuery', file: undefined },
    ])
  })

  test('reads the shared header frame and the positions files', () => {
    expect(read.header.map((element) => element.type)).toEqual(['Navigation'])
    expect(read.screens[0]?.positions.get('heading')).toEqual({ row: 0, col: 2, width: 8 })
    expect(read.headerPositions.get('navigation1')).toEqual({ row: 0, col: 0, width: 12 })
  })

  test('reads an app whose ZIP holds it one folder down, as a re-packed export does', () => {
    const wrapped = app().map((entry) => ({ ...entry, path: `GUI/${entry.path}` }))
    expect(opened(readRetoolClassicExport(wrapped)).screens.map((screen) => screen.id)).toEqual([
      'orders',
    ])
  })

  test('reads the documented <Import> spelling as <Include>', () => {
    const imported = app({ 'main.rsx': '<App><Import src="./src/orders.rsx" /></App>' })
    expect(opened(readRetoolClassicExport(imported)).screens).toHaveLength(1)
  })

  test('reads an app with a main frame and no screen as one page named main', () => {
    const single = app({
      'main.rsx': '<App><Frame id="$main" type="main"><Text id="t" value="Hi" /></Frame></App>',
    })
    expect(
      opened(readRetoolClassicExport(single)).screens.map(({ id, file }) => ({ id, file }))
    ).toEqual([{ id: 'main', file: 'main.rsx' }])
  })

  test('reads an unreadable positions file as no position at all', () => {
    const broken = app({ '.positions/.orders.positions.json': '{ not json' })
    expect(opened(readRetoolClassicExport(broken)).screens[0]?.positions.size).toBe(0)
  })
})

describe('readRetoolClassicExport: the gate is the format', () => {
  test('refuses a ZIP with no main.rsx, naming the ToolScript ZIP Cloud and 3.6.0 write', () => {
    const reason = reasonOf(readRetoolClassicExport(files({ 'app.yml': 'version: 2.0.0' })))
    expect(reason).toContain('main.rsx')
    expect(reason).toContain('Retool Cloud')
    expect(reason).toContain('3.6.0')
  })

  test('refuses a ToolScript version no pinned export writes, naming the facts', () => {
    const future = app({ 'metadata.json': JSON.stringify({ toolscriptVersion: '2.0.0' }) })
    const reason = reasonOf(readRetoolClassicExport(future))
    expect(reason).toContain('"2.0.0"')
    expect(reason).toContain('retool/classic-2026-10-19')
    expect(reason).toContain(TOOLSCRIPT_VERSIONS.join(', '))
  })

  test('refuses an export whose metadata names no version', () => {
    const reason = reasonOf(readRetoolClassicExport(app({ 'metadata.json': '{}' })))
    expect(reason).toContain('toolscriptVersion')
  })

  test('refuses a main.rsx that is not one <App>', () => {
    expect(reasonOf(readRetoolClassicExport(app({ 'main.rsx': '<Screen id="x" />' })))).toContain(
      'not one <App>'
    )
  })
})

describe('readRetoolClassicExport: includes stay inside the app', () => {
  test('refuses an include that climbs out of the app root', () => {
    const climbing = app({ 'main.rsx': '<App><Include src="../../etc/passwd" /></App>' })
    expect(reasonOf(readRetoolClassicExport(climbing))).toContain('a path outside the app')
  })

  test('refuses an include of a file the ZIP does not hold', () => {
    const missing = app({ 'main.rsx': '<App><Include src="./src/missing.rsx" /></App>' })
    expect(reasonOf(readRetoolClassicExport(missing))).toContain('src/missing.rsx')
  })

  test('refuses a file included twice or inside itself, so stitching never loops', () => {
    const twice = app({
      'main.rsx': '<App><Include src="./src/orders.rsx" /><Include src="./src/orders.rsx" /></App>',
    })
    expect(reasonOf(readRetoolClassicExport(twice))).toContain('more than once')
    const loop = app({ 'src/orders.rsx': '<Screen id="x"><Include src="./orders.rsx" /></Screen>' })
    expect(reasonOf(readRetoolClassicExport(loop))).toContain('more than once')
  })

  test('refuses includes nested deeper than the stitch allows', () => {
    const chain = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`src/f${i}.rsx`, `<Include src="./f${i + 1}.rsx" />`])
    )
    const deep = app({ ...chain, 'main.rsx': '<App><Include src="./src/f0.rsx" /></App>' })
    expect(reasonOf(readRetoolClassicExport(deep))).toContain('includes deep')
  })

  test('resolves a path against its file’s folder, never above the root', () => {
    expect(resolveAppPath('src/inventory.rsx', '../lib/q.sql')).toBe('lib/q.sql')
    expect(resolveAppPath('main.rsx', './src/a.rsx')).toBe('src/a.rsx')
    expect(resolveAppPath('main.rsx', '../a.rsx')).toBeUndefined()
    expect(resolveAppPath('main.rsx', '/etc/passwd')).toBeUndefined()
    expect(resolveAppPath('main.rsx', 'a\\b.rsx')).toBeUndefined()
  })
})
