/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectNavigationDepthWarnings } from './navigation-menu-depth-validation'

const nestedMenu = (extra: Readonly<Record<string, unknown>> = {}) => ({
  type: 'navigation-menu',
  ...extra,
  navItems: [
    { label: 'Pricing', href: '/pricing' },
    {
      label: 'Replace',
      children: [
        { label: 'Overview', href: '/replace' },
        { label: 'Data and sheets', children: [{ label: 'Airtable', href: '/airtable' }] },
      ],
    },
  ],
})

describe('collectNavigationDepthWarnings', () => {
  test('names the path of a third level on a page and says the menu holds two levels', () => {
    // GIVEN: a page whose header menu nests a level under a sub-menu entry
    const config = { pages: [{ name: 'home', components: [nestedMenu()] }] }

    // WHEN / THEN: one warning names exactly where the third level sits
    const warnings = collectNavigationDepthWarnings(config)
    expect(warnings.map((warning) => warning.path)).toEqual([
      'pages[0].components[0].navItems[1].children[1].children',
    ])
    expect(warnings[0]?.message).toMatch(/navigation-menu holds two levels/)
  })

  test('finds a menu nested in a container and one in a template', () => {
    // GIVEN: a menu inside a header container, and a template that is a menu
    const config = {
      pages: [{ components: [{ type: 'container', children: [nestedMenu()] }] }],
      components: [{ name: 'site-nav', ...nestedMenu() }],
    }

    // WHEN / THEN: both are named, page first
    expect(collectNavigationDepthWarnings(config).map((warning) => warning.path)).toEqual([
      'pages[0].components[0].children[0].navItems[1].children[1].children',
      'components[0].navItems[1].children[1].children',
    ])
  })

  test('says nothing about a two-level menu, an empty third level, or a bottom bar', () => {
    // GIVEN: menus that hold two levels, and a bottom bar (refused on its own)
    const twoLevels = {
      type: 'navigation-menu',
      navItems: [{ label: 'Replace', children: [{ label: 'Airtable', href: '/a', children: [] }] }],
    }
    const config = { pages: [{ components: [twoLevels, nestedMenu({ layout: 'bottom-bar' })] }] }

    // WHEN / THEN: no warning
    expect(collectNavigationDepthWarnings(config)).toEqual([])
  })

  test('ignores another component type that nests children, and a non-object config', () => {
    // GIVEN: a dropdown whose items nest, which is not a navigation menu
    const config = { pages: [{ components: [{ ...nestedMenu(), type: 'dropdown-menu' }] }] }

    // WHEN / THEN: no warning
    expect(collectNavigationDepthWarnings(config)).toEqual([])
    expect(collectNavigationDepthWarnings(null)).toEqual([])
  })
})
