/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveSidebarScopedEntries } from './sidebar-scope-resolver'
import type { Page } from '@/domain/models/app/pages'

/**
 * `showWhen` REMOVES rather than hides, which is a property of the resolved
 * tree and therefore assertable here rather than only through a browser.
 *
 * The E2E covers three request paths; this covers the shapes — a gate at each
 * of the three levels, an empty list, and the reference-return fast path — none
 * of which a spec could distinguish from a sidebar that failed to render.
 */

/** A page carrying one sidebar, so a case is one object rather than a fixture. */
const shell = (items: unknown): Page =>
  ({
    id: 'shell',
    name: 'shell',
    path: '/',
    components: [{ type: 'sidebar', groups: [{ label: 'System', items }] }],
  }) as unknown as Page

/** The entries the resolved page carries, at the top level. */
const entriesOf = (page: Page): readonly Record<string, unknown>[] => {
  const sidebar = (page.components as readonly Record<string, unknown>[])[0]
  const groups = sidebar?.['groups'] as readonly Record<string, unknown>[]
  return (groups[0]?.['items'] ?? []) as readonly Record<string, unknown>[]
}

const labelsOf = (entries: readonly Record<string, unknown>[]): readonly unknown[] =>
  entries.map((entry) => entry['label'])

const THREE_LEVELS = [
  { label: 'Tokens', href: '/design/tokens', showWhen: { section: '/design' } },
  {
    label: 'Design',
    href: '/design',
    children: [
      {
        label: 'UI kit',
        href: '/design/ui-kit',
        childrenProps: { 'data-testid': 'ui-kit-categories' },
        children: [
          {
            label: 'Interactive',
            href: '/design/ui-kit?category=interactive',
            showWhen: { section: '/design/ui-kit' },
          },
          { label: 'Layout', href: '/design/ui-kit?category=layout' },
        ],
      },
      { label: 'Brand', href: '/design/brand' },
    ],
  },
]

describe('resolveSidebarScopedEntries', () => {
  test('returns the page BY REFERENCE when no entry declares a gate', () => {
    const page = shell([{ label: 'Brand', href: '/design/brand' }])
    expect(resolveSidebarScopedEntries(page, '/anywhere')).toBe(page)
  })

  test('removes a gated top-level entry outside its section, and keeps the rest', () => {
    const entries = entriesOf(resolveSidebarScopedEntries(shell(THREE_LEVELS), '/'))
    // The ungated sibling is the control: without it, "Tokens is gone" is
    // satisfied by a resolver that emptied the sidebar.
    expect(labelsOf(entries)).toEqual(['Design'])
  })

  test('keeps a gated entry AT its section and one segment under it', () => {
    for (const path of ['/design', '/design/tokens', '/design/ui-kit/button']) {
      const entries = entriesOf(resolveSidebarScopedEntries(shell(THREE_LEVELS), path))
      expect(labelsOf(entries), `at ${path}`).toEqual(['Tokens', 'Design'])
    }
  })

  test('never matches a sibling that merely shares a prefix', () => {
    const entries = entriesOf(resolveSidebarScopedEntries(shell(THREE_LEVELS), '/design-archive'))
    expect(labelsOf(entries)).toEqual(['Design'])
  })

  test('gates the THIRD level independently of the two above it', () => {
    // Found by LABEL, never by index: at `/` the gate has already removed
    // `Tokens`, so `Design` is entry 0 there and entry 1 inside the section —
    // and a positional read would silently compare two different entries.
    const kitOf = (path: string) => {
      const design = entriesOf(resolveSidebarScopedEntries(shell(THREE_LEVELS), path)).find(
        (entry) => entry['label'] === 'Design'
      )
      return (design?.['children'] as readonly Record<string, unknown>[])[0]
    }

    // Outside the kit: the gated category goes, the ungated one stays, and the
    // sub-entry itself is untouched.
    expect(
      labelsOf((kitOf('/')?.['children'] ?? []) as readonly Record<string, unknown>[])
    ).toEqual(['Layout'])
    // Inside it: both are back.
    expect(
      labelsOf(
        (kitOf('/design/ui-kit/button')?.['children'] ?? []) as readonly Record<string, unknown>[]
      )
    ).toEqual(['Interactive', 'Layout'])
  })

  /**
   * A list every child of which is gated out loses the FIELD, not just its
   * contents.
   *
   * An empty `children: []` would keep `isExpandable` true and leave a toggle
   * opening onto nothing — a control with no purpose — and at the third level
   * an empty `<ul>` is markup a reader tabs into and finds nothing in.
   */
  test('drops the children field entirely when the gate empties a list', () => {
    const page = shell([
      {
        label: 'Design',
        href: '/design',
        children: [{ label: 'Tokens', href: '/design/tokens', showWhen: { section: '/other' } }],
      },
    ])
    const [design] = entriesOf(resolveSidebarScopedEntries(page, '/'))
    expect(design?.['children']).toBeUndefined()
    expect('children' in (design ?? {})).toBe(false)
  })

  test('compares in the MOUNT’s own space when a base path is given', () => {
    // `showWhen.section` is rewritten onto the base at boot by the same walk
    // that rewrites every href beside it, so the section here is already
    // mount-absolute while the request path arrives with the base stripped.
    const page = shell([
      { label: 'Tokens', href: '/_admin/design/tokens', showWhen: { section: '/_admin/design' } },
    ])
    expect(labelsOf(entriesOf(resolveSidebarScopedEntries(page, '/design', '/_admin')))).toEqual([
      'Tokens',
    ])
    expect(labelsOf(entriesOf(resolveSidebarScopedEntries(page, '/tables', '/_admin')))).toEqual([])
  })

  test('leaves the untouched parts of the page identical', () => {
    const resolved = resolveSidebarScopedEntries(shell(THREE_LEVELS), '/design/ui-kit')
    const design = entriesOf(resolved).find((entry) => entry['label'] === 'Design')
    const kit = (design?.['children'] as readonly Record<string, unknown>[])[0]
    // The gate rebuilds the tree; every field but `children` must survive it,
    // `childrenProps` included — losing it would silently un-name the nested
    // list that the rule in `sidebar-nav-validation` exists to keep honest.
    expect(kit?.['childrenProps']).toEqual({ 'data-testid': 'ui-kit-categories' })
    expect(kit?.['href']).toBe('/design/ui-kit')
    expect(resolved.path).toBe('/')
  })
})
