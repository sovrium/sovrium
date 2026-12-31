/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  sidebarEntryMatches,
  sidebarEntrySpecificity,
} from '@/domain/models/app/pages/sidebar-active-match'
import { setSidebarEntryMark } from '@/presentation/islands/navigation/sidebar-entry-mark'
import { sidebarMarkSwaps } from '@/presentation/render/registry/sidebar-entry-parts'
import {
  SIDEBAR_CURRENT_MARK_SCRIPT,
  SIDEBAR_ENTRY_MARK_SOURCE,
  SIDEBAR_ENTRY_MATCH_SOURCE,
  SIDEBAR_ENTRY_SPECIFICITY_SOURCE,
} from './sidebar-current-mark-script'

type Matcher = (href: string, activeMatch: unknown, address: string) => boolean
type Marker = (anchor: HTMLAnchorElement, current: boolean) => void

const evaluate = <T>(source: string): T => new Function(`return ${source}`)() as T

const transcribedMatch = evaluate<Matcher>(SIDEBAR_ENTRY_MATCH_SOURCE)
const transcribedMark = evaluate<Marker>(SIDEBAR_ENTRY_MARK_SOURCE)
const transcribedSpecificity = evaluate<(href: string) => number>(SIDEBAR_ENTRY_SPECIFICITY_SOURCE)

/** A sidebar entry with just what the two mark functions touch. */
function fakeEntry(slot: string, classes: readonly string[], current: boolean, marks: string) {
  const attributes = new Map<string, string>([['data-slot', slot]])
  if (current) {
    attributes.set('aria-current', 'page')
    attributes.set('data-active', '')
  }
  const list = new Set(classes)
  const root = { getAttribute: (name: string) => (name === 'data-sidebar-marks' ? marks : null) }
  const anchor = {
    classList: {
      add: (...names: string[]) => names.forEach((name) => list.add(name)),
      remove: (...names: string[]) => names.forEach((name) => list.delete(name)),
    },
    hasAttribute: (name: string) => attributes.has(name),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    toggleAttribute: (name: string, force: boolean) => {
      if (force) attributes.set(name, '')
      else attributes.delete(name)
    },
    closest: () => root,
  }
  return {
    anchor: anchor as unknown as HTMLAnchorElement,
    classes: () => [...list].sort(),
    current: () => attributes.get('aria-current') === 'page' && attributes.has('data-active'),
  }
}

describe('SIDEBAR_ENTRY_MATCH_SOURCE', () => {
  const cases: readonly (readonly [string, unknown, string])[] = [
    ['/', 'exact', '/'],
    ['/', 'prefix', '/reports'],
    ['/', 'prefix', '/'],
    ['/tables', 'prefix', '/tables/clients'],
    ['/tables', 'prefix', '/tables-archive'],
    ['/tables', 'exact', '/tables/clients'],
    ['/tables/', 'exact', '/tables'],
    ['/tables', 'exact', '/tables/?sort=name'],
    ['/tables', null, '/tables#top'],
    ['/kit?category=interactive', 'exact', '/kit'],
    ['/kit?category=interactive', 'exact', '/kit?category=interactive&page=2'],
    ['/kit?category=interactive', 'exact', '/kit?category=layout&category=interactive'],
    ['/kit?category=interactive', 'exact', '/kit?category=interactive&category=layout'],
    ['/kit?q=a b', 'exact', '/kit?q=a%20b'],
    ['/kit?constructor=x', 'exact', '/kit?constructor=x'],
    ['/kit#x?y=1', 'exact', '/kit'],
    ['', 'exact', '/'],
    ['/a', 'prefix', '/a?'],
  ]

  test.each(cases)('agrees with sidebarEntryMatches for %p (%p) at %p', (href, match, address) => {
    expect(transcribedMatch(href, match, address)).toBe(sidebarEntryMatches(href, match, address))
  })
})

describe('SIDEBAR_ENTRY_SPECIFICITY_SOURCE', () => {
  test.each([
    '/',
    '',
    '/handbook',
    '/handbook/',
    '/handbook/onboarding',
    '/kit?category=interactive',
    '/kit?category=a&category=b',
    '/kit?q=a b',
    '/kit#x?y=1',
    '/kit?',
  ])('agrees with sidebarEntrySpecificity for %p', (href) => {
    expect(transcribedSpecificity(href)).toBe(sidebarEntrySpecificity(href))
  })
})

describe('SIDEBAR_ENTRY_MARK_SOURCE', () => {
  const author = 'h-10 text-slate-700 font-semibold'
  const marks = sidebarMarkSwaps(author)

  test.each(['sidebar-menu-button', 'sidebar-menu-sub-button'])(
    'moves the mark on a %s as setSidebarEntryMark does, keeping the author classes',
    (slot) => {
      const nested = slot === 'sidebar-menu-sub-button'
      const lists = marks.split('|')
      const resting = [...author.split(' '), ...(lists[nested ? 3 : 1] ?? '').split(' ')]
      const reference = fakeEntry(slot, resting, false, marks)
      const transcribed = fakeEntry(slot, resting, false, marks)

      setSidebarEntryMark(reference.anchor, true)
      transcribedMark(transcribed.anchor, true)
      expect(transcribed.classes()).toEqual(reference.classes())
      expect(transcribed.current()).toBe(true)
      expect(reference.classes()).toEqual(expect.arrayContaining(author.split(' ')))

      setSidebarEntryMark(reference.anchor, false)
      transcribedMark(transcribed.anchor, false)
      expect(transcribed.classes()).toEqual(reference.classes())
      expect(transcribed.current()).toBe(false)
      expect(reference.classes()).toEqual([...new Set(resting)].sort())
    }
  )
})

describe('sidebarMarkSwaps', () => {
  test('never lists a default class the author part replaces', () => {
    const [current, resting] = sidebarMarkSwaps('text-slate-700 font-semibold').split('|')
    expect(current?.split(' ')).not.toContain('text-sidebar-accent-foreground')
    expect(current?.split(' ')).not.toContain('font-medium')
    expect(resting?.split(' ')).not.toContain('text-sidebar-foreground')
    expect(current?.split(' ')).toContain('bg-sidebar-accent')
  })

  test('lists the default state classes when no part is declared', () => {
    const [current, resting, nestedCurrent, nestedResting] = sidebarMarkSwaps(undefined).split('|')
    expect(current?.split(' ')).toContain('text-sidebar-accent-foreground')
    expect(resting?.split(' ')).toContain('text-sidebar-foreground')
    expect(nestedCurrent?.split(' ')).toContain('bg-sidebar-accent')
    expect(nestedResting?.split(' ')).toContain('text-sidebar-foreground')
  })
})

describe('SIDEBAR_CURRENT_MARK_SCRIPT', () => {
  test('is one statement a browser can parse', () => {
    expect(() => new Function(SIDEBAR_CURRENT_MARK_SCRIPT)).not.toThrow()
  })
})
