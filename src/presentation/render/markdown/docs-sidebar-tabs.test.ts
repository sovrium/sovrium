/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bucketByGroup,
  groupsForTab,
  orderSidebarEntries,
} from '@/presentation/render/markdown/docs-sidebar-tabs'
import type {
  CollectionNavEntry,
  CollectionNavTabs,
} from '@/presentation/render/resolve/content-dir-lister'

const entry = (slug: string, group: string | undefined): CollectionNavEntry => ({
  slug,
  href: `/docs/${slug}`,
  label: slug,
  group,
  groupLabel: group,
  groupIcon: undefined,
  order: undefined,
  isCurrent: false,
})

const slugs = (entries: readonly CollectionNavEntry[]): readonly string[] =>
  entries.map((e) => e.slug)

// Flat sort order interleaves the groups on purpose: the walk must regroup them.
const entries: readonly CollectionNavEntry[] = [
  entry('a1', 'alpha'),
  entry('b1', 'beta'),
  entry('loose', undefined),
  entry('a2', 'alpha'),
  entry('g1', 'gamma'),
  entry('b2', 'beta'),
]

describe('orderSidebarEntries', () => {
  test('without tabs, groups follow first appearance and ungrouped entries come last', () => {
    expect(slugs(orderSidebarEntries(entries, undefined))).toEqual([
      'a1',
      'a2',
      'b1',
      'b2',
      'g1',
      'loose',
    ])
  })

  test('with no groups at all, the flat sort order is kept', () => {
    const flat = [entry('x', undefined), entry('y', undefined), entry('z', undefined)]
    expect(slugs(orderSidebarEntries(flat, undefined))).toEqual(['x', 'y', 'z'])
  })

  test('with tabs, the walk runs tab by tab; unclaimed and ungrouped close the FIRST tab', () => {
    const tabs: CollectionNavTabs = [
      { id: 'one', sections: ['beta'] },
      { id: 'two', sections: ['alpha'] },
    ]
    // Tab one: its declared `beta`, then the unclaimed `gamma` and the ungrouped
    // bucket (in sidebar order). Tab two: `alpha`.
    expect(slugs(orderSidebarEntries(entries, tabs))).toEqual([
      'b1',
      'b2',
      'g1',
      'loose',
      'a1',
      'a2',
    ])
  })

  test('the walk matches what the sidebar draws for each tab, concatenated', () => {
    const tabs: CollectionNavTabs = [
      { id: 'one', sections: ['gamma', 'alpha'] },
      { id: 'two', sections: ['beta'] },
    ]
    const groups = bucketByGroup(entries)
    const drawn = tabs.flatMap((tab) =>
      groupsForTab(groups, tab, tabs, tab === tabs[0]).flatMap((group) => group.entries)
    )
    expect(orderSidebarEntries(entries, tabs)).toEqual(drawn)
  })

  test('a section listed by two tabs keeps its first position', () => {
    const tabs: CollectionNavTabs = [
      { id: 'one', sections: ['alpha', 'beta', 'gamma'] },
      { id: 'two', sections: ['alpha'] },
    ]
    expect(slugs(orderSidebarEntries(entries, tabs))).toEqual([
      'a1',
      'a2',
      'b1',
      'b2',
      'g1',
      'loose',
    ])
  })
})
