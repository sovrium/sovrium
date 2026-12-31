/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { placedNodesWhere } from './placed-template-service'

const isText = (node: Readonly<Record<string, unknown>>) => node['type'] === 'text'
const text = (content: string) => ({ type: 'text', content })
const contentsOf = (items: readonly unknown[], templates: readonly unknown[]) =>
  placedNodesWhere(items, templates, isText).map((node) => node['content'])

describe('placedNodesWhere', () => {
  const badge = { name: 'badge', type: 'container', children: [text('$label')] }

  test('reads a template once per placement, with the values of that placement', () => {
    const items = [
      text('$label'),
      { component: 'badge', vars: { label: 'Paid' } },
      { $ref: 'badge', vars: { label: 'Late' } },
      { component: 'badge', variables: { label: 'Draft' } },
    ]
    expect(contentsOf(items, [badge])).toEqual(['$label', 'Paid', 'Late', 'Draft'])
  })

  test('leaves a name the placement does not fill as written', () => {
    const items = [{ component: 'badge' }, { component: 'badge', vars: { other: 'x' } }]
    expect(contentsOf(items, [badge])).toEqual(['$label', '$label'])
  })

  test('passes the outer values on through a placement written inside a template', () => {
    const card = {
      name: 'card',
      type: 'container',
      children: [{ component: 'badge', vars: { label: '$state' } }],
    }
    const items = [{ component: 'card', vars: { state: '$record.status' } }]
    expect(contentsOf(items, [badge, card])).toEqual(['$record.status'])
  })

  test('never gives the values to the components the page passes into the slot', () => {
    const shell = { name: 'shell', type: 'container', children: '$children' }
    const items = [{ component: 'shell', vars: { label: 'Paid' }, children: [text('$label')] }]
    expect(contentsOf(items, [shell])).toEqual(['$label'])
  })

  test('fills a declared input whole, and drops the field of one left out', () => {
    const declared = {
      name: 'declared',
      type: 'container',
      inputs: { label: { kind: 'text' } },
      children: [{ type: 'text', content: '$label', note: '$other' }],
    }
    const items = [
      { component: 'declared', vars: { label: 'Paid', other: 'kept' } },
      { component: 'declared' },
    ]
    expect(placedNodesWhere(items, [declared], isText)).toEqual([
      { type: 'text', content: 'Paid', note: 'kept' },
      { type: 'text', note: '$other' },
    ])
  })

  test('reads a breakpoint, and stops at a template that places itself or is not declared', () => {
    const loop = {
      name: 'loop',
      type: 'container',
      responsive: { md: { children: [text('$label')] } },
      children: [{ component: 'loop', vars: { label: 'again' } }],
    }
    const items = [{ component: 'loop', vars: { label: 'once' } }, { component: 'missing' }]
    expect(contentsOf(items, [loop])).toEqual(['once'])
  })
})
