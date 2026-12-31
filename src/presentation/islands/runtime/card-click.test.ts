/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { cardPathClick, openCardDrawer, seekFromCard } from './card-click'

const scope = globalThis as { location?: unknown; document?: unknown }

afterEach(() => {
  delete scope.location
  delete scope.document
})

describe('cardPathClick', () => {
  test('follows a filled path on this site', () => {
    const assigned: string[] = []
    scope.location = { assign: (href: string) => assigned.push(href) }
    const click = cardPathClick('/handbook/onboarding?tab=1#top')
    expect(click).toBeDefined()
    click?.()
    expect(assigned).toEqual(['/handbook/onboarding?tab=1#top'])
  })

  test.each([
    '//evil.example/phish',
    '/\\evil.example/phish',
    'https://evil.example/login',
    'javascript:alert(document.domain)',
    'handbook/onboarding',
    '',
  ])('yields no click for %p', (path) => {
    expect(cardPathClick(path)).toBeUndefined()
  })
})

/** A stand-in `document` recording every event dispatched on it. */
const captureDispatch = (): CustomEvent[] => {
  const events: CustomEvent[] = []
  scope.document = { dispatchEvent: (event: CustomEvent) => events.push(event) }
  return events
}

describe('openCardDrawer', () => {
  test('opens the named drawer on a copy of the record, with its table', () => {
    const events = captureDispatch()
    const record = { id: 2, name: 'Omar Haddad' }
    openCardDrawer('person-detail', record, 'people')
    expect(events.map((event) => event.type)).toEqual(['sovrium:open-drawer'])
    expect(events[0]?.detail).toEqual({ id: 'person-detail', record, table: 'people' })
    expect(events[0]?.detail.record).not.toBe(record)
  })

  test('omits the table when the card has none', () => {
    const events = captureDispatch()
    openCardDrawer('person-detail', { id: 2 })
    expect(events[0]?.detail).toEqual({ id: 'person-detail', record: { id: 2 } })
  })
})

describe('seekFromCard', () => {
  const record: Readonly<Record<string, string>> = { id: '101', start: '1.2' }
  const fill = (template: string): string =>
    template.replace(/\$record\.(\w+)/g, (_, field: string) => record[field] ?? '')

  test('resolves the target and the moment against the record, playing by default', () => {
    const events = captureDispatch()
    seekFromCard({ target: 'clip-$record.id', time: '$record.start' }, fill)
    expect(events.map((event) => event.type)).toEqual(['sovrium:seek'])
    expect(events[0]?.detail).toEqual({ target: 'clip-101', time: 1.2 })
  })

  test('carries play false and a numeric moment as written', () => {
    const events = captureDispatch()
    seekFromCard({ target: 'call-player', time: 90, play: false }, fill)
    expect(events[0]?.detail).toEqual({ target: 'call-player', time: 90, play: false })
  })

  test('seeks nowhere when the moment reads as no number', () => {
    const events = captureDispatch()
    seekFromCard({ target: 'call-player', time: '$record.missing' }, fill)
    seekFromCard({ target: 'call-player', time: 'soon' }, fill)
    seekFromCard({ time: 3 }, fill)
    expect(events).toEqual([])
  })
})
