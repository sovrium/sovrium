/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the **record picker** — one control for a `relationship` column, rendered in the
 * table grid cell, in the standalone `form` component and in a `sheet`.
 *
 * Source: src/presentation/islands/data-table/editors/record-picker-editor.tsx
 *   → src/presentation/islands/data-table/editors/fetching-picker.tsx
 *   → src/presentation/islands/parts/crud-form/fields.tsx
 *   → src/presentation/render/forms/form-field-resolver.ts
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER
 *
 * `field-type-cell-editors.spec.ts` owns the GRID cell's relationship editor
 * (`APP-PAGES-DATATABLE-CELLEDITOR-002`) and pins its search-and-store behaviour. This file is
 * about what the surfaces sharing the control have in common: the form's rendering, the picker's
 * paging, creating the related record, the link cap and the keyboard.
 *
 * `allowCreate` and `maxLinked` (DEC-130) are declared on `RelationshipFieldSchema`:
 *   - `-005` `allowCreate: true` inserting the typed text and linking it in
 *     one step
 *   - `-006` `allowCreate` refusing, and naming the blocking column, when the
 *     related table has another required column
 *   - `-007` `allowCreate` being ABSENT (not disabled) for a role that cannot
 *     insert into the related table
 *   - `-008` / `-009` `maxLinked`, a cap on an `allowMultiple` picker, in the
 *     control and again on the write it guards
 *
 * NO SNAPSHOT ASSERTIONS. Every claim is read from a role, a `data-*`
 * attribute, or the record written to the database.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const dealsWithCompaniesTables = [
  {
    id: 2,
    name: 'companies',
    permissions: FULL_ACCESS,
    fields: [{ name: 'name', type: 'single-line-text' }],
  },
  {
    id: 1,
    name: 'deals',
    permissions: FULL_ACCESS,
    fields: [
      { name: 'name', type: 'single-line-text', required: true },
      {
        name: 'company',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-one',
        displayField: 'name',
      },
    ],
  },
] as const

/**
 * The editable two-column grid the `allowCreate` specs drive. Hoisted because
 * four of them boot the same page and differ only in their tables.
 */
const DEALS_GRID_PAGE = {
  name: 'deals',
  path: '/deals',
  components: [
    {
      type: 'table',
      dataSource: { table: 'deals' },
      columns: [
        { field: 'name', label: 'Deal', editable: true },
        { field: 'company', label: 'Company', editable: true },
      ],
    },
  ],
} as const

/** `dealsWithCompaniesTables`, with the picker allowed to create a company. */
const dealsWithAllowCreate = [
  {
    id: 2,
    name: 'companies',
    permissions: FULL_ACCESS,
    fields: [{ name: 'name', type: 'single-line-text' }],
  },
  {
    id: 1,
    name: 'deals',
    permissions: FULL_ACCESS,
    fields: [
      { name: 'name', type: 'single-line-text', required: true },
      {
        name: 'company',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-one',
        displayField: 'name',
        allowCreate: true,
      },
    ],
  },
] as const

/**
 * A genuine many-to-many, capped at two links.
 *
 * `maxLinked` is specced here on a junction-backed `many-to-many`, the shape the records API writes
 * as a list of ids, so the cap has something real to bound.
 */
const postsWithCappedTags = [
  {
    id: 4,
    name: 'tags',
    permissions: FULL_ACCESS,
    fields: [
      { name: 'name', type: 'single-line-text', required: true },
      {
        name: 'posts',
        type: 'relationship',
        relatedTable: 'posts',
        relationType: 'many-to-many',
        reciprocalField: 'tags',
      },
    ],
  },
  {
    id: 3,
    name: 'posts',
    permissions: FULL_ACCESS,
    fields: [
      { name: 'title', type: 'single-line-text', required: true },
      {
        name: 'tags',
        type: 'relationship',
        relatedTable: 'tags',
        relationType: 'many-to-many',
        reciprocalField: 'posts',
        displayField: 'name',
        allowMultiple: true,
        maxLinked: 2,
      },
    ],
  },
] as const

/**
 * A deal page bound to one deal, whose edit form links it to a person. Two
 * people share the prefix "Alex", so a keyboard pick can be told apart from
 * the first match and from the stored link (Blake Other).
 */
const dealContactApp = {
  name: 'deal-contacts',
  tables: [
    {
      id: 1,
      name: 'people',
      permissions: FULL_ACCESS,
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'deals',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'person',
          type: 'relationship',
          relatedTable: 'people',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'deal',
      path: '/deals/:id',
      meta: { lang: 'en-GB', title: 'Deal', description: 'One deal' },
      dataSource: { table: 'deals', mode: 'single', param: 'id' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'deals', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'deals', submitLabel: 'Save' },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'person', label: 'Person' },
          ],
        },
      ],
    },
  ],
} as const

const DEAL_CONTACT_ROWS = [
  "INSERT INTO people (id, name) VALUES (1, 'Alex Martin'), (2, 'Alexandra Roy'), (3, 'Blake Other')",
  "INSERT INTO deals (id, title, person) VALUES (1, 'Office move', 3)",
]

/**
 * A planning page whose "New need" sheet records a need against an event; the
 * relationship field comes first, so the sheet's autofocus lands on it.
 */
const needsSheetApp = {
  name: 'needs-sheet',
  tables: [
    {
      id: 1,
      name: 'events',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'needs',
      permissions: { read: 'all', create: 'all' },
      fields: [
        {
          id: 1,
          name: 'event',
          type: 'relationship',
          relatedTable: 'events',
          relationType: 'many-to-one',
          displayField: 'title',
        },
        { id: 2, name: 'label', type: 'single-line-text' },
        { id: 3, name: 'slots', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Needs', description: 'Event needs' },
      components: [
        {
          type: 'button',
          label: 'New need',
          action: { action: 'openSheet', component: 'new-need' },
        },
        {
          type: 'sheet',
          id: 'new-need',
          title: 'New need',
          dataSource: { table: 'needs' },
          recordFields: [
            { name: 'event', type: 'relationship', label: 'Event' },
            { name: 'label', type: 'single-line-text', label: 'Need' },
            { name: 'slots', type: 'integer', label: 'Places' },
          ],
        },
      ],
    },
  ],
} as const

const NEEDS_SHEET_EVENTS =
  "INSERT INTO events (id, title) VALUES (1, 'Workshop one'), (2, 'Workshop two'), (3, 'Workshop three')"

type TableAccess = NonNullable<NonNullable<AppEncoded['tables']>[number]['permissions']>
type TableField = NonNullable<AppEncoded['tables']>[number]['fields'][number]

/**
 * An address book whose contacts may create their company from the picker: a
 * contact is added in a `sheet` opened empty from the list, and changed on a
 * page of its own by a `form`.
 */
const contactsApp = ({
  companyAccess = FULL_ACCESS,
  companyFields = [],
  auth,
}: {
  readonly companyAccess?: TableAccess
  readonly companyFields?: readonly TableField[]
  readonly auth?: AppEncoded['auth']
} = {}): AppEncoded => ({
  name: 'workshop-contacts',
  ...(auth === undefined ? {} : { auth }),
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: companyAccess,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', label: 'Name', required: true },
        ...companyFields,
      ],
    },
    {
      id: 2,
      name: 'contacts',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', label: 'Name', required: true },
        { id: 2, name: 'email', type: 'email', label: 'Email' },
        {
          id: 3,
          name: 'company',
          type: 'relationship',
          label: 'Company',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
          allowCreate: true,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'contact',
      path: '/contacts/:id',
      meta: { lang: 'en-GB', title: 'Contact', description: 'One contact' },
      dataSource: { table: 'contacts', mode: 'single', param: 'id' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'contacts', mode: 'single', param: 'id' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'contacts',
            submitLabel: 'Save contact',
          },
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'email', label: 'Email' },
            { field: 'company', label: 'Company' },
          ],
        },
      ],
    },
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'Every contact' },
      components: [
        {
          type: 'button',
          label: 'Add a contact',
          action: { action: 'openSheet', component: 'contact-record' },
        },
        {
          type: 'sheet',
          id: 'contact-record',
          title: 'New contact',
          dataSource: { table: 'contacts' },
          recordFields: [
            { name: 'name', type: 'single-line-text', label: 'Name' },
            { name: 'email', type: 'email', label: 'Email' },
            { name: 'company', type: 'relationship', label: 'Company' },
          ],
        },
      ],
    },
  ],
})

