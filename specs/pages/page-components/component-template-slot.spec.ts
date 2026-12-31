/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'

/**
 * E2E Tests for the component template slot
 *
 * Source: src/domain/models/app/components/children.ts (`ComponentSlotSchema`),
 *         src/domain/models/app/components/reference.ts (a reference's `children`),
 *         src/domain/models/app/pages/component-slot-validation.ts
 * User Story: US-PAGES-PAGE-COMPONENTS-006
 *
 * A template marks ONE of its nodes with `children: $children`; a reference
 * that places it passes the page's own components as `children`, and they are
 * drawn there. The worked case is an application shell — a sidebar beside a
 * main region — declared once and placed by every page of a signed-in space,
 * instead of every page repeating the frame around its content.
 *
 * Every slot's region carries a `data-testid`, so "drawn in the slot" is read
 * as "inside that region", never as "somewhere on the page": the page itself
 * already wraps everything in a `<main>`.
 */

/** The sidebar of the shell: three entries of the invoicing space. */
const VARENDOUCE_SIDEBAR = {
  type: 'sidebar',
  props: { 'data-testid': 'varendouce-nav' },
  groups: [
    {
      label: 'Facturation',
      items: [
        { label: 'Factures', href: '/varendouce/factures', icon: 'file-text' },
        { label: 'Clients', href: '/varendouce/clients', icon: 'users' },
        { label: 'Relances', href: '/varendouce/relances', icon: 'bell' },
      ],
    },
  ],
}

/** The shell: the sidebar beside the main region holding the slot. */
const VARENDOUCE_SHELL = {
  name: 'varendouce-shell',
  type: 'flex',
  props: { className: 'min-h-screen flex flex-col lg:flex-row' },
  children: [
    VARENDOUCE_SIDEBAR,
    {
      type: 'container',
      element: 'main',
      props: { 'data-testid': 'varendouce-content', className: 'flex-1 min-w-0 px-4 py-8' },
      children: '$children',
    },
  ],
} as const

/** A page of the space: the shell, filled with the page's own heading and line. */
const varendoucePage = (name: string, path: string, heading: string, line: string) => ({
  name,
  path,
  components: [
    {
      component: 'varendouce-shell',
      children: [
        { type: 'text', element: 'h1', content: heading },
        { type: 'text', element: 'p', content: line },
      ],
    },
  ],
})

/**
 * A shell with two regions a page fills: the breadcrumb trail in its header,
 * a named slot declared as an input of kind `slot`, and the body in its main
 * region, the default slot.
 */
const TRAIL_SHELL = {
  name: 'trail-shell',
  type: 'flex',
  props: { className: 'min-h-screen flex flex-col' },
  inputs: { trail: { kind: 'slot' } },
  children: [
    {
      type: 'container',
      element: 'header',
      props: { 'data-testid': 'shell-trail', className: 'flex gap-2 border-b px-4 py-2' },
      children: '$slots.trail',
    },
    {
      type: 'container',
      props: { 'data-testid': 'shell-content', className: 'flex-1 px-4 py-8' },
      children: '$children',
    },
  ],
} as const

/** A shell whose body, the default slot, is a region only an admin is shown. */
const MANAGER_SHELL = {
  name: 'manager-shell',
  type: 'container',
  children: [
    { type: 'text', element: 'p', content: 'Exercice 2026' },
    {
      type: 'container',
      props: { 'data-testid': 'manager-region' },
      visibility: { roles: ['admin'] },
      children: '$children',
    },
  ],
} as const

/** An automation any member may start by hand, which writes one line in the journal. */
const journalAutomation = (name: string, entry: string) => ({
  name,
  trigger: { type: 'manual' as const, requiredRole: 'member' },
  actions: [
    {
      name: 'note',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'journal', data: { entry } },
    },
  ],
})

/** A button that starts an automation, and says when it is done. */
const automationButton = (content: string, automation: string, done: string) => ({
  type: 'button' as const,
  content,
  action: {
    type: 'automation' as const,
    name: automation,
    await: true,
    onSuccess: { toast: { variant: 'success' as const, message: done } },
  },
})

/**
 * The reminders page, whose buttons are passed to the shell's named slot, and
 * the closing page, which passes one to a region only an admin is shown and two
 * in the footer of a card it passes to the named slot.
 */
