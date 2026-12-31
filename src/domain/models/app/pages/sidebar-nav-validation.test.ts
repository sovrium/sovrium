/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

/**
 * Family 5b is exercised THROUGH `collectPageBindingViolations` rather than
 * against `sidebarNavigationViolations` directly, so a rule that is written but
 * never registered in the caller's list fails here — the one defect a direct
 * unit test of the rule function cannot see.
 */
const shell = (groups: unknown) => ({
  name: 'shell',
  path: '/',
  components: [{ type: 'sidebar', groups }],
})

/** One sub-entry under one disclosure — the third level's cases in one line. */
const subEntry = (sub: Record<string, unknown>) =>
  shell([
    {
      label: 'System',
      items: [{ label: 'Design', href: '/design', children: [sub] }],
    },
  ])

describe('collectPageBindingViolations — sidebar landmarks, props and disclosures', () => {
  test('accepts a landmark holding two adjacent headed sections', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'Application',
            landmark: 'Data',
            headingLevel: 2,
            items: [{ label: 'Records', href: '/tables' }],
          },
          {
            label: 'System',
            landmark: 'Data',
            headingLevel: 2,
            items: [{ label: 'Users', href: '/users' }],
          },
        ])
      )
    ).toEqual([])
  })

  test('rejects headingLevel without a landmark, naming the group', () => {
    const [violation] = collectPageBindingViolations(
      shell([{ label: 'Application', headingLevel: 2, items: [{ label: 'A', href: '/a' }] }])
    )

    expect(violation).toContain('"Application"')
    expect(violation).toContain('headingLevel')
  })

  // The heading's text IS the label, so a label-less group carrying a
  // headingLevel would render an empty `<h2>` — a stop heading-navigation
  // offers and that announces nothing.
  test('rejects a collapsible group with no label, and accepts a labelled one', () => {
    const [violation] = collectPageBindingViolations(
      shell([{ collapsible: true, items: [{ label: 'A', href: '/a' }] }])
    )
    expect(violation).toContain('group #1')
    expect(violation).toContain('collapsible')
    expect(
      collectPageBindingViolations(
        shell([{ label: 'Activity', collapsible: true, items: [{ label: 'A', href: '/a' }] }])
      )
    ).toEqual([])
  })

  test('rejects headingLevel on a group with no label, locating it by index', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        { label: 'Application', items: [{ label: 'A', href: '/a' }] },
        { landmark: 'Data', headingLevel: 2, items: [{ label: 'B', href: '/b' }] },
      ])
    )

    expect(violation).toContain('group #2')
    expect(violation).toContain('no label')
    // Never `"unnamed"` — `nameOf`'s fallback would name every label-less group
    // in the sidebar identically.
    expect(violation).not.toContain('unnamed')
  })

  test('accepts a label-less group that declares no headingLevel', () => {
    expect(
      collectPageBindingViolations(
        shell([
          { items: [{ label: 'Welcome', href: '/' }] },
          { label: 'System', items: [{ label: 'Users', href: '/users' }] },
        ])
      )
    ).toEqual([])
  })

  // A label-less group emits no landmark, so it has no name to collide with.
  // Admitting it would put `nameOf`'s fallback in the set, where two of them
  // collide with each other under the literal `unnamed` and a landmark
  // legitimately called `unnamed` false-collides with both.
  test('accepts two label-less groups beside a landmark literally named unnamed', () => {
    expect(
      collectPageBindingViolations(
        shell([
          { items: [{ label: 'Welcome', href: '/' }] },
          { items: [{ label: 'Inbox', href: '/inbox' }] },
          { label: 'System', landmark: 'unnamed', items: [{ label: 'Users', href: '/users' }] },
        ])
      )
    ).toEqual([])
  })

  test('rejects groups of one landmark split by another, naming the reopening group', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        { label: 'Application', landmark: 'Data', items: [{ label: 'A', href: '/a' }] },
        { label: 'Developers', landmark: 'Developers', items: [{ label: 'B', href: '/b' }] },
        { label: 'System', landmark: 'Data', items: [{ label: 'C', href: '/c' }] },
      ])
    )

    expect(violation).toContain('"System"')
    expect(violation).toContain('"Data"')
  })

  test('rejects a landmark whose name a self-landmarked group already answers to', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        { label: 'Application', landmark: 'Data', items: [{ label: 'A', href: '/a' }] },
        { label: 'Data', items: [{ label: 'B', href: '/b' }] },
      ])
    )

    expect(violation).toContain('cannot share an accessible name')
  })

  test('accepts data-* entry props, and props on a fetched source and a sub-entry', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'Data',
            items: [
              {
                label: 'Records',
                href: '/tables',
                props: { 'data-testid': 'data-nav-tables' },
                childrenProps: { 'data-testid': 'tables-nav-children' },
                children: [
                  {
                    label: 'Clients',
                    href: '/tables/clients',
                    props: { 'data-testid': 'data-nav-tables-clients' },
                  },
                ],
              },
            ],
            source: {
              endpoint: '/api/admin/tables',
              labelKey: 'name',
              hrefTemplate: '/tables/{name}',
              itemProps: { 'data-testid': 'data-nav-tables-{name}' },
            },
          },
        ])
      )
    ).toEqual([])
  })

  test.each([
    ['href', 'props'],
    ['aria-current', 'props'],
    ['className', 'props'],
  ])('rejects a renderer-owned %s in an entry %s', (key, field) => {
    const [violation] = collectPageBindingViolations(
      shell([
        { label: 'Data', items: [{ label: 'Records', href: '/tables', [field]: { [key]: 'x' } }] },
      ])
    )

    expect(violation).toContain(`"${key}"`)
    expect(violation).toContain('"Records"')
  })

  test('rejects a renderer-owned key in a sub-entry props bag', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        {
          label: 'Data',
          items: [
            {
              label: 'Records',
              href: '/tables',
              children: [{ label: 'Clients', href: '/t/c', props: { 'aria-current': 'page' } }],
            },
          ],
        },
      ])
    )

    expect(violation).toContain('sub-entry "Clients"')
  })

  test('rejects a renderer-owned key in a fetched itemProps template', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        {
          label: 'Data',
          source: {
            endpoint: '/api/admin/tables',
            labelKey: 'name',
            hrefTemplate: '/tables/{name}',
            itemProps: { href: '/tables/{name}' },
          },
        },
      ])
    )

    expect(violation).toContain('itemProps')
    expect(violation).toContain('"href"')
  })

  test("rejects a renderer-owned key in a fetched childrenSource's itemProps", () => {
    const [violation] = collectPageBindingViolations(
      shell([
        {
          label: 'Clients',
          source: {
            endpoint: '/api/tables/companies/records',
            labelKey: 'name',
            hrefTemplate: '/clients/{name}',
            childrenSource: {
              endpoint: '/api/tables/projects/records',
              labelKey: 'name',
              hrefTemplate: '/projects/{name}',
              itemProps: { 'aria-current': 'page' },
            },
          },
        },
      ])
    )

    expect(violation).toContain('childrenSource.itemProps')
    expect(violation).toContain('"aria-current"')
  })

  test('rejects an entry declaring both children and source', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        {
          label: 'Data',
          items: [
            {
              label: 'Records',
              href: '/tables',
              children: [{ label: 'Clients', href: '/t/c' }],
              source: {
                endpoint: '/api/admin/tables',
                labelKey: 'name',
                hrefTemplate: '/t/{name}',
              },
            },
          ],
        },
      ])
    )

    expect(violation).toContain('both children and source')
  })

  test.each(['defaultExpanded', 'expandLabel', 'collapseLabel', 'childrenProps'])(
    'rejects %s on an entry with nothing to expand',
    (field) => {
      const value = field === 'childrenProps' ? { 'data-testid': 'x' } : 'Expand {label}'
      const [violation] = collectPageBindingViolations(
        shell([
          {
            label: 'Data',
            items: [
              {
                label: 'Agents',
                href: '/agents',
                [field]: field === 'defaultExpanded' ? true : value,
              },
            ],
          },
        ])
      )

      expect(violation).toContain('nothing to expand')
      expect(violation).toContain('"Agents"')
    }
  )

  test('rejects a toggle label that carries no {label} placeholder', () => {
    const [violation] = collectPageBindingViolations(
      shell([
        {
          label: 'Data',
          items: [
            {
              label: 'Records',
              href: '/tables',
              children: [{ label: 'Clients', href: '/t/c' }],
              collapseLabel: 'Collapse',
            },
          ],
        },
      ])
    )

    expect(violation).toContain('{label}')
    expect(violation).toContain('collapseLabel')
  })

  test('accepts a translated toggle label that keeps the placeholder', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'Data',
            items: [
              {
                label: 'Records',
                href: '/tables',
                children: [{ label: 'Clients', href: '/t/c' }],
                expandLabel: 'Ouvrir {label}',
                collapseLabel: 'Fermer {label}',
              },
            ],
          },
        ])
      )
    ).toEqual([])
  })

  /**
   * The THIRD level's own dead-config rule, one level below the entry rule
   * above it.
   *
   * `childrenProps` names the nested list a sub-entry renders. On a sub-entry
   * with no `children` it names an element the renderer never emits: the config
   * decodes, the sidebar renders, and the author is left believing they put a
   * `data-testid` on something. Same class as
   * `SIDEBAR_DISCLOSURE_ONLY_FIELDS`, refused for the same reason.
   */
  test('rejects a sub-entry naming a nested list it does not have', () => {
    const [violation] = collectPageBindingViolations(
      subEntry({
        label: 'UI kit',
        href: '/design/ui-kit',
        childrenProps: { 'data-testid': 'ui-kit-categories' },
      })
    )

    // The message names the ENTRY and the FIELD. Naming only the field leaves
    // an author with a sidebar of forty rows and no way to find which one.
    expect(violation).toContain('"UI kit"')
    expect(violation).toContain('childrenProps')
  })

  test('accepts childrenProps on a sub-entry that does have a nested list', () => {
    expect(
      collectPageBindingViolations(
        subEntry({
          label: 'UI kit',
          href: '/design/ui-kit',
          childrenProps: { 'data-testid': 'ui-kit-categories' },
          children: [{ label: 'Interactive', href: '/design/ui-kit?category=interactive' }],
        })
      )
    ).toEqual([])
  })

  test('refuses a renderer-owned attribute in a sub-entry’s childrenProps', () => {
    const [violation] = collectPageBindingViolations(
      subEntry({
        label: 'UI kit',
        href: '/design/ui-kit',
        childrenProps: { class: 'custom' },
        children: [{ label: 'Interactive', href: '/design/ui-kit?category=interactive' }],
      })
    )

    expect(violation).toContain('"UI kit"')
    expect(violation).toContain('childrenProps')
    expect(violation).toContain('class')
  })

  test('refuses a renderer-owned attribute in a LEAF entry’s props', () => {
    // The third level is reached by the walk at all — the clause a rule written
    // for two levels passes vacuously.
    const [violation] = collectPageBindingViolations(
      subEntry({
        label: 'UI kit',
        href: '/design/ui-kit',
        children: [
          {
            label: 'Interactive',
            href: '/design/ui-kit?category=interactive',
            props: { href: '/elsewhere' },
          },
        ],
      })
    )

    expect(violation).toContain('"Interactive"')
    expect(violation).toContain('href')
  })

  test('accepts a well-formed three-level sidebar with a gate at every level', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'System',
            items: [
              {
                label: 'Tokens',
                href: '/design/tokens',
                showWhen: { section: '/design' },
              },
              {
                label: 'Design',
                href: '/design',
                defaultExpanded: true,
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
                    ],
                  },
                  { label: 'Brand', href: '/design/brand' },
                ],
              },
            ],
          },
        ])
      )
    ).toEqual([])
  })
})

