/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SidebarDrawerSchema,
  SidebarGroupSchema,
  SidebarLeafItemSchema,
  SidebarNavItemSchema,
  SidebarRailSchema,
  SidebarShowWhenSchema,
  SidebarSubItemSchema,
  SidebarTypeLiteral,
  sidebarFields,
} from './sidebar'

describe('sidebar', () => {
  test('SidebarTypeLiteral decodes "sidebar"', () => {
    const decode = Schema.decodeUnknownSync(SidebarTypeLiteral)
    expect(decode('sidebar')).toBe('sidebar')
  })

  test('SidebarTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(SidebarTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('sidebarFields contains props from core', () => {
    expect('props' in sidebarFields).toBe(true)
  })
})

describe('SidebarGroupSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarGroupSchema)

  test('decodes a group of authored entries', () => {
    const result = decode({
      label: 'Overview',
      items: [{ label: 'Home', href: '/', icon: 'home' }],
    })
    expect(result.items?.[0]?.href).toBe('/')
  })

  test('accepts a $t: translation key as the group label', () => {
    expect(decode({ label: '$t:nav.data', items: [{ label: 'A', href: '/a' }] }).label).toBe(
      '$t:nav.data'
    )
  })

  test('decodes a group fetched from a system source', () => {
    const result = decode({
      label: 'Tables',
      source: {
        endpoint: '/api/admin/tables',
        rowsKey: 'items',
        labelKey: 'name',
        hrefTemplate: '/tables/{name}',
      },
    })
    expect(result.source?.hrefTemplate).toBe('/tables/{name}')
  })

  test('accepts authored and fetched entries side by side', () => {
    const result = decode({
      label: 'Tables',
      items: [{ label: 'All tables', href: '/tables' }],
      source: { endpoint: '/api/admin/tables', labelKey: 'name', hrefTemplate: '/tables/{name}' },
    })
    expect(result.items).toHaveLength(1)
    expect(result.source).toBeDefined()
  })

  // A group with neither is rejected by the PAGE-level rule (see
  // `page-binding-validation.test.ts`); a `Schema.check` here would wrap the
  // struct and drop its published `$defs` entry.
  test('decodes an entry-less group in isolation (the page-level rule rejects it)', () => {
    expect(decode({ label: 'Empty' }).label).toBe('Empty')
  })

  test('rejects an empty items array', () => {
    expect(() => decode({ label: 'Empty', items: [] })).toThrow()
  })

  test('rejects a source hrefTemplate with no {field} placeholder', () => {
    expect(() =>
      decode({
        label: 'Tables',
        source: { endpoint: '/api/admin/tables', labelKey: 'name', hrefTemplate: '/tables' },
      })
    ).toThrow(/placeholder/)
  })

  test('rejects a source missing labelKey', () => {
    expect(() =>
      decode({
        label: 'Tables',
        source: { endpoint: '/api/admin/tables', hrefTemplate: '/tables/{name}' },
      })
    ).toThrow()
  })

  test('carries the shared system-source fields, including the route param', () => {
    const result = decode({
      label: 'Rows',
      source: {
        endpoint: '/api/tables/:group/records',
        param: 'group',
        rowsKey: 'records',
        labelKey: 'name',
        hrefTemplate: '/items/{name}',
      },
    })
    expect(result.source?.param).toBe('group')
    expect(result.source?.rowsKey).toBe('records')
  })
})

describe('sidebarFields.groups', () => {
  test('exposes groups on the sidebar component type', () => {
    expect('groups' in sidebarFields).toBe(true)
  })
})

