/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Component Reference
 *
 * Source: src/domain/models/app/component/common.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (12 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

/** The invoices table every grid scenario reads. */
const FACTURES_TABLE = {
  id: 1,
  name: 'factures',
  fields: [
    { id: 1, name: 'numero', type: 'single-line-text', required: true },
    { id: 2, name: 'client', type: 'single-line-text', required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** The invoices toolbar: a heading and a button in a flex row. */
const INVOICE_TOOLBAR_TREE = {
  type: 'flex',
  props: { className: 'flex items-center justify-between gap-4' },
  children: [
    { type: 'text', element: 'h2', content: 'Factures' },
    { type: 'button', props: { variant: 'default' }, content: 'Nouvelle facture' },
  ],
} as const

/**
 * The invoices page of Atelier Marceau: an intro line, then the toolbar — and
 * any further component — inside one container, so the toolbar sits second.
 */
const atelierInvoices = (
  toolbar: Readonly<Record<string, unknown>>,
  ...after: readonly Readonly<Record<string, unknown>>[]
) => ({
  name: 'atelier-marceau',
  components: [
    { name: 'invoice-toolbar', render: 'transparent', ...INVOICE_TOOLBAR_TREE },
    { name: 'invoice-toolbar-named', ...INVOICE_TOOLBAR_TREE },
  ],
  pages: [
    {
      name: 'factures',
      path: '/factures',
      components: [
        {
          type: 'container',
          children: [
            { type: 'text', element: 'p', content: '42 factures ce trimestre' },
            toolbar,
            ...after,
          ],
        },
      ],
    },
  ],
})

/** A KPI card, named: its placements are numbered by their order. */
const STAT_CARD = {
  name: 'stat-card',
  type: 'card',
  children: [
    { type: 'text', element: 'p', content: '$label' },
    { type: 'text', element: 'p', content: '$value' },
  ],
} as const

/** The payment terms notice, as a tree. */
const PAYMENT_NOTICE_TREE = {
  type: 'container',
  props: { className: 'rounded-md border px-4 py-2 text-sm' },
  children: [{ type: 'text', element: 'p', content: 'Paiement à 30 jours fin de mois' }],
} as const

/** The same notice, as a transparent template. */
const PAYMENT_NOTICE = { name: 'payment-notice', render: 'transparent', ...PAYMENT_NOTICE_TREE }

/**
 * The console grid: a table whose one fixed decision is its row menu, and
 * whose label, data source, columns and empty message each placement passes.
 */
const CONSOLE_GRID = {
  name: 'console-grid',
  type: 'table',
  render: 'transparent',
  rowActions: { display: 'menu' },
  inputs: {
    label: { kind: 'text', required: true },
    dataSource: { kind: 'json', required: true },
    columns: { kind: 'json', required: true },
    emptyMessage: { kind: 'text' },
  },
  props: { 'aria-label': '$label' },
  dataSource: '$dataSource',
  columns: '$columns',
  emptyMessage: '$emptyMessage',
}

/** The invoices page placing the console grid with `vars`. */
const invoiceGridApp = (vars: Readonly<Record<string, unknown>>) => ({
  name: 'atelier-marceau',
  tables: [FACTURES_TABLE],
  components: [CONSOLE_GRID],
  pages: [
    {
      name: 'factures',
      path: '/factures',
      components: [{ component: 'console-grid', key: 'invoices-grid', vars }],
    },
  ],
})

/** A header region whose nodes a placement passes whole, as a json input. */
const GRID_HEADER = {
  name: 'grid-header',
  type: 'container',
  inputs: { header: { kind: 'json', required: true } },
  children: [{ type: 'container', props: { 'data-testid': 'grid-header' }, children: '$header' }],
} as const

/** A statement page placing `notice` twice at its top level, between two named KPI cards. */
const statementApp = (notice: Readonly<Record<string, unknown>>) => ({
  name: 'atelier-marceau',
  components: [STAT_CARD, PAYMENT_NOTICE],
  pages: [
    {
      name: 'releve',
      path: '/releve',
      components: [
        { component: 'stat-card', vars: { label: 'Encours', value: '12 480 €' } },
        notice,
        { component: 'stat-card', vars: { label: 'Payé', value: '8 200 €' } },
        notice,
      ],
    },
  ],
})

/** The invoices page placing a `grid-summary` template with its columns. */
/** A greeting template whose one input is named `name`, written as the root it would shadow. */
const shadowingApp = (name: string) =>
  summaryApp({
    name: 'grid-summary',
    type: 'text',
    element: 'p',
    inputs: { [name]: { kind: 'text' } },
    content: `Connecté en tant que $${name}.email`,
  })

const summaryApp = (template: Readonly<Record<string, unknown>>) => ({
  name: 'atelier-marceau',
  components: [template],
  pages: [
    {
      name: 'factures',
      path: '/factures',
      components: [
        {
          component: 'grid-summary',
          vars: { columns: [{ field: 'numero', label: 'Numéro' }] },
        },
      ],
    },
  ],
})

test.describe('US-PAGES-PAGE-COMPONENTS-004: Component References', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // One test per spec in schema - defines EXHAUSTIVE acceptance criteria
  // ============================================================================

  test(
    'APP-COMPONENTS-REFERENCE-001: should validate minimal component reference structure at build time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the MINIMAL reference shape — the `component` shorthand with no
      // `vars` key at all (REFERENCE-002 covers the `component` + `vars` form)
      await startServerWithSchema({
        name: 'test-app',
        components: [
          { name: 'my-component', type: 'container', content: 'Static template content' },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            components: [{ component: 'my-component' }],
          },
        ],
      })

      // WHEN: only the component name is provided
      await page.goto('/')

      // THEN: the bare shorthand is accepted at build time and the template
      // is instantiated with its own content
      await expect(page.locator('[data-testid="component-my-component"]')).toHaveText(
        'Static template content'
      )
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-002: should look up and instantiate matching component template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component reference component property
      await startServerWithSchema({
        name: 'test-app',
        components: [
          { name: 'icon-badge', type: 'badge', content: '$text' },
          { name: 'cta-button', type: 'button', content: '$label' },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              { component: 'icon-badge', vars: { text: 'New' } },
              { component: 'cta-button', vars: { label: 'Click' } },
            ],
          },
        ],
      })

      // WHEN: component is component name in kebab-case
      await page.goto('/')

      // THEN: it should look up and instantiate matching component template
      await expect(page.locator('[data-testid="component-icon-badge"]')).toHaveText('New')
      await expect(page.locator('[data-testid="component-cta-button"]')).toHaveText('Click')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-003: should validate kebab-case naming at build time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component reference component pattern
      const validBlocks = [
        { name: 'icon-badge', type: 'container' as const },
        { name: 'cta', type: 'container' as const },
        { name: 'section-header-2', type: 'container' as const },
        { name: 'my-component', type: 'container' as const },
      ]
      await startServerWithSchema({
        name: 'test-app',
        components: validBlocks,
        pages: [
          {
            name: 'Home',
            path: '/',
            components: validBlocks.map((b) => ({ component: b.name, vars: {} })),
          },
        ],
      })

      // WHEN: component matches ^[a-z][a-z0-9-]*$ pattern
      await page.goto('/')

      // THEN: every kebab-case name is accepted and renders
      for (const block of validBlocks) {
        await expect(page.locator(`[data-testid="component-${block.name}"]`)).toBeVisible()
      }

      // WHEN: a reference name violates the kebab-case pattern
      // (the pattern is a runtime refinement, so these stay valid TypeScript —
      // only the Effect Schema decode rejects them)

      // THEN: the schema rejects it at build time (PascalCase)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'icon-badge', type: 'container' }],
          pages: [{ name: 'Home', path: '/', components: [{ component: 'IconBadge', vars: {} }] }],
        })
      ).rejects.toThrow()

      // THEN: the schema rejects it at build time (snake_case)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          components: [{ name: 'icon-badge', type: 'container' }],
          pages: [
            { name: 'Home', path: '/', components: [{ component: 'section_header', vars: {} }] },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-004: should render a reference whose name matches a template declared in the components array',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an `icon-badge` template, placed on the home page by that name
      await startServerWithSchema({
        name: 'test-app',
        components: [{ name: 'icon-badge', type: 'badge' }],
        pages: [{ name: 'Home', path: '/', components: [{ component: 'icon-badge', vars: {} }] }],
      })

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: the template the name matches is drawn (a name matching none is
      // APP-COMPONENTS-REFERENCE-014)
      await expect(page.locator('[data-testid="component-icon-badge"]')).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-005: should provide all data needed for template substitution',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component reference vars object
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'user-card',
            type: 'container',
            children: [
              { type: 'text', element: 'h3', content: '$name' },
              { type: 'text', props: { 'data-testid': 'role' }, content: '$role' },
              { type: 'text', props: { 'data-testid': 'email' }, content: '$email' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'user-card',
                vars: { name: 'John Doe', role: 'Developer', email: 'john@example.com' },
              },
            ],
          },
        ],
      })

      // WHEN: vars contains variable name-value pairs
      await page.goto('/')

      // THEN: it should provide all data needed for template substitution
      const card = page.locator('[data-testid="component-user-card"]')
      await expect(card.locator('h3')).toHaveText('John Doe')
      await expect(page.locator('[data-testid="role"]')).toHaveText('Developer')
      await expect(page.locator('[data-testid="email"]')).toHaveText('john@example.com')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-006: should substitute camelCase vars names into content and className',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: vars property names in camelCase
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'test-component',
            type: 'container',
            props: { className: '$color' },
            content: '$titleText',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'test-component',
                vars: { color: 'blue', titleText: 'Hello', isActive: true },
              },
            ],
          },
        ],
      })

      // WHEN: vars property names match ^[a-zA-Z][a-zA-Z0-9]*$ pattern
      await page.goto('/')

      // THEN: each JS-style name resolves — the multi-word camelCase key
      // `titleText` substitutes into content, and the single-word `color`
      // key substitutes into className
      const component = page.locator('[data-testid="component-test-component"]')
      await expect(component).toHaveText('Hello')
      await expect(component).toHaveClass(/blue/)
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-007: should substitute primitive data types into template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: vars property values
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'settings-toggle',
            type: 'container',
            props: { className: 'setting-$priority' },
            children: [
              { type: 'text', props: { 'data-testid': 'label' }, content: '$label' },
              { type: 'input', props: { type: 'checkbox' } },
              { type: 'text', props: { 'data-testid': 'max' }, content: 'Max: $maxValue' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'settings-toggle',
                vars: { priority: 'high', label: 'Enable feature', maxValue: 100 },
              },
            ],
          },
        ],
      })

      // WHEN: values are string, number, or boolean
      await page.goto('/')

      // THEN: it should substitute primitive data types into template
      const toggle = page.locator('[data-testid="component-settings-toggle"]')
      await expect(toggle).toHaveClass(/setting-high/)
      await expect(page.locator('[data-testid="label"]')).toHaveText('Enable feature')
      await expect(page.locator('[data-testid="max"]')).toHaveText('Max: 100')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-008: should render badge with orange color, users icon, and French text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: icon-badge reference example
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'icon-badge',
            type: 'badge',
            props: { className: 'bg-$color-500' },
            children: [
              { type: 'icon', props: { name: '$icon' } },
              { type: 'text', props: { 'data-testid': 'badge-text' }, content: '$text' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'icon-badge',
                vars: { color: 'orange', icon: 'users', text: '6 à 15 personnes' },
              },
            ],
          },
        ],
      })

      // WHEN: component is 'icon-badge' with orange color, users icon, and French text
      await page.goto('/')

      // THEN: it should render badge with orange color, users icon, and French text
      const badge = page.locator('[data-testid="component-icon-badge"]')
      await expect(badge).toHaveClass(/bg-orange/)
      await expect(page.locator('[data-testid="badge-text"]')).toHaveText('6 à 15 personnes')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-009: should render section header with purple title and French content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: section-header reference example
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'section-header',
            type: 'container',
            props: { className: 'text-center mb-12' },
            children: [
              {
                type: 'text',
                element: 'h2',
                props: { className: 'text-$titleColor-500 text-4xl mb-4' },
                content: '$title',
              },
              { type: 'text', element: 'p', content: '$subtitle' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'section-header',
                vars: {
                  titleColor: 'purple',
                  title: 'notre mission',
                  subtitle: 'Rendre la culture du consentement accessible à tous',
                },
              },
            ],
          },
        ],
      })

      // WHEN: component is 'section-header' with purple title and French content
      await page.goto('/')

      // THEN: it should render section header with purple title and French content
      const header = page.locator('[data-testid="component-section-header"]')
      await expect(header).toHaveClass(/text-center/)
      await expect(header.locator('h2')).toHaveClass(/text-purple/)
      await expect(header.locator('h2')).toHaveText('notre mission')
      await expect(header.locator('p')).toHaveText(
        'Rendre la culture du consentement accessible à tous'
      )
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-010: should transform abstract template into concrete rendered component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: variable substitution mechanism
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'alert',
            type: 'container',
            props: { className: 'alert alert-$variant' },
            content: '$message',
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              { component: 'alert', vars: { variant: 'success', message: 'Saved successfully!' } },
            ],
          },
        ],
      })

      // WHEN: vars values replace $variable placeholders in component template
      await page.goto('/')

      // THEN: it should transform abstract template into concrete rendered component
      const alert = page.locator('[data-testid="component-alert"]')
      await expect(alert).toHaveClass(/alert-success/)
      await expect(alert).toHaveText('Saved successfully!')
      const html = await alert.innerHTML()
      // THEN: assertion
      expect(html).not.toContain('$')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-011: should enable same template to generate different instances',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component reference for template instantiation
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'team-member',
            type: 'container',
            children: [
              { type: 'image', props: { src: '$photo', alt: '$name' } },
              { type: 'text', element: 'h4', content: '$name' },
              { type: 'text', content: '$position' },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'team-member',
                vars: { photo: '/alice.jpg', name: 'Alice', position: 'CEO' },
              },
              {
                component: 'team-member',
                vars: { photo: '/bob.jpg', name: 'Bob', position: 'CTO' },
              },
              {
                component: 'team-member',
                vars: { photo: '/carol.jpg', name: 'Carol', position: 'Designer' },
              },
            ],
          },
        ],
      })

      // WHEN: reference creates instance of component with specific data
      await page.goto('/')

      // THEN: it should enable same template to generate different instances
      await expect(page.locator('[data-testid="component-team-member-0"] h4')).toHaveText('Alice')
      await expect(page.locator('[data-testid="component-team-member-0"] img')).toHaveAttribute(
        'src',
        '/alice.jpg'
      )
      // THEN: assertion
      await expect(page.locator('[data-testid="component-team-member-1"] h4')).toHaveText('Bob')
      await expect(page.locator('[data-testid="component-team-member-2"] h4')).toHaveText('Carol')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-012: should maintain structural consistency while varying data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: component reference for single source of truth
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'feature-item',
            type: 'container',
            props: { className: 'feature flex gap-4' },
            children: [
              { type: 'icon', props: { name: '$icon', className: 'text-blue-500' } },
              {
                type: 'container',
                children: [
                  { type: 'text', element: 'h5', content: '$title' },
                  { type: 'text', content: '$description' },
                ],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            components: [
              {
                component: 'feature-item',
                vars: { icon: 'check', title: 'Feature 1', description: 'Description 1' },
              },
              {
                component: 'feature-item',
                vars: { icon: 'star', title: 'Feature 2', description: 'Description 2' },
              },
              {
                component: 'feature-item',
                vars: { icon: 'heart', title: 'Feature 3', description: 'Description 3' },
              },
            ],
          },
        ],
      })

      // WHEN: multiple references point to same component template
      await page.goto('/')

      // THEN: it should maintain structural consistency while varying data
      for (let i = 0; i < 3; i++) {
        const feature = page.locator(`[data-testid="component-feature-item-${i}"]`)
        await expect(feature).toHaveClass(/feature/)
        await expect(feature).toHaveClass(/flex/)
        await expect(feature).toHaveClass(/gap-4/)
        await expect(feature.locator('h5')).toBeVisible()
      }
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-013: should place a placeholder-free template with $ref and no vars',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `trust-strip` template with no `$variable` placeholders,
      // placed on the pricing page with `$ref` alone — no `vars` key at all
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'trust-strip',
            type: 'container',
            children: [{ type: 'text', content: 'No card required. Cancel anytime.' }],
          },
        ],
        pages: [
          {
            name: 'pricing',
            path: '/pricing',
            components: [{ $ref: 'trust-strip' }],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/pricing')

      // THEN: the config is accepted and the template renders as written
      await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
        'No card required. Cancel anytime.'
      )
    }
  )

  // A `component:` placement naming no template is refused at boot, as a bare
  // `$ref` is (`CLI-MULTIFILE-028`). The `component:` form is read only as a list member — here a
  // page's `components` — so a lone object such as a specimen's `subject` is never taken for a
  // placement.
  test(
    'APP-COMPONENTS-REFERENCE-014: should refuse at boot a component placement naming no declared template, in every component form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a pricing page whose templates are `plan-card` and `trust-strip`
      const pricingApp = (
        placement: Readonly<Record<string, unknown>>
      ): Parameters<typeof startServerWithSchema>[0] => ({
        name: 'test-app',
        components: [
          {
            name: 'plan-card',
            type: 'container',
            children: [{ type: 'text', element: 'h3', content: '$plan' }],
          },
          {
            name: 'trust-strip',
            type: 'container',
            children: [{ type: 'text', content: 'No card required. Cancel anytime.' }],
          },
        ],
        pages: [
          {
            name: 'pricing',
            path: '/pricing',
            components: [{ component: 'trust-strip' }, placement as { readonly component: string }],
          },
        ],
      })

      // WHEN: the page places `plan-crad` — a typo — by `component:` alone,
      // with `vars`, and with `variables`
      // THEN: each is refused at boot, naming the unknown template and where
      // templates are declared
      for (const placement of [
        { component: 'plan-crad' },
        { component: 'plan-crad', vars: { plan: 'Team' } },
        { component: 'plan-crad', variables: { plan: 'Team' } },
      ]) {
        await expect(
          startServerWithSchema(pricingApp(placement)),
          JSON.stringify(placement)
        ).rejects.toThrow(/plan-crad[\s\S]*app\.components/)
      }

      // AND: the same page spelling the name right boots and draws it
      // (positive control: the refusal is about the name, nothing else)
      await startServerWithSchema(pricingApp({ component: 'plan-card', vars: { plan: 'Team' } }))
      await page.goto('/pricing')
      await expect(page.locator('[data-testid="component-plan-card"]')).toHaveText('Team')
      await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
        'No card required. Cancel anytime.'
      )
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-015: should keep the native landmark role of a referenced container drawn as a landmark element, and group only a plain one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a project page assembled from named templates — a navigation, a
      // record header, a facts aside, an activity article, an unnamed section,
      // a footer — every one a container with children drawn as a landmark
      // element, plus a plain `div` grouping two facts (the control)
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'project-nav',
            type: 'container',
            element: 'nav',
            props: { 'aria-label': 'Project sections' },
            children: [{ type: 'link', props: { href: '/projects' }, content: 'All projects' }],
          },
          {
            name: 'record-header',
            type: 'container',
            element: 'header',
            children: [{ type: 'text', element: 'h1', content: 'Spring rebrand' }],
          },
          {
            name: 'project-facts',
            type: 'container',
            element: 'aside',
            props: { 'aria-label': 'Project facts' },
            children: [{ type: 'text', element: 'p', content: 'Client: Maison Lefort' }],
          },
          {
            name: 'latest-activity',
            type: 'container',
            element: 'article',
            children: [{ type: 'text', element: 'p', content: 'Logo approved by the client' }],
          },
          {
            name: 'project-brief',
            type: 'container',
            element: 'section',
            children: [{ type: 'text', element: 'p', content: 'A new identity for spring' }],
          },
          {
            name: 'project-footer',
            type: 'container',
            element: 'footer',
            children: [{ type: 'text', element: 'p', content: 'Last edited today' }],
          },
          {
            name: 'budget-facts',
            type: 'container',
            props: { 'aria-label': 'Budget' },
            children: [
              { type: 'text', element: 'span', content: '12 400 €' },
              { type: 'text', element: 'span', content: 'due 30 November' },
            ],
          },
        ],
        pages: [
          {
            name: 'project',
            path: '/projects/spring-rebrand',
            components: [
              { component: 'project-nav' },
              { component: 'record-header' },
              { component: 'project-facts' },
              { component: 'latest-activity' },
              { component: 'project-brief' },
              { component: 'project-footer' },
              { component: 'budget-facts' },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/projects/spring-rebrand')

      // THEN: the navigation, the aside and the article are exposed by their own
      // landmark roles — an explicit role="group" on them would replace each
      // one, and a screen reader's landmark list would lose the page's map
      await expect(page.getByRole('navigation', { name: 'Project sections' })).toBeVisible()
      await expect(page.getByRole('complementary', { name: 'Project facts' })).toBeVisible()
      await expect(page.getByRole('article')).toContainText('Logo approved by the client')

      // AND: no referenced landmark element carries role="group" — the header,
      // the unnamed section and the footer included, whose native role depends on
      // where they sit and must be left to the element
      for (const name of [
        'project-nav',
        'record-header',
        'project-facts',
        'latest-activity',
        'project-brief',
        'project-footer',
      ]) {
        await expect(page.locator(`[data-component="${name}"]`), name).not.toHaveAttribute(
          'role',
          'group'
        )
      }

      // AND: the plain `div` container still groups its children under its name
      // (the control: the rule concerns landmark elements, not every container)
      const budget = page.locator('[data-component="budget-facts"]')
      await expect(budget).toHaveAttribute('role', 'group')
      await expect(page.getByRole('group', { name: 'Budget' })).toContainText('12 400 €')
    }
  )

  // ============================================================================
  // TRANSPARENT TEMPLATES (`render: transparent`, -016 … -018)
  // A transparent template draws exactly what its tree draws inline, so the
  // furniture of an app (a toolbar, a shell, a grid) can be declared once
  // without one attribute of difference on the page.
  // ============================================================================

  test(
    'APP-COMPONENTS-REFERENCE-016: should draw a transparent template exactly as its tree written inline at the same position',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoices page of Atelier Marceau, whose toolbar — a heading
      // and a button in a flex row — sits second inside the page's container,
      // once placed from a transparent template and once written inline
      await startServerWithSchema(atelierInvoices({ component: 'invoice-toolbar' }))
      await page.goto('/factures')
      const placed = await page.locator('main').innerHTML()
      expect(placed).toContain('Nouvelle facture')

      await startServerWithSchema(atelierInvoices(INVOICE_TOOLBAR_TREE), { freshDatabase: true })

      // WHEN: the same page is opened with the toolbar written inline
      await page.goto('/factures')
      const inline = await page.locator('main').innerHTML()

      // THEN: the two pages draw the same markup, character for character
      expect(placed).toBe(inline)
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-017: should give a transparent root no template name and no template type, and the test id its position gives it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoices page placing the transparent toolbar second in its
      // container, and a NAMED twin of the same tree placed after it
      await startServerWithSchema(
        atelierInvoices({ component: 'invoice-toolbar' }, { component: 'invoice-toolbar-named' })
      )

      // WHEN: the page is opened
      await page.goto('/factures')

      // THEN: the transparent root carries no template name and no template
      // type, and keeps the test id its position gives it — the first flex row
      // of the page is the transparent toolbar, the second its named twin
      const transparent = page.locator('main [data-component-type="flex"]').first()
      await expect(transparent).toContainText('Nouvelle facture')
      await expect(transparent).toHaveAttribute('data-testid', 'child-1')
      await expect(transparent).not.toHaveAttribute('data-component', /.*/)
      await expect(transparent).not.toHaveAttribute('data-type', /.*/)
      await expect(page.locator('[data-component="invoice-toolbar"]')).toHaveCount(0)
      await expect(page.getByTestId('component-invoice-toolbar')).toHaveCount(0)

      // AND: the named twin still carries its name, its type and its template
      // test id (the control: the checks above can fail)
      const named = page.locator('[data-component="invoice-toolbar-named"]')
      await expect(named).toHaveAttribute('data-type', 'flex')
      await expect(named).toHaveAttribute('data-testid', 'component-invoice-toolbar-named')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-018: should draw a transparent template placed twice at the top of a page as its two inline copies, while a named one keeps its numbered test ids',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a statement page placing a transparent notice twice at its top
      // level between two placements of the named `stat-card`
      await startServerWithSchema(statementApp({ component: 'payment-notice' }))
      await page.goto('/releve')
      const placed = await page.locator('main').innerHTML()

      // THEN: the named template is numbered by its placements
      await expect(page.getByTestId('component-stat-card-0')).toContainText('Encours')
      await expect(page.getByTestId('component-stat-card-1')).toContainText('Payé')

      // AND: no notice is numbered or named by its template
      await expect(page.locator('[data-component="payment-notice"]')).toHaveCount(0)
      await expect(page.getByText('Paiement à 30 jours fin de mois')).toHaveCount(2)

      // WHEN: the notice is written inline at both positions instead
      await startServerWithSchema(statementApp(PAYMENT_NOTICE_TREE), { freshDatabase: true })
      await page.goto('/releve')

      // THEN: the page draws the same markup as with the two placements
      expect(placed).toBe(await page.locator('main').innerHTML())
    }
  )

  // ============================================================================
  // STRUCTURED INPUTS (`inputs`, -019 … -024)
  // A template that declares inputs may name one as the whole value of any
  // field; a placement passes any JSON value for it in `vars`.
  // ============================================================================

  test(
    'APP-COMPONENTS-REFERENCE-019: should fill a table’s columns and data source from json inputs and draw its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the `console-grid` template, a table whose label, data source
      // and columns each placement passes, placed on the invoices page
      await startServerWithSchema(
        invoiceGridApp({
          label: 'Factures',
          dataSource: { table: 'factures' },
          columns: [
            { field: 'numero', label: 'Numéro' },
            { field: 'client', label: 'Client' },
          ],
        })
      )
      await executeQuery([
        "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
        "INSERT INTO factures (id, numero, client) VALUES (2, 'F-2026-0042', 'Atelier Marceau')",
      ])

      // WHEN: the page is opened
      await page.goto('/factures')

      // THEN: the grid is named by its label and has the two columns passed
      const grid = page.getByRole('grid', { name: 'Factures' })
      await expect(grid.getByRole('columnheader', { name: 'Numéro' })).toBeVisible()
      await expect(grid.getByRole('columnheader', { name: 'Client' })).toBeVisible()

      // AND: it reads the table the data source names, row by row
      await expect(grid.getByRole('row', { name: /F-2026-0041/ })).toContainText(
        'Boulangerie Lemaire'
      )
      await expect(grid.getByRole('row', { name: /F-2026-0042/ })).toContainText('Atelier Marceau')

      // AND: no token is left on the page
      await expect(page.locator('body')).not.toContainText('$columns')
      await expect(page.locator('body')).not.toContainText('$dataSource')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-020: should drop the field of an optional input left out, and refuse at boot a required input left out, naming the page, the placement and the input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the grid placed on an empty invoices table, its optional empty
      // message passed once and left out once
      await startServerWithSchema(
        invoiceGridApp({
          label: 'Factures',
          dataSource: { table: 'factures' },
          columns: [{ field: 'numero', label: 'Numéro' }],
          emptyMessage: 'Aucune facture ce trimestre',
        })
      )
      await page.goto('/factures')
      await expect(page.getByRole('grid', { name: 'Factures' })).toContainText(
        'Aucune facture ce trimestre'
      )

      // WHEN: the same grid is placed without its empty message
      await startServerWithSchema(
        invoiceGridApp({
          label: 'Factures',
          dataSource: { table: 'factures' },
          columns: [{ field: 'numero', label: 'Numéro' }],
        }),
        { freshDatabase: true }
      )
      await page.goto('/factures')

      // THEN: the grid draws its own empty state, never the token it named
      const grid = page.getByRole('grid', { name: 'Factures' })
      await expect(grid).toBeVisible()
      await expect(page.locator('body')).not.toContainText('$emptyMessage')
      await expect(grid).not.toContainText('Aucune facture ce trimestre')

      // WHEN: the grid is placed without its required data source
      // THEN: the app is refused at boot, naming the page, the placement and the input
      await expect(
        startServerWithSchema(
          invoiceGridApp({ label: 'Factures', columns: [{ field: 'numero', label: 'Numéro' }] })
        )
      ).rejects.toThrow(/factures[\s\S]*console-grid[\s\S]*required input[\s\S]*dataSource/)
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-021: should refuse at boot a value of the wrong shape for the field it fills, naming the page, the placement and the input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the grid placed with its columns written as one string instead of a list
      const wrongShape = invoiceGridApp({
        label: 'Factures',
        dataSource: { table: 'factures' },
        columns: 'Numéro, Client',
      })

      // WHEN: the app is started
      // THEN: it is refused, naming where the value went wrong
      await expect(startServerWithSchema(wrongShape)).rejects.toThrow(
        /factures[\s\S]*console-grid[\s\S]*columns/
      )

      // AND: the same placement with a list boots and draws the grid
      // (the control: the refusal is about the shape, nothing else)
      await startServerWithSchema(
        invoiceGridApp({
          label: 'Factures',
          dataSource: { table: 'factures' },
          columns: [{ field: 'numero', label: 'Numéro' }],
        })
      )
      await page.goto('/factures')
      await expect(
        page.getByRole('grid', { name: 'Factures' }).getByRole('columnheader', { name: 'Numéro' })
      ).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-022: should resolve a translation key and a query token inside an input value as written inline, the query still limited to its declared values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `grid-header` template whose header nodes a placement passes
      // whole, one reading a translation key and one the page's `period` query
      await startServerWithSchema({
        name: 'atelier-marceau',
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          translations: { fr: { 'invoices.title': 'Factures du trimestre' } },
        },
        components: [GRID_HEADER],
        pages: [
          {
            name: 'factures',
            path: '/factures',
            query: { period: { default: '7d', enum: ['7d', '30d'] } },
            components: [
              {
                component: 'grid-header',
                vars: {
                  header: [
                    {
                      type: 'text',
                      element: 'h1',
                      props: { id: 'grid-title' },
                      content: '$t:invoices.title',
                    },
                    {
                      type: 'text',
                      element: 'p',
                      props: { id: 'period-caption' },
                      content: 'Période : $query.period',
                    },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened for the last 30 days
      await page.goto('/factures?period=30d')

      // THEN: the translation key and the query token are resolved
      await expect(page.locator('#grid-title')).toHaveText('Factures du trimestre')
      await expect(page.locator('#period-caption')).toHaveText('Période : 30d')

      // WHEN: the page is opened with a value the page does not declare
      await page.goto('/factures?period=%3Cscript%3Ealert(1)%3C%2Fscript%3E')

      // THEN: the caption falls back to the declared default, and the text sent is nowhere
      await expect(page.locator('#period-caption')).toHaveText('Période : 7d')
      await expect(page.locator('body')).not.toContainText('alert(1)')
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-023: should draw an input value containing a $name as written, never substituting it a second time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `grid-header` template declaring a `price` input of its own,
      // placed with a header node whose text happens to contain `$price`
      await startServerWithSchema({
        name: 'atelier-marceau',
        components: [
          {
            ...GRID_HEADER,
            inputs: { ...GRID_HEADER.inputs, price: { kind: 'text' } },
            children: [
              ...GRID_HEADER.children,
              { type: 'text', element: 'p', props: { id: 'price' }, content: '$price' },
            ],
          },
        ],
        pages: [
          {
            name: 'tarifs',
            path: '/tarifs',
            components: [
              {
                component: 'grid-header',
                vars: {
                  price: '49 €',
                  header: [
                    {
                      type: 'text',
                      element: 'p',
                      props: { id: 'pricing-note' },
                      content: 'Écrivez $price dans un modèle pour afficher le tarif',
                    },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/tarifs')

      // THEN: the template's own `$price` takes its value
      // (the control: substitution does run on the template)
      await expect(page.locator('#price')).toHaveText('49 €')

      // AND: the `$price` inside the passed value is drawn as written
      await expect(page.locator('#pricing-note')).toHaveText(
        'Écrivez $price dans un modèle pour afficher le tarif'
      )
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-024: should refuse at boot a json input written inside a longer string, and an input named after a binding source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a summary template writing its json `columns` input inside a sentence
      const embedded = {
        name: 'grid-summary',
        type: 'text',
        element: 'p',
        inputs: { columns: { kind: 'json' } },
        content: 'Colonnes : $columns',
      }

      // WHEN: the app is started
      // THEN: it is refused, saying a json input fills a whole field
      await expect(startServerWithSchema(summaryApp(embedded))).rejects.toThrow(
        /grid-summary[\s\S]*columns[\s\S]*json[\s\S]*whole value/
      )

      // AND: an input named `record` is refused, since it would hide the page's record
      await expect(
        startServerWithSchema(
          summaryApp({
            name: 'grid-summary',
            type: 'text',
            element: 'p',
            inputs: { record: { kind: 'text' } },
            content: '$record',
          })
        )
      ).rejects.toThrow(/cannot be named "record"/)

      // AND: a text input written inside the same sentence boots and is drawn
      // (the control: a scalar may be embedded, only json may not)
      await startServerWithSchema({
        name: 'atelier-marceau',
        components: [
          { ...embedded, inputs: { count: { kind: 'text' } }, content: 'Colonnes : $count' },
        ],
        pages: [
          {
            name: 'factures',
            path: '/factures',
            components: [{ component: 'grid-summary', vars: { count: '2' } }],
          },
        ],
      })
      await page.goto('/factures')
      await expect(page.getByText('Colonnes : 2')).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-025: should draw a transparent placement whose json input keys are written in any order exactly as its tree written inline',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoices grid placed from the transparent `console-grid`
      // template, each column of its json `columns` input written label first
      await startServerWithSchema(
        invoiceGridApp({
          label: 'Factures',
          dataSource: { table: 'factures' },
          columns: [
            { label: 'Numéro', field: 'numero' },
            { label: 'Client', field: 'client' },
          ],
        })
      )
      await page.goto('/factures')
      // (read once the grid has settled, its rows read)
      await expect(page.locator('[data-island="table"]')).toHaveAttribute(
        'data-island-ready',
        'true'
      )
      await expect(page.getByRole('grid', { name: 'Factures' })).not.toHaveAttribute(
        'aria-busy',
        'true'
      )
      const placed = await page.locator('main').innerHTML()

      // WHEN: the same grid is written inline, each column field first
      await startServerWithSchema(
        {
          name: 'atelier-marceau',
          tables: [FACTURES_TABLE],
          pages: [
            {
              name: 'factures',
              path: '/factures',
              components: [
                {
                  type: 'table',
                  key: 'invoices-grid',
                  rowActions: { display: 'menu' },
                  props: { 'aria-label': 'Factures' },
                  dataSource: { table: 'factures' },
                  columns: [
                    { field: 'numero', label: 'Numéro' },
                    { field: 'client', label: 'Client' },
                  ],
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await page.goto('/factures')
      await expect(page.locator('[data-island="table"]')).toHaveAttribute(
        'data-island-ready',
        'true'
      )
      await expect(page.getByRole('grid', { name: 'Factures' })).not.toHaveAttribute(
        'aria-busy',
        'true'
      )

      // THEN: the two pages draw the same markup, character for character —
      // the grid's serialised props included, whatever order the keys were written in
      expect(placed).toBe(await page.locator('main').innerHTML())
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-026: should refuse at boot an input named after any binding root a page resolves, and keep a placeholder word free',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a greeting template whose author names an input after the signed-in user's root

      // WHEN: the app is started
      // THEN: it is refused by name, since the input would replace every `$currentUser.` token
      await expect(startServerWithSchema(shadowingApp('currentUser'))).rejects.toThrow(
        /cannot be named "currentUser"/
      )

      // AND: so is every other root a page reads: the session, design tokens, an
      // invitation, front matter, env references and a relative date
      for (const root of ['session', 'design', 'invitation', 'frontmatter', 'env', 'now']) {
        await expect(startServerWithSchema(shadowingApp(root)), root).rejects.toThrow(
          new RegExp(`cannot be named "${root}"`)
        )
      }

      // AND: a template's own placeholder word, which names no binding, boots and is drawn
      await startServerWithSchema({
        name: 'atelier-marceau',
        components: [
          {
            name: 'status-line',
            type: 'text',
            element: 'p',
            inputs: { label: { kind: 'text' } },
            content: 'Statut : $label',
          },
        ],
        pages: [
          {
            name: 'factures',
            path: '/factures',
            components: [{ component: 'status-line', vars: { label: 'Payée' } }],
          },
        ],
      })
      await page.goto('/factures')
      await expect(page.getByText('Statut : Payée')).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-027: a template places another template by name with its own `vars`, in the `component` and `$ref` forms, and the page draws both placements',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site header template whose navigation is three placements of
      // a `nav-item` template, two by `component` and one by `$ref`, each with
      // its own address and label, and a page that places only the header
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'nav-item',
            type: 'link',
            props: { href: '$href' },
            content: '$label',
          },
          {
            name: 'site-header',
            type: 'container',
            element: 'nav',
            props: { 'aria-label': 'Main' },
            children: [
              { component: 'nav-item', vars: { href: '/pricing', label: 'Pricing' } },
              { component: 'nav-item', vars: { href: '/docs', label: 'Docs' } },
              { $ref: 'nav-item', vars: { href: '/contact', label: 'Contact' } },
            ],
          },
        ],
        pages: [{ name: 'home', path: '/', components: [{ component: 'site-header' }] }],
      })

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: the navigation holds the three links, in order, each with its own address
      const nav = page.getByRole('navigation', { name: 'Main' })
      await expect(nav.getByRole('link')).toHaveText(['Pricing', 'Docs', 'Contact'])
      await expect(nav.getByRole('link', { name: 'Pricing' })).toHaveAttribute('href', '/pricing')
      await expect(nav.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs')
      await expect(nav.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact')

      // AND: no placeholder reached the page
      expect(await page.content()).not.toMatch(/\$(href|label)\b/)
    }
  )

  test(
    'APP-COMPONENTS-REFERENCE-028: a template that places itself, directly or through other templates, is refused at boot naming every template in the cycle',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a menu template placing a submenu template that places the menu again
      const menuApp = (submenuChildren: readonly unknown[]) =>
        ({
          name: 'test-app',
          components: [
            {
              name: 'menu',
              type: 'container',
              element: 'nav',
              children: [{ component: 'submenu', vars: { title: 'More' } }],
            },
            {
              name: 'submenu',
              type: 'container',
              children: [{ type: 'text', element: 'span', content: '$title' }, ...submenuChildren],
            },
          ],
          pages: [{ name: 'home', path: '/', components: [{ component: 'menu' }] }],
        }) as unknown as Parameters<typeof startServerWithSchema>[0]

      // WHEN / THEN: the two-template cycle is refused, naming both templates in order
      await expect(startServerWithSchema(menuApp([{ component: 'menu' }]))).rejects.toThrow(
        /menu\W+submenu\W+menu/
      )

      // AND: a template placing itself directly is refused, naming it
      await expect(
        startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'tree-node',
              type: 'container',
              children: [{ $ref: 'tree-node', vars: {} }],
            },
          ],
          pages: [{ name: 'home', path: '/', components: [{ component: 'tree-node' }] }],
        } as unknown as Parameters<typeof startServerWithSchema>[0])
      ).rejects.toThrow(/tree-node\W+tree-node/)

      // AND: the same templates without the back-reference boot and draw
      // (positive control: the refusal is about the cycle, nothing else)
      await startServerWithSchema(menuApp([]))
      await page.goto('/')
      await expect(page.getByRole('navigation')).toHaveText('More')
    }
  )

  test(
    "APP-COMPONENTS-REFERENCE-029: an outer template's variables feed the `vars` of a placement inside it, so each placement of the outer template passes its own values down",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `plan-card` template whose call to action is a placement of a
      // `cta` template, its label and address taken from the card's own variables
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'cta',
            type: 'link',
            props: { href: '$to', className: 'cta' },
            content: '$text',
          },
          {
            name: 'plan-card',
            type: 'container',
            element: 'article',
            children: [
              { type: 'text', element: 'h3', content: '$plan' },
              { component: 'cta', vars: { to: '$signupPath', text: 'Choose $plan' } },
            ],
          },
        ],
        pages: [
          {
            name: 'pricing',
            path: '/pricing',
            components: [
              { component: 'plan-card', vars: { plan: 'Team', signupPath: '/signup?plan=team' } },
              {
                component: 'plan-card',
                vars: { plan: 'Business', signupPath: '/signup?plan=business' },
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the pricing page
      await page.goto('/pricing')

      // THEN: each card's call to action carries that card's plan and address
      const cards = page.getByRole('article')
      await expect(cards).toHaveCount(2)
      await expect(cards.nth(0).getByRole('heading', { level: 3 })).toHaveText('Team')
      await expect(cards.nth(0).getByRole('link')).toHaveText('Choose Team')
      await expect(cards.nth(0).getByRole('link')).toHaveAttribute('href', '/signup?plan=team')
      await expect(cards.nth(1).getByRole('link')).toHaveText('Choose Business')
      await expect(cards.nth(1).getByRole('link')).toHaveAttribute('href', '/signup?plan=business')

      // AND: no outer or inner placeholder reached the page
      expect(await page.content()).not.toMatch(/\$(plan|signupPath|to|text)\b/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 12 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-COMPONENTS-REFERENCE-REGRESSION: user can complete full reference workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // SERVER 1: Steps 001 — bare `component` shorthand, no vars (unique config)
      await test.step('APP-COMPONENTS-REFERENCE-001: Validates minimal component reference structure at build time', async () => {
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'my-component', type: 'container', content: 'Static template content' },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              components: [{ component: 'my-component' }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="component-my-component"]')).toHaveText(
          'Static template content'
        )
      })

      // SERVER 2: Steps 002 + 004 — icon-badge as badge with content (compatible: 004 uses same type)
      await test.step('APP-COMPONENTS-REFERENCE-002: Looks up and instantiates matching component template', async () => {
        await startServerWithSchema({
          name: 'test-app',
          components: [
            { name: 'icon-badge', type: 'badge', content: '$text' },
            { name: 'cta-button', type: 'button', content: '$label' },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [
                { component: 'icon-badge', vars: { text: 'New' } },
                { component: 'cta-button', vars: { label: 'Click' } },
              ],
            },
            {
              name: 'icon-badge-only',
              path: '/icon-badge-only',
              components: [{ component: 'icon-badge', vars: { text: '' } }],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('[data-testid="component-icon-badge"]')).toHaveText('New')
        await expect(page.locator('[data-testid="component-cta-button"]')).toHaveText('Click')
      })

      await test.step('APP-COMPONENTS-REFERENCE-004: Renders a reference whose name matches a declared template', async () => {
        await page.goto('/icon-badge-only')
        await expect(page.locator('[data-testid="component-icon-badge"]')).toBeVisible()
      })

      // SERVER 3: Steps 003 — kebab-case names (icon-badge as div, incompatible with server 2)
      await test.step('APP-COMPONENTS-REFERENCE-003: Validates kebab-case naming at build time', async () => {
        const validBlocks = [
          { name: 'icon-badge', type: 'container' as const },
          { name: 'cta', type: 'container' as const },
          { name: 'section-header-2', type: 'container' as const },
          { name: 'my-component', type: 'container' as const },
        ]
        await startServerWithSchema({
          name: 'test-app',
          components: validBlocks,
          pages: [
            {
              name: 'Home',
              path: '/',
              components: validBlocks.map((b) => ({ component: b.name, vars: {} })),
            },
          ],
        })
        await page.goto('/')
        for (const block of validBlocks) {
          await expect(page.locator(`[data-testid="component-${block.name}"]`)).toBeVisible()
        }

        // A name outside ^[a-z][a-z0-9-]*$ is rejected at build time
        await expect(
          startServerWithSchema({
            name: 'test-app',
            components: [{ name: 'icon-badge', type: 'container' }],
            pages: [
              { name: 'Home', path: '/', components: [{ component: 'IconBadge', vars: {} }] },
            ],
          })
        ).rejects.toThrow()
      })

      // SERVER 4: Superset for steps 005–012 (all unique component names, on separate paths)
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'user-card',
            type: 'container',
            children: [
              { type: 'text', element: 'h3', content: '$name' },
              { type: 'text', props: { 'data-testid': 'role' }, content: '$role' },
              { type: 'text', props: { 'data-testid': 'email' }, content: '$email' },
            ],
          },
          {
            name: 'test-component',
            type: 'container',
            props: { className: '$color' },
            content: '$titleText',
          },
          {
            name: 'settings-toggle',
            type: 'container',
            props: { className: 'setting-$priority' },
            children: [
              { type: 'text', props: { 'data-testid': 'label' }, content: '$label' },
              { type: 'input', props: { type: 'checkbox' } },
              { type: 'text', props: { 'data-testid': 'max' }, content: 'Max: $maxValue' },
            ],
          },
          {
            name: 'icon-badge',
            type: 'badge',
            props: { className: 'bg-$color-500' },
            children: [
              { type: 'icon', props: { name: '$icon' } },
              { type: 'text', props: { 'data-testid': 'badge-text' }, content: '$text' },
            ],
          },
          {
            name: 'section-header',
            type: 'container',
            props: { className: 'text-center mb-12' },
            children: [
              {
                type: 'text',
                element: 'h2',
                props: { className: 'text-$titleColor-500 text-4xl mb-4' },
                content: '$title',
              },
              { type: 'text', element: 'p', content: '$subtitle' },
            ],
          },
          {
            name: 'alert',
            type: 'container',
            props: { className: 'alert alert-$variant' },
            content: '$message',
          },
          {
            name: 'team-member',
            type: 'container',
            children: [
              { type: 'image', props: { src: '$photo', alt: '$name' } },
              { type: 'text', element: 'h4', content: '$name' },
              { type: 'text', content: '$position' },
            ],
          },
          {
            name: 'feature-item',
            type: 'container',
            props: { className: 'feature flex gap-4' },
            children: [
              { type: 'icon', props: { name: '$icon', className: 'text-blue-500' } },
              {
                type: 'container',
                children: [
                  { type: 'text', element: 'h5', content: '$title' },
                  { type: 'text', content: '$description' },
                ],
              },
            ],
          },
          {
            name: 'nav-item',
            type: 'link',
            props: { href: '$href' },
            content: '$label',
          },
          {
            name: 'site-header',
            type: 'container',
            element: 'nav',
            props: { 'aria-label': 'Main' },
            children: [
              { component: 'nav-item', vars: { href: '/pricing', label: 'Pricing' } },
              { $ref: 'nav-item', vars: { href: '/contact', label: 'Contact' } },
            ],
          },
          {
            name: 'cta',
            type: 'link',
            props: { href: '$to', className: 'cta' },
            content: '$text',
          },
          {
            name: 'plan-card',
            type: 'container',
            element: 'article',
            children: [
              { type: 'text', element: 'h3', content: '$plan' },
              { component: 'cta', vars: { to: '$signupPath', text: 'Choose $plan' } },
            ],
          },
        ],
        pages: [
          {
            name: 'user-card-page',
            path: '/user-card',
            components: [
              {
                component: 'user-card',
                vars: { name: 'John Doe', role: 'Developer', email: 'john@example.com' },
              },
            ],
          },
          {
            name: 'test-component-page',
            path: '/test-component',
            components: [
              {
                component: 'test-component',
                vars: { color: 'blue', titleText: 'Hello', isActive: true },
              },
            ],
          },
          {
            name: 'settings-toggle-page',
            path: '/settings-toggle',
            components: [
              {
                component: 'settings-toggle',
                vars: { priority: 'high', label: 'Enable feature', maxValue: 100 },
              },
            ],
          },
          {
            name: 'icon-badge-page',
            path: '/icon-badge',
            components: [
              {
                component: 'icon-badge',
                vars: { color: 'orange', icon: 'users', text: '6 à 15 personnes' },
              },
            ],
          },
          {
            name: 'section-header-page',
            path: '/section-header',
            components: [
              {
                component: 'section-header',
                vars: {
                  titleColor: 'purple',
                  title: 'notre mission',
                  subtitle: 'Rendre la culture du consentement accessible à tous',
                },
              },
            ],
          },
          {
            name: 'alert-page',
            path: '/alert',
            components: [
              {
                component: 'alert',
                vars: { variant: 'success', message: 'Saved successfully!' },
              },
            ],
          },
          {
            name: 'team-member-page',
            path: '/team-member',
            components: [
              {
                component: 'team-member',
                vars: { photo: '/alice.jpg', name: 'Alice', position: 'CEO' },
              },
              {
                component: 'team-member',
                vars: { photo: '/bob.jpg', name: 'Bob', position: 'CTO' },
              },
              {
                component: 'team-member',
                vars: { photo: '/carol.jpg', name: 'Carol', position: 'Designer' },
              },
            ],
          },
          {
            name: 'feature-item-page',
            path: '/feature-item',
            components: [
              {
                component: 'feature-item',
                vars: { icon: 'check', title: 'Feature 1', description: 'Description 1' },
              },
              {
                component: 'feature-item',
                vars: { icon: 'star', title: 'Feature 2', description: 'Description 2' },
              },
              {
                component: 'feature-item',
                vars: { icon: 'heart', title: 'Feature 3', description: 'Description 3' },
              },
            ],
          },
          {
            name: 'site-header-page',
            path: '/site-header',
            components: [{ component: 'site-header' }],
          },
          {
            name: 'plan-cards-page',
            path: '/plan-cards',
            components: [
              { component: 'plan-card', vars: { plan: 'Team', signupPath: '/signup?plan=team' } },
              {
                component: 'plan-card',
                vars: { plan: 'Business', signupPath: '/signup?plan=business' },
              },
            ],
          },
        ],
      })

      await test.step('APP-COMPONENTS-REFERENCE-005: Provides all data needed for template substitution', async () => {
        await page.goto('/user-card')
        const card = page.locator('[data-testid="component-user-card"]')
        await expect(card.locator('h3')).toHaveText('John Doe')
        await expect(page.locator('[data-testid="role"]')).toHaveText('Developer')
        await expect(page.locator('[data-testid="email"]')).toHaveText('john@example.com')
      })

      await test.step('APP-COMPONENTS-REFERENCE-006: Substitutes camelCase vars names into content and className', async () => {
        await page.goto('/test-component')
        const component = page.locator('[data-testid="component-test-component"]')
        // multi-word camelCase key substitutes into content, single-word into className
        await expect(component).toHaveText('Hello')
        await expect(component).toHaveClass(/blue/)
      })

      await test.step('APP-COMPONENTS-REFERENCE-007: Substitutes primitive data types into template', async () => {
        await page.goto('/settings-toggle')
        const toggle = page.locator('[data-testid="component-settings-toggle"]')
        await expect(toggle).toHaveClass(/setting-high/)
        await expect(page.locator('[data-testid="label"]')).toHaveText('Enable feature')
        await expect(page.locator('[data-testid="max"]')).toHaveText('Max: 100')
      })

      await test.step('APP-COMPONENTS-REFERENCE-008: Renders badge with orange color, users icon, and French text', async () => {
        await page.goto('/icon-badge')
        const badge = page.locator('[data-testid="component-icon-badge"]')
        await expect(badge).toHaveClass(/bg-orange/)
        await expect(page.locator('[data-testid="badge-text"]')).toHaveText('6 à 15 personnes')
      })

      await test.step('APP-COMPONENTS-REFERENCE-009: Renders section header with purple title and French content', async () => {
        await page.goto('/section-header')
        const header = page.locator('[data-testid="component-section-header"]')
        await expect(header).toHaveClass(/text-center/)
        await expect(header.locator('h2')).toHaveClass(/text-purple/)
        await expect(header.locator('h2')).toHaveText('notre mission')
        await expect(header.locator('p')).toHaveText(
          'Rendre la culture du consentement accessible à tous'
        )
      })

      await test.step('APP-COMPONENTS-REFERENCE-010: Transforms abstract template into concrete rendered component', async () => {
        await page.goto('/alert')
        const alert = page.locator('[data-testid="component-alert"]')
        await expect(alert).toHaveClass(/alert-success/)
        await expect(alert).toHaveText('Saved successfully!')
        const html = await alert.innerHTML()
        expect(html).not.toContain('$')
      })

      await test.step('APP-COMPONENTS-REFERENCE-011: Enables same template to generate different instances', async () => {
        await page.goto('/team-member')
        await expect(page.locator('[data-testid="component-team-member-0"] h4')).toHaveText('Alice')
        await expect(page.locator('[data-testid="component-team-member-0"] img')).toHaveAttribute(
          'src',
          '/alice.jpg'
        )
        await expect(page.locator('[data-testid="component-team-member-1"] h4')).toHaveText('Bob')
        await expect(page.locator('[data-testid="component-team-member-2"] h4')).toHaveText('Carol')
      })

      await test.step('APP-COMPONENTS-REFERENCE-012: Maintains structural consistency while varying data', async () => {
        await page.goto('/feature-item')
        for (let i = 0; i < 3; i++) {
          const feature = page.locator(`[data-testid="component-feature-item-${i}"]`)
          await expect(feature).toHaveClass(/feature/)
          await expect(feature).toHaveClass(/flex/)
          await expect(feature).toHaveClass(/gap-4/)
          await expect(feature.locator('h5')).toBeVisible()
        }
      })

      await test.step('APP-COMPONENTS-REFERENCE-027: a template places another template by name with its own vars', async () => {
        await page.goto('/site-header')
        const nav = page.getByRole('navigation', { name: 'Main' })
        await expect(nav.getByRole('link')).toHaveText(['Pricing', 'Contact'])
        await expect(nav.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact')
      })

      await test.step("APP-COMPONENTS-REFERENCE-029: an outer template's variables feed the vars of a placement inside it", async () => {
        await page.goto('/plan-cards')
        const cards = page.getByRole('article')
        await expect(cards).toHaveCount(2)
        await expect(cards.nth(0).getByRole('link')).toHaveText('Choose Team')
        await expect(cards.nth(0).getByRole('link')).toHaveAttribute('href', '/signup?plan=team')
        await expect(cards.nth(1).getByRole('link')).toHaveText('Choose Business')
        expect(await page.content()).not.toMatch(/\$(plan|signupPath|to|text)\b/)
      })

      await test.step('APP-COMPONENTS-REFERENCE-013: Places a placeholder-free template with $ref and no vars', async () => {
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'trust-strip',
              type: 'container',
              children: [{ type: 'text', content: 'No card required. Cancel anytime.' }],
            },
          ],
          pages: [{ name: 'pricing', path: '/pricing', components: [{ $ref: 'trust-strip' }] }],
        })
        await page.goto('/pricing')
        await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
          'No card required. Cancel anytime.'
        )
      })

      {
        await test.step('APP-COMPONENTS-REFERENCE-REGRESSION-2: an author who mistypes a template name placed with component is told at boot — APP-COMPONENTS-REFERENCE-014: Refuses a component placement naming no template', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                components: [{ name: 'plan-card', type: 'container' }],
                pages: [
                  { name: 'pricing', path: '/pricing', components: [{ component: 'plan-crad' }] },
                ],
              },
              { freshDatabase: true }
            )
          ).rejects.toThrow(/plan-crad[\s\S]*app\.components/)
        })
      }

      await test.step('APP-COMPONENTS-REFERENCE-028: a template that places itself, directly or through other templates, is refused at boot naming the cycle', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            components: [
              {
                name: 'menu',
                type: 'container',
                element: 'nav',
                children: [{ component: 'submenu', vars: { title: 'More' } }],
              },
              { name: 'submenu', type: 'container', children: [{ component: 'menu' }] },
            ],
            pages: [{ name: 'home', path: '/', components: [{ component: 'menu' }] }],
          } as unknown as Parameters<typeof startServerWithSchema>[0])
        ).rejects.toThrow(/menu\W+submenu\W+menu/)
      })

      {
        await test.step('APP-COMPONENTS-REFERENCE-REGRESSION-3: an author places landmark templates and each keeps its landmark role — APP-COMPONENTS-REFERENCE-015: Keeps the native landmark role of a referenced landmark container', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              components: [
                {
                  name: 'project-nav',
                  type: 'container',
                  element: 'nav',
                  props: { 'aria-label': 'Project sections' },
                  children: [
                    { type: 'link', props: { href: '/projects' }, content: 'All projects' },
                  ],
                },
                {
                  name: 'record-header',
                  type: 'container',
                  element: 'header',
                  children: [{ type: 'text', element: 'h1', content: 'Spring rebrand' }],
                },
                {
                  name: 'budget-facts',
                  type: 'container',
                  props: { 'aria-label': 'Budget' },
                  children: [
                    { type: 'text', element: 'span', content: '12 400 €' },
                    { type: 'text', element: 'span', content: 'due 30 November' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'project',
                  path: '/projects/spring-rebrand',
                  components: [
                    { component: 'project-nav' },
                    { component: 'record-header' },
                    { component: 'budget-facts' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/projects/spring-rebrand')
          await expect(page.getByRole('navigation', { name: 'Project sections' })).toBeVisible()
          await expect(page.locator('[data-component="record-header"]')).not.toHaveAttribute(
            'role',
            'group'
          )
          await expect(page.getByRole('group', { name: 'Budget' })).toContainText('12 400 €')
        })
      }

      await test.step('APP-COMPONENTS-REFERENCE-017: Gives a transparent root no template name and keeps its positional test id', async () => {
        await startServerWithSchema(
          atelierInvoices({ component: 'invoice-toolbar' }, { component: 'invoice-toolbar-named' }),
          { freshDatabase: true }
        )
        await page.goto('/factures')
        const transparent = page.locator('main [data-component-type="flex"]').first()
        await expect(transparent).toHaveAttribute('data-testid', 'child-1')
        await expect(transparent).not.toHaveAttribute('data-component', /.*/)
        await expect(page.getByTestId('component-invoice-toolbar')).toHaveCount(0)
        await expect(page.locator('[data-component="invoice-toolbar-named"]')).toHaveAttribute(
          'data-type',
          'flex'
        )
      })

      await test.step('APP-COMPONENTS-REFERENCE-016: Draws a transparent template exactly as its tree written inline', async () => {
        const placed = await page.locator('main').innerHTML()
        await startServerWithSchema(
          atelierInvoices(INVOICE_TOOLBAR_TREE, { component: 'invoice-toolbar-named' }),
          { freshDatabase: true }
        )
        await page.goto('/factures')
        expect(placed).toBe(await page.locator('main').innerHTML())
      })

      await test.step('APP-COMPONENTS-REFERENCE-018: Leaves a transparent template out of the numbering of a named one', async () => {
        await startServerWithSchema(statementApp({ component: 'payment-notice' }), {
          freshDatabase: true,
        })
        await page.goto('/releve')
        const placed = await page.locator('main').innerHTML()
        await expect(page.getByTestId('component-stat-card-1')).toContainText('Payé')
        await expect(page.locator('[data-component="payment-notice"]')).toHaveCount(0)
        await startServerWithSchema(statementApp(PAYMENT_NOTICE_TREE), { freshDatabase: true })
        await page.goto('/releve')
        expect(placed).toBe(await page.locator('main').innerHTML())
      })

      await test.step('APP-COMPONENTS-REFERENCE-019: Fills a table’s columns and data source from json inputs, an optional one left out dropped', async () => {
        await startServerWithSchema(
          invoiceGridApp({
            label: 'Factures',
            dataSource: { table: 'factures' },
            columns: [{ field: 'numero', label: 'Numéro' }],
          }),
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
        ])
        await page.goto('/factures')
        const grid = page.getByRole('grid', { name: 'Factures' })
        await expect(grid.getByRole('columnheader', { name: 'Numéro' })).toBeVisible()
        await expect(grid.getByRole('row', { name: /F-2026-0041/ })).toBeVisible()
        await expect(page.locator('body')).not.toContainText('$emptyMessage')
      })

      await test.step('APP-COMPONENTS-REFERENCE-025: Draws a placement whose json input keys are written in any order as its inline tree', async () => {
        const settledMain = async () => {
          await page.goto('/factures')
          await expect(page.locator('[data-island="table"]')).toHaveAttribute(
            'data-island-ready',
            'true'
          )
          await expect(page.getByRole('grid', { name: 'Factures' })).not.toHaveAttribute(
            'aria-busy',
            'true'
          )
          return page.locator('main').innerHTML()
        }
        await startServerWithSchema(
          invoiceGridApp({
            label: 'Factures',
            dataSource: { table: 'factures' },
            columns: [{ label: 'Numéro', field: 'numero' }],
          }),
          { freshDatabase: true }
        )
        const placed = await settledMain()
        await startServerWithSchema(
          {
            name: 'atelier-marceau',
            tables: [FACTURES_TABLE],
            pages: [
              {
                name: 'factures',
                path: '/factures',
                components: [
                  {
                    type: 'table',
                    key: 'invoices-grid',
                    rowActions: { display: 'menu' },
                    props: { 'aria-label': 'Factures' },
                    dataSource: { table: 'factures' },
                    columns: [{ field: 'numero', label: 'Numéro' }],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        expect(placed).toBe(await settledMain())
      })

      await test.step('APP-COMPONENTS-REFERENCE-020: Refuses at boot a required input left out', async () => {
        await expect(
          startServerWithSchema(
            invoiceGridApp({ label: 'Factures', columns: [{ field: 'numero', label: 'Numéro' }] })
          )
        ).rejects.toThrow(/factures[\s\S]*console-grid[\s\S]*required input[\s\S]*dataSource/)
      })

      await test.step('APP-COMPONENTS-REFERENCE-021: Refuses at boot a value of the wrong shape for its field', async () => {
        await expect(
          startServerWithSchema(
            invoiceGridApp({
              label: 'Factures',
              dataSource: { table: 'factures' },
              columns: 'Numéro, Client',
            })
          )
        ).rejects.toThrow(/factures[\s\S]*console-grid[\s\S]*columns/)
      })

      await test.step('APP-COMPONENTS-REFERENCE-024: Refuses a json input inside a longer string and an input named after a binding source', async () => {
        await expect(
          startServerWithSchema(
            summaryApp({
              name: 'grid-summary',
              type: 'text',
              element: 'p',
              inputs: { columns: { kind: 'json' } },
              content: 'Colonnes : $columns',
            })
          )
        ).rejects.toThrow(/grid-summary[\s\S]*columns[\s\S]*json[\s\S]*whole value/)
        await expect(
          startServerWithSchema(
            summaryApp({
              name: 'grid-summary',
              type: 'text',
              element: 'p',
              inputs: { record: { kind: 'text' } },
              content: '$record',
            })
          )
        ).rejects.toThrow(/cannot be named "record"/)
      })

      await test.step('APP-COMPONENTS-REFERENCE-026: Refuses an input named after a binding root and keeps a placeholder word free', async () => {
        for (const root of ['currentUser', 'session', 'design', 'env']) {
          await expect(startServerWithSchema(shadowingApp(root)), root).rejects.toThrow(
            new RegExp(`cannot be named "${root}"`)
          )
        }
      })

      await test.step('APP-COMPONENTS-REFERENCE-022: Resolves a translation key and a clamped query token inside an input value', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-marceau',
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
              translations: { fr: { 'invoices.title': 'Factures du trimestre' } },
            },
            components: [GRID_HEADER],
            pages: [
              {
                name: 'factures',
                path: '/factures',
                query: { period: { default: '7d', enum: ['7d', '30d'] } },
                components: [
                  {
                    component: 'grid-header',
                    vars: {
                      header: [
                        {
                          type: 'text',
                          element: 'h1',
                          props: { id: 'grid-title' },
                          content: '$t:invoices.title',
                        },
                        {
                          type: 'text',
                          element: 'p',
                          props: { id: 'period-caption' },
                          content: 'Période : $query.period',
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/factures?period=30d')
        await expect(page.locator('#grid-title')).toHaveText('Factures du trimestre')
        await expect(page.locator('#period-caption')).toHaveText('Période : 30d')
        await page.goto('/factures?period=%3Cscript%3Ealert(1)%3C%2Fscript%3E')
        await expect(page.locator('#period-caption')).toHaveText('Période : 7d')
      })

      await test.step('APP-COMPONENTS-REFERENCE-023: Draws an input value containing a $name as written', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-marceau',
            components: [
              {
                ...GRID_HEADER,
                inputs: { ...GRID_HEADER.inputs, price: { kind: 'text' } },
                children: [
                  ...GRID_HEADER.children,
                  { type: 'text', element: 'p', props: { id: 'price' }, content: '$price' },
                ],
              },
            ],
            pages: [
              {
                name: 'tarifs',
                path: '/tarifs',
                components: [
                  {
                    component: 'grid-header',
                    vars: {
                      price: '49 €',
                      header: [
                        {
                          type: 'text',
                          element: 'p',
                          props: { id: 'pricing-note' },
                          content: 'Écrivez $price ici',
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/tarifs')
        await expect(page.locator('#price')).toHaveText('49 €')
        await expect(page.locator('#pricing-note')).toHaveText('Écrivez $price ici')
      })
    }
  )
})