describe('collectPageBindingViolations — the toggle parent (an entry with no href)', () => {
  test('accepts a parent that holds authored children and goes nowhere', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'Application',
            items: [
              {
                label: 'Records',
                icon: 'table',
                children: [{ label: 'Customers', href: '/tables/customers' }],
              },
            ],
          },
        ])
      )
    ).toEqual([])
  })

  test('accepts a parent whose list is fetched, and lets it start open with a badge', () => {
    expect(
      collectPageBindingViolations(
        shell([
          {
            label: 'Application',
            items: [
              {
                label: 'Tables',
                badge: 'Beta',
                defaultExpanded: true,
                childrenProps: { 'data-testid': 'tables-list' },
                source: {
                  endpoint: '/api/admin/tables',
                  labelKey: 'name',
                  hrefTemplate: '/tables/{name}',
                },
              },
            ],
          },
        ])
      )
    ).toEqual([])
  })

  test('refuses an entry with neither a destination nor anything to open', () => {
    const violations = collectPageBindingViolations(
      shell([{ label: 'Application', items: [{ label: 'Records', icon: 'table' }] }])
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('"Records"')
    expect(violations[0]).toContain('neither href nor children')
  })

  test('refuses activeMatch on a toggle parent — it can never be the current page', () => {
    const violations = collectPageBindingViolations(
      shell([
        {
          label: 'Application',
          items: [
            {
              label: 'Records',
              activeMatch: 'prefix',
              children: [{ label: 'Customers', href: '/tables/customers' }],
            },
          ],
        },
      ])
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('activeMatch')
    expect(violations[0]).toContain('"Records"')
  })

  test('refuses the two toggle names on a toggle parent — the row IS the toggle, and its label names it', () => {
    const violations = collectPageBindingViolations(
      shell([
        {
          label: 'Application',
          items: [
            {
              label: 'Records',
              expandLabel: 'Expand {label}',
              collapseLabel: 'Collapse {label}',
              children: [{ label: 'Customers', href: '/tables/customers' }],
            },
          ],
        },
      ])
    )
    expect(violations).toHaveLength(2)
    expect(violations.join(' ')).toContain('expandLabel')
    expect(violations.join(' ')).toContain('collapseLabel')
  })

  test('reports a placeholder-less toggle name ONCE, under the reason that applies', () => {
    // With no href the field is dead config whatever it says, so the
    // {label}-placeholder rule must not fire a second time and send the author
    // to fix the wrong half.
    const violations = collectPageBindingViolations(
      shell([
        {
          label: 'Application',
          items: [
            {
              label: 'Records',
              expandLabel: 'Expand',
              children: [{ label: 'Customers', href: '/tables/customers' }],
            },
          ],
        },
      ])
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('no href')
  })

  test('a parent that DOES declare a destination keeps every rule it had', () => {
    const violations = collectPageBindingViolations(
      shell([
        {
          label: 'Application',
          items: [
            {
              label: 'Records',
              href: '/tables',
              activeMatch: 'prefix',
              expandLabel: 'Expand',
              children: [{ label: 'Customers', href: '/tables/customers' }],
            },
          ],
        },
      ])
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('no {label} placeholder')
  })
})

/** A directory page whose sidebar declares a drawer, and a rail when named. */
const drawerPage = (drawer: string, rail: string | undefined) => ({
  name: 'directory',
  path: '/directory',
  components: [
    {
      type: 'sidebar',
      ...(rail === undefined ? {} : { rail: { below: rail } }),
      drawer: { below: drawer },
      groups: [{ label: 'Team', items: [{ label: 'Directory', href: '/directory' }] }],
    },
  ],
})

describe('collectPageBindingViolations — a sidebar drawer beside a rail', () => {
  test('accepts a drawer narrower than the rail — phone drawer, laptop rail', () => {
    expect(collectPageBindingViolations(drawerPage('md', 'lg'))).toEqual([])
  })

  test('accepts a drawer with no rail at any breakpoint', () => {
    expect(collectPageBindingViolations(drawerPage('2xl', undefined))).toEqual([])
  })

  test('refuses a drawer at the rail breakpoint, naming the page and both keys', () => {
    const [violation] = collectPageBindingViolations(drawerPage('lg', 'lg'))

    expect(violation).toContain('page "directory"')
    expect(violation).toContain('drawer.below "lg"')
    expect(violation).toContain('rail.below "lg"')
  })

  test('refuses a drawer above the rail breakpoint', () => {
    const [violation] = collectPageBindingViolations(drawerPage('xl', 'md'))

    expect(violation).toContain('drawer.below "xl"')
    expect(violation).toContain('rail.below "md"')
  })
})