describe('SidebarNavItemSchema — active state and badge', () => {
  const decodeItem = Schema.decodeUnknownSync(SidebarNavItemSchema)

  test('an entry with neither key decodes — exact matching and no badge is the default', () => {
    const item = decodeItem({ label: 'Home', href: '/' })
    expect(item.activeMatch).toBeUndefined()
    expect(item.badge).toBeUndefined()
  })

  test("accepts activeMatch 'prefix' for a section entry", () => {
    expect(
      decodeItem({ label: 'Tables', href: '/tables', activeMatch: 'prefix' }).activeMatch
    ).toBe('prefix')
  })

  test('rejects an activeMatch outside the two documented strategies', () => {
    expect(() =>
      decodeItem({ label: 'Tables', href: '/tables', activeMatch: 'startsWith' })
    ).toThrow()
  })

  test('accepts a literal badge', () => {
    expect(decodeItem({ label: 'Agents', href: '/agents', badge: 'Beta' }).badge).toBe('Beta')
  })

  test('accepts a fetched badge and defaults its value path', () => {
    const item = decodeItem({
      label: 'Tables',
      href: '/tables',
      badge: { endpoint: '/api/admin/tables' },
    })
    expect(item.badge).toEqual({ endpoint: '/api/admin/tables' })
  })

  test('accepts an explicit badge value path', () => {
    const item = decodeItem({
      label: 'Runs',
      href: '/runs',
      badge: { endpoint: '/api/admin/automations/runs', valuePath: 'summary.failed' },
    })
    expect((item.badge as { readonly valuePath?: string }).valuePath).toBe('summary.failed')
  })

  test('rejects a cross-origin badge endpoint', () => {
    expect(() =>
      decodeItem({ label: 'Tables', href: '/tables', badge: { endpoint: 'https://x.test/count' } })
    ).toThrow()
  })

  test('rejects an empty literal badge — a marker with no text is invisible', () => {
    expect(() => decodeItem({ label: 'Agents', href: '/agents', badge: '' })).toThrow()
  })
})

describe('SidebarGroupSchema — landmark and heading', () => {
  const decode = Schema.decodeUnknownSync(SidebarGroupSchema)
  const items = [{ label: 'Records', href: '/tables' }]

  test('a group declaring neither stays exactly what it was', () => {
    expect(decode({ label: 'Overview', items })).toEqual({ label: 'Overview', items })
  })

  test('accepts a named landmark and a heading level', () => {
    const group = decode({ label: 'Application', landmark: 'Data', headingLevel: 2, items })
    expect(group.landmark).toBe('Data')
    expect(group.headingLevel).toBe(2)
  })

  test.each([3, 4, 5, 6])('accepts heading level %i', (level) => {
    expect(
      decode({ label: 'Application', landmark: 'Data', headingLevel: level, items }).headingLevel
    ).toBe(level)
  })

  test('refuses headingLevel 1 — the page title is the h1, not a sidebar section', () => {
    expect(() =>
      decode({ label: 'Application', landmark: 'Data', headingLevel: 1, items })
    ).toThrow()
  })

  test('refuses an empty landmark name — an unnamed landmark is the shape this replaces', () => {
    expect(() => decode({ label: 'Application', landmark: '', items })).toThrow()
  })

  test('accepts a $t: landmark name, so a landmark is translatable like every other label', () => {
    expect(decode({ label: 'Application', landmark: '$t:admin.nav.data', items }).landmark).toBe(
      '$t:admin.nav.data'
    )
  })
})

describe('SidebarNavItemSchema — entry props', () => {
  const decode = Schema.decodeUnknownSync(SidebarNavItemSchema)

  test('accepts a data-* attribute that names the row independently of its label', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      props: { 'data-testid': 'data-nav-tables' },
    })
    expect(item.props).toEqual({ 'data-testid': 'data-nav-tables' })
  })

  test('accepts an aria-* attribute alongside it', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      props: { 'data-testid': 'data-nav-tables', 'aria-describedby': 'nav-hint' },
    })
    expect(item.props).toEqual({
      'data-testid': 'data-nav-tables',
      'aria-describedby': 'nav-hint',
    })
  })

  test('accepts childrenProps naming the disclosure list', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      children: [{ label: 'Clients', href: '/tables/clients' }],
      childrenProps: { 'data-testid': 'tables-nav-children' },
    })
    expect(item.childrenProps).toEqual({ 'data-testid': 'tables-nav-children' })
  })
})

