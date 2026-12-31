/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for description-list entries drawn from a record field
 *
 * User Story: US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD
 * Source: src/domain/models/app/pages/components/component-types/display/description-list.ts
 *
 * A record sidebar: a status, a due date and an owner, each drawn BY ITS TYPE
 * (a chip, a formatted date, a name) rather than as the raw stored value; and
 * an empty one drawn as a muted em dash, the way a record-field draws it, in
 * whatever language the page is in. The raw values (`2026-11-03`, `in_review`)
 * are asserted absent, because printing them is exactly what `field` replaces.
 */

const tasksApp = {
  name: 'task-desk',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: [
            { value: 'in_review', label: 'In review', color: '#2563EB' },
            { value: 'done', label: 'Done', color: '#16A34A' },
          ],
        },
        { id: 3, name: 'due_date', type: 'date' as const },
        { id: 4, name: 'reviewer', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'task',
      path: '/tasks/:id',
      meta: { lang: 'en-GB', title: 'Task', description: 'One task' },
      dataSource: { table: 'tasks', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Task details' },
          items: [
            { term: 'Status', field: 'status' },
            { term: 'Due', field: 'due_date' },
            { term: 'Reviewer', field: 'reviewer' },
          ],
        },
      ],
    },
  ],
}

/**
 * A sync log read twice: a grid column with a format, and a record page whose
 * description-list text details name the same format (`-006`).
 */
const syncLogApp = (): AppEncoded => ({
  name: 'sync-log',
  tables: [
    {
      id: 1,
      name: 'syncs',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' },
        { id: 2, name: 'started_at', type: 'datetime' },
        { id: 3, name: 'elapsed_ms', type: 'integer' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'syncs',
      path: '/syncs',
      meta: { lang: 'en-US', title: 'Syncs', description: 'Every sync' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'syncs-grid' },
          dataSource: { table: 'syncs' },
          columns: [
            { field: 'source' },
            { field: 'started_at', format: 'day-relative-time' },
            { field: 'elapsed_ms', format: 'duration' },
          ],
        },
      ],
    },
    {
      name: 'sync',
      path: '/syncs/:id',
      meta: { lang: 'en-US', title: 'Sync', description: 'One sync' },
      dataSource: { table: 'syncs', mode: 'single', param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Sync details' },
          items: [
            { term: 'Started', detail: '$record.started_at', format: 'day-relative-time' },
            { term: 'Took', detail: '$record.elapsed_ms', format: 'duration' },
            { term: 'Took (raw)', detail: '$record.elapsed_ms' },
          ],
        },
      ],
    },
  ],
})

/** The muted foreground a record-field paints an empty value in. */
const MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * The same task sidebar on a French-only app (`-002`): an empty entry must not fall back to an
 * English word the page never declared.
 */
const frenchTasksApp = {
  ...tasksApp,
  name: 'bureau-des-taches',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
  },
  tables: [
    {
      id: 1,
      name: 'tasks',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: [
            { value: 'in_review', label: 'En relecture', color: '#2563EB' },
            { value: 'done', label: 'Terminé', color: '#16A34A' },
          ],
        },
        { id: 3, name: 'due_date', type: 'date' as const },
        { id: 4, name: 'reviewer', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'tache',
      path: '/taches/:id',
      meta: { lang: 'fr-FR', title: 'Tâche', description: 'Une tâche' },
      dataSource: { table: 'tasks', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Détails de la tâche' },
          items: [
            { term: 'Statut', field: 'status' },
            { term: 'Date estimée', field: 'due_date' },
            { term: 'Relecteur', field: 'reviewer' },
          ],
        },
      ],
    },
  ],
}

/**
 * A quote whose total is a formula declaring itself an amount in euros
 * (`-005`). The quotes grid on its own page draws the same total and is the control: a table
 * already formats it.
 */
const quotesApp = {
  name: 'devis',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'days', type: 'integer' as const },
        { id: 3, name: 'daily_rate', type: 'currency' as const, currency: 'EUR' },
        {
          id: 4,
          name: 'total',
          type: 'formula' as const,
          formula: 'days * daily_rate',
          resultType: 'number' as const,
          format: 'currency' as const,
          currency: 'EUR',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'devis',
      path: '/devis/:id',
      meta: { lang: 'fr-FR', title: 'Devis', description: 'Un devis' },
      dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Détails du devis' },
          items: [
            { term: 'Client', field: 'client' },
            { term: 'Total', field: 'total' },
          ],
        },
      ],
    },
    {
      name: 'liste-des-devis',
      path: '/devis',
      meta: { lang: 'fr-FR', title: 'Les devis', description: 'Tous les devis' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'quotes-grid' },
          dataSource: { table: 'quotes' },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'total', label: 'Total' },
          ],
        },
      ],
    },
  ],
}

/**
 * A catalogue item tagged with several colours (`-003`). The two engines store a
 * multi-select differently — PostgreSQL an array, SQLite its JSON text — and the
 * entry must draw the same chips from both. The `detail` entry beside it prints
 * the labels as a sentence and is the control.
 */
const catalogueApp = {
  name: 'repro-multiselect',
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tags',
          type: 'multi-select' as const,
          options: [
            { value: 'red', label: 'Rouge' },
            { value: 'blue', label: 'Bleu' },
          ],
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'item',
      path: '/items/:id',
      meta: { lang: 'en-GB', title: 'Item', description: 'One catalogue item' },
      dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Item details' },
          items: [
            { term: 'Colours', field: 'tags' },
            { term: 'Colours in a sentence', detail: '$record.tags' },
          ],
        },
      ],
    },
  ],
}

/**
 * A contact page in two languages whose option labels are `$t:` keys (`-019`).
 * The last entry prints the same status as text and is the control: page text reads an option's
 * label in the page language.
 */
