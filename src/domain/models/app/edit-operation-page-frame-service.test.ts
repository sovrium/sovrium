/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pageFrameOf, shownInside, wearing } from './edit-operation-page-frame-service'

const MENU = { type: 'sidebar', groups: [{ items: [{ label: 'Home', href: '/' }] }] }
const FRAME = {
  name: 'layout',
  type: 'container',
  inputs: {
    heading: { kind: 'text', required: true },
    before: { kind: 'slot', required: true },
  },
  children: [
    MENU,
    { type: 'text', element: 'h1', content: '$heading' },
    { type: 'container', children: '$children' },
  ],
}
const page = (component: string, vars: object, access?: string) => ({
  path: '/x',
  ...(access === undefined ? {} : { access }),
  components: [{ component, vars, children: [] }],
})
const app = (part: object, ...pages: readonly object[]) => ({ components: [part], pages })

describe('pageFrameOf', () => {
  test('is the part the pages are made of, with where their title goes', () => {
    const doc = app(FRAME, page('layout', { heading: 'Home' }), {
      path: '/sign-in',
      components: [],
    })
    expect(pageFrameOf(doc, false)).toEqual({
      name: 'layout',
      heading: 'heading',
      vars: {},
      worded: [],
    })
  })

  test('gives again what every page gives alike, and the title where each gives its own words', () => {
    const { inputs: _inputs, ...part } = FRAME
    const doc = app(
      { ...part, children: [{ type: 'text', content: '$trail' }, { children: '$children' }] },
      page('layout', { tone: 'calm', trail: 'Home' }),
      page('layout', { tone: 'calm', trail: 'Tasks' })
    )
    const frame = pageFrameOf(doc, false)
    expect(frame).toEqual({
      name: 'layout',
      heading: undefined,
      vars: { tone: 'calm' },
      worded: ['trail'],
    })
    expect(frame === undefined ? [] : wearing(frame, 'Late', [{ type: 'table' }])).toEqual([
      {
        component: 'layout',
        vars: { trail: 'Late', tone: 'calm' },
        children: [{ type: 'text', element: 'h1', content: 'Late' }, { type: 'table' }],
      },
    ])
  })

  test('is none when the part shows nothing it is given, or needs what a title cannot say', () => {
    const closed = { ...FRAME, children: [MENU] }
    expect(pageFrameOf(app(closed, page('layout', { heading: 'Home' })), false)).toBeUndefined()
    const needy = {
      ...FRAME,
      inputs: { ...FRAME.inputs, rows: { kind: 'json', required: true } },
    }
    const pages = [1, 2].map((id) => page('layout', { heading: 'Home', rows: { id } }))
    expect(pageFrameOf(app(needy, ...pages), false)).toBeUndefined()
    expect(pageFrameOf({ pages: [{ path: '/', components: [MENU] }] }, false)).toBeUndefined()
  })

  test('never gives a visitor the frame only the team wears', () => {
    const doc = app(FRAME, page('layout', { heading: 'Home' }, 'authenticated'))
    expect(pageFrameOf(doc, true)).toBeUndefined()
    expect(pageFrameOf(doc, false)?.name).toBe('layout')
  })
})

describe('shownInside', () => {
  test('is what a page shows, its frame and its title set apart', () => {
    const list = { type: 'table' }
    expect(shownInside([{ component: 'layout', children: [{ element: 'h1' }, list] }])).toEqual([
      list,
    ])
    expect(shownInside([list])).toEqual([list])
    expect(shownInside([{ component: 'layout' }, list])).toHaveLength(2)
  })
})