describe('SidebarNavItemSchema — disclosures', () => {
  const decode = Schema.decodeUnknownSync(SidebarNavItemSchema)

  test('accepts authored children with their own props', () => {
    const item = decode({
      label: 'Design system',
      href: '/design-system',
      children: [
        {
          label: 'Brand',
          href: '/design-system/brand',
          props: { 'data-testid': 'data-nav-design-system-brand' },
        },
      ],
    })
    expect(item.children).toHaveLength(1)
    expect(item.children?.[0]?.href).toBe('/design-system/brand')
  })

  test('refuses an empty children list — an entry that expands into nothing is not a disclosure', () => {
    expect(() => decode({ label: 'Records', href: '/tables', children: [] })).toThrow()
  })

  test('accepts a fetched source with its three phase labels', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      source: {
        endpoint: '/api/admin/tables',
        rowsKey: 'items',
        labelKey: 'name',
        hrefTemplate: '/tables/{name}',
        itemProps: { 'data-testid': 'data-nav-tables-{name}' },
        loadingLabel: 'Loading…',
        errorLabel: "Couldn't load the list.",
        emptyLabel: 'No items.',
      },
    })
    expect(item.source?.emptyLabel).toBe('No items.')
    expect(item.source?.itemProps).toEqual({ 'data-testid': 'data-nav-tables-{name}' })
  })

  test('a source omitting the phase labels decodes — the renderer supplies the defaults', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      source: { endpoint: '/api/admin/tables', labelKey: 'name', hrefTemplate: '/tables/{name}' },
    })
    expect(item.source?.loadingLabel).toBeUndefined()
  })

  test('a fetched sub-list still requires a placeholder in its hrefTemplate', () => {
    expect(() =>
      decode({
        label: 'Records',
        href: '/tables',
        source: { endpoint: '/api/admin/tables', labelKey: 'name', hrefTemplate: '/tables' },
      })
    ).toThrow()
  })

  test('accepts defaultExpanded and translated toggle names', () => {
    const item = decode({
      label: 'Records',
      href: '/tables',
      children: [{ label: 'Clients', href: '/tables/clients' }],
      defaultExpanded: true,
      expandLabel: '$t:nav.expand',
      collapseLabel: 'Fermer {label}',
    })
    expect(item.defaultExpanded).toBe(true)
    expect(item.collapseLabel).toBe('Fermer {label}')
  })

  test('refuses an empty toggle name — an unnamed toggle is unreachable by name', () => {
    expect(() =>
      decode({
        label: 'Records',
        href: '/tables',
        children: [{ label: 'Clients', href: '/tables/clients' }],
        expandLabel: '',
      })
    ).toThrow()
  })
})

describe('SidebarSubItemSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarSubItemSchema)

  test('accepts the same fields a top-level entry has', () => {
    const child = decode({
      label: 'Clients',
      href: '/tables/clients',
      icon: 'table',
      activeMatch: 'prefix',
      badge: 'New',
      props: { 'data-testid': 'data-nav-tables-clients' },
    })
    expect(child.activeMatch).toBe('prefix')
  })

  /**
   * The reason is recorded on `SidebarSubItemSchema` rather than here: a page whose own
   * contents ARE a navigation — the design-system console's UI kit, twelve
   * headed categories over eighty types — needs them where the navigation is.
   */
  test('holds a third level of authored leaf entries', () => {
    const decodeItem = Schema.decodeUnknownSync(SidebarNavItemSchema)
    const nested = decodeItem({
      label: 'Design',
      href: '/design-system',
      children: [
        {
          label: 'UI kit',
          href: '/design-system/ui-kit',
          childrenProps: { 'data-testid': 'ui-kit-categories' },
          children: [{ label: 'Interactive', href: '/design-system/ui-kit?category=interactive' }],
        },
      ],
    })
    expect(nested.children?.[0]?.children?.[0]?.label).toBe('Interactive')
    expect(nested.children?.[0]?.childrenProps).toEqual({ 'data-testid': 'ui-kit-categories' })
  })

  /**
   * A fourth level is a page's table of contents wearing the app's chrome, and
   * the schema refuses it by having no field to write it into rather than by a
   * rule anyone has to maintain.
   */
  test('stops at three — a leaf entry has no children of its own', () => {
    const decodeLeaf = Schema.decodeUnknownSync(SidebarLeafItemSchema)
    const leaf = decodeLeaf({
      label: 'Interactive',
      href: '/design-system/ui-kit?category=interactive',
      children: [{ label: 'Deeper', href: '/nope' }],
    })
    expect(leaf).not.toHaveProperty('children')
  })

  /**
   * The disclosure fields stay one level up. A sub-entry's list is always open,
   * so `defaultExpanded` and the two toggle names have nothing to operate — and
   * a field that decodes but drives nothing is worse than an absent one.
   */
  test('takes no disclosure field of its own', () => {
    const decode = Schema.decodeUnknownSync(SidebarSubItemSchema)
    const sub = decode({
      label: 'UI kit',
      href: '/design-system/ui-kit',
      defaultExpanded: true,
      expandLabel: 'Expand {label}',
      collapseLabel: 'Collapse {label}',
      source: { endpoint: '/api/x', labelKey: 'name', hrefTemplate: '/x/{name}' },
    })
    for (const field of ['defaultExpanded', 'expandLabel', 'collapseLabel', 'source']) {
      expect(sub).not.toHaveProperty(field)
    }
  })
})