const contactsApp: AppEncoded = {
  name: 'contact-book',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: {
        'status.prospect': 'Prospect',
        'status.customer': 'Customer',
        'tag.fair': 'Trade fair',
        'tag.newsletter': 'Newsletter',
      },
      fr: {
        'status.prospect': 'À convaincre',
        'status.customer': 'Client',
        'tag.fair': 'Salon professionnel',
        'tag.newsletter': 'Lettre d’information',
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'contacts',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'prospect', label: '$t:status.prospect', color: '#2563EB' },
            { value: 'customer', label: '$t:status.customer', color: '#16A34A' },
          ],
        },
        {
          id: 3,
          name: 'tags',
          type: 'multi-select',
          options: [
            { value: 'fair', label: '$t:tag.fair' },
            { value: 'newsletter', label: '$t:tag.newsletter' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'contact',
      path: '/contacts/:id',
      meta: { title: 'Contact', description: 'One contact' },
      dataSource: { table: 'contacts', mode: 'single', param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Contact details' },
          items: [
            { term: 'Name', field: 'name' },
            { term: 'Status', field: 'status' },
            { term: 'Tags', field: 'tags' },
            { term: 'Status in a sentence', detail: '$record.status' },
          ],
        },
      ],
    },
  ],
}

/** The insert of one red-and-blue item, in the spelling its engine stores. */
const tagsLiteral = (dialect: 'sqlite' | 'postgres'): string =>
  dialect === 'sqlite' ? `'["red","blue"]'` : "ARRAY['red', 'blue']"

