/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addedLayout,
  nodeEdits,
  textOf,
  variantPropertyOf,
  withDrawnAs,
  withText,
  type CurrentNode,
} from './edits-service'

const KIT = { types: new Set(['text', 'button', 'flex']), contentTypes: new Set(['text']) }
const SCALE = { spacing: { '4': '1rem', '6': '1.5rem' }, kit: KIT }

const current = (overrides: Partial<CurrentNode> = {}): CurrentNode => ({
  id: 'p:/components/0',
  type: 'text',
  tree: { id: 'p:/components/0', type: 'text', content: 'Hello', children: [] },
  entry: undefined,
  parent: '',
  index: 0,
  order: 0,
  ...overrides,
})

describe('textOf and withText', () => {
  test('read and write the text where the config keeps it', () => {
    expect(textOf({ type: 'text', content: 'A' })).toBe('A')
    expect(textOf({ type: 'button', children: ['Go'] })).toBe('Go')
    expect(textOf({ type: 'flex' })).toBeUndefined()
    expect(withText({ type: 'button', children: ['Go'] }, 'Stop', KIT)).toEqual({
      type: 'button',
      children: ['Stop'],
    })
    expect(withText({ type: 'text' }, 'New', KIT)).toEqual({ type: 'text', content: 'New' })
    expect(withText({ type: 'button' }, 'New', KIT)).toEqual({ type: 'button', children: ['New'] })
  })
})

describe('nodeEdits', () => {
  const baseline = { id: 'p:/components/0', type: 'text', content: 'Hello', children: [] }

  test('an untouched node has no edit', () => {
    const edits = nodeEdits(
      { current: current(), drawn: baseline, baseline, config: { type: 'text', content: 'Hello' } },
      SCALE
    )
    expect(edits.findings.changes).toEqual([])
  })

  test('literal text is written', () => {
    const edits = nodeEdits(
      {
        current: current(),
        drawn: { ...baseline, content: 'Bye' },
        baseline,
        config: { type: 'text', content: 'Hello' },
      },
      SCALE
    )
    expect(edits.findings.changes).toEqual([
      { node: 'p:/components/0', property: 'content', before: 'Hello', after: 'Bye' },
    ])
    expect(edits.apply({ type: 'text', content: 'Hello' })).toEqual({
      type: 'text',
      content: 'Bye',
    })
  })

  test("an island's changed inside is ignored, never written", () => {
    const island = current({
      entry: {
        id: 'p:/components/0',
        type: 'table',
        contentHash: '0'.repeat(64),
        island: { seed: 'empty' },
      },
    })
    const edits = nodeEdits(
      {
        current: island,
        drawn: { ...baseline, inside: 'b' },
        baseline: { ...baseline, inside: 'a' },
        config: { type: 'table' },
      },
      SCALE
    )
    expect(edits.findings.ignored).toHaveLength(1)
    expect(edits.findings.changes).toEqual([])
  })
})

describe('addedLayout', () => {
  test("writes a new node's layout on the scale, and reports what is off it", () => {
    const edits = addedLayout(
      'p:/components/1',
      {
        type: 'flex',
        layout: { gap: { value: '24px' }, padding: { value: '13px' } },
        children: [],
      },
      SCALE.spacing
    )
    expect(edits.apply({ type: 'flex' })).toEqual({ type: 'flex', props: { className: 'gap-6' } })
    expect(edits.findings.offScale.map((entry) => entry.value)).toEqual(['13px'])
    expect(edits.findings.changes).toEqual([])
  })
})

describe('variantPropertyOf', () => {
  test("a badge's drawn tone is its badge variant, its own variants stay variant", () => {
    expect(variantPropertyOf('badge', 'destructive')).toBe('badgeVariant')
    expect(variantPropertyOf('badge', 'status')).toBe('variant')
    expect(variantPropertyOf('button', 'outline')).toBe('variant')
  })
})

describe('withDrawnAs', () => {
  test('a new text names the element it is drawn as and keeps its class list', () => {
    expect(
      withDrawnAs(
        { type: 'text', content: 'Delivered' },
        { type: 'text', drawnAs: { element: 'p', className: 'text-sm' }, children: [] }
      )
    ).toEqual({ type: 'text', element: 'p', content: 'Delivered', props: { className: 'text-sm' } })
  })

  test('a new text drawn as the default span, or as no text element, names none', () => {
    for (const element of ['span', 'div']) {
      expect(
        withDrawnAs(
          { type: 'text', content: 'x' },
          { type: 'text', drawnAs: { element }, children: [] }
        )
      ).toEqual({ type: 'text', content: 'x' })
    }
  })

  test('a new link leads where its data-sovrium-href says; another type keeps nothing drawn', () => {
    expect(
      withDrawnAs(
        { type: 'link', children: ['All orders'] },
        {
          type: 'link',
          drawnAs: { element: 'a', href: '/orders', className: 'underline' },
          children: [],
        }
      )
    ).toEqual({
      type: 'link',
      props: { href: '/orders', className: 'underline' },
      children: ['All orders'],
    })
    expect(
      withDrawnAs(
        { type: 'button' },
        {
          type: 'button',
          drawnAs: { element: 'button', href: '/x', className: 'w-full' },
          children: [],
        }
      )
    ).toEqual({ type: 'button' })
  })
})
