/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readOpening, takeOpening } from './spa-nav-opening'

const OPENING = Symbol.for('sovrium-opening')
const holder = globalThis as Record<symbol, unknown>

const globals = globalThis as { window?: unknown }
const windowBefore = globals.window

/** A stand-in document whose region carries `stamps`. */
const pageOf = (stamps: Readonly<Record<string, string>> = {}): Document =>
  ({
    title: 'Lobby',
    documentElement: { dataset: {} },
    getElementById: () => ({ getAttribute: (name: string) => stamps[name] ?? null }),
    querySelector: () => null,
  }) as unknown as Document

beforeAll(() => {
  globals.window = { location: { href: 'https://desk.example.com/' } }
})

afterAll(() => {
  globals.window = windowBefore
  delete holder[OPENING]
})

describe('takeOpening', () => {
  test('hands over the markup the loader left, once, and holds it nowhere after', () => {
    holder[OPENING] = '<main id="main-content">Lobby</main>'
    expect(takeOpening()).toBe('<main id="main-content">Lobby</main>')
    expect(OPENING in holder).toBe(false)
    expect(takeOpening()).toBeUndefined()
  })

  test('a document whose loader left nothing has no opening page to keep', () => {
    delete holder[OPENING]
    expect(takeOpening()).toBeUndefined()
    expect(readOpening('main-content', undefined, pageOf()).kept).toBeUndefined()
  })
})

describe('readOpening', () => {
  test('keeps the region the server sent, its reader stamp read off and taken out', () => {
    const opening =
      '<main id="main-content" data-sovrium-reader="reader-ada"><div data-island="kpi" data-island-props="{}">12</div><script type="application/json" id="sovrium-page-data">{"answers":{}}</script></main>'
    const { kept } = readOpening(
      'main-content',
      opening,
      pageOf({ 'data-sovrium-reader': 'reader-ada' })
    )
    expect(kept?.reader).toBe('reader-ada')
    expect(kept?.answer.html).toBe(opening.replace(' data-sovrium-reader="reader-ada"', ''))
  })

  test('never keeps a region an island has drawn into: its host would be shown mounted and dead', () => {
    const opening =
      '<main id="main-content"><div data-island="kpi" data-island-props="{}" data-island-mounted="true"><span>12</span></div></main>'
    expect(readOpening('main-content', opening, pageOf()).kept).toBeUndefined()
  })

  test('never keeps the region of a page sent in parts, whose islands start as the parts arrive', () => {
    const opening =
      '<main id="main-content"><div data-island="kpi" data-island-props="{}">12</div><script type="application/json" id="sovrium-page-data" data-sovrium-page-data="">{"answers":{}}</script></main>'
    expect(readOpening('main-content', opening, pageOf()).kept).toBeUndefined()
  })

  test('a word of the page that only reads like a mark does not stop it being kept', () => {
    const opening =
      '<main id="main-content"><p>data-island-mounted is set by the runtime</p></main>'
    expect(readOpening('main-content', opening, pageOf()).kept?.answer.html).toBe(opening)
  })
})