test.describe('US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD: Description list from record fields', () => {
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-001: should draw each field detail by its type, not as the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a task in review, due 3 November 2026
      await startServerWithSchema(tasksApp)
      await executeQuery(
        "INSERT INTO tasks (id, title, status, due_date, reviewer) VALUES (100, 'Proof the catalogue', 'in_review', '2026-11-03', 'Paul Morel')"
      )

      // WHEN: the task page loads
      await page.goto('/tasks/100')

      // THEN: the status reads as its label, the date in the page language, the reviewer by name
      const details = page.getByRole('list', { name: 'Task details' }).or(page.locator('dl'))
      await expect(details).toContainText('In review')
      await expect(details).toContainText('3 Nov 2026')
      await expect(details).toContainText('Paul Morel')
      await expect(details).not.toContainText('in_review')
      await expect(details).not.toContainText('2026-11-03')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-002: should draw an empty field as a muted em dash and keep its row, on a page in any language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a French-only app whose task sidebar lists the estimated date,
      // and a task that has none
      await startServerWithSchema(frenchTasksApp)
      await executeQuery(
        "INSERT INTO tasks (id, title, status, due_date, reviewer) VALUES (101, 'Commander le papier', 'done', NULL, 'Paul Morel')"
      )

      // WHEN: the page loads
      await page.goto('/taches/101')

      // THEN: the three rows are drawn, and the empty date reads as an em dash
      // in the muted foreground — the way a record-field draws an empty value
      await expect(page.locator('dl dt')).toHaveCount(3)
      const empty = page.locator('dl dd').nth(1)
      await expect(empty).toHaveText('—')
      await expectTokenBound(empty, 'color', MUTED_FOREGROUND)

      // AND: no English placeholder reaches the French reader
      await expect(page.locator('dl')).not.toContainText('Not set')

      // AND (control): the filled entries still read by their type
      await expect(page.locator('dl dd').nth(0)).toHaveText('Terminé')
      await expect(page.locator('dl dd').nth(2)).toHaveText('Paul Morel')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-003: should draw a multi-select field entry as one chip per option label, on SQLite and PostgreSQL alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a catalogue item tagged red and blue on this engine, whose
        // record page lists its colours through a `field:` entry
        await startServerWithSchema(catalogueApp, { databaseEngine: dialect })
        await executeQuery(
          `INSERT INTO items (id, title, tags) VALUES (100, 'Linen notebook', ${tagsLiteral(dialect)})`
        )

        // WHEN: the item page loads
        await page.goto('/items/100')

        // THEN: the field entry draws one chip per chosen option, by its label
        const colours = page.locator('dl dd').first()
        await expect(colours.locator('[data-description-chip]'), dialect).toHaveText([
          'Rouge',
          'Bleu',
        ])

        // AND: the stored values never reach the reader
        await expect(colours, dialect).not.toContainText('red')
        await expect(colours, dialect).not.toContainText('[')

        // AND (control): the `detail` entry prints the same labels as a sentence
        await expect(page.locator('dl dd').nth(1), dialect).toHaveText('Rouge and Bleu')
      }
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-005: should format a formula field the way its definition says — a currency formula as an amount in the page language, as a table cell reads it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a three-day quote at 100 € a day, whose total is a formula
      // declaring `resultType: number`, `format: currency`, `currency: EUR`
      await startServerWithSchema(quotesApp)
      await executeQuery(
        "INSERT INTO quotes (id, client, days, daily_rate) VALUES (100, 'Atelier Nord', 3, 100)"
      )
      const amount = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(300)
      )

      // AND (control): the quotes grid already reads the total as an amount
      await page.goto('/devis')
      const row = page
        .getByTestId('quotes-grid')
        .getByRole('row')
        .filter({ hasText: 'Atelier Nord' })
      await expect(row.locator('[data-field="total"]')).toHaveText(amount)

      // WHEN: the quote page loads
      await page.goto('/devis/100')

      // THEN: the description list reads the total as the same amount, never the bare number
      const total = page.locator('dl dd').nth(1)
      await expect(total).toHaveText(amount)
      await expect(total).not.toHaveText('300')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-006: should draw a text detail in the format it names, the way a grid column with the same format reads the same value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a sync log whose page reads the same instant and the same
      // elapsed time twice — once through a grid column with a format, once as
      // a description-list text detail naming that format
      await startServerWithSchema(syncLogApp())
      await executeQuery(
        "INSERT INTO syncs (id, source, started_at, elapsed_ms) VALUES (100, 'Pennylane', '2025-12-30T09:15:00Z', 1400)"
      )

      // AND (control): the grid reads them in its formats
      await page.goto('/syncs')
      const row = page.getByTestId('syncs-grid').getByRole('row').filter({ hasText: 'Pennylane' })
      const gridStarted = (await row.locator('[data-field="started_at"]').textContent())?.trim()
      expect(gridStarted).toMatch(/^Dec 30, 2025, \d{2}:\d{2}$/)
      await expect(row.locator('[data-field="elapsed_ms"]')).toHaveText('1.4 s')

      // WHEN: the sync's page loads
      await page.goto('/syncs/100')

      // THEN: the formatted details read exactly as the grid cells do
      const details = page.locator('dl')
      const started = details.locator('dd').nth(0)
      const elapsed = details.locator('dd').nth(1)
      await expect(started).toHaveText(gridStarted ?? '')
      await expect(elapsed).toHaveText('1.4 s')

      // AND (control): the same value with no format reads as the bare value, so the format is what
      // makes the difference
      await expect(details.locator('dd').nth(2)).not.toHaveText('1.4 s')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-019: should draw a select entry’s chips by their option labels in the page language when a label is a translation key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a contact who is a prospect tagged trade fair and newsletter, in
      // an app in English and French whose option labels are translation keys
      await startServerWithSchema(contactsApp)
      await executeQuery(
        `INSERT INTO contacts (id, name, status, tags) VALUES (100, 'Nora Feld', 'prospect', ARRAY['fair', 'newsletter'])`
      )

      for (const { path, status, tags } of [
        { path: '/en/contacts/100', status: 'Prospect', tags: ['Trade fair', 'Newsletter'] },
        {
          path: '/fr/contacts/100',
          status: 'À convaincre',
          tags: ['Salon professionnel', 'Lettre d’information'],
        },
      ]) {
        // WHEN: the contact's page loads in this language
        await page.goto(path)

        // THEN: the status is one chip and the tags one chip each, by the
        // option's label in the page language
        const details = page.locator('dl dd')
        await expect(details.nth(1).locator('[data-description-chip]')).toHaveText([status])
        await expect(details.nth(2).locator('[data-description-chip]')).toHaveText(tags)

        // AND (control): the text entry over the same field already reads so
        await expect(details.nth(3)).toHaveText(status)

        // AND: no key reaches the reader
        await expect(page.locator('dl')).not.toContainText('$t:')
      }
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION: a reader scans a record’s facts drawn by their types',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
    }) => {
      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-001: values drawn by type', async () => {
        await startServerWithSchema(tasksApp)
        await executeQuery(
          "INSERT INTO tasks (id, title, status, due_date, reviewer) VALUES (100, 'Proof the catalogue', 'in_review', '2026-11-03', 'Paul Morel'), (101, 'Order paper', 'done', '2026-10-20', NULL)"
        )
        await page.goto('/tasks/100')
        await expect(page.locator('dl')).toContainText('In review')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-002: an empty value reads as a muted em dash, in any page language', async () => {
        await page.goto('/tasks/101')
        await expect(page.locator('dl dd').nth(2)).toHaveText('—')
        await expectTokenBound(page.locator('dl dd').nth(2), 'color', MUTED_FOREGROUND)
        await expect(page.locator('dl')).not.toContainText('Not set')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-005: a currency formula reads as an amount in the page language', async () => {
        await startServerWithSchema(quotesApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO quotes (id, client, days, daily_rate) VALUES (100, 'Atelier Nord', 3, 100)"
        )
        const amount = await page.evaluate(() =>
          new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(300)
        )
        await page.goto('/devis/100')
        await expect(page.locator('dl dd').nth(1)).toHaveText(amount)
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-006: a text detail naming a format reads as the grid cell does', async () => {
        await startServerWithSchema(syncLogApp(), { freshDatabase: true })
        await executeQuery(
          "INSERT INTO syncs (id, source, started_at, elapsed_ms) VALUES (100, 'Pennylane', '2025-12-30T09:15:00Z', 1400)"
        )
        await page.goto('/syncs')
        const row = page.getByTestId('syncs-grid').getByRole('row').filter({ hasText: 'Pennylane' })
        const gridStarted = (await row.locator('[data-field="started_at"]').textContent())?.trim()
        await page.goto('/syncs/100')
        const details = page.locator('dl dd')
        await expect(details.nth(0)).toHaveText(gridStarted ?? '')
        await expect(details.nth(1)).toHaveText('1.4 s')
        await expect(details.nth(2)).not.toHaveText('1.4 s')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-019: a select entry’s chips read by their option labels in the page language', async () => {
        await startServerWithSchema(contactsApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO contacts (id, name, status, tags) VALUES (100, 'Nora Feld', 'prospect', ARRAY['fair', 'newsletter'])`
        )
        for (const { path, status, tags } of [
          { path: '/en/contacts/100', status: 'Prospect', tags: ['Trade fair', 'Newsletter'] },
          {
            path: '/fr/contacts/100',
            status: 'À convaincre',
            tags: ['Salon professionnel', 'Lettre d’information'],
          },
        ]) {
          await page.goto(path)
          const details = page.locator('dl dd')
          await expect(details.nth(1).locator('[data-description-chip]')).toHaveText([status])
          await expect(details.nth(2).locator('[data-description-chip]')).toHaveText(tags)
          await expect(page.locator('dl')).not.toContainText('$t:')
        }
      })

      // ── Story: APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-2 ──
      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-2 + APP-PAGES-DESCRIPTION-LIST-FIELD-003: a reader sees the colours of an item as one labelled chip per option on both engines', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(catalogueApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await executeQuery(
            `INSERT INTO items (id, title, tags) VALUES (100, 'Linen notebook', ${tagsLiteral(dialect)})`
          )
          await page.goto('/items/100')
          await expect(
            page.locator('dl dd').first().locator('[data-description-chip]'),
            dialect
          ).toHaveText(['Rouge', 'Bleu'])
        }
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-007: a multiple-attachments field reads as one serving link per file', async () => {
        await startServerWithSchema(projectsApp, { databaseEngine: 'sqlite', freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
        const id = await createProject(page, DELIVERABLES)
        for (const path of ['/projets/les-tilleuls', `/fiches/${id}`]) {
          await page.goto(path)
          const deliverables = page.locator('dl dd').nth(1)
          const links = deliverables.locator('a')
          await expect(links, path).toHaveCount(2)
          await expect(links.nth(0), path).toHaveText(/plan-masse\.pdf$/)
          await expect(links.nth(1), path).toHaveText(/devis-signe\.pdf$/)
          await expect(deliverables, path).not.toContainText('[')
          for (const [index, file] of DELIVERABLES.entries()) {
            const served = await page.request.get(
              (await links.nth(index).getAttribute('href')) ?? ''
            )
            expect(served.status(), `${path} ${file.name}`).toBe(200)
          }
        }
      })

      // Same boot as 007: the project created with its two uploads
      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-010: each uploaded file is named after the file, not its storage key', async () => {
        const { rows } = await executeQuery("SELECT id FROM projects WHERE slug = 'les-tilleuls'")
        const id = String(rows[0]?.id)
        await page.goto(`/livrables/${id}`)
        await expectLinksNamed(page, ['plan-masse.pdf', 'devis-signe.pdf'])
        for (const component of ['record-field', 'description-list'] as const) {
          const links = deliverableLinks(page, component)
          for (const [index, file] of DELIVERABLES.entries()) {
            const served = await page.request.get(
              (await links.nth(index).getAttribute('href')) ?? ''
            )
            expect(served.status(), `${component} ${file.name}`).toBe(200)
          }
        }
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-009: a many-to-many field reads as each linked record’s name', async () => {
        await startServerWithSchema(projectsApp, {
          databaseEngine: 'postgres',
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
        const id = await createProject(page, [])
        for (const name of PROJECT_MEMBERS) {
          const member = await page.request.post('/api/tables/members/records', {
            data: { name, projects: [id] },
          })
          expect(member.status(), await member.text()).toBe(201)
        }
        await page.request.post('/api/tables/members/records', { data: { name: OTHER_MEMBER } })
        for (const path of ['/projets/les-tilleuls', `/fiches/${id}`]) {
          await page.goto(path)
          const team = page.locator('dl dd').nth(2)
          for (const name of PROJECT_MEMBERS) await expect(team, path).toContainText(name)
          await expect(team, path).not.toContainText(OTHER_MEMBER)
        }
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-008: an empty multiple-attachments field reads as the muted em dash', async () => {
        await startServerWithSchema(projectsApp, { databaseEngine: 'sqlite', freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
        const id = await createProject(page, [])
        await page.goto(`/fiches/${id}`)
        await expect(page.locator('dl dd').nth(1)).toHaveText('—')
        await expectTokenBound(page.locator('dl dd').nth(1), 'color', MUTED_FOREGROUND)
      })

      // Same boot as 008: the empty project gets a stored upload and a plain key
      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-011: a name stored with the file, and a key with no upload prefix, read as themselves', async () => {
        const { rows } = await executeQuery("SELECT id FROM projects WHERE slug = 'les-tilleuls'")
        const id = String(rows[0]?.id)
        await executeQuery(
          `UPDATE projects SET deliverables = '[{"name":"Notice architecturale.pdf","url":"https://cdn.atelier-projets.example/notices/7f3a.pdf"},"charte-graphique.pdf"]' WHERE id = ${id}`
        )
        await page.goto(`/livrables/${id}`)
        await expectLinksNamed(page, ['Notice architecturale.pdf', 'charte-graphique.pdf'])
        await expect(deliverableLinks(page, 'record-field').nth(1)).toHaveAttribute(
          'href',
          '/api/buckets/livrables/files/charte-graphique.pdf'
        )
      })

      // ── Story: APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-3 ──
      {
        const { user } =
          await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-3: a reader sees who a request is assigned to and which project it belongs to', async () => {
            await startServerWithSchema(requestsApp, { freshDatabase: true })
            const member = await createAuthenticatedMember({
              email: 'camille.dubois@example.com',
              name: 'Camille Dubois',
            })
            await executeQuery([
              "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
              `INSERT INTO requests (id, title, assignee, project) VALUES (100, 'Rename the export', '${member.user.id}', 3)`,
            ])
            await page.goto('/requests/100')
            return member
          })

        await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-004: the assignee and the project read by name', async () => {
          const details = page.locator('dl dd')
          await expect(details.nth(0)).toContainText('Camille Dubois')
          await expect(details.nth(0)).not.toContainText(user.id)
          await expect(details.nth(1)).toHaveText('Atlas')
        })
      }

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-012: one page draws a record of any table, its fields derived', async () => {
        await startServerWithSchema(bakeryApp, { freshDatabase: true })
        for (const statement of BAKERY_SEED) await executeQuery(statement)
        await createAuthenticatedAdmin(BAKERY_ADMIN)
        await page.goto('/records/suppliers/1')
        expect(await termsOf(page, 'Record details')).toEqual([
          'Name',
          'City',
          'Website',
          'Payment terms',
        ])
        await page.goto('/records/products/1')
        expect(await termsOf(page, 'Record details')).toEqual(['Title', 'Price', 'Organic'])
        await expect(detailOf(page, 'Record details', 'Organic')).toHaveText('Yes')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-014: the derived fields follow the named pairs, the named field once', async () => {
        await page.goto('/suppliers/1')
        expect(await termsOf(page, 'Supplier details')).toEqual([
          'Supplier',
          'City',
          'Website',
          'Payment terms',
        ])
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-015: $record._title heads the page with the record’s name', async () => {
        await page.goto('/records/products/1')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Country loaf')
        await executeQuery("INSERT INTO products (id, title, price) VALUES (2, '', 3.1)")
        await page.goto('/records/products/2')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('2')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-016: an unknown table or record is the page’s 404', async () => {
        expect((await page.goto('/records/invoices/1'))?.status()).toBe(404)
        expect((await page.goto('/records/suppliers/999'))?.status()).toBe(404)
        expect((await page.goto('/records/suppliers/1'))?.status()).toBe(200)
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-013: a field the reader may not read draws no pair', async () => {
        await createAuthenticatedMember(BAKERY_MEMBER)
        await page.goto('/records/suppliers/1')
        expect(await termsOf(page, 'Record details')).toEqual(['Name', 'City', 'Website'])
        await expect(page.getByText('Thirty days, end of month.')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-018: a write-only field reads « Set » or « Not set », never its value', async () => {
        await startServerWithSchema(portalsApp, { freshDatabase: true })
        await executeQuery(PORTALS_SEED)
        await createAuthenticatedAdmin(BAKERY_ADMIN)
        await page.goto('/records/portals/1')
        expect(await termsOf(page, 'Record details')).toEqual(['Supplier', 'Portal password'])
        await expect(detailOf(page, 'Record details', 'Portal password')).toHaveText('Set')
        expect(await page.content()).not.toContain('flour-2026!')
        await page.goto('/records/portals/2')
        await expect(detailOf(page, 'Record details', 'Portal password')).toHaveText('Not set')
      })

      await test.step('APP-PAGES-DESCRIPTION-LIST-FIELD-017: a derived list with no record, or derived twice, is refused at boot', async () => {
        const unbound = {
          ...bakeryApp,
          pages: [
            {
              name: 'about',
              path: '/about',
              meta: { lang: 'en-GB', title: 'About', description: 'About the bakery' },
              components: [{ type: 'description-list', items: [{ fieldsFrom: 'table' as const }] }],
            },
          ],
        }
        await expect(startServerWithSchema(unbound)).rejects.toThrow(
          /about[\s\S]*fieldsFrom|fieldsFrom[\s\S]*about/
        )
        const twice = {
          ...bakeryApp,
          pages: [
            {
              ...anyRecordPage,
              components: [
                {
                  type: 'description-list',
                  items: [{ fieldsFrom: 'table' as const }, { fieldsFrom: 'table' as const }],
                },
              ],
            },
          ],
        }
        await expect(startServerWithSchema(twice)).rejects.toThrow(/fieldsFrom/)
      })
    }
  )
})

// ============================================================================
// A person and a linked record read by name (APP-PAGES-DESCRIPTION-LIST-FIELD-004)
//
// A `user` field stores an account id and a `relationship` field the linked
// row's id. Drawn by its type, each reads as what a person recognises — the
// account's name, the linked record's display field — the way the grid and the
// record picker already show them.
// ============================================================================

/** A request page whose facts name its assignee and its project. */
const requestsApp = {
  name: 'request-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'requests',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'user' as const },
        {
          id: 3,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'request',
      path: '/requests/:id',
      meta: { lang: 'en-GB', title: 'Request', description: 'One request' },
      dataSource: { table: 'requests', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Request details' },
          items: [
            { term: 'Assignee', field: 'assignee' },
            { term: 'Project', field: 'project' },
            // CONTROL: a plain text field reads as itself.
            { term: 'Title', field: 'title' },
          ],
        },
      ],
    },
  ],
}

type DeskFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
> & { readonly page: Page }

/** APP-PAGES-DESCRIPTION-LIST-FIELD-004, shared by the @spec and the red rollup. */
const expectPersonAndLinkReadByName = async ({
  page,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedMember,
}: DeskFixtures) => {
  // GIVEN: a request assigned to Camille Dubois, on the Atlas project (id 3)
  await startServerWithSchema(requestsApp)
  const { user } = await createAuthenticatedMember({
    email: 'camille.dubois@example.com',
    name: 'Camille Dubois',
  })
  await executeQuery([
    "INSERT INTO projects (id, name) VALUES (3, 'Atlas')",
    `INSERT INTO requests (id, title, assignee, project) VALUES (100, 'Rename the export', '${user.id}', 3)`,
  ])

  // WHEN: Camille opens the request
  await page.goto('/requests/100')

  // THEN (control): the title reads as itself
  const details = page.locator('dl dd')
  await expect(details.nth(2)).toHaveText('Rename the export')

  // AND: the assignee reads as her name, never her account id
  await expect(details.nth(0)).toContainText('Camille Dubois')
  await expect(details.nth(0)).not.toContainText(user.id)

  // AND: the project reads as its name, never the stored id
  await expect(details.nth(1)).toHaveText('Atlas')
}

test.describe('US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD: a person and a linked record by name', () => {
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-004: should draw a user field as the person’s name and a relationship field as the linked record’s display field, never the stored id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedMember, page }) => {
      // GIVEN: a request assigned to Camille on the Atlas project
      // WHEN: its page loads
      // THEN: the entries read Camille Dubois and Atlas, not her id and 3
      await expectPersonAndLinkReadByName({
        page,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )
})

// ============================================================================
// Files and many-to-many links in a description list
//
// A `multiple-attachments` value uploaded with its record is stored as a key list, and a
// many-to-many field stores nothing on the record itself. Drawn by their type, both read as what
// the record holds: one link per file, one name per link.
// ============================================================================

/** A project's deliverables, uploaded inline with the project. */
const DELIVERABLES = [
  { name: 'plan-masse.pdf', bytes: Buffer.from('%PDF-1.4\n% Plan masse - Les Tilleuls\n%%EOF\n') },
  {
    name: 'devis-signe.pdf',
    bytes: Buffer.from('%PDF-1.4\n% Devis signe - Les Tilleuls\n%%EOF\n'),
  },
] as const

/** The members a project links through a many-to-many field, and one it does not. */
const PROJECT_MEMBERS = ['Alice Moreau', 'Bruno Lefèvre', 'Chloé Garnier'] as const
const OTHER_MEMBER = 'Damien Roux'

/**
 * An architecture practice's projects, read on a collection page per slug and
 * on a page bound to one project by id, each through a description list.
 */
const projectsApp = {
  name: 'atelier-projets',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'livrables',
      permissions: { upload: ['admin'], download: ['admin', 'member'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'projects',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-many' as const,
          reciprocalField: 'team',
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const, required: true, unique: true },
        { id: 3, name: 'deliverables', type: 'multiple-attachments' as const, bucket: 'livrables' },
        {
          id: 4,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'members',
          relationType: 'many-to-many' as const,
          reciprocalField: 'projects',
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projets/:slug',
      meta: { lang: 'fr-FR', title: 'Projet', description: 'Un projet' },
      collection: { table: 'projects', slugField: 'slug' },
      components: [
        {
          type: 'description-list' as const,
          props: { 'aria-label': 'Fiche projet' },
          items: [
            { term: 'Projet', field: 'name' },
            { term: 'Livrables', field: 'deliverables' },
            { term: 'Équipe', field: 'team' },
          ],
        },
      ],
    },
    {
      name: 'project-files',
      path: '/livrables/:id',
      meta: { lang: 'fr-FR', title: 'Livrables', description: 'Les livrables d’un projet' },
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'record-field' as const,
          props: { field: 'deliverables', 'data-testid': 'deliverables-field' },
        },
        {
          type: 'description-list' as const,
          props: { 'aria-label': 'Livrables du projet' },
          items: [{ term: 'Livrables', field: 'deliverables' }],
        },
      ],
    },
    {
      name: 'project-by-id',
      path: '/fiches/:id',
      meta: { lang: 'fr-FR', title: 'Fiche', description: 'Une fiche projet' },
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list' as const,
          props: { 'aria-label': 'Fiche projet' },
          items: [
            { term: 'Projet', field: 'name' },
            { term: 'Livrables', field: 'deliverables' },
            { term: 'Équipe', field: 'team' },
          ],
        },
      ],
    },
  ],
}

/** Create the project through the records API, its deliverables inline. Returns its id. */
async function createProject(
  page: Page,
  deliverables: readonly { readonly name: string; readonly bytes: Buffer }[]
): Promise<string> {
  const created = await page.request.post('/api/tables/projects/records', {
    data: {
      name: 'Résidence Les Tilleuls',
      slug: 'les-tilleuls',
      ...(deliverables.length > 0 && {
        deliverables: deliverables.map((file) => ({
          name: file.name,
          content: file.bytes.toString('base64'),
          mimeType: 'application/pdf',
        })),
      }),
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: number | string }).id)
}

/** The links one component draws for the deliverables on `/livrables/:id`. */
const deliverableLinks = (page: Page, component: 'record-field' | 'description-list') =>
  component === 'record-field'
    ? page.getByTestId('deliverables-field').locator('a')
    : page.getByRole('definition').locator('a')

/** Each component on the page names its links `names`, in order, and never by a key. */
async function expectLinksNamed(page: Page, names: readonly string[]): Promise<void> {
  for (const component of ['record-field', 'description-list'] as const) {
    const links = deliverableLinks(page, component)
    await expect(links, component).toHaveText([...names])
  }
}

/** Each engine the deliverables are read on, SQLite first: it stores the list as JSON text. */
const PROJECT_ENGINES = ['sqlite', 'postgres'] as const

test.describe('US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD: files and many-to-many links', () => {
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-007: should draw a multiple-attachments field uploaded with its record as one named link per file, each serving its file, on a collection page and on a page bound to one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const engine of PROJECT_ENGINES) {
        // GIVEN: a project created with its site plan and its signed quote inline
        await startServerWithSchema(projectsApp, { databaseEngine: engine })
        await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
        const id = await createProject(page, DELIVERABLES)

        for (const path of ['/projets/les-tilleuls', `/fiches/${id}`]) {
          // WHEN: Alice opens the project
          await page.goto(path)

          // THEN (control): the list is bound to the project
          const details = page.locator('dl dd')
          await expect(details.nth(0), `${engine} ${path}`).toHaveText('Résidence Les Tilleuls')

          // AND: the deliverables entry is one link per file, each named after it
          const deliverables = details.nth(1)
          const links = deliverables.locator('a')
          await expect(links, `${engine} ${path}`).toHaveCount(2)
          await expect(links.nth(0), `${engine} ${path}`).toHaveText(/plan-masse\.pdf$/)
          await expect(links.nth(1), `${engine} ${path}`).toHaveText(/devis-signe\.pdf$/)

          // AND: never the stored list as text
          await expect(deliverables, `${engine} ${path}`).not.toContainText('[')

          // AND: each link serves its own file
          for (const [index, file] of DELIVERABLES.entries()) {
            const served = await page.request.get(
              (await links.nth(index).getAttribute('href')) ?? ''
            )
            expect(served.status(), `${engine} ${path} ${file.name}`).toBe(200)
            expect(Buffer.from(await served.body()).equals(file.bytes)).toBe(true)
          }
        }
      }
    }
  )

  // A guard, on SQLite and PostgreSQL alike: an empty list is drawn as the dash.
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-008: should draw an empty multiple-attachments field as the muted em dash, on a collection page and on a page bound to one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      for (const engine of PROJECT_ENGINES) {
        // GIVEN: a project created with no deliverables yet
        await startServerWithSchema(projectsApp, { databaseEngine: engine })
        await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
        const id = await createProject(page, [])

        for (const path of ['/projets/les-tilleuls', `/fiches/${id}`]) {
          // WHEN: Alice opens the project
          await page.goto(path)

          // THEN: the deliverables entry reads as the muted em dash, with no link
          const deliverables = page.locator('dl dd').nth(1)
          await expect(deliverables, `${engine} ${path}`).toHaveText('—')
          await expectTokenBound(deliverables, 'color', MUTED_FOREGROUND)
          await expect(deliverables.locator('a'), `${engine} ${path}`).toHaveCount(0)
        }
      }
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-009: should draw a many-to-many field as each linked record’s display field, on a collection page and on a page bound to one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the Tilleuls project, its team of three linked from each
      // member's side, and a member on no project
      await startServerWithSchema(projectsApp)
      await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
      const id = await createProject(page, [])
      for (const name of PROJECT_MEMBERS) {
        const member = await page.request.post('/api/tables/members/records', {
          data: { name, projects: [id] },
        })
        expect(member.status(), await member.text()).toBe(201)
      }
      const other = await page.request.post('/api/tables/members/records', {
        data: { name: OTHER_MEMBER },
      })
      expect(other.status(), await other.text()).toBe(201)

      for (const path of ['/projets/les-tilleuls', `/fiches/${id}`]) {
        // WHEN: Alice opens the project
        await page.goto(path)

        // THEN: the team entry names the three linked members, and only those
        const team = page.locator('dl dd').nth(2)
        for (const name of PROJECT_MEMBERS) await expect(team, path).toContainText(name)
        await expect(team, path).not.toContainText(OTHER_MEMBER)

        // AND: it is neither the empty dash nor the stored ids
        await expect(team, path).not.toHaveText('—')
        await expect(team, path).not.toContainText('[')
      }
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-010: should name each attachment link a record-field and a description-list draw after the uploaded file, not its storage key, as the grid names it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a project created with its site plan and its signed quote inline,
      // which the record stores as upload keys (`<uuid>-plan-masse.pdf`)
      await startServerWithSchema(projectsApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
      const id = await createProject(page, DELIVERABLES)
      const stored = await executeQuery(`SELECT deliverables FROM projects WHERE id = ${id}`)
      expect(String(stored.rows[0]?.deliverables)).toMatch(
        /[0-9a-f]{8}-[0-9a-f-]{27}-plan-masse\.pdf/
      )

      // WHEN: Alice opens the page listing the project's deliverables
      await page.goto(`/livrables/${id}`)

      // THEN: the record-field and the description-list both name each link
      // after its file, exactly, with no trace of the storage key
      await expectLinksNamed(page, ['plan-masse.pdf', 'devis-signe.pdf'])

      // AND: each link still serves its own file
      for (const component of ['record-field', 'description-list'] as const) {
        const links = deliverableLinks(page, component)
        for (const [index, file] of DELIVERABLES.entries()) {
          const served = await page.request.get((await links.nth(index).getAttribute('href')) ?? '')
          expect(served.status(), `${component} ${file.name}`).toBe(200)
          expect(Buffer.from(await served.body()).equals(file.bytes)).toBe(true)
        }
      }
    }
  )

  // A guard: a name stored with the file and a key with no upload prefix read as themselves, beside
  // the key-to-name rule.
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-011: should name an attachment stored with its name after that name, and show a key without an upload prefix as it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a project whose deliverables hold a hosted form's upload, stored
      // with its name and address, and a file filed under a plain key
      await startServerWithSchema(projectsApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ email: 'alice.moreau@atelier-projets.example' })
      const id = await createProject(page, [])
      await executeQuery(
        `UPDATE projects SET deliverables = '[{"name":"Notice architecturale.pdf","url":"https://cdn.atelier-projets.example/notices/7f3a.pdf"},"charte-graphique.pdf"]' WHERE id = ${id}`
      )

      // WHEN: Alice opens the page listing the project's deliverables
      await page.goto(`/livrables/${id}`)

      // THEN: the stored upload reads as its name, and the plain key as itself
      await expectLinksNamed(page, ['Notice architecturale.pdf', 'charte-graphique.pdf'])

      // AND: the links keep their addresses: the stored url, and the key in its bucket
      for (const component of ['record-field', 'description-list'] as const) {
        const links = deliverableLinks(page, component)
        await expect(links.nth(0), component).toHaveAttribute(
          'href',
          'https://cdn.atelier-projets.example/notices/7f3a.pdf'
        )
        await expect(links.nth(1), component).toHaveAttribute(
          'href',
          '/api/buckets/livrables/files/charte-graphique.pdf'
        )
      }
    }
  )
})

// ── A record of any table, read without naming its fields ───────────────────
//
// One page reads a record of whichever table its address names: the
// single-record counterpart of a grid's `columnsFrom: table`. A bakery's
// suppliers and its products are two tables the page definition never lists;
// `/records/:table/:id` binds the record from the address, and a description
// list holding `{ fieldsFrom: table }` draws its fields.

/** The page for a record of whichever table its address names. */
const anyRecordPage = {
  name: 'record',
  path: '/records/:table/:id',
  meta: { lang: 'en-GB', title: 'Record', description: 'One record' },
  dataSource: { table: '$param.table', mode: 'single' as const, param: 'id' },
}

const bakeryApp = {
  name: 'bakery-records',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'city', type: 'single-line-text' as const },
        { id: 3, name: 'website', type: 'url' as const },
        { id: 4, name: 'payment_terms', type: 'long-text' as const, label: 'Payment terms' },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'payment_terms', read: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'price', type: 'decimal' as const },
        { id: 3, name: 'organic', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      ...anyRecordPage,
      components: [
        { type: 'text', element: 'h1', content: '$record._title' },
        {
          type: 'description-list',
          props: { 'aria-label': 'Record details' },
          items: [{ fieldsFrom: 'table' as const }],
        },
      ],
    },
    {
      name: 'supplier',
      path: '/suppliers/:id',
      meta: { lang: 'en-GB', title: 'Supplier', description: 'One supplier' },
      dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Supplier details' },
          items: [{ term: 'Supplier', field: 'name' }, { fieldsFrom: 'table' as const }],
        },
      ],
    },
  ],
}

const BAKERY_SEED = [
  "INSERT INTO suppliers (id, name, city, website, payment_terms) VALUES (1, 'Moulin Bertrand', 'Chartres', 'https://moulin-bertrand.example', 'Thirty days, end of month.')",
  "INSERT INTO products (id, title, price, organic) VALUES (1, 'Country loaf', 4.2, true)",
]

/** Two supplier portals, the password write-only, and one page for a record of any table. */
const portalsApp = {
  name: 'bakery-supplier-portal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'portals',
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'portal_password',
          type: 'single-line-text' as const,
          label: 'Portal password',
          writeOnly: true,
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      ...anyRecordPage,
      components: [
        {
          type: 'description-list',
          props: { 'aria-label': 'Record details' },
          items: [{ fieldsFrom: 'table' as const }],
        },
      ],
    },
  ],
}

const PORTALS_SEED =
  "INSERT INTO portals (id, supplier, portal_password) VALUES (1, 'Moulin Bertrand', 'flour-2026!'), (2, 'Laiterie du Val', NULL)"

const BAKERY_ADMIN = { email: 'baker@bakery.test', password: 'BakerPass123!', name: 'Head baker' }
const BAKERY_MEMBER = {
  email: 'apprentice@bakery.test',
  password: 'Apprentice123!',
  name: 'Apprentice',
}

/** The description list a page names, whichever element carries its name. */
const namedList = (page: Page, name: string) => page.locator(`[aria-label="${name}"]`).first()

/** The terms a description list draws, in reading order. */
const termsOf = (page: Page, name: string) => namedList(page, name).locator('dt').allTextContents()

/** The detail drawn beside a term. */
const detailOf = (page: Page, name: string, term: string) =>
  namedList(page, name)
    .locator('[data-slot="description-list-item"]')
    .filter({ has: page.locator('dt', { hasText: term }) })
    .locator('dd')

test.describe('US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD: a record of any table, its fields derived', () => {
  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-012: should draw every field of the record a page binds from its address, each under its name and by its type, for any table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a bakery's supplier and product, and one page for a record of any table
      await startServerWithSchema(bakeryApp)
      for (const statement of BAKERY_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin(BAKERY_ADMIN)

      // WHEN: the head baker opens the supplier at its address
      await page.goto('/records/suppliers/1')

      // THEN: each field is a pair, in the table's order, named by its label
      // or its name made readable, never the raw field name
      expect(await termsOf(page, 'Record details')).toEqual([
        'Name',
        'City',
        'Website',
        'Payment terms',
      ])
      await expect(detailOf(page, 'Record details', 'City')).toHaveText('Chartres')
      await expect(
        detailOf(page, 'Record details', 'Website').getByRole('link', {
          name: /moulin-bertrand\.example/,
        })
      ).toBeVisible()

      // WHEN: she opens a product through the same page
      await page.goto('/records/products/1')

      // THEN: the product's own fields are drawn, each by its type
      expect(await termsOf(page, 'Record details')).toEqual(['Title', 'Price', 'Organic'])
      await expect(detailOf(page, 'Record details', 'Title')).toHaveText('Country loaf')
      await expect(detailOf(page, 'Record details', 'Organic')).toHaveText('Yes')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-013: should leave out a derived field the reader may not read, and draw it for a reader who may',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the supplier, whose payment terms only admins may read
      await startServerWithSchema(bakeryApp)
      for (const statement of BAKERY_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin(BAKERY_ADMIN)
      await signUp(BAKERY_MEMBER)

      // WHEN: the apprentice, a member, opens the supplier
      await signIn({ email: BAKERY_MEMBER.email, password: BAKERY_MEMBER.password })
      await page.goto('/records/suppliers/1')

      // THEN: the payment terms draw no pair and their words are nowhere on the page
      expect(await termsOf(page, 'Record details')).toEqual(['Name', 'City', 'Website'])
      await expect(page.getByText('Thirty days, end of month.')).toHaveCount(0)

      // WHEN: the head baker opens the same address
      await signIn({ email: BAKERY_ADMIN.email, password: BAKERY_ADMIN.password })
      await page.goto('/records/suppliers/1')

      // THEN: the payment terms are drawn for her (the positive control)
      await expect(detailOf(page, 'Record details', 'Payment terms')).toHaveText(
        'Thirty days, end of month.'
      )
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-014: should draw the derived fields after the pairs the list names, leaving out a field already named',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a supplier page that names the supplier first, then lets the rest follow
      await startServerWithSchema(bakeryApp)
      for (const statement of BAKERY_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin(BAKERY_ADMIN)

      // WHEN: the head baker opens it
      await page.goto('/suppliers/1')

      // THEN: the named pair leads, and the name is not drawn a second time
      expect(await termsOf(page, 'Supplier details')).toEqual([
        'Supplier',
        'City',
        'Website',
        'Payment terms',
      ])
      await expect(detailOf(page, 'Supplier details', 'Supplier')).toHaveText('Moulin Bertrand')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-015: should head a page bound to one record with $record._title, the name its record sheet gives it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the supplier and the product, and the page for a record of any table
      await startServerWithSchema(bakeryApp)
      for (const statement of BAKERY_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin(BAKERY_ADMIN)

      // WHEN: the head baker opens each through the same page
      await page.goto('/records/suppliers/1')

      // THEN: the heading is the record's first text field holding a value
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moulin Bertrand')
      await page.goto('/records/products/1')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Country loaf')

      // AND: a record whose text fields are empty is named by its id
      await executeQuery("INSERT INTO products (id, title, price) VALUES (2, '', 3.1)")
      await page.goto('/records/products/2')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('2')
      await expect(page.getByRole('heading', { level: 1 })).not.toContainText('$record')
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-016: should answer 404 for an address naming a table the app does not declare, or a record its table does not hold',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the bakery's page for a record of any table
      await startServerWithSchema(bakeryApp)
      for (const statement of BAKERY_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin(BAKERY_ADMIN)

      // WHEN/THEN: a table no table holds is the page's 404
      expect((await page.goto('/records/invoices/1'))?.status()).toBe(404)

      // WHEN/THEN: a record the supplier table does not hold is a 404 too
      expect((await page.goto('/records/suppliers/999'))?.status()).toBe(404)

      // AND (control): the supplier it holds is a page
      expect((await page.goto('/records/suppliers/1'))?.status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-017: should refuse at boot a list deriving its fields with no record bound from a table, or deriving them twice, naming the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a page with no record binding derives a list's fields
      const unbound = {
        ...bakeryApp,
        pages: [
          {
            name: 'about',
            path: '/about',
            meta: { lang: 'en-GB', title: 'About', description: 'About the bakery' },
            components: [{ type: 'description-list', items: [{ fieldsFrom: 'table' as const }] }],
          },
        ],
      }

      // THEN: the boot is refused, naming the page and the key, rather than
      // drawing an empty list
      await expect(startServerWithSchema(unbound)).rejects.toThrow(
        /about[\s\S]*fieldsFrom|fieldsFrom[\s\S]*about/
      )

      // GIVEN/WHEN: a list derives the bound record's fields twice
      const twice = {
        ...bakeryApp,
        pages: [
          {
            ...anyRecordPage,
            components: [
              {
                type: 'description-list',
                items: [{ fieldsFrom: 'table' as const }, { fieldsFrom: 'table' as const }],
              },
            ],
          },
        ],
      }

      // THEN: refused too
      await expect(startServerWithSchema(twice)).rejects.toThrow(/fieldsFrom/)
    }
  )

  test(
    'APP-PAGES-DESCRIPTION-LIST-FIELD-018: should draw a write-only field of the derived record as « Set » or « Not set », never its value, as the record sheet does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two supplier accounts, one with its portal password stored and one
      // without, the password write-only, and one page for a record of any table
      await startServerWithSchema(portalsApp)
      await executeQuery(PORTALS_SEED)
      await createAuthenticatedAdmin(BAKERY_ADMIN)

      // WHEN: the head baker opens the portal whose password is stored
      await page.goto('/records/portals/1')

      // THEN: the password has its pair, reading « Set », and its value is nowhere
      expect(await termsOf(page, 'Record details')).toEqual(['Supplier', 'Portal password'])
      await expect(detailOf(page, 'Record details', 'Portal password')).toHaveText('Set')
      await expect(page.getByText('flour-2026!')).toHaveCount(0)
      expect(await page.content()).not.toContain('flour-2026!')

      // WHEN: she opens the portal with no password stored
      await page.goto('/records/portals/2')

      // THEN: the pair reads « Not set »
      await expect(detailOf(page, 'Record details', 'Portal password')).toHaveText('Not set')
    }
  )
})