const REMINDERS_APP = {
  name: 'varendouce',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'journal',
      fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: 'authenticated' as const },
    },
  ],
  automations: [
    journalAutomation('send-reminders', 'relances'),
    journalAutomation('close-month', 'mois'),
    journalAutomation('write-off', 'perte'),
    journalAutomation('archive-year', 'archives'),
    journalAutomation('ask-accountant', 'comptable'),
    journalAutomation('wipe-draft', 'brouillon'),
  ],
  components: [TRAIL_SHELL, MANAGER_SHELL],
  pages: [
    {
      name: 'relances',
      path: '/varendouce/relances',
      components: [
        {
          component: 'trail-shell',
          slots: {
            trail: [
              automationButton('Envoyer les relances', 'send-reminders', 'Relances envoyées'),
              {
                ...automationButton('Clore le mois', 'close-month', 'Mois clos'),
                visibility: { roles: ['admin'] },
              },
              {
                type: 'container' as const,
                visibility: { roles: ['admin'] },
                children: [
                  automationButton('Passer en perte', 'write-off', 'Facture passée en perte'),
                ],
              },
            ],
          },
          children: [{ type: 'text' as const, element: 'h1' as const, content: 'Relances' }],
        },
      ],
    },
    {
      name: 'cloture',
      path: '/varendouce/cloture',
      components: [
        {
          component: 'manager-shell',
          children: [automationButton('Archiver l’exercice', 'archive-year', 'Exercice archivé')],
        },
        {
          component: 'trail-shell',
          slots: {
            trail: [
              {
                type: 'card' as const,
                title: 'Clôture de décembre',
                children: [{ type: 'text' as const, content: 'Trois factures à vérifier' }],
                footer: [
                  automationButton('Écrire au comptable', 'ask-accountant', 'Comptable prévenu'),
                  {
                    ...automationButton('Effacer le brouillon', 'wipe-draft', 'Brouillon effacé'),
                    visibility: { roles: ['admin'] },
                  },
                ],
              },
            ],
          },
          children: [{ type: 'text' as const, element: 'h1' as const, content: 'Clôture' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-PAGE-COMPONENTS-006: Component template slot', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-COMPONENTS-SLOT-001: should draw the same shell on every page with each page’s own components in its slot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one `varendouce-shell` template, placed by three pages of the
      // invoicing space, each passing its own heading and line as `children`
      await startServerWithSchema({
        name: 'varendouce',
        components: [VARENDOUCE_SHELL],
        pages: [
          varendoucePage(
            'factures',
            '/varendouce/factures',
            'Factures',
            '42 factures ce trimestre'
          ),
          varendoucePage('clients', '/varendouce/clients', 'Clients', '17 clients actifs'),
          varendoucePage('relances', '/varendouce/relances', 'Relances', '3 relances à envoyer'),
        ],
      })

      for (const [path, heading, line] of [
        ['/varendouce/factures', 'Factures', '42 factures ce trimestre'],
        ['/varendouce/clients', 'Clients', '17 clients actifs'],
        ['/varendouce/relances', 'Relances', '3 relances à envoyer'],
      ] as const) {
        // WHEN: the page is opened
        await page.goto(path)

        // THEN: the shell's sidebar is drawn once, with the space's three entries
        const nav = page.getByTestId('varendouce-nav')
        await expect(nav).toHaveCount(1)
        await expect(nav.getByRole('link', { name: 'Relances' })).toBeVisible()

        // AND: the page's own components are drawn inside the shell's main
        // region, in the order the page wrote them
        const content = page.getByTestId('varendouce-content')
        await expect(content.getByRole('heading', { level: 1 })).toHaveText(heading)
        await expect(content.locator('p')).toHaveText(line)

        // AND: no marker leaks into the page as text
        await expect(page.locator('body')).not.toContainText('$children')
      }
    }
  )

  test(
    'APP-COMPONENTS-SLOT-002: should read the slotted components in the page’s scope, so a page bound to a record shows that record inside the shell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice detail page bound to one `factures` row by its id,
      // placing the shell; the template's own header reads the `section` var,
      // and the slotted components read the page's record
      await startServerWithSchema({
        name: 'varendouce',
        tables: [
          {
            id: 1,
            name: 'factures',
            fields: [
              { id: 1, name: 'numero', type: 'single-line-text', required: true },
              { id: 2, name: 'client', type: 'single-line-text', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        components: [
          {
            name: 'invoice-shell',
            type: 'flex',
            children: [
              VARENDOUCE_SIDEBAR,
              {
                type: 'container',
                element: 'main',
                props: { 'data-testid': 'varendouce-content' },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    props: { 'data-testid': 'shell-section' },
                    content: '$section',
                  },
                  {
                    type: 'container',
                    props: { 'data-testid': 'shell-slot' },
                    children: '$children',
                  },
                ],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'facture',
            path: '/varendouce/factures/:id',
            dataSource: { table: 'factures', mode: 'single', param: 'id' },
            components: [
              {
                component: 'invoice-shell',
                vars: { section: 'Facturation' },
                children: [
                  { type: 'text', element: 'h1', content: 'Facture $record.numero' },
                  { type: 'text', element: 'p', content: 'Client : $record.client' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
        "INSERT INTO factures (id, numero, client) VALUES (2, 'F-2026-0042', 'Atelier Marceau')",
      ])

      // WHEN: the second invoice's page is opened
      await page.goto('/varendouce/factures/2')

      // THEN: the template's header took its var
      await expect(page.getByTestId('shell-section')).toHaveText('Facturation')

      // AND: the slotted components show THAT invoice, not the first one
      const slot = page.getByTestId('shell-slot')
      await expect(slot.getByRole('heading', { level: 1 })).toHaveText('Facture F-2026-0042')
      await expect(slot.locator('p')).toHaveText('Client : Atelier Marceau')
      await expect(slot).not.toContainText('Boulangerie Lemaire')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-003: should expand a reference written among the slotted components like any reference on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the shell, and a `stat-card` template placed with vars INSIDE
      // the components the factures page hands to the shell's slot
      await startServerWithSchema({
        name: 'varendouce',
        components: [
          VARENDOUCE_SHELL,
          {
            name: 'stat-card',
            type: 'card',
            children: [
              {
                type: 'text',
                element: 'p',
                props: { 'data-testid': 'stat-label' },
                content: '$label',
              },
              {
                type: 'text',
                element: 'p',
                props: { 'data-testid': 'stat-value' },
                content: '$value',
              },
            ],
          },
        ],
        pages: [
          {
            name: 'factures',
            path: '/varendouce/factures',
            components: [
              {
                component: 'varendouce-shell',
                children: [
                  { type: 'text', element: 'h1', content: 'Factures' },
                  { component: 'stat-card', vars: { label: 'Encours', value: '12 480 €' } },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/varendouce/factures')

      // THEN: the nested template is expanded inside the slot, with its own vars
      const content = page.getByTestId('varendouce-content')
      await expect(content.getByTestId('component-stat-card')).toBeVisible()
      await expect(content.getByTestId('stat-label')).toHaveText('Encours')
      await expect(content.getByTestId('stat-value')).toHaveText('12 480 €')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-004: should draw the slot empty when a slotted template is placed without children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a maintenance page placing the shell with nothing for its slot,
      // and a second component after it on the page
      await startServerWithSchema({
        name: 'varendouce',
        components: [VARENDOUCE_SHELL],
        pages: [
          {
            name: 'maintenance',
            path: '/varendouce/maintenance',
            components: [
              { component: 'varendouce-shell' },
              {
                type: 'text',
                element: 'p',
                props: { id: 'after-shell' },
                content: 'Retour à 14 h',
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/varendouce/maintenance')

      // THEN: the shell frame and its sidebar are drawn
      await expect(page.getByTestId('varendouce-nav')).toBeVisible()

      // AND: the main region is present and holds nothing — no marker text
      const content = page.getByTestId('varendouce-content')
      await expect(content).toHaveCount(1)
      await expect(content).toBeEmpty()

      // AND: the page's next component is drawn after the shell, not inside it
      await expect(page.locator('#after-shell')).toHaveText('Retour à 14 h')
      await expect(content.locator('#after-shell')).toHaveCount(0)
    }
  )

  test(
    'APP-COMPONENTS-SLOT-005: should refuse at boot a placement passing children to a template that has no slot, in both forms',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a `stat-card` template with no slot, placed with children —
      // once with `component:` and once with `$ref:`
      const statApp = (
        placement: Readonly<Record<string, unknown>>
      ): Parameters<typeof startServerWithSchema>[0] => ({
        name: 'varendouce',
        components: [
          {
            name: 'stat-card',
            type: 'card',
            children: [{ type: 'text', element: 'p', content: '$label' }],
          },
        ],
        pages: [
          {
            name: 'factures',
            path: '/varendouce/factures',
            components: [placement as { readonly component: string }],
          },
        ],
      })

      // WHEN: each app is started
      // THEN: each is refused, naming the template and the slot it lacks
      for (const placement of [
        { component: 'stat-card', vars: { label: 'Encours' }, children: ['12 480 €'] },
        { $ref: 'stat-card', vars: { label: 'Encours' }, children: ['12 480 €'] },
      ]) {
        await expect(
          startServerWithSchema(statApp(placement)),
          JSON.stringify(placement)
        ).rejects.toThrow(/stat-card passes children[\s\S]*has no slot/)
      }

      // AND: the same placement without children boots and draws the card
      // (positive control: the refusal is about the children, nothing else)
      await startServerWithSchema(statApp({ component: 'stat-card', vars: { label: 'Encours' } }))
      await page.goto('/varendouce/factures')
      await expect(page.getByTestId('component-stat-card')).toHaveText('Encours')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-006: should refuse at boot a template that declares two slots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shell variant with a slot in its header AND one in its main region
      const shellApp = (header: unknown): Parameters<typeof startServerWithSchema>[0] => ({
        name: 'varendouce',
        components: [
          {
            name: 'split-shell',
            type: 'flex',
            children: [
              {
                type: 'container',
                element: 'header',
                props: { id: 'shell-header' },
                children: header,
              },
              { type: 'container', element: 'main', children: '$children' },
            ],
          },
        ],
        pages: [
          {
            name: 'factures',
            path: '/varendouce/factures',
            components: [{ component: 'split-shell', children: ['42 factures'] }],
          },
        ],
      })

      // WHEN: the app is started
      // THEN: it is refused, counting the template's slots
      await expect(startServerWithSchema(shellApp('$children'))).rejects.toThrow(
        /split-shell' declares 2 slots/
      )

      // AND: with the header holding its own text instead, it boots
      // (positive control: one slot is accepted)
      await startServerWithSchema(shellApp([{ type: 'text', content: 'Varendouce' }]))
      await page.goto('/varendouce/factures')
      await expect(page.locator('#shell-header')).toHaveText('Varendouce')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-007: should refuse at boot a placement that fills a slot through a value named children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the shell, placed with `vars.children` instead of a children list
      const shellApp = (
        placement: Readonly<Record<string, unknown>>
      ): Parameters<typeof startServerWithSchema>[0] => ({
        name: 'varendouce',
        components: [VARENDOUCE_SHELL],
        pages: [
          {
            name: 'factures',
            path: '/varendouce/factures',
            components: [placement as { readonly component: string }],
          },
        ],
      })

      // WHEN: the app is started
      // THEN: it is refused, pointing at the placement's own children list
      await expect(
        startServerWithSchema(
          shellApp({ component: 'varendouce-shell', vars: { children: '42 factures' } })
        )
      ).rejects.toThrow(/varendouce-shell passes a value named children/)

      // AND: the same text passed as a component list boots
      // (positive control: the slot is filled by children, not by a value)
      await startServerWithSchema(shellApp({ component: 'varendouce-shell' }))
      await page.goto('/varendouce/factures')
      await expect(page.getByTestId('varendouce-nav')).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-SLOT-008: should install the sidebar shell block from the library and fill its main region with the page’s components',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page }) => {
      // GIVEN: a project with the `shell-sidebar` block installed from the
      // library, and an invoices page placing it with its own components
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-shell-slot-'))
      try {
        await writeFile(
          join(dir, 'app.yaml'),
          '# Atelier Marceau — the back office\nname: atelier-marceau\ncomponents: []\n',
          'utf-8'
        )
        const installed = await captureCliCommand('library', ['add', 'block/shell-sidebar'], {
          cwd: dir,
        })
        expect(installed.exitCode, installed.stderr).toBe(0)

        // AND: the installed template marks its main region as the slot — the
        // "[Page content]" placeholder a copy had to edit is gone
        const fragment = await readFile(join(dir, 'library/block/shell-sidebar.yaml'), 'utf-8')
        expect(fragment).toContain('children: $children')
        expect(fragment).not.toContain('[Page content]')

        const app = await readFile(join(dir, 'app.yaml'), 'utf-8')
        await writeFile(
          join(dir, 'app.yaml'),
          `${app}
pages:
  - name: invoices
    path: /invoices
    meta:
      lang: en-GB
      title: Invoices
      description: Everything billed this quarter
    components:
      - component: shell-sidebar
        children:
          - type: text
            element: h1
            content: Invoices
          - type: text
            element: p
            props:
              id: invoices-total
            content: 42 invoices this quarter
`,
          'utf-8'
        )
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)

        const server = await startCliWithConfigFile(join(dir, 'app.yaml'))
        try {
          // WHEN: the invoices page is opened
          await page.goto(`${server.url}/invoices`)

          // THEN: the shell's sidebar is drawn with its entries
          const shell = page.getByTestId('component-shell-sidebar')
          await expect(shell.getByRole('link', { name: 'Invoices' })).toBeVisible()

          // AND: the page's own components fill the shell's content region — a
          // plain container beside the sidebar, since the page itself owns the
          // main landmark and the block never nests a second one
          await expect(shell.locator('main')).toHaveCount(0)
          const region = shell
            .locator('div')
            .filter({ has: page.getByRole('heading', { level: 1 }) })
            .filter({ hasNot: page.getByRole('link', { name: 'Invoices' }) })
            .first()
          await expect(region.getByRole('heading', { level: 1 })).toHaveText('Invoices')
          await expect(region.locator('#invoices-total')).toHaveText('42 invoices this quarter')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // NAMED SLOTS (`$slots.<name>`, -009 … -011)
  // A shell has more than one region a page fills: its header trail as well as
  // its body. Each extra region is an input of kind `slot`.
  // ============================================================================

  test(
    'APP-COMPONENTS-SLOT-009: should fill each named slot from the placement’s slots and the default slot from its children, and draw a named slot left out empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the shell with a `trail` slot in its header beside the default
      // slot in its main region, placed by two pages — one passing a trail
      await startServerWithSchema({
        name: 'varendouce',
        components: [TRAIL_SHELL],
        pages: [
          {
            name: 'relances',
            path: '/varendouce/relances',
            components: [
              {
                component: 'trail-shell',
                slots: {
                  trail: [
                    { type: 'link', props: { href: '/varendouce/factures' }, content: 'Factures' },
                    { type: 'text', element: 'span', content: 'Relances' },
                  ],
                },
                children: [{ type: 'text', element: 'h1', content: 'Relances' }],
              },
            ],
          },
          {
            name: 'accueil',
            path: '/varendouce',
            components: [
              {
                component: 'trail-shell',
                children: [{ type: 'text', element: 'h1', content: 'Tableau de bord' }],
              },
            ],
          },
        ],
      })

      // WHEN: the reminders page is opened
      await page.goto('/varendouce/relances')

      // THEN: the trail the page passed is drawn in the shell's header, in order
      const trail = page.getByTestId('shell-trail')
      await expect(trail.getByRole('link', { name: 'Factures' })).toHaveAttribute(
        'href',
        '/varendouce/factures'
      )
      await expect(trail).toHaveText('FacturesRelances')

      // AND: the page's own body is drawn in the main region, not in the header
      const content = page.getByTestId('shell-content')
      await expect(content.getByRole('heading', { level: 1 })).toHaveText('Relances')
      await expect(trail.getByRole('heading')).toHaveCount(0)

      // WHEN: the home page, which passes no trail, is opened
      await page.goto('/varendouce')

      // THEN: the header's trail region is empty and the body is drawn
      await expect(page.getByTestId('shell-trail')).toBeEmpty()
      await expect(page.getByTestId('shell-content').getByRole('heading', { level: 1 })).toHaveText(
        'Tableau de bord'
      )

      // AND: no slot marker leaks into a page as text
      await expect(page.locator('body')).not.toContainText('$slots')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-010: should refuse at boot a placement filling a slot its template does not declare, and a template marking a slot it does not declare',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the trail shell, placed with an `actions` slot it does not declare
      const shellApp = (
        template: Readonly<Record<string, unknown>>,
        placement: Readonly<Record<string, unknown>>
      ): Parameters<typeof startServerWithSchema>[0] => ({
        name: 'varendouce',
        components: [template],
        pages: [
          {
            name: 'relances',
            path: '/varendouce/relances',
            components: [placement as { readonly component: string }],
          },
        ],
      })

      // WHEN: the app is started
      // THEN: it is refused, naming the template and the slot
      await expect(
        startServerWithSchema(
          shellApp(TRAIL_SHELL, {
            component: 'trail-shell',
            slots: { actions: [{ type: 'button', content: 'Envoyer les relances' }] },
          })
        )
      ).rejects.toThrow(/trail-shell[\s\S]*actions[\s\S]*not a slot/)

      // AND: a template marking `$slots.actions` without declaring the input is refused
      await expect(
        startServerWithSchema(
          shellApp(
            {
              ...TRAIL_SHELL,
              children: [
                ...TRAIL_SHELL.children,
                { type: 'container', element: 'aside', children: '$slots.actions' },
              ],
            },
            { component: 'trail-shell' }
          )
        )
      ).rejects.toThrow(/trail-shell[\s\S]*\$slots\.actions[\s\S]*not declared/)

      // AND: the shell placed with its declared trail boots
      // (the control: the refusals are about the undeclared slot, nothing else)
      await startServerWithSchema(
        shellApp(TRAIL_SHELL, {
          component: 'trail-shell',
          slots: { trail: [{ type: 'text', element: 'span', content: 'Relances' }] },
        })
      )
      await page.goto('/varendouce/relances')
      await expect(page.getByTestId('shell-trail')).toHaveText('Relances')
    }
  )

  test(
    'APP-COMPONENTS-SLOT-011: should read a named slot in the page’s scope and never give it the template’s inputs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice page bound to one row, placing a shell whose own
      // header label reads its `section` input, and passing a trail that reads
      // the page's record and happens to write `$section`
      await startServerWithSchema({
        name: 'varendouce',
        tables: [
          {
            id: 1,
            name: 'factures',
            fields: [
              { id: 1, name: 'numero', type: 'single-line-text', required: true },
              { id: 2, name: 'client', type: 'single-line-text', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        components: [
          {
            ...TRAIL_SHELL,
            inputs: { ...TRAIL_SHELL.inputs, section: { kind: 'text', required: true } },
            children: [
              {
                type: 'text',
                element: 'p',
                props: { 'data-testid': 'shell-section' },
                content: '$section',
              },
              ...TRAIL_SHELL.children,
            ],
          },
        ],
        pages: [
          {
            name: 'facture',
            path: '/varendouce/factures/:id',
            dataSource: { table: 'factures', mode: 'single', param: 'id' },
            components: [
              {
                component: 'trail-shell',
                vars: { section: 'Facturation' },
                slots: {
                  trail: [
                    { type: 'text', element: 'span', content: 'Facture $record.numero' },
                    { type: 'text', element: 'span', content: ' — rubrique $section' },
                  ],
                },
                children: [{ type: 'text', element: 'h1', content: 'Client : $record.client' }],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
        "INSERT INTO factures (id, numero, client) VALUES (2, 'F-2026-0042', 'Atelier Marceau')",
      ])

      // WHEN: the second invoice's page is opened
      await page.goto('/varendouce/factures/2')

      // THEN: the template's own label took its input
      await expect(page.getByTestId('shell-section')).toHaveText('Facturation')

      // AND: the trail reads THAT invoice, as the page's own components do
      const trail = page.getByTestId('shell-trail')
      await expect(trail).toContainText('Facture F-2026-0042')
      await expect(trail).not.toContainText('F-2026-0041')

      // AND: the template's input never reached the trail
      await expect(trail).toContainText('rubrique $section')
      await expect(trail).not.toContainText('Facturation')
    }
  )

  // ============================================================================
  // PRESSING WHAT A NAMED SLOT DRAWS
  // A button starts its automation because the page shows it to whoever presses
  // it. Being drawn through a named slot changes neither half of that rule.
  // ============================================================================

  test(
    'APP-COMPONENTS-SLOT-012: should start the automation of a button in a named slot for whoever the page shows it to, and answer anyone else as for an automation that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a reminders page whose shell takes three buttons in its trail:
      // one for everybody, one only an admin is shown, and one in a group only
      // an admin is shown
      await startServerWithSchema(REMINDERS_APP)
      const press = (automation: string) =>
        page.request.post(`/api/automations/${automation}/form-action`, {
          data: { inputData: {} },
        })
      const journal = async () => {
        const { rows } = await executeQuery('SELECT entry FROM journal ORDER BY id')
        return rows.map((row: Record<string, unknown>) => row['entry'])
      }
      await createAuthenticatedMember({ email: 'solene@varendouce.example' })
      await page.goto('/varendouce/relances')
      const trail = page.getByTestId('shell-trail')

      // WHEN: a member presses the button the page shows her
      await trail.getByRole('button', { name: 'Envoyer les relances' }).click()

      // THEN: she is told it is done, and it ran once
      await expect(page.getByText('Relances envoyées')).toBeVisible()
      expect(await journal()).toEqual(['relances'])

      // AND: the page draws her neither of the other two
      await expect(trail.getByRole('button')).toHaveCount(1)

      // WHEN: she asks for them all the same
      const unknown = await press('no-such-automation')
      const closing = await press('close-month')
      const writingOff = await press('write-off')

      // THEN: each is answered exactly as a name nobody declared, and nothing ran
      expect(unknown.status()).toBe(404)
      for (const answer of [closing, writingOff]) {
        expect(answer.status(), answer.url()).toBe(404)
        expect(await answer.json()).toEqual(await unknown.json())
      }
      expect(await journal()).toEqual(['relances'])

      // WHEN: an admin, whom the page shows all three, presses the same two
      await createAuthenticatedAdmin({ email: 'margaux@varendouce.example' })
      await page.goto('/varendouce/relances')
      await expect(trail.getByRole('button')).toHaveCount(3)
      await trail.getByRole('button', { name: 'Clore le mois' }).click()
      await expect(page.getByText('Mois clos')).toBeVisible()
      await trail.getByRole('button', { name: 'Passer en perte' }).click()
      await expect(page.getByText('Facture passée en perte')).toBeVisible()

      // THEN: each ran once
      expect(await journal()).toEqual(['relances', 'mois', 'perte'])
    }
  )

  test(
    'APP-COMPONENTS-SLOT-014: should start the automation of a button passed to the default slot for whoever the template draws that slot for, and answer anyone else as for an automation that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a closing page that passes a button to a shell whose body only an admin is shown
      await startServerWithSchema(REMINDERS_APP)
      const press = (automation: string) =>
        page.request.post(`/api/automations/${automation}/form-action`, {
          data: { inputData: {} },
        })
      const journal = async () => (await executeQuery('SELECT entry FROM journal')).rows
      await createAuthenticatedMember({ email: 'solene@varendouce.example' })
      await page.goto('/varendouce/cloture')
      await expect(page.getByText('Exercice 2026')).toBeVisible()

      // WHEN: a member, whose page has neither the region nor the button, asks for it
      expect(await page.content()).not.toContain('Archiver l’exercice')
      expect(await page.content()).not.toContain('archive-year')
      const unknown = await press('no-such-automation')
      const answer = await press('archive-year')

      // THEN: she is answered exactly as for a name nobody declared, and nothing ran
      expect(unknown.status()).toBe(404)
      expect(answer.status(), await answer.text()).toBe(404)
      expect(await answer.json()).toEqual(await unknown.json())
      expect(await journal()).toEqual([])

      // WHEN: an admin, whom the page shows the region, presses the button
      await createAuthenticatedAdmin({ email: 'margaux@varendouce.example' })
      await page.goto('/varendouce/cloture')
      await page
        .getByTestId('manager-region')
        .getByRole('button', { name: 'Archiver l’exercice' })
        .click()

      // THEN: it ran once
      await expect(page.getByText('Exercice archivé')).toBeVisible()
      expect(await journal()).toEqual([{ entry: 'archives' }])
    }
  )

  test(
    'APP-COMPONENTS-SLOT-015: should start the automation of a button in the footer of a card passed to a named slot for whoever the page shows it to, and answer anyone else as for an automation that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a closing page whose shell takes a card in its trail, with one button
      // for everybody in its footer and one only an admin is shown
      await startServerWithSchema(REMINDERS_APP)
      const press = (automation: string) =>
        page.request.post(`/api/automations/${automation}/form-action`, {
          data: { inputData: {} },
        })
      const journal = async () => (await executeQuery('SELECT entry FROM journal ORDER BY id')).rows
      await createAuthenticatedMember({ email: 'solene@varendouce.example' })
      await page.goto('/varendouce/cloture')
      const trail = page.getByTestId('shell-trail')

      // WHEN: a member presses the button the card shows her
      await trail.getByRole('button', { name: 'Écrire au comptable' }).click()

      // THEN: it ran once, and the card draws her no other
      await expect(page.getByText('Comptable prévenu')).toBeVisible()
      expect(await journal()).toEqual([{ entry: 'comptable' }])
      await expect(trail.getByRole('button')).toHaveCount(1)
      expect(await page.content()).not.toContain('wipe-draft')

      // WHEN: she asks for the other all the same
      const unknown = await press('no-such-automation')
      const answer = await press('wipe-draft')

      // THEN: she is answered exactly as for a name nobody declared, and nothing more ran
      expect(unknown.status()).toBe(404)
      expect(answer.status(), await answer.text()).toBe(404)
      expect(await answer.json()).toEqual(await unknown.json())
      expect(await journal()).toEqual([{ entry: 'comptable' }])

      // WHEN: an admin, whom the card shows both, presses it
      await createAuthenticatedAdmin({ email: 'margaux@varendouce.example' })
      await page.goto('/varendouce/cloture')
      await trail.getByRole('button', { name: 'Effacer le brouillon' }).click()

      // THEN: it ran once
      await expect(page.getByText('Brouillon effacé')).toBeVisible()
      expect(await journal()).toEqual([{ entry: 'comptable' }, { entry: 'brouillon' }])
    }
  )

  // ============================================================================
  // REGRESSION TESTS (@regression)
  // Generated from 14 @spec tests.
  // ============================================================================

  test(
    'APP-COMPONENTS-SLOT-REGRESSION: a developer declares the app shell once and every page of the space places it with its own content',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: one app holding the shell, a record-bound shell, a stat card,
      // and the pages every step reads
      await startServerWithSchema({
        name: 'varendouce',
        tables: [
          {
            id: 1,
            name: 'factures',
            fields: [
              { id: 1, name: 'numero', type: 'single-line-text', required: true },
              { id: 2, name: 'client', type: 'single-line-text', required: true },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        components: [
          VARENDOUCE_SHELL,
          {
            name: 'invoice-shell',
            type: 'flex',
            children: [
              VARENDOUCE_SIDEBAR,
              {
                type: 'container',
                element: 'main',
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    props: { 'data-testid': 'shell-section' },
                    content: '$section',
                  },
                  {
                    type: 'container',
                    props: { 'data-testid': 'shell-slot' },
                    children: '$children',
                  },
                ],
              },
            ],
          },
          {
            name: 'stat-card',
            type: 'card',
            children: [
              {
                type: 'text',
                element: 'p',
                props: { 'data-testid': 'stat-label' },
                content: '$label',
              },
              {
                type: 'text',
                element: 'p',
                props: { 'data-testid': 'stat-value' },
                content: '$value',
              },
            ],
          },
        ],
        pages: [
          {
            name: 'factures',
            path: '/varendouce/factures',
            components: [
              {
                component: 'varendouce-shell',
                children: [
                  { type: 'text', element: 'h1', content: 'Factures' },
                  { component: 'stat-card', vars: { label: 'Encours', value: '12 480 €' } },
                ],
              },
            ],
          },
          varendoucePage('clients', '/varendouce/clients', 'Clients', '17 clients actifs'),
          {
            name: 'facture',
            path: '/varendouce/factures/:id',
            dataSource: { table: 'factures', mode: 'single', param: 'id' },
            components: [
              {
                component: 'invoice-shell',
                vars: { section: 'Facturation' },
                children: [
                  { type: 'text', element: 'h1', content: 'Facture $record.numero' },
                  { type: 'text', element: 'p', content: 'Client : $record.client' },
                ],
              },
            ],
          },
          {
            name: 'maintenance',
            path: '/varendouce/maintenance',
            components: [
              { component: 'varendouce-shell' },
              {
                type: 'text',
                element: 'p',
                props: { id: 'after-shell' },
                content: 'Retour à 14 h',
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
        "INSERT INTO factures (id, numero, client) VALUES (2, 'F-2026-0042', 'Atelier Marceau')",
      ])

      await test.step('APP-COMPONENTS-SLOT-001: Draw the same shell with each page’s components in its slot', async () => {
        await page.goto('/varendouce/clients')
        await expect(page.getByTestId('varendouce-nav')).toHaveCount(1)
        const content = page.getByTestId('varendouce-content')
        await expect(content.getByRole('heading', { level: 1 })).toHaveText('Clients')
        await expect(content.locator('p')).toHaveText('17 clients actifs')
        await expect(page.locator('body')).not.toContainText('$children')
      })

      await test.step('APP-COMPONENTS-SLOT-002: Read the slotted components in the page’s record scope', async () => {
        await page.goto('/varendouce/factures/2')
        await expect(page.getByTestId('shell-section')).toHaveText('Facturation')
        const slot = page.getByTestId('shell-slot')
        await expect(slot.getByRole('heading', { level: 1 })).toHaveText('Facture F-2026-0042')
        await expect(slot.locator('p')).toHaveText('Client : Atelier Marceau')
      })

      await test.step('APP-COMPONENTS-SLOT-003: Expand a reference among the slotted components', async () => {
        await page.goto('/varendouce/factures')
        const content = page.getByTestId('varendouce-content')
        await expect(content.getByTestId('stat-label')).toHaveText('Encours')
        await expect(content.getByTestId('stat-value')).toHaveText('12 480 €')
      })

      await test.step('APP-COMPONENTS-SLOT-004: Draw the slot empty when placed without children', async () => {
        await page.goto('/varendouce/maintenance')
        const content = page.getByTestId('varendouce-content')
        await expect(content).toBeEmpty()
        await expect(page.locator('#after-shell')).toHaveText('Retour à 14 h')
      })

      await test.step('APP-COMPONENTS-SLOT-005: Refuse children passed to a template without a slot', async () => {
        const statApp = (
          placement: Readonly<Record<string, unknown>>
        ): Parameters<typeof startServerWithSchema>[0] => ({
          name: 'varendouce',
          components: [
            {
              name: 'stat-card',
              type: 'card',
              children: [{ type: 'text', element: 'p', content: '$label' }],
            },
          ],
          pages: [
            {
              name: 'factures',
              path: '/varendouce/factures',
              components: [placement as { readonly component: string }],
            },
          ],
        })
        for (const placement of [
          { component: 'stat-card', vars: { label: 'Encours' }, children: ['12 480 €'] },
          { $ref: 'stat-card', vars: { label: 'Encours' }, children: ['12 480 €'] },
        ]) {
          await expect(
            startServerWithSchema(statApp(placement)),
            JSON.stringify(placement)
          ).rejects.toThrow(/stat-card passes children[\s\S]*has no slot/)
        }
        await startServerWithSchema(
          statApp({ component: 'stat-card', vars: { label: 'Encours' } }),
          { freshDatabase: true }
        )
        await page.goto('/varendouce/factures')
        await expect(page.getByTestId('component-stat-card')).toHaveText('Encours')
      })

      await test.step('APP-COMPONENTS-SLOT-006: Refuse a template that declares two slots', async () => {
        const shellApp = (header: unknown): Parameters<typeof startServerWithSchema>[0] => ({
          name: 'varendouce',
          components: [
            {
              name: 'split-shell',
              type: 'flex',
              children: [
                {
                  type: 'container',
                  element: 'header',
                  props: { id: 'shell-header' },
                  children: header,
                },
                { type: 'container', element: 'main', children: '$children' },
              ],
            },
          ],
          pages: [
            {
              name: 'factures',
              path: '/varendouce/factures',
              components: [{ component: 'split-shell', children: ['42 factures'] }],
            },
          ],
        })
        await expect(startServerWithSchema(shellApp('$children'))).rejects.toThrow(
          /split-shell' declares 2 slots/
        )
        await startServerWithSchema(shellApp([{ type: 'text', content: 'Varendouce' }]), {
          freshDatabase: true,
        })
        await page.goto('/varendouce/factures')
        await expect(page.locator('#shell-header')).toHaveText('Varendouce')
      })

      await test.step('APP-COMPONENTS-SLOT-007: Refuse a slot filled through a value named children', async () => {
        const shellApp = (
          placement: Readonly<Record<string, unknown>>
        ): Parameters<typeof startServerWithSchema>[0] => ({
          name: 'varendouce',
          components: [VARENDOUCE_SHELL],
          pages: [
            {
              name: 'factures',
              path: '/varendouce/factures',
              components: [placement as { readonly component: string }],
            },
          ],
        })
        await expect(
          startServerWithSchema(
            shellApp({ component: 'varendouce-shell', vars: { children: '42 factures' } })
          )
        ).rejects.toThrow(/varendouce-shell passes a value named children/)
        await startServerWithSchema(shellApp({ component: 'varendouce-shell' }), {
          freshDatabase: true,
        })
        await page.goto('/varendouce/factures')
        await expect(page.getByTestId('varendouce-nav')).toBeVisible()
      })

      await test.step('APP-COMPONENTS-SLOT-008: Install the sidebar shell block and fill its main region', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-shell-slot-'))
        try {
          await writeFile(
            join(dir, 'app.yaml'),
            '# Atelier Marceau — the back office\nname: atelier-marceau\ncomponents: []\n',
            'utf-8'
          )
          const installed = await captureCliCommand('library', ['add', 'block/shell-sidebar'], {
            cwd: dir,
          })
          expect(installed.exitCode, installed.stderr).toBe(0)
          const app = await readFile(join(dir, 'app.yaml'), 'utf-8')
          await writeFile(
            join(dir, 'app.yaml'),
            `${app}
pages:
  - name: invoices
    path: /invoices
    components:
      - component: shell-sidebar
        children:
          - type: text
            element: h1
            content: Invoices
`,
            'utf-8'
          )
          const server = await startCliWithConfigFile(join(dir, 'app.yaml'))
          try {
            await page.goto(`${server.url}/invoices`)
            const shell = page.getByTestId('component-shell-sidebar')
            await expect(shell.locator('main')).toHaveCount(0)
            const region = shell
              .locator('div')
              .filter({ has: page.getByRole('heading', { level: 1 }) })
              .filter({ hasNot: page.getByRole('link', { name: 'Invoices' }) })
              .first()
            await expect(region.getByRole('heading', { level: 1 })).toHaveText('Invoices')
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('APP-COMPONENTS-SLOT-009: Fill each named slot from the placement’s slots, and draw one left out empty', async () => {
        await startServerWithSchema(
          {
            name: 'varendouce',
            tables: [
              {
                id: 1,
                name: 'factures',
                fields: [
                  { id: 1, name: 'numero', type: 'single-line-text', required: true },
                  { id: 2, name: 'client', type: 'single-line-text', required: true },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            components: [
              TRAIL_SHELL,
              {
                ...TRAIL_SHELL,
                name: 'section-shell',
                inputs: { ...TRAIL_SHELL.inputs, section: { kind: 'text', required: true } },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    props: { 'data-testid': 'shell-section' },
                    content: '$section',
                  },
                  ...TRAIL_SHELL.children,
                ],
              },
            ],
            pages: [
              {
                name: 'relances',
                path: '/varendouce/relances',
                components: [
                  {
                    component: 'trail-shell',
                    slots: {
                      trail: [
                        {
                          type: 'link',
                          props: { href: '/varendouce/factures' },
                          content: 'Factures',
                        },
                        { type: 'text', element: 'span', content: 'Relances' },
                      ],
                    },
                    children: [{ type: 'text', element: 'h1', content: 'Relances' }],
                  },
                ],
              },
              {
                name: 'accueil',
                path: '/varendouce',
                components: [
                  {
                    component: 'trail-shell',
                    children: [{ type: 'text', element: 'h1', content: 'Tableau de bord' }],
                  },
                ],
              },
              {
                name: 'facture',
                path: '/varendouce/factures/:id',
                dataSource: { table: 'factures', mode: 'single', param: 'id' },
                components: [
                  {
                    component: 'section-shell',
                    vars: { section: 'Facturation' },
                    slots: {
                      trail: [
                        { type: 'text', element: 'span', content: 'Facture $record.numero' },
                        { type: 'text', element: 'span', content: ' — rubrique $section' },
                      ],
                    },
                    children: [{ type: 'text', element: 'h1', content: 'Client' }],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/varendouce/relances')
        const trail = page.getByTestId('shell-trail')
        await expect(trail).toHaveText('FacturesRelances')
        await expect(page.getByTestId('shell-content').getByRole('heading')).toHaveText('Relances')
        await page.goto('/varendouce')
        await expect(page.getByTestId('shell-trail')).toBeEmpty()
        await expect(page.locator('body')).not.toContainText('$slots')
      })

      await test.step('APP-COMPONENTS-SLOT-011: Read a named slot in the page’s scope, never with the template’s inputs', async () => {
        await executeQuery([
          "INSERT INTO factures (id, numero, client) VALUES (1, 'F-2026-0041', 'Boulangerie Lemaire')",
          "INSERT INTO factures (id, numero, client) VALUES (2, 'F-2026-0042', 'Atelier Marceau')",
        ])
        await page.goto('/varendouce/factures/2')
        await expect(page.getByTestId('shell-section')).toHaveText('Facturation')
        const trail = page.getByTestId('shell-trail')
        await expect(trail).toContainText('Facture F-2026-0042')
        await expect(trail).toContainText('rubrique $section')
      })

      await test.step('APP-COMPONENTS-SLOT-010: Refuse a slot the template does not declare, on either side', async () => {
        const shellApp = (
          template: Readonly<Record<string, unknown>>,
          placement: Readonly<Record<string, unknown>>
        ): Parameters<typeof startServerWithSchema>[0] => ({
          name: 'varendouce',
          components: [template],
          pages: [
            {
              name: 'relances',
              path: '/varendouce/relances',
              components: [placement as { readonly component: string }],
            },
          ],
        })
        await expect(
          startServerWithSchema(
            shellApp(TRAIL_SHELL, {
              component: 'trail-shell',
              slots: { actions: [{ type: 'button', content: 'Envoyer les relances' }] },
            })
          )
        ).rejects.toThrow(/trail-shell[\s\S]*actions[\s\S]*not a slot/)
        await expect(
          startServerWithSchema(
            shellApp(
              {
                ...TRAIL_SHELL,
                children: [
                  ...TRAIL_SHELL.children,
                  { type: 'container', element: 'aside', children: '$slots.actions' },
                ],
              },
              { component: 'trail-shell' }
            )
          )
        ).rejects.toThrow(/trail-shell[\s\S]*\$slots\.actions[\s\S]*not declared/)
      })

      await test.step('APP-COMPONENTS-SLOT-012: Start the automation of a button in a named slot for whoever the page shows it to, and for nobody else', async () => {
        await startServerWithSchema(REMINDERS_APP, { freshDatabase: true })
        const press = (automation: string) =>
          page.request.post(`/api/automations/${automation}/form-action`, {
            data: { inputData: {} },
          })
        await createAuthenticatedMember({ email: 'solene@varendouce.example' })
        await page.goto('/varendouce/relances')
        const trail = page.getByTestId('shell-trail')
        await trail.getByRole('button', { name: 'Envoyer les relances' }).click()
        await expect(page.getByText('Relances envoyées')).toBeVisible()
        await expect(trail.getByRole('button')).toHaveCount(1)
        const unknown = await press('no-such-automation')
        expect(unknown.status()).toBe(404)
        for (const answer of [await press('close-month'), await press('write-off')]) {
          expect(answer.status(), answer.url()).toBe(404)
          expect(await answer.json()).toEqual(await unknown.json())
        }
        await createAuthenticatedAdmin({ email: 'margaux@varendouce.example' })
        await page.goto('/varendouce/relances')
        await trail.getByRole('button', { name: 'Clore le mois' }).click()
        await expect(page.getByText('Mois clos')).toBeVisible()
        await trail.getByRole('button', { name: 'Passer en perte' }).click()
        await expect(page.getByText('Facture passée en perte')).toBeVisible()
        const { rows } = await executeQuery('SELECT entry FROM journal ORDER BY id')
        expect(rows).toEqual([{ entry: 'relances' }, { entry: 'mois' }, { entry: 'perte' }])
      })

      await test.step('APP-COMPONENTS-SLOT-014 + APP-COMPONENTS-SLOT-015: Start the automation of a button in the default slot, or in the footer of a card in a named slot, only for whoever the page draws it for', async () => {
        const press = (automation: string) =>
          page.request.post(`/api/automations/${automation}/form-action`, {
            data: { inputData: {} },
          })
        // The admin of the step above is drawn the region, and both buttons of the card
        await page.goto('/varendouce/cloture')
        await page
          .getByTestId('manager-region')
          .getByRole('button', { name: 'Archiver l’exercice' })
          .click()
        await expect(page.getByText('Exercice archivé')).toBeVisible()
        const trail = page.getByTestId('shell-trail')
        await trail.getByRole('button', { name: 'Effacer le brouillon' }).click()
        await expect(page.getByText('Brouillon effacé')).toBeVisible()
        // A member is drawn the card's other button alone
        await createAuthenticatedMember({ email: 'iris@varendouce.example' })
        await page.goto('/varendouce/cloture')
        await trail.getByRole('button', { name: 'Écrire au comptable' }).click()
        await expect(page.getByText('Comptable prévenu')).toBeVisible()
        await expect(trail.getByRole('button')).toHaveCount(1)
        expect(await page.content()).not.toMatch(/archive-year|wipe-draft/)
        const unknown = await press('no-such-automation')
        for (const answer of [await press('archive-year'), await press('wipe-draft')]) {
          expect(answer.status(), answer.url()).toBe(404)
          expect(await answer.json()).toEqual(await unknown.json())
        }
        const { rows } = await executeQuery('SELECT entry FROM journal ORDER BY id OFFSET 3')
        expect(rows).toEqual([
          { entry: 'archives' },
          { entry: 'brouillon' },
          { entry: 'comptable' },
        ])
      })
    }
  )
})
