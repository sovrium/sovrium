/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveDocsRootCrumb } from '@/presentation/render/markdown/docs-root-crumb'
import type {
  CollectionNavEntry,
  CollectionNavTabs,
} from '@/presentation/render/resolve/content-dir-lister'

const entry = (
  slug: string,
  group: string | undefined,
  overrides: Partial<CollectionNavEntry> = {}
): CollectionNavEntry => ({
  slug,
  href: `/docs/${slug}`,
  label: slug,
  group,
  groupLabel: group,
  groupIcon: undefined,
  order: undefined,
  isCurrent: false,
  ...overrides,
})

/** A two-tab IA declared by the app, mirroring `contentDir.nav.tabs`. */
const tabs: CollectionNavTabs = [
  { id: 'tables', label: 'Tables', sections: ['tables'] },
  { id: 'pages', label: 'Pages', sections: ['pages', 'forms'] },
]

describe('resolveDocsRootCrumb', () => {
  test('a tabbed collection roots at the active tab, linking to the tab’s first entry', () => {
    // section `tables` is owned by the Tables tab. tables-overview is the tab's
    // first entry; field-types is a later entry in the same tab.
    const tablesOverview = entry('tables-overview', 'tables')
    const fieldTypes = entry('field-types', 'tables', { isCurrent: true })
    const sidebar = [tablesOverview, fieldTypes]

    const crumb = resolveDocsRootCrumb(sidebar, fieldTypes, tabs)

    expect(crumb).toEqual({ name: 'Tables', href: '/docs/tables-overview' })
  })

  test('on the tab’s first entry the root crumb links to that entry itself (render-time self-link collapse)', () => {
    const tablesOverview = entry('tables-overview', 'tables', { isCurrent: true })
    const fieldTypes = entry('field-types', 'tables')
    const sidebar = [tablesOverview, fieldTypes]

    const crumb = resolveDocsRootCrumb(sidebar, tablesOverview, tabs)

    // The resolver still returns the tab; the SELF-LINK collapse (root href
    // === current href) is applied by the renderer, not here.
    expect(crumb).toEqual({ name: 'Tables', href: '/docs/tables-overview' })
  })

  test('a collection declaring NO tabs returns undefined (untabbed docs keep the "Home" root)', () => {
    const gettingStarted = entry('getting-started', 'Intro', { isCurrent: true })
    const setup = entry('guides/setup', 'Guides')
    const sidebar = [gettingStarted, setup]

    expect(resolveDocsRootCrumb(sidebar, gettingStarted, undefined)).toBeUndefined()
    expect(resolveDocsRootCrumb(sidebar, gettingStarted, [])).toBeUndefined()
  })

  test('an explicit tab href overrides the derived first-entry landing', () => {
    const overview = entry('overview', 'platform', { isCurrent: true })
    const sidebar = [overview]
    // The tab's landing page lives OUTSIDE the collection, so it cannot be
    // derived from any sidebar entry.
    const platformTabs: CollectionNavTabs = [
      { id: 'platform', label: 'Plateforme', href: '/fr/platform', sections: ['platform'] },
    ]

    expect(resolveDocsRootCrumb(sidebar, overview, platformTabs)).toEqual({
      name: 'Plateforme',
      href: '/fr/platform',
    })
  })

  test('a tab with no label falls back to its humanized id', () => {
    const reference = entry('endpoints', 'endpoints', { isCurrent: true })
    const sidebar = [reference]
    const bareTabs: CollectionNavTabs = [{ id: 'api-reference', sections: ['endpoints'] }]

    expect(resolveDocsRootCrumb(sidebar, reference, bareTabs)).toEqual({
      name: 'Api Reference',
      href: '/docs/endpoints',
    })
  })

  test('the landing href tracks the current entry’s own tab (multi-tab sidebar)', () => {
    // A sidebar spanning two tabs; the current page is in the second tab, so
    // the root crumb must resolve to the SECOND tab's first entry.
    const tablesOverview = entry('tables-overview', 'tables')
    const pagesOverview = entry('pages-overview', 'pages')
    const forms = entry('forms', 'forms', { isCurrent: true })
    const sidebar = [tablesOverview, pagesOverview, forms]

    // `forms` is owned by the Pages tab; its first entry is pages-overview.
    expect(resolveDocsRootCrumb(sidebar, forms, tabs)).toEqual({
      name: 'Pages',
      href: '/docs/pages-overview',
    })
  })

  test('a section claimed by no tab roots at the FIRST tab (never dropped)', () => {
    const glossary = entry('glossary', 'appendix', { isCurrent: true })
    const tablesOverview = entry('tables-overview', 'tables')
    const sidebar = [tablesOverview, glossary]

    expect(resolveDocsRootCrumb(sidebar, glossary, tabs)).toEqual({
      name: 'Tables',
      href: '/docs/tables-overview',
    })
  })
})
