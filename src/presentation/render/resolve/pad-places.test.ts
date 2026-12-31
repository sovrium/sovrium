/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { padChainsOf, padsDrawnIn, pageAround, withinReach, type PadChain } from './pad-places'
import type { Page } from '@/domain/models/app/pages'

const pad = (statement: string, rest: object = {}) => ({
  ...{ type: 'signature-pad', field: 'client_signature', statement },
  ...rest,
})

const componentsOf = (...nodes: readonly unknown[]) => nodes as unknown as Page['components']

const pageOf = (components: Page['components'], rest: object = {}) =>
  ({ name: 'approve', path: '/quotes/:id', components, ...rest }) as unknown as Page

const chainsOf = (components: Page['components']) =>
  padChainsOf(components, 'client_signature', () => true)

const NATURAL = { of: new Map(), page: {} }

const aroundFirst = (page: Page) =>
  pageAround(page, chainsOf(page.components)[0] as PadChain, NATURAL, () => false)

describe('padChainsOf', () => {
  test('groups the pads bound by the same data sources, wherever they stand', () => {
    const list = { type: 'list', dataSource: { table: 'quotes' }, children: [pad('In a row.')] }
    const chains = chainsOf(
      componentsOf(pad('On top.'), { type: 'card', children: [], footer: [pad('Below.')] }, list)
    )
    expect(chains.map(({ statements }) => statements)).toEqual([
      ['On top.', 'Below.'],
      ['In a row.'],
    ])
    expect(chains[1]?.bound).toEqual([list])
  })

  test('leaves out the pads of another field and those whose statement is not kept', () => {
    const components = componentsOf(pad('Kept.'), pad('Other.', { field: 'witness' }), pad('No.'))
    const chains = padChainsOf(components, 'client_signature', (statement) => statement !== 'No.')
    expect(chains.map(({ statements }) => statements)).toEqual([['Kept.']])
  })
})

describe('pageAround', () => {
  test('keeps the place of everything beside the pad, and nothing it draws', () => {
    const page = pageOf(
      componentsOf(
        { type: 'table', dataSource: { table: 'quotes' } },
        { type: 'tabs', children: [{ type: 'text', content: 'Read' }, pad('Sign.')] }
      ),
      { query: { tab: {} }, rss: true }
    )
    const { components, ...rest } = aroundFirst(page)
    expect(components as unknown).toEqual([
      { type: 'container', children: [] },
      { type: 'tabs', children: [{ type: 'container', children: [] }, pad('Sign.')] },
    ])
    expect(rest).not.toHaveProperty('query')
    expect(rest).not.toHaveProperty('rss')
  })

  test("drops a condition on the page's address, and keeps every other", () => {
    const visibility = { query: { name: 'step', eq: 'b' }, record: { field: 'status', eq: 'sent' } }
    const page = pageOf(componentsOf(pad('Sign.', { visibility, props: { visibility } })))
    const kept = { record: visibility.record }
    expect(aroundFirst(page).components as unknown).toEqual([
      pad('Sign.', { visibility: kept, props: { visibility: kept } }),
    ])
  })

  test('keeps the button opening the dialog a pad stands in', () => {
    const open = { type: 'button', action: { action: 'openDialog', component: 'sign' } }
    const other = { type: 'button', label: 'Print' }
    const dialog = { type: 'dialog', props: { id: 'sign' }, children: [pad('Sign.')] }
    const { components } = aroundFirst(pageOf(componentsOf(open, other, dialog)))
    expect(components as unknown).toEqual([open, { type: 'container', children: [] }, dialog])
  })
})

/** A dialog holding a pad, with or without the button opening it. */
const row = (id: string, button: boolean) => [
  ...(button ? [{ type: 'button', action: { action: 'openDialog', component: id } }] : []),
  { type: 'dialog', props: { id }, children: [pad('Sign.')] },
]

describe('withinReach', () => {
  test('leaves out a dialog no button is left to open, its id naming the record or not', () => {
    for (const [written, drawn] of [
      ['sign', 'sign'],
      ['sign-$record.id', 'sign-7'],
    ] as const) {
      const declared = componentsOf(...row(written, true))
      expect(withinReach(declared, componentsOf(...row(drawn, false)))).toEqual([])
      const both = componentsOf(...row(drawn, true))
      expect(withinReach(declared, both)).toEqual(both)
    }
  })

  test('keeps a dialog no button was written to open', () => {
    const drawn = componentsOf(...row('sign-7', false))
    expect(withinReach(componentsOf(...row('sign-$record.id', false)), drawn)).toEqual(drawn)
  })
})

describe('padsDrawnIn', () => {
  test('reads the record each pad is drawn for, and leaves out one drawn for none', () => {
    const tree = [
      pad('For 7.', { props: { _recordTable: 'quotes', _recordId: 7 } }),
      { type: 'card', footer: [pad('For none.', { props: {} })] },
    ]
    expect(padsDrawnIn(tree, 'client_signature')).toEqual([
      { table: 'quotes', recordId: '7', statement: 'For 7.' },
    ])
  })
})