describe('SidebarShowWhenSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarShowWhenSchema)

  test('accepts a section path', () => {
    expect(decode({ section: '/design-system/ui-kit' }).section).toBe('/design-system/ui-kit')
  })

  /**
   * The section is matched against the REQUEST PATH, so a value that is not a
   * path can never match anything — and an absolute URL would read as a gate on
   * another origin, which this is not.
   */
  test.each(['design-system', 'https://example.com/kit', '', '/kit?category=x', '/kit#top'])(
    'refuses %p, which is not a request path',
    (section) => {
      expect(() => decode({ section })).toThrow()
    }
  )

  test('is available at every level of the tree', () => {
    const gate = { section: '/design-system/ui-kit' }
    expect(
      Schema.decodeSync(SidebarNavItemSchema)({
        label: 'Design',
        href: '/design-system',
        showWhen: gate,
      }).showWhen
    ).toEqual(gate)
    expect(
      Schema.decodeSync(SidebarSubItemSchema)({
        label: 'UI kit',
        href: '/design-system/ui-kit',
        showWhen: gate,
      }).showWhen
    ).toEqual(gate)
    expect(
      Schema.decodeSync(SidebarLeafItemSchema)({
        label: 'Interactive',
        href: '/design-system/ui-kit?category=interactive',
        showWhen: gate,
      }).showWhen
    ).toEqual(gate)
  })

  test('is absent by default — an entry with no gate is always navigation', () => {
    expect(
      Schema.decodeSync(SidebarLeafItemSchema)({ label: 'A', href: '/a' }).showWhen
    ).toBeUndefined()
  })
})

describe('sidebar entry capability', () => {
  test('gates an entry on a caller power, at every level of the tree', () => {
    expect(
      Schema.decodeSync(SidebarNavItemSchema)({
        label: 'Analytics',
        href: '/_admin/analytics',
        capability: 'administer-accounts',
      }).capability
    ).toBe('administer-accounts')
    expect(
      Schema.decodeSync(SidebarSubItemSchema)({
        label: 'Runs',
        href: '/_admin/automations/runs',
        capability: 'edit-operations',
      }).capability
    ).toBe('edit-operations')
    expect(
      Schema.decodeSync(SidebarLeafItemSchema)({
        label: 'Console',
        href: '/_admin',
        capability: 'admin-console',
      }).capability
    ).toBe('admin-console')
  })

  test('composes with showWhen — the two ask about different subjects', () => {
    const entry = Schema.decodeSync(SidebarSubItemSchema)({
      label: 'Sessions',
      href: '/_admin/analytics/sessions',
      showWhen: { section: '/_admin/analytics' },
      capability: 'administer-accounts',
    })
    expect(entry.showWhen).toEqual({ section: '/_admin/analytics' })
    expect(entry.capability).toBe('administer-accounts')
  })

  test('is absent by default — an ungated entry is navigation for every reader', () => {
    expect(
      Schema.decodeSync(SidebarNavItemSchema)({ label: 'Home', href: '/_admin' }).capability
    ).toBeUndefined()
  })

  test('refuses a power outside the closed set rather than a row that never renders', () => {
    expect(() =>
      Schema.decodeUnknownSync(SidebarNavItemSchema)({
        label: 'Analytics',
        href: '/_admin/analytics',
        capability: 'admin',
      })
    ).toThrow(/CallerCapability/)
  })
})

describe('sidebarFields without the navigation keys', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(sidebarFields), {
    onExcessProperty: 'error',
  })

  test.each(['trackNavigation', 'clientSideNavigation'])('refuses %s as an unknown key', (key) => {
    expect(() => decode({ [key]: true })).toThrow()
  })
})

describe('SidebarRailSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarRailSchema)

  test('decodes each breakpoint the responsive vocabulary names', () => {
    for (const token of ['sm', 'md', 'lg', 'xl', '2xl'] as const) {
      expect(decode({ below: token }).below).toBe(token)
    }
  })

  test('refuses "mobile", because "below the base" is the empty range', () => {
    // Accepting it would ship a rail that never renders, on every page, with
    // nothing logged — the failure the schema exists to turn into a boot error.
    expect(() => decode({ below: 'mobile' })).toThrow()
  })

  test('refuses a raw pixel width, so a breakpoint is named one way in this product', () => {
    expect(() => decode({ below: '1280px' })).toThrow()
    expect(() => decode({ below: 1280 })).toThrow()
  })

  test('below is required, so a rail can never mean "some breakpoint"', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode(true)).toThrow()
  })

  test('rail is optional on a sidebar node, so every config written before it still decodes', () => {
    const decodeSidebar = Schema.decodeUnknownSync(Schema.Struct(sidebarFields))
    expect(
      'rail' in decodeSidebar({ groups: [{ label: 'Data', items: [{ label: 'A', href: '/a' }] }] })
    ).toBe(false)
  })

  test('a declared rail reaches the decoded node', () => {
    const decodeSidebar = Schema.decodeUnknownSync(Schema.Struct(sidebarFields))
    const result = decodeSidebar({
      rail: { below: 'xl' },
      groups: [{ label: 'Data', items: [{ label: 'Tables', href: '/tables', icon: 'table' }] }],
    })
    expect(result.rail?.below).toBe('xl')
  })
})