/** Open the sheet that adds a contact, from the list. */
const openNewContact = async (page: Page): Promise<Locator> => {
  await page.goto('/contacts')
  await page.getByRole('button', { name: 'Add a contact' }).click()
  const sheet = page.getByRole('dialog', { name: 'New contact' })
  await expect(sheet).toBeVisible()
  return sheet
}

/** The row that offers to create a company of that name. */
const createRow = (page: Page, name: string): Locator =>
  page.getByRole('option', { name: new RegExp(`create .*${name}`, 'i') })

/** Every contact with the name of its company, as `Claire Fontaine: Moreau`. */
const contactsWithCompany = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> => {
  const { rows } = await executeQuery(
    'SELECT p.name AS person, c.name AS company FROM contacts p LEFT JOIN companies c ON c.id = p.company'
  )
  return rows.map((row: Record<string, unknown>) => `${row['person']}: ${row['company'] ?? 'none'}`)
}

const companyNames = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT name FROM companies')).rows
    .map((row: Record<string, unknown>) => String(row['name']))
    .sort()

/** The address book, with the grid that lists its contacts and a page that only picks a company. */
const contactsWithEveryPicker = (): AppEncoded => {
  const app = contactsApp()
  return {
    ...app,
    pages: [
      ...(app.pages ?? []),
      {
        name: 'contact-grid',
        path: '/grid',
        meta: { lang: 'en-GB', title: 'Contact grid', description: 'Every contact, in a grid' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'contacts' },
            columns: [
              { field: 'name', label: 'Name', editable: true },
              { field: 'company', label: 'Company', editable: true },
            ],
          },
        ],
      },
      {
        name: 'company-choice',
        path: '/choose',
        meta: { lang: 'en-GB', title: 'Choose a company', description: 'One company to choose' },
        components: [
          {
            type: 'record-picker',
            dataSource: { table: 'companies', displayField: 'name' },
            allowCreate: true,
            props: { 'data-testid': 'client-company', label: 'Client company' },
          },
        ],
      },
    ],
  }
}

/** Open the company picker of the first contact, in the grid. */
const openGridPicker = async (page: Page): Promise<Locator> => {
  await page.goto('/grid')
  await page.locator('td[data-field="company"]').first().dblclick()
  return page.getByRole('combobox')
}

/** Open the picker that stands alone on its page. */
const openStandalonePicker = async (page: Page): Promise<Locator> => {
  await page.goto('/choose')
  await waitForIslandReady(page, '[data-island="record-picker"]')
  await page.getByTestId('client-company').click()
  return page.getByRole('combobox')
}

