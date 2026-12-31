/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandRepeat, pageRecordScope } from './record-repeat-expansion'
import type { Component } from '@/domain/models/app/pages/components'

const record = {
  title: 'Run 7',
  steps: [
    { name: 'Fetch', note: 'ok <b>x</b>', url: '/runs/1', icon: '/a.png' },
    { name: 'Send', note: 'done', url: '/runs/2', icon: '/b.png' },
  ],
}

const repeating = (child: Record<string, unknown>): Component =>
  ({
    type: 'container',
    repeat: { record: 'steps', as: 'step' },
    children: [child],
  }) as unknown as Component

const copies = (child: Record<string, unknown>): readonly Record<string, unknown>[] =>
  (expandRepeat(repeating(child), pageRecordScope(record)).children ?? []) as readonly Record<
    string,
    unknown
  >[]

describe('expandRepeat — typed keys of a copy', () => {
  test('resolves an item title and description per element, a value staying text', () => {
    const [first, second] = copies({
      type: 'item',
      title: '$step.name',
      description: '$step.note — $record.title',
    })
    expect(first?.['title']).toBe('Fetch')
    expect(first?.['description']).toBe('ok <b>x</b> — Run 7')
    expect(second?.['title']).toBe('Send')
  })

  test('resolves href, src and alt in props and on the node', () => {
    const [first] = copies({
      type: 'image',
      src: '$step.icon',
      props: { href: '$step.url', alt: '$step.name', title: '$step.name' },
    })
    expect(first?.['src']).toBe('/a.png')
    const props = first?.['props'] as Record<string, unknown>
    expect(props['href']).toBe('/runs/1')
    expect(props['alt']).toBe('Fetch')
    // Any other prop keeps its token as written.
    expect(props['title']).toBe('$step.name')
  })

  test('leaves keys outside the list verbatim', () => {
    const [first] = copies({ type: 'item', itemVariant: '$step.name' })
    expect(first?.['itemVariant']).toBe('$step.name')
  })
})