describe('SidebarDrawerSchema', () => {
  const decode = Schema.decodeUnknownSync(SidebarDrawerSchema)
  const decodeSidebar = Schema.decodeUnknownSync(Schema.Struct(sidebarFields))
  const groups = [{ label: 'Team', items: [{ label: 'Directory', href: '/directory' }] }]

  test('decodes each breakpoint the responsive vocabulary names', () => {
    for (const token of ['sm', 'md', 'lg', 'xl', '2xl'] as const) {
      expect(decode({ below: token }).below).toBe(token)
    }
  })

  test('refuses "mobile", because "below the base" is the empty range', () => {
    expect(() => decode({ below: 'mobile' })).toThrow()
  })

  test('below is required, so a drawer can never mean "some breakpoint"', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode(true)).toThrow()
  })

  test('the button label is optional, and an empty one is refused', () => {
    expect(decode({ below: 'md' }).label).toBeUndefined()
    expect(decode({ below: 'md', label: '$t:nav.menu' }).label).toBe('$t:nav.menu')
    expect(() => decode({ below: 'md', label: '' })).toThrow()
  })

  test('the menu button draws its icon alone unless showLabel asks for its word too', () => {
    expect('showLabel' in decode({ below: 'md' })).toBe(false)
    expect(decode({ below: 'md', label: 'Menu', showLabel: true }).showLabel).toBe(true)
    expect(() => decode({ below: 'md', showLabel: 'yes' })).toThrow()
  })

  test('drawer is optional on a sidebar node, so every config written before it still decodes', () => {
    expect('drawer' in decodeSidebar({ groups })).toBe(false)
  })

  test('a declared drawer reaches the decoded node beside a rail', () => {
    const result = decodeSidebar({ rail: { below: 'xl' }, drawer: { below: 'md' }, groups })
    expect(result.drawer?.below).toBe('md')
    expect(result.rail?.below).toBe('xl')
  })
})

describe('SidebarNavItemSchema.href — optional, and only here', () => {
  const decodeItem = Schema.decodeUnknownSync(SidebarNavItemSchema)

  test('a top-level entry with children decodes without a destination', () => {
    // The toggle parent: one control that opens its own list and goes nowhere.
    const result = decodeItem({
      label: 'Records',
      icon: 'table',
      children: [{ label: 'Customers', href: '/tables/customers' }],
    })
    expect(result.href).toBeUndefined()
    expect(result.children?.[0]?.href).toBe('/tables/customers')
  })

  test('a top-level entry with a fetched list decodes without a destination too', () => {
    const result = decodeItem({
      label: 'Tables',
      source: {
        endpoint: '/api/admin/tables',
        labelKey: 'name',
        hrefTemplate: '/tables/{name}',
      },
    })
    expect(result.href).toBeUndefined()
  })

  test('a declared destination still decodes, so every sidebar written before this is unchanged', () => {
    expect(decodeItem({ label: 'Tables', href: '/tables', activeMatch: 'prefix' }).href).toBe(
      '/tables'
    )
  })

  test('an empty destination is still refused — omitted and blank are different claims', () => {
    expect(() => decodeItem({ label: 'Tables', href: '' })).toThrow()
  })

  test('a SUB-entry still requires its destination', () => {
    // A sub-entry's own list is always open and carries no toggle, so a
    // sub-entry without a destination would be a bare word above a list.
    const decodeSub = Schema.decodeUnknownSync(SidebarSubItemSchema)
    expect(() => decodeSub({ label: 'Customers' })).toThrow()
    expect(() =>
      decodeSub({ label: 'Customers', children: [{ label: 'Rows', href: '/rows' }] })
    ).toThrow()
  })

  test('a LEAF still requires its destination', () => {
    const decodeLeaf = Schema.decodeUnknownSync(SidebarLeafItemSchema)
    expect(() => decodeLeaf({ label: 'Rows' })).toThrow()
  })
})