/** From now on, every creation the page offers, however briefly it does. */
const watchCreationsOffered = async (page: Page): Promise<() => Promise<readonly string[]>> => {
  const seen = await page.evaluateHandle(() => {
    const offered: string[] = []
    const note = (): void => {
      for (const option of document.querySelectorAll('[role="option"]')) {
        const text = option.textContent ?? ''
        if (/create/i.test(text) && !offered.includes(text)) offered.push(text)
      }
    }
    note()
    new MutationObserver(note).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    return offered
  })
  return () => seen.jsonValue()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER: Record picker', () => {
  test(
    'APP-PAGES-DATATABLE-PICKER-001: a relationship column renders a searchable picker on a form, not a text box',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: an edit form bound to a `deals` record, whose `company` field
      // links to `companies` by `name` — the page form's own control; adding a
      // deal goes through a `forms[]` entry, which this criterion is not about
      await startServerWithSchema({
        name: 'record-picker-form-link',
        tables: dealsWithCompaniesTables,
        pages: [
          {
            name: 'link-deal',
            path: '/deals/:id/link',
            components: [
              {
                type: 'form',
                dataSource: { table: 'deals', mode: 'single', param: 'id' },
                action: { type: 'crud', operation: 'update', table: 'deals' },
              },
            ],
          },
        ],
      })
      await (
        await request.post('/api/tables/companies/records', { data: { name: 'Acme Corp' } })
      ).json()
      await request.post('/api/tables/deals/records', { data: { fields: { name: 'Draft' } } })

      await page.goto('/deals/1/link')

      // THEN: the "Company" control is a combobox, not a plain text input, which would accept and
      // post anything.
      const companyControl = page.getByLabel(/company/i)
      await expect(companyControl).toHaveAttribute('role', 'combobox')

      // WHEN: it is searched and a candidate is chosen
      await companyControl.fill('Acme')
      await expect(page.getByRole('option', { name: 'Acme Corp' })).toBeVisible()
      await page.getByRole('option', { name: 'Acme Corp' }).click()

      // WHEN: the rest of the form is completed and submitted
      // Not /deal|name/i: `getByLabel` also resolves the form's OWN accessible
      // name, `<form aria-label="Create deals">`, so that pattern matches two
      // elements and the fill is a strict-mode violation.
      await page.getByLabel('Name').fill('Pilot rollout')
      await page.getByRole('button', { name: /update|save|submit/i }).click()

      // THEN: the FOREIGN KEY was written, never the typed label — the same
      // guarantee the grid's own relationship editor provides.
      await expect(async () => {
        const records = (await (await request.get('/api/tables/deals/records')).json()).records
        const created = records.find(
          (r: { fields: { name: string } }) => r.fields.name === 'Pilot rollout'
        )
        expect(created).toBeDefined()
        expect(String(created.fields.company)).toBe('1')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-002: a read-only relationship field shows the linked value, not a disabled text box holding the raw id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form with `company` marked `readOnly: true` — the same
      // config the rest of the form suite already uses for read-only fields
      // (`field-configuration.spec.ts`, APP-PAGES-FORM-007/008)
      await startServerWithSchema({
        name: 'record-picker-form-readonly',
        tables: dealsWithCompaniesTables,
        pages: [
          {
            name: 'edit-deal',
            path: '/deals/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'deals', mode: 'single', param: 'id' },
                fields: [{ field: 'company', readOnly: true }],
                action: { type: 'crud', operation: 'update', table: 'deals' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
      await executeQuery("INSERT INTO deals (name, company) VALUES ('Pilot rollout', 1)")

      // WHEN: the edit form for that record loads
      await page.goto('/deals/1/edit')
      const companyControl = page.getByLabel(/company/i)

      // THEN: the resolved DISPLAY value is shown, never the raw foreign key `1`.
      await expect(companyControl).toHaveValue('Acme Corp')

      // AND: it is not editable — a `readonly` text box holding the raw id would satisfy this half
      // alone.
      await expect(companyControl).toHaveAttribute('readonly', /.*/)
      // A picker never opens from it.
      await companyControl.click()
      await expect(page.getByRole('listbox')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-003: a related table larger than the page offers to load more, in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 25 companies — five more than the 20 the picker loads at a time
      await startServerWithSchema({
        name: 'record-picker-paging',
        tables: dealsWithCompaniesTables,
        pages: [
          {
            name: 'deals',
            path: '/deals',
            components: [
              {
                type: 'table',
                dataSource: { table: 'deals' },
                columns: [
                  { field: 'name', label: 'Deal', editable: true },
                  { field: 'company', label: 'Company', editable: true },
                ],
              },
            ],
          },
        ],
      })
      const values = Array.from(
        { length: 25 },
        (_, i) => `('Company ${String(i + 1).padStart(2, '0')}')`
      ).join(', ')
      await executeQuery(`INSERT INTO companies (name) VALUES ${values}`)
      await executeQuery("INSERT INTO deals (name) VALUES ('Pilot rollout')")

      await page.goto('/deals')
      const companyCell = page.locator('td[data-field="company"]').first()
      await companyCell.dblclick()
      const search = page.getByRole('combobox')
      await expect(search).toBeVisible()

      // THEN: only the first page is shown, and a "Load more" item follows it, so company 21
      // through 25 can be reached without a narrower search.
      await expect(page.getByRole('option')).toHaveCount(20)
      const loadMore = page.getByRole('button', { name: /load.*more/i })
      await expect(loadMore).toBeVisible()

      // WHEN: it is activated
      await loadMore.click()

      // THEN: the remaining candidates are appended IN PLACE — the already
      // visible 20 options are not replaced or reset.
      await expect(page.getByRole('option')).toHaveCount(25)
      await expect(page.getByRole('option', { name: 'Company 01' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Company 25' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-004 (control): a failed candidate load reads differently from an empty result',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // A control: `use-candidate-search.ts` tracks `failed` distinctly from an empty match set,
      // and `record-picker-editor.tsx` wires two different labels. A picker that collapsed the two
      // states into one "No matching records" message would hide a broken request behind a real
      // miss.
      await startServerWithSchema({
        name: 'record-picker-failed-load',
        tables: dealsWithCompaniesTables,
        pages: [
          {
            name: 'deals',
            path: '/deals',
            components: [
              {
                type: 'table',
                dataSource: { table: 'deals' },
                columns: [
                  { field: 'name', label: 'Deal', editable: true },
                  { field: 'company', label: 'Company', editable: true },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
      await executeQuery("INSERT INTO deals (name) VALUES ('Pilot rollout')")

      // GIVEN (control): a genuine empty result reads as "No matching records"
      await page.goto('/deals')
      const companyCell = page.locator('td[data-field="company"]').first()
      await companyCell.dblclick()
      const search = page.getByRole('combobox')
      await search.fill('Zenith Robotics')
      await expect(page.getByText('No matching records')).toBeVisible()
      await page.keyboard.press('Escape')

      // WHEN: the candidates request itself is made to fail
      await page.route('**/api/tables/companies/records**', (route) => route.abort())
      await companyCell.dblclick()
      await page.getByRole('combobox').fill('Acme')

      // THEN: a DIFFERENT message is shown — the reader is told the search
      // failed, not that nothing matched.
      await expect(page.getByText('Could not load records')).toBeVisible()
      await expect(page.getByText('No matching records')).toHaveCount(0)
    }
  )

  // ── allowCreate and maxLinked (DEC-130) ───────────────────────────────────
  //
  // They are written against the FORM picker rather than the grid's for `-008`, because a
  // `many-to-many` lives in a junction table, not in a column of the record, so the grid's cell
  // editor does not hold it, and a cap is only meaningful on a picker that can hold more than one
  // link.

  test(
    'APP-PAGES-DATATABLE-PICKER-005: allowCreate turns the typed text into a related record and links it in one step',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a grid whose `company` column may create its own companies
      await startServerWithSchema({
        name: 'record-picker-allow-create',
        tables: dealsWithAllowCreate,
        pages: [DEALS_GRID_PAGE],
      })
      await (
        await request.post('/api/tables/companies/records', { data: { name: 'Acme Corp' } })
      ).json()
      await (
        await request.post('/api/tables/deals/records', { data: { name: 'Pilot rollout' } })
      ).json()

      await page.goto('/deals')
      const companyCell = page.locator('td[data-field="company"]').first()
      await companyCell.dblclick()

      // WHEN: a company that does not exist is typed
      const search = page.getByRole('combobox')
      await search.fill('Zenith Robotics')

      // THEN: instead of "No matching records", the picker offers to create it,
      // quoting back exactly what was typed
      await expect(page.getByText('No matching records')).toHaveCount(0)
      const createOption = page.getByRole('option', { name: /create .*zenith robotics/i })
      await expect(createOption).toBeVisible()

      // WHEN: it is chosen
      await createOption.click()

      // THEN: the company exists, created from the typed text through the
      // ordinary records endpoint
      await expect(async () => {
        const companies = (await (await request.get('/api/tables/companies/records')).json())
          .records
        const created = companies.find(
          (r: { fields: { name: string } }) => r.fields.name === 'Zenith Robotics'
        )
        expect(created).toBeDefined()

        // AND: the deal links to it — the foreign key, never the typed label
        const deal = await (await request.get('/api/tables/deals/records/1')).json()
        expect(String(deal.fields.company)).toBe(String(created.id))
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-006: a create the related table refuses names the blocking column, in the picker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: `companies` requires an `industry` the picker cannot know, so
      // creating one from a name alone cannot succeed
      await startServerWithSchema({
        name: 'record-picker-create-refused',
        tables: [
          {
            id: 2,
            name: 'companies',
            permissions: FULL_ACCESS,
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'industry', type: 'single-line-text', required: true },
            ],
          },
          {
            id: 1,
            name: 'deals',
            permissions: FULL_ACCESS,
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              {
                name: 'company',
                type: 'relationship',
                relatedTable: 'companies',
                relationType: 'many-to-one',
                displayField: 'name',
                allowCreate: true,
              },
            ],
          },
        ],
        pages: [DEALS_GRID_PAGE],
      })
      await (
        await request.post('/api/tables/deals/records', { data: { name: 'Pilot rollout' } })
      ).json()

      // WHEN: a company that does not exist is typed, and the create offer taken
      await page.goto('/deals')
      await page.locator('td[data-field="company"]').first().dblclick()
      await page.getByRole('combobox').fill('Zenith Robotics')
      await page.getByRole('option', { name: /create .*zenith robotics/i }).click()

      // THEN: the refusal names the column that blocked it. The server answers with a field-level
      // `errors[]` entry for a missing required column; the picker surfaces it rather than writing
      // a second one.
      await expect(page.getByText(/industry/i)).toBeVisible()

      // AND: nothing was created, and nothing was linked — a half-finished
      // create that leaves an orphan row is worse than a refusal.
      const companies = (await (await request.get('/api/tables/companies/records')).json()).records
      expect(companies).toHaveLength(0)
      const deal = await (await request.get('/api/tables/deals/records/1')).json()
      expect(deal.fields.company ?? null).toBeNull()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-007: the create affordance is absent, not disabled, for a role that cannot create the related record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: only admins may create companies, and the caller is a member
      await startServerWithSchema({
        name: 'record-picker-create-permission',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'companies',
            permissions: { read: 'all', create: ['admin'], update: 'all', delete: ['admin'] },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
          {
            id: 1,
            name: 'deals',
            permissions: FULL_ACCESS,
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              {
                name: 'company',
                type: 'relationship',
                relatedTable: 'companies',
                relationType: 'many-to-one',
                displayField: 'name',
                allowCreate: true,
              },
            ],
          },
        ],
        pages: [DEALS_GRID_PAGE],
      })
      // Seeded directly rather than POSTed. The member this spec signs in as is
      // exactly the role its own `create: ['admin']` grant refuses, so posting
      // the company through that session is answered 404 (anti-enumeration)
      // and the row the control assertion at the end looks for never exists.
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
      await executeQuery("INSERT INTO deals (name) VALUES ('Pilot rollout')")
      await createAuthenticatedMember({ email: 'member@example.com', password: 'Pass1234!' })

      await page.goto('/deals')
      await page.locator('td[data-field="company"]').first().dblclick()
      const search = page.getByRole('combobox')

      // WHEN: a company that does not exist is typed
      await search.fill('Zenith Robotics')

      // THEN: no create affordance at all. Not a disabled one: a control the caller cannot use
      // still tells them the related table exists and what it would accept, as the rule is for
      // every create control of the page.
      await expect(page.getByRole('option', { name: /create/i })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /create/i })).toHaveCount(0)
      await expect(page.getByText('No matching records')).toBeVisible()

      // AND (control): the picker still works. Without this the assertions
      // above would pass just as well on a picker that failed to open.
      await search.fill('Acme')
      await expect(page.getByRole('option', { name: 'Acme Corp' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-008: a picker at its maxLinked cap stops inviting a search it would refuse',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post edit form whose `tags` picker holds at most two links
      await startServerWithSchema({
        name: 'record-picker-max-linked',
        tables: postsWithCappedTags,
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO tags (name) VALUES ('release'), ('design'), ('security'), ('performance')"
      )
      await executeQuery("INSERT INTO posts (title) VALUES ('Release notes')")

      await page.goto('/posts/1/edit')
      // The combobox by role: an edit form also offers a "Clear Tags" button
      // once a link is held, which a label match would resolve too.
      const tagControl = page.getByRole('combobox', { name: 'Tags' })
      await tagControl.click()

      // WHEN: the cap is reached
      await page.getByRole('option', { name: 'release' }).click()
      await page.getByRole('option', { name: 'design' }).click()

      // THEN: the picker says where it stands, in the wording the decision
      // fixed, and closes rather than offering candidates it would refuse
      await expect(page.getByText('2 of 2 linked')).toBeVisible()
      await expect(page.getByRole('option')).toHaveCount(0)

      // WHEN: one link is removed
      await page.getByRole('button', { name: /remove .*design/i }).click()

      // THEN: the picker opens again — the cap is a ceiling, not a latch
      await expect(page.getByText('1 of 2 linked')).toBeVisible()
      await tagControl.click()
      await expect(page.getByRole('option', { name: 'security' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-009: a write past maxLinked is refused server-side and names the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same two-link cap, and a caller going straight to the API.
      // The UI cap in -008 is a courtesy; this is the rule.
      await startServerWithSchema({
        name: 'record-picker-max-linked-api',
        tables: postsWithCappedTags,
        // No `pages` key at all: `AppSchema` requires at least one entry when
        // the key is PRESENT, so `pages: []` is refused before the server ever
        // starts. Every other API-only spec omits it — `specs/records-api/**`
        // throughout.
      })
      await executeQuery("INSERT INTO tags (name) VALUES ('release'), ('design'), ('security')")

      // WHEN: three links are written to a field capped at two
      const refused = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Grid interactions', tags: ['1', '2', '3'] } },
      })

      // THEN: 400, in the canonical envelope, naming the field. A cardinality cap is a 400 rather
      // than the 422 a membership violation returns, as `maxSelections` on `multi-select` is.
      expect(refused.status()).toBe(400)
      const body = await refused.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.errors[0].field).toBe('tags')
      expect(body.errors[0].message).toMatch(/2/)

      // AND: nothing was written — a partial post that keeps the first two
      // links would silently truncate the caller's intent.
      const posts = (await (await request.get('/api/tables/posts/records')).json()).records
      expect(posts).toHaveLength(0)

      // AND (control): two links are accepted, so the refusal above is the cap
      // and not a broken write path.
      const accepted = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Grid interactions', tags: ['1', '2'] } },
      })
      expect(accepted.status()).toBe(201)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-010: the link cap holds on the batch write paths, not only the single-record ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same two-link cap `-009` pins on the single-record path
      await startServerWithSchema({
        name: 'record-picker-max-linked-batch',
        tables: postsWithCappedTags,
      })
      await executeQuery("INSERT INTO tags (name) VALUES ('release'), ('design'), ('security')")

      // POSITIVE CONTROL: the single-record path refuses three links. Without
      // this the batch assertions below could pass on a rule that refuses
      // everything, or on a table that never accepted links at all.
      const single = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Single', tags: ['1', '2', '3'] } },
      })
      expect(single.status()).toBe(400)

      // WHEN: the same three links are routed through BATCH CREATE
      const batchCreate = await request.post('/api/tables/posts/records/batch', {
        data: { records: [{ fields: { title: 'Batch create', tags: ['1', '2', '3'] } }] },
      })

      // THEN: it is refused too, naming the field. A cap the API enforces on
      // one route and ignores on another is not a cap; it is a suggestion the
      // grid happens to follow.
      expect(batchCreate.status()).toBe(400)
      expect((await batchCreate.json()).errors[0].field).toBe('tags')

      // AND: nothing reached the table. A status alone would not distinguish
      // a refusal from a write that answered 400 after landing.
      const afterCreate = await executeQuery('SELECT title FROM posts')
      expect(afterCreate.rowCount).toBe(0)

      // WHEN: a row is created within the cap and then pushed past it through
      // BATCH UPDATE
      const seeded = await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Within cap', tags: ['1', '2'] } },
      })
      expect(seeded.status()).toBe(201)
      const seededId = String((await seeded.json()).id)

      const batchUpdate = await request.patch('/api/tables/posts/records/batch', {
        data: { records: [{ id: seededId, fields: { tags: ['1', '2', '3'] } }] },
      })

      // THEN: refused as well — the update seam is the half that is easy to
      // forget, because the single-record update path validates somewhere
      // else than the single-record create path does.
      expect(batchUpdate.status()).toBe(400)

      // AND: the record still holds exactly the two links it was created with
      const reread = await (await request.get(`/api/tables/posts/records/${seededId}`)).json()
      expect(reread.fields.tags).toHaveLength(2)
    }
  )

  // ==========================================================================
  // THE KEYBOARD — the control is a `combobox` with a `listbox` of `option`s, which promises the
  // combobox keyboard pattern: the arrow keys highlight, Enter picks what is highlighted rather
  // than submitting the form, and what is saved is what the input shows.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-PICKER-011: the arrow keys move the highlight through the suggestions of a relationship field on an edit form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal page whose edit form links the deal to a person
      await startServerWithSchema(dealContactApp)
      await executeQuery(DEAL_CONTACT_ROWS)
      await page.goto('/deals/1')
      const person = page.getByRole('combobox', { name: 'Person' })
      await expect(person).toBeVisible()

      // WHEN: the reader types a prefix two people share
      await person.fill('Alex')
      await expect(page.getByRole('option')).toHaveCount(2)

      // THEN: ArrowDown highlights the first suggestion
      await person.press('ArrowDown')
      await expect(page.getByRole('option', { selected: true })).toHaveText('Alex Martin')

      // AND: ArrowDown moves on to the second, ArrowUp back to the first
      await person.press('ArrowDown')
      await expect(page.getByRole('option', { selected: true })).toHaveText('Alexandra Roy')
      await person.press('ArrowUp')
      await expect(page.getByRole('option', { selected: true })).toHaveText('Alex Martin')

      // AND: exactly one suggestion is highlighted at a time
      await expect(page.getByRole('option', { selected: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-012: Enter with the suggestions open picks the highlighted one instead of submitting the form, after Clear too, and saving stores that link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: deal 1 linked to Blake Other, and every write to it recorded
      await startServerWithSchema(dealContactApp)
      await executeQuery(DEAL_CONTACT_ROWS)
      const writes: string[] = []
      page.on('request', (sent) => {
        if (sent.method() !== 'GET' && sent.url().includes('/api/tables/deals/records/1')) {
          writes.push(`${sent.method()} ${sent.url()}`)
        }
      })
      await page.goto('/deals/1')
      const person = page.getByRole('combobox', { name: 'Person' })
      await expect(person).toHaveValue('Blake Other')

      // WHEN: the reader replaces the name, highlights a suggestion and presses Enter
      await person.fill('Alex')
      await person.press('ArrowDown')
      await person.press('Enter')

      // THEN: the suggestion is chosen — the input reads it and the list closes
      await expect(person).toHaveValue('Alex Martin')
      await expect(page.getByRole('listbox')).toBeHidden()

      // AND: the form was not submitted, and the deal still links Blake Other
      await expect(page).toHaveURL('/deals/1')
      expect(writes).toEqual([])
      const untouched = await (await request.get('/api/tables/deals/records/1')).json()
      expect(String(untouched.fields.person)).toBe('3')

      // WHEN: the reader saves
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the deal links the person the input shows
      await expect(async () => {
        const saved = await (await request.get('/api/tables/deals/records/1')).json()
        expect(String(saved.fields.person)).toBe('1')
      }).toPass({ timeout: 10_000 })

      // WHEN: the reader reopens the deal, clears the field, and picks the
      // second suggestion with the keyboard
      await page.goto('/deals/1')
      await page.getByRole('button', { name: /^Clear/ }).click()
      await person.fill('Alex')
      await person.press('ArrowDown')
      await person.press('ArrowDown')
      await person.press('Enter')
      await expect(person).toHaveValue('Alexandra Roy')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the link is that person — never erased by the Clear mark
      await expect(async () => {
        const saved = await (await request.get('/api/tables/deals/records/1')).json()
        expect(String(saved.fields.person)).toBe('2')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-013: Escape closes the suggestions of a relationship field without submitting the form or changing the link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: deal 1 linked to Blake Other, its writes recorded
      await startServerWithSchema(dealContactApp)
      await executeQuery(DEAL_CONTACT_ROWS)
      const writes: string[] = []
      page.on('request', (sent) => {
        if (sent.method() !== 'GET' && sent.url().includes('/api/tables/deals/records/1')) {
          writes.push(`${sent.method()} ${sent.url()}`)
        }
      })
      await page.goto('/deals/1')
      const person = page.getByRole('combobox', { name: 'Person' })

      // WHEN: the reader opens the suggestions and presses Escape
      await person.fill('Alex')
      await expect(page.getByRole('listbox')).toBeVisible()
      await person.press('Escape')

      // THEN: the list closes and the control says so
      await expect(page.getByRole('listbox')).toBeHidden()
      await expect(person).toHaveAttribute('aria-expanded', 'false')

      // AND: nothing was sent, and the deal still links Blake Other
      await expect(page).toHaveURL('/deals/1')
      expect(writes).toEqual([])
      const untouched = await (await request.get('/api/tables/deals/records/1')).json()
      expect(String(untouched.fields.person)).toBe('3')
    }
  )

  // ==========================================================================
  // IN A SHEET — in a `sheet`'s record form the suggestions sit on a surface of their own above the
  // next field, and stay closed when the sheet's autofocus lands on the picker.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-PICKER-014: a sheet whose first field is a relationship opens with its suggestions closed, and typing opens them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page whose "New need" sheet starts with a relationship field
      await startServerWithSchema(needsSheetApp)
      await executeQuery(NEEDS_SHEET_EVENTS)
      await page.goto('/')

      // WHEN: the reader opens the sheet
      await page.getByRole('button', { name: 'New need' }).click()
      const sheet = page.getByRole('dialog', { name: 'New need' })
      await expect(sheet).toBeVisible()
      const event = sheet.getByRole('combobox', { name: 'Event' })
      await expect(event).toBeVisible()

      // THEN: the suggestions stay closed until the reader asks for them
      await expect(event).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('listbox')).toBeHidden()

      // WHEN: the reader types into the field
      await event.fill('Workshop')

      // THEN: the suggestions open
      await expect(event).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByRole('option')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-015: the suggestions of a relationship field in a sheet sit on a popover surface above the fields that follow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the "New need" sheet, open
      await startServerWithSchema(needsSheetApp)
      await executeQuery(NEEDS_SHEET_EVENTS)
      await page.goto('/')
      await page.getByRole('button', { name: 'New need' }).click()
      const sheet = page.getByRole('dialog', { name: 'New need' })
      const event = sheet.getByRole('combobox', { name: 'Event' })

      // WHEN: the reader opens the suggestions
      await event.fill('Workshop')
      const listbox = page.getByRole('listbox')
      await expect(listbox).toBeVisible()
      // The popup opens on a one-line "Searching…" row; measure once the
      // suggestions have loaded, or the list is too short to reach the next field
      await expect(page.getByRole('option')).toHaveCount(3)

      // THEN: the list is drawn on its own surface — the nearest painted box
      // around it is inside the sheet, opaque, bordered and shadowed, like the
      // other selects' popovers
      const surface = await listbox.evaluate((list) => {
        const dialog = list.closest('[role="dialog"]')
        let node: Element | null = list
        while (node && node !== dialog) {
          const style = getComputedStyle(node)
          if (
            style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
            style.backgroundColor !== 'transparent'
          ) {
            return {
              found: true,
              shadow: style.boxShadow,
              border: parseFloat(style.borderTopWidth),
            }
          }
          node = node.parentElement
        }
        return { found: false, shadow: 'none', border: 0 }
      })
      expect(surface.found).toBe(true)
      expect(surface.shadow).not.toBe('none')
      expect(surface.border).toBeGreaterThan(0)

      // AND: where the list covers the next field, the list is what the reader
      // sees and clicks — it sits above the "Need" input, not under it
      const need = sheet.getByLabel('Need')
      const box = await need.boundingBox()
      const listBox = await listbox.boundingBox()
      expect(box).not.toBeNull()
      expect(listBox).not.toBeNull()
      const x = (box?.x ?? 0) + (box?.width ?? 0) / 2
      const y = (box?.y ?? 0) + (box?.height ?? 0) / 2
      const coveredByList = await page.evaluate(
        ({ px, py }) => {
          const top = document.elementFromPoint(px, py)
          return Boolean(top?.closest('[role="listbox"]'))
        },
        { px: x, py: y }
      )
      const overlaps = y >= (listBox?.y ?? 0) && y <= (listBox?.y ?? 0) + (listBox?.height ?? 0)
      expect(overlaps).toBe(true)
      expect(coveredByList).toBe(true)
    }
  )

  // ==========================================================================
  // Creating the related record from a form or a sheet (-016 to -021)
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-PICKER-016: a sheet opened to add a contact creates the company it does not find, and comes back with it chosen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact being added, her name and email typed
      await startServerWithSchema(contactsApp())
      const sheet = await openNewContact(page)
      await sheet.getByLabel('Name').fill('Claire Fontaine')
      await sheet.getByLabel('Email').fill('claire@moreau.example')

      // WHEN: a company the app does not hold is typed, and its creation chosen
      const company = sheet.getByRole('combobox', { name: 'Company' })
      await company.fill('Moreau Electric')
      await createRow(page, 'Moreau Electric').click()

      // THEN: the company exists and is the one chosen
      await expect.poll(() => companyNames(executeQuery)).toEqual(['Moreau Electric'])
      await expect(company).toHaveValue('Moreau Electric')

      // AND: the sheet is still open, what she typed is there, nothing is saved
      await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
      await expect(sheet.getByLabel('Email')).toHaveValue('claire@moreau.example')
      expect(await contactsWithCompany(executeQuery)).toEqual([])

      // WHEN: she saves
      await sheet.getByRole('button', { name: /save|create|add/i }).click()

      // THEN: the contact is tied to that company, which exists once
      await expect
        .poll(() => contactsWithCompany(executeQuery))
        .toEqual(['Claire Fontaine: Moreau Electric'])
      expect(await companyNames(executeQuery)).toEqual(['Moreau Electric'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-017: the form that changes a contact creates the company it does not find, and saves the contact tied to it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the page of a contact who has no company, her email being typed
      await startServerWithSchema(contactsApp())
      await executeQuery("INSERT INTO contacts (id, name) VALUES (1, 'Claire Fontaine')")
      await page.goto('/contacts/1')
      await page.getByLabel('Email').fill('claire@moreau.example')

      // WHEN: a company the app does not hold is typed, and its creation chosen
      const company = page.getByRole('combobox', { name: 'Company' })
      await company.fill('Moreau Electric')
      await createRow(page, 'Moreau Electric').click()

      // THEN: the company is chosen and the email kept
      await expect(company).toHaveValue('Moreau Electric')
      await expect(page.getByLabel('Email')).toHaveValue('claire@moreau.example')

      // WHEN: she saves
      await page.getByRole('button', { name: 'Save contact' }).click()

      // THEN: the contact is tied to the company, which exists once
      await expect
        .poll(() => contactsWithCompany(executeQuery))
        .toEqual(['Claire Fontaine: Moreau Electric'])
      expect(await companyNames(executeQuery)).toEqual(['Moreau Electric'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-018: a sheet offers to create a company beside those that only resemble it, and not one that exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a company called Nordic Timber, and a contact being added
      await startServerWithSchema(contactsApp())
      await executeQuery("INSERT INTO companies (name) VALUES ('Nordic Timber')")
      const sheet = await openNewContact(page)
      const company = sheet.getByRole('combobox', { name: 'Company' })
      const nordicTimber = page.getByRole('option', { name: 'Nordic Timber', exact: true })

      // WHEN: Nordic is typed, the name of another company
      await company.fill('Nordic')

      // THEN: the existing company and the creation are both offered
      await expect(nordicTimber).toBeVisible()
      await expect(createRow(page, 'Nordic')).toBeVisible()

      // WHEN: the whole name is typed, in lower case
      await company.fill('nordic timber')

      // THEN: only the company that exists is offered
      await expect(createRow(page, 'nordic')).toHaveCount(0)
      await expect(nordicTimber).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-019: a form and a sheet offer no creation to a reader who may not add the related record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: an app where only an admin adds companies, and an admin who is offered it
      await startServerWithSchema(
        contactsApp({
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          companyAccess: { ...FULL_ACCESS, create: ['admin'] },
        })
      )
      await executeQuery("INSERT INTO companies (name) VALUES ('Nordic Timber')")
      await executeQuery("INSERT INTO contacts (id, name) VALUES (1, 'Claire Fontaine')")
      await createAuthenticatedAdmin({ email: 'admin@workshop.example', password: 'Pass1234!' })
      const adminSheet = await openNewContact(page)
      await adminSheet.getByRole('combobox', { name: 'Company' }).fill('Moreau Electric')
      await expect(createRow(page, 'Moreau Electric')).toBeVisible()
      const expectNoCreation = async (company: Locator): Promise<void> => {
        await company.fill('Moreau Electric')
        await expect(page.getByText('No matching records')).toBeVisible()
        await expect(page.getByRole('option', { name: /create/i })).toHaveCount(0)
        // The picker works: the company she may choose is there
        await company.fill('Nordic')
        await expect(page.getByRole('option', { name: 'Nordic Timber' })).toBeVisible()
        await expect(page.getByRole('option', { name: /create/i })).toHaveCount(0)
      }

      // WHEN: a member types a company the app does not hold, adding a contact
      await createAuthenticatedMember({ email: 'member@workshop.example', password: 'Pass1234!' })
      const sheet = await openNewContact(page)

      // THEN: nothing offers to create it
      await expectNoCreation(sheet.getByRole('combobox', { name: 'Company' }))

      // WHEN: she does the same changing a contact
      await page.goto('/contacts/1')

      // THEN: nothing offers to create it there either
      await expectNoCreation(page.getByRole('combobox', { name: 'Company' }))
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-020: a company the app refuses to create names the field it lacks, and the sheet keeps what was typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: companies that must carry an industry, and a contact being added
      await startServerWithSchema(
        contactsApp({
          companyFields: [
            {
              id: 2,
              name: 'industry',
              type: 'single-line-text',
              label: 'Industry',
              required: true,
            },
          ],
        })
      )
      const sheet = await openNewContact(page)
      await sheet.getByLabel('Name').fill('Claire Fontaine')

      // WHEN: she chooses to create a company from its name
      await sheet.getByRole('combobox', { name: 'Company' }).fill('Moreau Electric')
      await createRow(page, 'Moreau Electric').click()

      // THEN: the refusal names the field
      await expect(page.getByText(/industry/i)).toBeVisible()

      // AND: nothing was created, and what she typed is there
      expect(await companyNames(executeQuery)).toEqual([])
      await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-021: the arrow keys reach the creation row in a sheet, and Enter creates without submitting',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact being added, and a company the app does not hold typed
      await startServerWithSchema(contactsApp())
      const sheet = await openNewContact(page)
      await sheet.getByLabel('Name').fill('Claire Fontaine')
      const company = sheet.getByRole('combobox', { name: 'Company' })
      await company.fill('Moreau Electric')
      await expect(createRow(page, 'Moreau Electric')).toBeVisible()

      // WHEN: she goes down to the creation row and presses Enter
      await company.press('ArrowDown')
      await company.press('Enter')

      // THEN: the company is created and chosen
      await expect.poll(() => companyNames(executeQuery)).toEqual(['Moreau Electric'])
      await expect(company).toHaveValue('Moreau Electric')

      // AND: the contact was not saved, and the sheet waits for the rest
      expect(await contactsWithCompany(executeQuery)).toEqual([])
      await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-022: a record of exactly the name typed is offered, and no creation, however many records resemble it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: twenty-five companies whose names start like the one she wants,
      // added before it, and a contact without a company
      await startServerWithSchema(contactsWithEveryPicker())
      const branches = Array.from(
        { length: 25 },
        (_, index) => `('Nordic Timber ${String(index + 1).padStart(2, '0')}')`
      )
      await executeQuery(`INSERT INTO companies (name) VALUES ${branches.join(', ')}`)
      await executeQuery("INSERT INTO companies (name) VALUES ('Nordic Timber')")
      await executeQuery("INSERT INTO contacts (id, name) VALUES (1, 'Claire Fontaine')")

      const expectItsRecordAndNoCreation = async (company: Locator): Promise<void> => {
        await company.fill('nordic timber')
        await expect(page.getByRole('option', { name: 'Nordic Timber 01' })).toBeVisible()
        await expect(createRow(page, 'nordic timber')).toHaveCount(0)
        await expect(page.getByRole('option', { name: 'Nordic Timber', exact: true })).toBeVisible()
        await expect(createRow(page, 'nordic timber')).toHaveCount(0)
      }

      // WHEN: its whole name is typed in the sheet that adds a contact
      const sheet = await openNewContact(page)

      // THEN: that company is offered, and creating a second one is not
      await expectItsRecordAndNoCreation(sheet.getByRole('combobox', { name: 'Company' }))

      // WHEN: it is typed in a cell of the grid
      // THEN: the answer is the same
      await expectItsRecordAndNoCreation(await openGridPicker(page))
    }
  )

  test(
    'APP-PAGES-DATATABLE-PICKER-023: a picker offers a creation only once it has searched for the name typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a company called Nordic Timber, and a contact without a company
      await startServerWithSchema(contactsWithEveryPicker())
      await executeQuery("INSERT INTO companies (name) VALUES ('Nordic Timber')")
      await executeQuery("INSERT INTO contacts (id, name) VALUES (1, 'Claire Fontaine')")

      const expectNoCreationWhileSearching = async (company: Locator): Promise<void> => {
        const nordicTimber = page.getByRole('option', { name: 'Nordic Timber', exact: true })

        // GIVEN: a name no company has was typed, its search has answered with
        // nothing, and its creation is offered
        await company.fill('Zenith Robotics')
        await expect(nordicTimber).toHaveCount(0)
        await expect(createRow(page, 'Zenith Robotics')).toBeVisible()
        const creationsOffered = await watchCreationsOffered(page)

        // WHEN: she types the name of the company that exists instead
        await company.fill('Nordic Timber')
        await expect(nordicTimber).toBeVisible()

        // THEN: creating it was offered at no moment, not even while it was searched for
        expect(await creationsOffered()).toEqual(["Create 'Zenith Robotics'"])
      }

      await expectNoCreationWhileSearching(await openGridPicker(page))
      await expectNoCreationWhileSearching(await openStandalonePicker(page))
    }
  )

  // ==========================================================================
  // REGRESSION — a form has a real picker, and the picker reaches past the 20 rows it loads at a
  // time.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-PICKER-REGRESSION: a form links a record and a large related table can be paged through',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema({
        name: 'record-picker-regression',
        tables: dealsWithCompaniesTables,
        pages: [
          {
            name: 'link-deal',
            path: '/deals/:id/link',
            components: [
              {
                type: 'form',
                dataSource: { table: 'deals', mode: 'single', param: 'id' },
                action: { type: 'crud', operation: 'update', table: 'deals' },
              },
            ],
          },
          {
            name: 'edit-deal',
            path: '/deals/:id/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'deals', mode: 'single', param: 'id' },
                fields: [{ field: 'company', readOnly: true }],
                action: { type: 'crud', operation: 'update', table: 'deals' },
              },
            ],
          },
          {
            name: 'deals',
            path: '/deals',
            components: [
              {
                type: 'table',
                dataSource: { table: 'deals' },
                columns: [
                  { field: 'name', label: 'Deal', editable: true },
                  { field: 'company', label: 'Company', editable: true },
                ],
              },
            ],
          },
        ],
      })
      const values = Array.from(
        { length: 25 },
        (_, i) => `('Company ${String(i + 1).padStart(2, '0')}')`
      ).join(', ')
      await executeQuery(`INSERT INTO companies (name) VALUES ${values}`)
      await executeQuery("INSERT INTO deals (name) VALUES ('Draft')")

      await test.step('APP-PAGES-DATATABLE-PICKER-001: a relationship column renders a searchable picker on a form, not a text box', async () => {
        await page.goto('/deals/1/link')
        const companyControl = page.getByLabel(/company/i)
        await expect(companyControl).toHaveAttribute('role', 'combobox')
        await companyControl.fill('Company 01')
        await page.getByRole('option', { name: 'Company 01' }).click()
        await page.getByLabel('Name').fill('Pilot rollout')
        await page.getByRole('button', { name: /update|save|submit/i }).click()
        await expect(async () => {
          const records = (await (await request.get('/api/tables/deals/records')).json()).records
          expect(records).toHaveLength(1)
          expect(String(records[0].fields.company)).toBe('1')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-002: the edit form resolves the display value read-only', async () => {
        await page.goto('/deals/1/edit')
        await expect(page.getByLabel(/company/i)).toHaveValue('Company 01')
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-003: a 25-row related table can be paged past 20', async () => {
        await page.goto('/deals')
        await page.locator('td[data-field="company"]').first().dblclick()
        await expect(page.getByRole('option')).toHaveCount(20)
        await page.getByRole('button', { name: /load.*more/i }).click()
        await expect(page.getByRole('option')).toHaveCount(25)
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-004 (control): a failed candidate load reads differently from an empty result', async () => {
        await page.keyboard.press('Escape')
        await page.route('**/api/tables/companies/records**', (route) => route.abort())
        await page.locator('td[data-field="company"]').first().dblclick()
        await page.getByRole('combobox').fill('Company')
        await expect(page.getByText('Could not load records')).toBeVisible()
        await expect(page.getByText('No matching records')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-005: the picker creates a missing company and links it', async () => {
        // The previous step armed a route interception that ABORTS every
        // `companies` records request, and a `page.route` outlives the step
        // that installed it.
        await page.unroute('**/api/tables/companies/records**')

        // Own boot, and deliberately without `auth`: this step is about
        // `allowCreate`, and the regression holds no session, so declaring an
        // auth strategy here would refuse the create for a reason -005 is not
        // about. The permission half has its own step below.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'record-picker-regression-create',
          tables: dealsWithAllowCreate,
          pages: [DEALS_GRID_PAGE],
        })
        // `startServerWithSchema` reuses the database across boots, so this
        // step identifies its own records BY NAME rather than by id.
        await executeQuery("INSERT INTO deals (name) VALUES ('Regression rollout')")

        await page.goto('/deals')
        const dealRow = page.locator('tr[data-row-id]').filter({ hasText: 'Regression rollout' })
        await expect(dealRow).toHaveCount(1)
        await dealRow.locator('td[data-field="company"]').dblclick()
        await page.getByRole('combobox').fill('Zenith Robotics')
        await page.getByRole('option', { name: /create .*zenith robotics/i }).click()

        await expect(async () => {
          // `?limit=100` because the 25 companies seeded earlier would
          // otherwise fill the default page, and the new row sorts LAST under
          // the default id-ascending order.
          const companies = (
            await (await request.get('/api/tables/companies/records?limit=100')).json()
          ).records
          const created = companies.filter(
            (r: { fields: { name: string } }) => r.fields.name === 'Zenith Robotics'
          )
          expect(created).toHaveLength(1)
          const deals = (await (await request.get('/api/tables/deals/records?limit=100')).json())
            .records
          const deal = deals.find(
            (r: { fields: { name: string } }) => r.fields.name === 'Regression rollout'
          )
          expect(String(deal.fields.company)).toBe(String(created[0].id))
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-006: a create the related table refuses names the blocking column', async () => {
        // Fresh table NAMES and ids, not a second shape for `companies`. The
        // database is reused across boots, so declaring a required `industry`
        // on the already-populated `companies` is an ALTER that fails on its
        // existing rows before the server can start.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'record-picker-regression-refused',
          tables: [
            {
              id: 22,
              name: 'suppliers',
              permissions: FULL_ACCESS,
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'industry', type: 'single-line-text', required: true },
              ],
            },
            {
              id: 21,
              name: 'orders',
              permissions: FULL_ACCESS,
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                {
                  name: 'supplier',
                  type: 'relationship',
                  relatedTable: 'suppliers',
                  relationType: 'many-to-one',
                  displayField: 'name',
                  allowCreate: true,
                },
              ],
            },
          ],
          pages: [
            {
              name: 'orders',
              path: '/orders',
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders' },
                  columns: [
                    { field: 'name', label: 'Order', editable: true },
                    { field: 'supplier', label: 'Supplier', editable: true },
                  ],
                },
              ],
            },
          ],
        })
        await executeQuery("INSERT INTO orders (name) VALUES ('Refused rollout')")

        await page.goto('/orders')
        const row = page.locator('tr[data-row-id]').filter({ hasText: 'Refused rollout' })
        await row.locator('td[data-field="supplier"]').dblclick()
        await page.getByRole('combobox').fill('Zenith Robotics')
        await page.getByRole('option', { name: /create .*zenith robotics/i }).click()

        await expect(page.getByText(/industry/i)).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-007: the create affordance is absent for a role that cannot create the related record', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'record-picker-regression-permission',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 2,
              name: 'companies',
              permissions: { read: 'all', create: ['admin'], update: 'all', delete: ['admin'] },
              fields: [{ name: 'name', type: 'single-line-text' }],
            },
            {
              id: 1,
              name: 'deals',
              permissions: FULL_ACCESS,
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                {
                  name: 'company',
                  type: 'relationship',
                  relatedTable: 'companies',
                  relationType: 'many-to-one',
                  displayField: 'name',
                  allowCreate: true,
                },
              ],
            },
          ],
          pages: [DEALS_GRID_PAGE],
        })
        await createAuthenticatedMember({ email: 'member@example.com', password: 'Pass1234!' })
        await executeQuery("INSERT INTO companies (name) VALUES ('Acme Corp')")
        await executeQuery("INSERT INTO deals (name) VALUES ('Member rollout')")

        await page.goto('/deals')
        const row = page.locator('tr[data-row-id]').filter({ hasText: 'Member rollout' })
        await row.locator('td[data-field="company"]').dblclick()
        const search = page.getByRole('combobox')
        await search.fill('Zenith Robotics')
        await expect(page.getByRole('option', { name: /create/i })).toHaveCount(0)
        await expect(page.getByText('No matching records')).toBeVisible()

        // Control: the picker still links an existing record.
        await search.fill('Acme')
        await expect(page.getByRole('option', { name: 'Acme Corp' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-008 / APP-PAGES-DATATABLE-PICKER-009 / APP-PAGES-DATATABLE-PICKER-010: a capped picker holds at its ceiling, and so does every write behind it', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'record-picker-regression-cap',
          tables: postsWithCappedTags,
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              components: [
                {
                  type: 'form',
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                },
              ],
            },
          ],
        })
        await executeQuery("INSERT INTO tags (name) VALUES ('release'), ('design'), ('security')")
        await executeQuery("INSERT INTO posts (title) VALUES ('Release notes')")

        await page.goto('/posts/1/edit')
        await page.getByLabel(/tags/i).click()
        await page.getByRole('option', { name: 'release' }).click()
        await page.getByRole('option', { name: 'design' }).click()
        await expect(page.getByText('2 of 2 linked')).toBeVisible()
        await expect(page.getByRole('option')).toHaveCount(0)

        const refused = await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Grid interactions', tags: ['1', '2', '3'] } },
        })
        expect(refused.status()).toBe(400)
        expect((await refused.json()).errors[0].field).toBe('tags')

        // The batch path answers the same, so the cap is a rule rather than a
        // property of whichever route the caller happened to pick.
        const batched = await request.post('/api/tables/posts/records/batch', {
          data: { records: [{ fields: { title: 'Batched', tags: ['1', '2', '3'] } }] },
        })
        expect(batched.status()).toBe(400)
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-011 / APP-PAGES-DATATABLE-PICKER-012 / APP-PAGES-DATATABLE-PICKER-013: the picker is driven from the keyboard, and Enter picks rather than sends', async () => {
        await startServerWithSchema(dealContactApp, { freshDatabase: true })
        await executeQuery(DEAL_CONTACT_ROWS)
        await page.goto('/deals/1')
        const person = page.getByRole('combobox', { name: 'Person' })
        await expect(person).toHaveValue('Blake Other')

        await person.fill('Alex')
        await person.press('ArrowDown')
        await person.press('ArrowDown')
        await person.press('ArrowUp')
        await expect(page.getByRole('option', { selected: true })).toHaveText('Alex Martin')
        await person.press('Enter')
        await expect(person).toHaveValue('Alex Martin')
        await expect(page).toHaveURL('/deals/1')
        const untouched = await (await request.get('/api/tables/deals/records/1')).json()
        expect(String(untouched.fields.person)).toBe('3')

        await person.fill('Alexandra')
        await expect(page.getByRole('listbox')).toBeVisible()
        await person.press('Escape')
        await expect(person).toHaveAttribute('aria-expanded', 'false')

        await page.getByRole('button', { name: /^Clear/ }).click()
        await person.fill('Alex')
        await person.press('ArrowDown')
        await person.press('ArrowDown')
        await person.press('Enter')
        await page.getByRole('button', { name: 'Save' }).click()
        await expect(async () => {
          const saved = await (await request.get('/api/tables/deals/records/1')).json()
          expect(String(saved.fields.person)).toBe('2')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-014 / APP-PAGES-DATATABLE-PICKER-015: in a sheet the picker opens closed and draws its suggestions on a popover above the next field', async () => {
        await startServerWithSchema(needsSheetApp, { freshDatabase: true })
        await executeQuery(NEEDS_SHEET_EVENTS)
        await page.goto('/')
        await page.getByRole('button', { name: 'New need' }).click()
        const sheet = page.getByRole('dialog', { name: 'New need' })
        const event = sheet.getByRole('combobox', { name: 'Event' })
        await expect(event).toHaveAttribute('aria-expanded', 'false')
        await event.fill('Workshop')
        await expect(event).toHaveAttribute('aria-expanded', 'true')
        await expect(page.getByRole('option')).toHaveCount(3)
        const surface = await page.getByRole('listbox').evaluate((list) => {
          const style = getComputedStyle(list.parentElement as Element)
          return { shadow: style.boxShadow, border: parseFloat(style.borderTopWidth) }
        })
        expect(surface.shadow).not.toBe('none')
        expect(surface.border).toBeGreaterThan(0)
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-018: a sheet offers a creation beside a company that resembles the name, not beside one that has it', async () => {
        await startServerWithSchema(contactsWithEveryPicker(), { freshDatabase: true })
        await executeQuery("INSERT INTO companies (name) VALUES ('Nordic Timber')")
        const sheet = await openNewContact(page)
        const company = sheet.getByRole('combobox', { name: 'Company' })
        await company.fill('Nordic')
        await expect(page.getByRole('option', { name: 'Nordic Timber', exact: true })).toBeVisible()
        await expect(createRow(page, 'Nordic')).toBeVisible()
        await company.fill('nordic timber')
        await expect(createRow(page, 'nordic')).toHaveCount(0)
        await expect(page.getByRole('option', { name: 'Nordic Timber', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-021: the arrow keys reach the creation row, and Enter creates without submitting', async () => {
        const sheet = await openNewContact(page)
        await sheet.getByLabel('Name').fill('Claire Fontaine')
        const company = sheet.getByRole('combobox', { name: 'Company' })
        await company.fill('Lakeside Roofing')
        await expect(createRow(page, 'Lakeside Roofing')).toBeVisible()
        await company.press('ArrowDown')
        await company.press('Enter')
        await expect
          .poll(() => companyNames(executeQuery))
          .toEqual(['Lakeside Roofing', 'Nordic Timber'])
        await expect(company).toHaveValue('Lakeside Roofing')
        expect(await contactsWithCompany(executeQuery)).toEqual([])
        await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-016: a sheet adding a contact creates the company it does not find, and saves the contact tied to it', async () => {
        const sheet = await openNewContact(page)
        await sheet.getByLabel('Name').fill('Claire Fontaine')
        const company = sheet.getByRole('combobox', { name: 'Company' })
        await company.fill('Moreau Electric')
        await createRow(page, 'Moreau Electric').click()
        await expect(company).toHaveValue('Moreau Electric')
        await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
        await sheet.getByRole('button', { name: /save|create|add/i }).click()
        await expect
          .poll(() => contactsWithCompany(executeQuery))
          .toEqual(['Claire Fontaine: Moreau Electric'])
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-017: the form changing a contact creates the company it does not find, and saves the contact tied to it', async () => {
        await executeQuery('DELETE FROM contacts')
        await executeQuery("INSERT INTO contacts (id, name) VALUES (50, 'Hugo Lambert')")
        await page.goto('/contacts/50')
        await page.getByLabel('Email').fill('hugo@atelier.example')
        const company = page.getByRole('combobox', { name: 'Company' })
        await company.fill('Atelier Lambert')
        await createRow(page, 'Atelier Lambert').click()
        await expect(company).toHaveValue('Atelier Lambert')
        await expect(page.getByLabel('Email')).toHaveValue('hugo@atelier.example')
        await page.getByRole('button', { name: 'Save contact' }).click()
        await expect
          .poll(() => contactsWithCompany(executeQuery))
          .toEqual(['Hugo Lambert: Atelier Lambert'])
        expect(await companyNames(executeQuery)).toEqual([
          'Atelier Lambert',
          'Lakeside Roofing',
          'Moreau Electric',
          'Nordic Timber',
        ])
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-023: the grid and the standalone picker offer a creation only once they have searched for the name typed', async () => {
        for (const openPicker of [openGridPicker, openStandalonePicker]) {
          const company = await openPicker(page)
          await company.fill('Zenith Robotics')
          await expect(createRow(page, 'Zenith Robotics')).toBeVisible()
          const creationsOffered = await watchCreationsOffered(page)
          await company.fill('Nordic Timber')
          await expect(
            page.getByRole('option', { name: 'Nordic Timber', exact: true })
          ).toBeVisible()
          expect(await creationsOffered()).toEqual(["Create 'Zenith Robotics'"])
        }
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-022: a company of exactly the name typed is offered past the first ones found, and no creation, in a sheet and in the grid', async () => {
        const branches = Array.from(
          { length: 25 },
          (_, index) => `('Harbour Works ${String(index + 1).padStart(2, '0')}')`
        )
        await executeQuery(`INSERT INTO companies (name) VALUES ${branches.join(', ')}`)
        await executeQuery("INSERT INTO companies (name) VALUES ('Harbour Works')")
        const expectItsRecordAndNoCreation = async (company: Locator): Promise<void> => {
          await company.fill('harbour works')
          await expect(page.getByRole('option', { name: 'Harbour Works 01' })).toBeVisible()
          await expect(
            page.getByRole('option', { name: 'Harbour Works', exact: true })
          ).toBeVisible()
          await expect(createRow(page, 'harbour works')).toHaveCount(0)
        }
        const sheet = await openNewContact(page)
        await expectItsRecordAndNoCreation(sheet.getByRole('combobox', { name: 'Company' }))
        await expectItsRecordAndNoCreation(await openGridPicker(page))
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-020: a company the app refuses to create names the field it lacks, and the sheet keeps what was typed', async () => {
        await startServerWithSchema(
          contactsApp({
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            companyAccess: { ...FULL_ACCESS, create: ['admin'] },
            companyFields: [
              {
                id: 2,
                name: 'industry',
                type: 'single-line-text',
                label: 'Industry',
                required: true,
              },
            ],
          }),
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO companies (name, industry) VALUES ('Nordic Timber', 'Forestry')"
        )
        await executeQuery("INSERT INTO contacts (id, name) VALUES (1, 'Claire Fontaine')")
        await createAuthenticatedAdmin({ email: 'admin@workshop.example', password: 'Pass1234!' })
        const sheet = await openNewContact(page)
        await sheet.getByLabel('Name').fill('Claire Fontaine')
        await sheet.getByRole('combobox', { name: 'Company' }).fill('Moreau Electric')
        await createRow(page, 'Moreau Electric').click()
        await expect(page.getByText(/industry/i)).toBeVisible()
        expect(await companyNames(executeQuery)).toEqual(['Nordic Timber'])
        await expect(sheet.getByLabel('Name')).toHaveValue('Claire Fontaine')
      })

      await test.step('APP-PAGES-DATATABLE-PICKER-019: a form and a sheet offer no creation to a reader who may not add the related record', async () => {
        await createAuthenticatedMember({ email: 'member@workshop.example', password: 'Pass1234!' })
        const expectNoCreation = async (company: Locator): Promise<void> => {
          await company.fill('Moreau Electric')
          await expect(page.getByText('No matching records')).toBeVisible()
          await expect(page.getByRole('option', { name: /create/i })).toHaveCount(0)
        }
        const sheet = await openNewContact(page)
        await expectNoCreation(sheet.getByRole('combobox', { name: 'Company' }))
        await page.goto('/contacts/1')
        await expectNoCreation(page.getByRole('combobox', { name: 'Company' }))
      })
    }
  )
})
