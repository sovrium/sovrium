/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Form Auto-Save
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-005
 */

/**
 * A coworking space's member page: one auto-saving form bound to the member
 * in the address, holding the plans she subscribes to (a multi-select) beside
 * her name. Opened and left alone, the form must write nothing: unchanged plans sent again and
 * again, each write refreshing the page, would end with the reads answering 429.
 */
const memberPlansApp = {
  name: 'coworking-members',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'plans',
          type: 'multi-select' as const,
          options: [
            { value: 'fixed', label: 'Fixed desk' },
            { value: 'nomad', label: 'Nomad' },
            { value: 'meeting', label: 'Meeting room hours' },
          ],
        },
        {
          id: 3,
          name: 'zone',
          type: 'single-select' as const,
          options: [
            { value: 'quiet', label: 'Quiet zone' },
            { value: 'open', label: 'Open space' },
          ],
        },
      ],
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: 'all' as const,
        delete: 'all' as const,
      },
    },
  ],
  pages: [
    {
      name: 'member',
      path: '/members/:id',
      components: [
        {
          type: 'form' as const,
          action: { type: 'crud' as const, operation: 'update' as const, table: 'members' },
          dataSource: { table: 'members', mode: 'single' as const, param: 'id' },
          fields: [{ field: 'name' }, { field: 'plans' }, { field: 'zone', defaultValue: 'quiet' }],
          autoSave: { saveMode: 'auto' as const, saveIndicatorPosition: 'inline' as const },
        },
      ],
    },
  ],
}

/**
 * The same coworking space's member record, with the fields whose reading the
 * form must compare by value rather than by text: a tick with a default, a
 * deposit kept to the cent, a list of badges, and an arrival time kept in the
 * space's own zone. One page saves as she types, the other when she leaves a
 * field.
 */
const memberDetailsApp = {
  name: 'coworking-member-details',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'desk', type: 'single-line-text' as const },
        { id: 3, name: 'newsletter', type: 'checkbox' as const },
        { id: 4, name: 'deposit', type: 'decimal' as const, precision: 2 },
        { id: 5, name: 'badges', type: 'array' as const },
        { id: 6, name: 'arrives', type: 'datetime' as const, timeZone: 'Europe/Paris' },
      ],
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: 'all' as const,
        delete: 'all' as const,
      },
    },
  ],
  pages: [
    {
      name: 'member-details',
      path: '/members/:id',
      components: [
        {
          type: 'form' as const,
          action: { type: 'crud' as const, operation: 'update' as const, table: 'members' },
          dataSource: { table: 'members', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'name' },
            { field: 'newsletter', defaultValue: true },
            { field: 'deposit' },
            { field: 'badges' },
            { field: 'arrives' },
          ],
          autoSave: { saveMode: 'auto' as const },
        },
      ],
    },
    {
      name: 'member-desk',
      path: '/members/:id/desk',
      components: [
        {
          type: 'form' as const,
          action: { type: 'crud' as const, operation: 'update' as const, table: 'members' },
          dataSource: { table: 'members', mode: 'single' as const, param: 'id' },
          fields: [{ field: 'name' }, { field: 'desk' }],
          autoSave: { saveMode: 'onBlur' as const },
        },
      ],
    },
  ],
}

/** One member's stored column, read straight from the database. */
async function storedMember(
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>,
  column: string
): Promise<unknown> {
  return (await executeQuery(`SELECT ${column}::text AS value FROM members WHERE id = 1`)).rows[0]
    ?.value
}

/** Every record write (`PATCH`) the page sends from now on, counted. */
function countRecordWrites(page: Page): { readonly count: () => number } {
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && /\/api\/tables\/[^/]+\/records\//.test(request.url())) {
      writes.push(request.url())
    }
  })
  return { count: () => writes.length }
}

/**
 * Several auto-save windows (each 500 ms after the last change): long enough
 * for a form that writes on its own to have written more than once.
 */
const SEVERAL_SAVE_WINDOWS_MS = 3000

/**
 * Holds the page's interactive code back until `release` is called, so a
 * reader can type into the form the server drew before it becomes interactive.
 */
async function holdInteractiveCode(page: Page): Promise<{ readonly release: () => void }> {
  const gate = Promise.withResolvers<void>()
  await page.route('**/assets/islands/**', async (route) => {
    await gate.promise
    await route.continue().catch(() => undefined)
  })
  return { release: gate.resolve }
}

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-005: Form Auto-Save', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-AUTOSAVE-023: form with auto saveMode persists field changes after debounce',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form page with auto saveMode and an existing record to edit
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'description', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }, { field: 'description' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, description) VALUES ('Alpha', 'Original desc')")

      // WHEN: user edits a form field
      await page.goto('/orders/1')
      const nameInput = page.locator('input[name="name"]')
      await nameInput.fill('Beta')
      await page.waitForTimeout(600)

      // THEN: the change is auto-saved
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-024: form with onBlur saveMode persists on field blur',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form page with onBlur saveMode that saves when the user leaves a field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }],
                autoSave: { saveMode: 'onBlur' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits and blurs
      await page.goto('/orders/1')
      const nameInput = page.locator('input[name="name"]')
      await nameInput.fill('Beta')
      await nameInput.blur()
      await page.waitForTimeout(200)

      // THEN: the change is persisted
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-025: form validation errors prevent auto-save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form page with email validation and auto-save enabled
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'email' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (email) VALUES ('test@example.com')")

      // WHEN: user enters an invalid email
      await page.goto('/orders/1')
      const emailInput = page.locator('input[name="email"]')
      await emailInput.fill('not-an-email')
      await page.waitForTimeout(600)

      // THEN: auto-save does NOT fire, original value is preserved
      const result = await executeQuery('SELECT email FROM orders LIMIT 1')
      expect(result.rows[0].email).toBe('test@example.com')
    }
  )

  test(
    'APP-AUTOSAVE-026: form auto-save only sends changed fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form page with auto-save and a record with multiple fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }, { field: 'status' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")

      // WHEN: user only changes name
      await page.goto('/orders/1')
      await page.locator('input[name="name"]').fill('Beta')
      await page.waitForTimeout(600)

      // THEN: status is unchanged
      const result = await executeQuery('SELECT name, status FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
      expect(result.rows[0].status).toBe('pending')
    }
  )

  test(
    'APP-AUTOSAVE-027: form with single mode in edit mode supports auto-save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A single-record edit form with auto-save enabled on an existing record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user navigates to the edit page and changes the name
      await page.goto('/orders/1')
      await page.locator('input[name="name"]').fill('Beta')
      await page.waitForTimeout(600)

      // THEN: auto-save persists the change
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-028: a form that adds a record (a forms[] entry placed with formRef) does NOT auto-save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A page adding a new order through a `forms[]` entry placed with
      // formRef, even with auto-save asked for — auto-save edits a record that
      // exists; a new record needs an explicit submit
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'new-order',
            title: 'New order',
            submitTo: { table: 'orders' },
            fields: [{ kind: 'table-field', column: 'name' }],
          },
        ],
        pages: [
          {
            name: 'New Order',
            path: '/orders/new',
            components: [{ type: 'form', formRef: 'new-order', autoSave: { saveMode: 'auto' } }],
          },
        ],
      })

      // WHEN: user fills out the form without submitting it
      await page.goto('/orders/new')
      await page.locator('input[name="name"]').fill('New Order')
      await page.waitForTimeout(600)

      // THEN: no record was created (nothing is stored before a submit)
      const result = await executeQuery('SELECT COUNT(*) as count FROM orders')
      expect(Number(result.rows[0].count)).toBe(0)
    }
  )

  test(
    'APP-AUTOSAVE-040: an auto-saving form whose multi-select holds options sends no write when the page is opened and nothing is edited',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Léa Fontaine, a member on a fixed desk who also books meeting
      // rooms, on her member page whose form auto-saves
      await startServerWithSchema(memberPlansApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa Fontaine', plans: ['fixed', 'meeting'] } },
      })
      expect(created.status()).toBe(201)
      const writes = countRecordWrites(page)

      // WHEN: the page is opened and nothing is touched for several save windows
      await page.goto('/members/1')
      await expect(page.getByRole('checkbox', { name: 'Fixed desk' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'Meeting room hours' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'Nomad' })).not.toBeChecked()
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

      // THEN: the form sent no write at all
      expect(writes.count()).toBe(0)

      // AND: her plans are stored as they were
      const stored = await page.request.get('/api/tables/members/records/1')
      expect(((await stored.json()) as { fields: { plans: string[] } }).fields.plans).toEqual([
        'fixed',
        'meeting',
      ])

      // AND (positive control: the form does write when she edits): renaming
      // her sends a write, so the silence above was not a form unable to save
      await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
      await expect.poll(() => writes.count()).toBeGreaterThan(0)
      await expect
        .poll(
          async () => (await executeQuery('SELECT name FROM members WHERE id = 1')).rows[0].name
        )
        .toBe('Léa Fontaine-Roche')
    }
  )

  test(
    'APP-AUTOSAVE-041: ticking one more option of that multi-select sends exactly one write, and the page taking it back sends no other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Léa Fontaine on a fixed desk, her member page open and left alone
      await startServerWithSchema(memberPlansApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa Fontaine', plans: ['fixed'] } },
      })
      expect(created.status()).toBe(201)
      await page.goto('/members/1')
      await expect(page.getByRole('checkbox', { name: 'Fixed desk' })).toBeChecked()
      const writes = countRecordWrites(page)

      // WHEN: she adds the Nomad plan
      await page.getByRole('checkbox', { name: 'Nomad' }).check()

      // THEN: one write is sent, carrying both plans
      await expect.poll(() => writes.count()).toBe(1)
      await expect
        .poll(async () => {
          const stored = await page.request.get('/api/tables/members/records/1')
          return ((await stored.json()) as { fields: { plans: string[] } }).fields.plans
        })
        .toEqual(['fixed', 'nomad'])

      // AND: once the page has taken that write back, no other write follows
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
      expect(writes.count()).toBe(1)
      await expect(page.getByRole('checkbox', { name: 'Nomad' })).toBeChecked()
    }
  )

  test(
    'APP-AUTOSAVE-042: an auto-saving form whose multi-select holds no option sends no write when the page is opened',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Malik Benali, a new member with no plan yet, on his member page
      // whose form auto-saves
      await startServerWithSchema(memberPlansApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Malik Benali', plans: [] } },
      })
      expect(created.status()).toBe(201)
      const writes = countRecordWrites(page)

      // WHEN: the page is opened and nothing is touched for several save windows
      await page.goto('/members/1')
      await expect(page.locator('input[name="name"]')).toHaveValue('Malik Benali')
      await expect(page.getByRole('checkbox', { name: 'Fixed desk' })).not.toBeChecked()
      await expect(page.getByRole('checkbox', { name: 'Nomad' })).not.toBeChecked()
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

      // THEN: the form sent no write
      expect(writes.count()).toBe(0)

      // AND (positive control: the form writes once he picks a plan)
      await page.getByRole('checkbox', { name: 'Nomad' }).check()
      await expect.poll(() => writes.count()).toBe(1)
    }
  )

  test(
    'APP-AUTOSAVE-043: opening an auto-saving form never stores its default into a field the record leaves empty; the field is stored once the reader picks a value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Malik Benali, a member who has not picked a zone yet, on his
      // member page whose form auto-saves and declares Quiet zone as the zone
      // a new member starts on
      await startServerWithSchema(memberPlansApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Malik Benali', plans: ['nomad'] } },
      })
      expect(created.status()).toBe(201)
      const writes = countRecordWrites(page)

      // WHEN: the page is opened and left alone
      await page.goto('/members/1')
      await expect(page.locator('input[name="name"]')).toHaveValue('Malik Benali')
      const zone = page.getByRole('combobox', { name: 'Zone' })
      await expect(zone).toBeEnabled()
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

      // THEN: opening the page wrote nothing, and his zone is still empty
      expect(writes.count()).toBe(0)
      const stored = await executeQuery('SELECT zone FROM members WHERE id = 1')
      expect(stored.rows[0].zone).toBeNull()

      // AND: once he picks a zone, that value is stored
      await zone.click()
      await page.getByRole('option', { name: 'Open space' }).click()
      await expect
        .poll(
          async () => (await executeQuery('SELECT zone FROM members WHERE id = 1')).rows[0].zone
        )
        .toBe('open')
    }
  )

  test(
    'APP-AUTOSAVE-044: what the reader types before the form becomes interactive is saved like any other edit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Léa Fontaine on her member page, on a slow connection: the form
      // the server drew is on screen, its interactive code not yet arrived
      await startServerWithSchema(memberPlansApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa Fontaine', plans: ['fixed'] } },
      })
      expect(created.status()).toBe(201)
      const held = await holdInteractiveCode(page)
      await page.goto('/members/1', { waitUntil: 'commit' })
      await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine')

      // WHEN: she corrects her name at once, then the code arrives
      await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
      // (control: the form was not yet interactive when she typed)
      await expect(page.locator('[data-island="crud-form"][data-island-ready]')).toHaveCount(0)
      held.release()
      await expect(page.locator('[data-island="crud-form"][data-island-ready]')).toHaveCount(1)
      await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine-Roche')

      // THEN: her correction is stored without a further keystroke
      await expect
        .poll(
          async () => (await executeQuery('SELECT name FROM members WHERE id = 1')).rows[0].name,
          { timeout: 10_000 }
        )
        .toBe('Léa Fontaine-Roche')

      // AND: the zone she never touched was not stored with it
      const stored = await executeQuery('SELECT zone FROM members WHERE id = 1')
      expect(stored.rows[0].zone).toBeNull()
    }
  )

  test(
    'APP-AUTOSAVE-045: a tick the reader changes on a field the record leaves empty is stored, whichever way she changes it, even onto the default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Malik Benali, who has never answered the newsletter question; the
      // form starts a new member on the newsletter (a default of true)
      await startServerWithSchema(memberDetailsApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Malik Benali' } },
      })
      expect(created.status()).toBe(201)
      expect(await storedMember(executeQuery, 'newsletter')).toBeNull()
      await page.goto('/members/1')
      const newsletter = page.getByRole('checkbox', { name: 'Newsletter' })
      await expect(newsletter).toBeEnabled()
      const shownTicked = await newsletter.isChecked()

      // WHEN: he changes the tick from whatever the form shows
      await newsletter.setChecked(!shownTicked)

      // THEN: his choice is stored
      await expect
        .poll(() => storedMember(executeQuery, 'newsletter'), { timeout: 10_000 })
        .toBe(String(!shownTicked))

      // WHEN: he changes his mind back
      await newsletter.setChecked(shownTicked)

      // THEN: that choice is stored too, and a reload shows what he left
      await expect
        .poll(() => storedMember(executeQuery, 'newsletter'), { timeout: 10_000 })
        .toBe(String(shownTicked))
      await page.reload()
      if (shownTicked)
        await expect(page.getByRole('checkbox', { name: 'Newsletter' })).toBeChecked()
      else await expect(page.getByRole('checkbox', { name: 'Newsletter' })).not.toBeChecked()
    }
  )

  test(
    'APP-AUTOSAVE-046: a number changed past what a floating-point reading can tell apart is still stored as typed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a member whose deposit is kept to the cent on a very large amount
      await startServerWithSchema(memberDetailsApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa Fontaine', deposit: '12345678901234567.89' } },
      })
      expect(created.status()).toBe(201)
      expect(await storedMember(executeQuery, 'deposit')).toBe('12345678901234567.89')
      await page.goto('/members/1')
      const deposit = page.locator('input[name="deposit"]')
      await expect(deposit).toHaveValue('12345678901234567.89')

      // WHEN: the cents are corrected by one
      await deposit.fill('12345678901234567.88')

      // THEN: the corrected amount is stored, to the cent
      await expect
        .poll(() => storedMember(executeQuery, 'deposit'), { timeout: 10_000 })
        .toBe('12345678901234567.88')
    }
  )

  test(
    'APP-AUTOSAVE-047: when the reader goes back to an earlier value while a save is still on its way, the value she left is what is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Léa on her desk page, which saves as she leaves a field; the
      // answer to her second save will be slow to come back
      await startServerWithSchema(memberDetailsApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa', desk: 'A1' } },
      })
      expect(created.status()).toBe(201)
      const slowAnswer = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      let writes = 0
      await page.route(/\/api\/tables\/members\/records\/1$/, async (route) => {
        if (route.request().method() !== 'PATCH') return route.continue()
        writes += 1
        if (writes !== 2) return route.continue()
        // The write reaches the server; only its answer is held back
        const response = await route.fetch()
        second.resolve()
        await slowAnswer.promise
        await route.fulfill({ response })
      })
      await page.goto('/members/1/desk')
      const name = page.locator('input[name="name"]')
      const desk = page.locator('input[name="desk"]')
      await expect(name).toHaveValue('Léa')

      // WHEN: she types her surname and leaves the field (first save)
      await name.fill('Léa F')
      await desk.focus()
      await expect.poll(() => storedMember(executeQuery, 'name')).toBe('Léa F')

      // AND: she adds a letter and leaves again (second save, its answer held)
      await name.fill('Léa Fo')
      await desk.focus()
      await second.promise
      await expect.poll(() => storedMember(executeQuery, 'name')).toBe('Léa Fo')

      // AND: she takes the letter back and leaves, before that answer arrives
      await name.fill('Léa F')
      await desk.focus()
      slowAnswer.resolve()
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

      // THEN: the form and the record both hold the value she left
      await expect(name).toHaveValue('Léa F')
      await expect.poll(() => storedMember(executeQuery, 'name'), { timeout: 10_000 }).toBe('Léa F')
    }
  )

  test(
    'APP-AUTOSAVE-048: a list of values the reader leaves alone is not written when the page is opened',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Léa, who holds two badges, on her member page whose form auto-saves
      await startServerWithSchema(memberDetailsApp)
      const created = await page.request.post('/api/tables/members/records', {
        data: { fields: { name: 'Léa Fontaine', badges: ['first-aider', 'keyholder'] } },
      })
      expect(created.status()).toBe(201)
      const before = await storedMember(executeQuery, 'badges')
      const writes = countRecordWrites(page)

      // WHEN: the page is opened and left alone for several save windows
      await page.goto('/members/1')
      await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine')
      await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

      // THEN: the form sent no write, and her badges are as they were
      expect(writes.count()).toBe(0)
      expect(await storedMember(executeQuery, 'badges')).toBe(before)

      // AND (positive control): renaming her sends a write that leaves her badges alone
      await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
      await expect
        .poll(() => storedMember(executeQuery, 'name'), { timeout: 10_000 })
        .toBe('Léa Fontaine-Roche')
      expect(await storedMember(executeQuery, 'badges')).toBe(before)
    }
  )

  test.describe('in a browser whose clock runs on UTC', () => {
    test.use({ timezoneId: 'UTC' })

    test(
      'APP-AUTOSAVE-049: a date and time kept in a zone other than the browser’s opens on its own wall-clock time and is not written when the page is opened',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: Léa arrives at 09:00 UTC, which the space keeps as 10:00 in Paris
        await startServerWithSchema(memberDetailsApp)
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', arrives: '2026-03-10T09:00:00.000Z' } },
        })
        expect(created.status()).toBe(201)
        const before = await storedMember(executeQuery, 'arrives')
        const writes = countRecordWrites(page)

        // WHEN: the page is opened from a browser on UTC and left alone
        await page.goto('/members/1')
        await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine')
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)

        // THEN: the form shows the Paris time, and nothing was written
        // The control is labelled; a hidden twin of the same name carries the instant
        await expect(page.getByLabel('Arrives', { exact: true })).toHaveValue('2026-03-10T10:00')
        expect(writes.count()).toBe(0)
        expect(await storedMember(executeQuery, 'arrives')).toBe(before)
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-FORM-REGRESSION: form auto-save workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_blur',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_email',
            fields: [{ name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_single',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_create',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'members',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'plans',
                type: 'multi-select',
                options: [
                  { value: 'fixed', label: 'Fixed desk' },
                  { value: 'nomad', label: 'Nomad' },
                  { value: 'meeting', label: 'Meeting room hours' },
                ],
              },
              {
                name: 'zone',
                type: 'single-select',
                options: [
                  { value: 'quiet', label: 'Quiet zone' },
                  { value: 'open', label: 'Open space' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'new-order',
            title: 'New order',
            submitTo: { table: 'orders_create' },
            fields: [{ kind: 'table-field', column: 'name' }],
          },
        ],
        pages: [
          {
            name: 'Edit Order',
            path: '/orders/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders' },
                dataSource: { table: 'orders', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }, { field: 'status' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Edit Order On Blur',
            path: '/orders-blur/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders_blur' },
                dataSource: { table: 'orders_blur', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }],
                autoSave: { saveMode: 'onBlur' },
              },
            ],
          },
          {
            name: 'Edit Order Email',
            path: '/orders-email/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders_email' },
                dataSource: { table: 'orders_email', mode: 'single', param: 'id' },
                fields: [{ field: 'email' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Edit Order Single',
            path: '/orders-single/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'orders_single' },
                dataSource: { table: 'orders_single', mode: 'single', param: 'id' },
                fields: [{ field: 'name' }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'New Order',
            path: '/orders-create/new',
            components: [{ type: 'form', formRef: 'new-order', autoSave: { saveMode: 'auto' } }],
          },
          {
            name: 'Member',
            path: '/members/:id',
            components: [
              {
                type: 'form',
                action: { type: 'crud', operation: 'update', table: 'members' },
                dataSource: { table: 'members', mode: 'single', param: 'id' },
                fields: [
                  { field: 'name' },
                  { field: 'plans' },
                  { field: 'zone', defaultValue: 'quiet' },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")
      await executeQuery("INSERT INTO orders_blur (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_email (email) VALUES ('test@example.com')")
      await executeQuery("INSERT INTO orders_single (name) VALUES ('Alpha')")

      await test.step('APP-AUTOSAVE-023: auto-save persists field change', async () => {
        await page.goto('/orders/1')
        await page.locator('input[name="name"]').fill('Beta')
        // 500ms debounce + hydration + POST round-trip + Postgres commit on the
        // 4-worker CI runner can exceed a 600ms budget under load; 1500ms is
        // ~3x the debounce window and leaves comfortable headroom without
        // changing the auto-save defaults that other specs depend on.
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT name FROM orders LIMIT 1')
        expect(result.rows[0].name).toBe('Beta')
      })

      await test.step('APP-AUTOSAVE-026: only changed fields are sent', async () => {
        const result = await executeQuery('SELECT status FROM orders LIMIT 1')
        expect(result.rows[0].status).toBe('pending')
      })

      await test.step('APP-AUTOSAVE-024: an onBlur form persists when the field loses focus', async () => {
        await page.goto('/orders-blur/1')
        const nameInput = page.locator('input[name="name"]')
        await nameInput.fill('Beta')
        await nameInput.blur()
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT name FROM orders_blur LIMIT 1')).rows[0].name as string,
            { timeout: 10_000 }
          )
          .toBe('Beta')
      })

      await test.step('APP-AUTOSAVE-025: a value that fails field validation is never auto-saved', async () => {
        await page.goto('/orders-email/1')
        await page.locator('input[name="email"]').fill('not-an-email')
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT email FROM orders_email LIMIT 1')
        expect(result.rows[0].email).toBe('test@example.com')
      })

      await test.step('APP-AUTOSAVE-027: a single-record edit form auto-saves its bound record', async () => {
        await page.goto('/orders-single/1')
        await page.locator('input[name="name"]').fill('Beta')
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT name FROM orders_single LIMIT 1')).rows[0].name as string,
            { timeout: 10_000 }
          )
          .toBe('Beta')
      })

      await test.step('APP-AUTOSAVE-028: a form that adds a record does not auto-save — no record appears without an explicit submit', async () => {
        await page.goto('/orders-create/new')
        await page.locator('input[name="name"]').fill('New Order')
        await page.waitForTimeout(1500)
        const result = await executeQuery('SELECT COUNT(*) as count FROM orders_create')
        expect(Number(result.rows[0].count)).toBe(0)
      })

      await test.step('APP-AUTOSAVE-042: an empty multi-select sends no write on open', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Malik Benali', plans: [] } },
        })
        expect(created.status()).toBe(201)
        const writes = countRecordWrites(page)
        await page.goto('/members/1')
        await expect(page.locator('input[name="name"]')).toHaveValue('Malik Benali')
        await expect(page.getByRole('checkbox', { name: 'Nomad' })).not.toBeChecked()
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        expect(writes.count()).toBe(0)
        await page.getByRole('checkbox', { name: 'Nomad' }).check()
        await expect.poll(() => writes.count()).toBe(1)
      })

      await test.step('APP-AUTOSAVE-040: a multi-select holding options sends no write on open', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', plans: ['fixed', 'meeting'] } },
        })
        expect(created.status()).toBe(201)
        const writes = countRecordWrites(page)
        await page.goto('/members/2')
        await expect(page.getByRole('checkbox', { name: 'Fixed desk' })).toBeChecked()
        await expect(page.getByRole('checkbox', { name: 'Meeting room hours' })).toBeChecked()
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        expect(writes.count()).toBe(0)
        await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
        await expect.poll(() => writes.count()).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOSAVE-041: one more option ticked sends exactly one write', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Hugo Martin', plans: ['fixed'] } },
        })
        expect(created.status()).toBe(201)
        await page.goto('/members/3')
        await expect(page.getByRole('checkbox', { name: 'Fixed desk' })).toBeChecked()
        const writes = countRecordWrites(page)
        await page.getByRole('checkbox', { name: 'Nomad' }).check()
        await expect.poll(() => writes.count()).toBe(1)
        await expect
          .poll(async () => {
            const stored = await page.request.get('/api/tables/members/records/3')
            return ((await stored.json()) as { fields: { plans: string[] } }).fields.plans
          })
          .toEqual(['fixed', 'nomad'])
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        expect(writes.count()).toBe(1)
      })

      await test.step('APP-AUTOSAVE-043: opening never stores the form default into an empty field', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Nadia Haddad', plans: ['nomad'] } },
        })
        expect(created.status()).toBe(201)
        const writes = countRecordWrites(page)
        await page.goto('/members/4')
        await expect(page.locator('input[name="name"]')).toHaveValue('Nadia Haddad')
        const zone = page.getByRole('combobox', { name: 'Zone' })
        await expect(zone).toBeEnabled()
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        expect(writes.count()).toBe(0)
        expect(
          (await executeQuery('SELECT zone FROM members WHERE id = 4')).rows[0].zone
        ).toBeNull()
        await zone.click()
        await page.getByRole('option', { name: 'Open space' }).click()
        await expect
          .poll(
            async () => (await executeQuery('SELECT zone FROM members WHERE id = 4')).rows[0].zone
          )
          .toBe('open')
      })

      await test.step('APP-AUTOSAVE-044: text typed before the form is interactive is saved, alone', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', plans: ['fixed'] } },
        })
        expect(created.status()).toBe(201)
        const held = await holdInteractiveCode(page)
        await page.goto('/members/5', { waitUntil: 'commit' })
        await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine')
        await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
        await expect(page.locator('[data-island="crud-form"][data-island-ready]')).toHaveCount(0)
        held.release()
        await expect(page.locator('[data-island="crud-form"][data-island-ready]')).toHaveCount(1)
        await expect
          .poll(
            async () => (await executeQuery('SELECT name FROM members WHERE id = 5')).rows[0].name,
            { timeout: 10_000 }
          )
          .toBe('Léa Fontaine-Roche')
        expect(
          (await executeQuery('SELECT zone FROM members WHERE id = 5')).rows[0].zone
        ).toBeNull()
      })

      // The member details app: a tick with a default, a deposit kept to the
      // cent, a list of badges, and a desk page that saves on leaving a field.
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await startServerWithSchema(memberDetailsApp, { freshDatabase: true })
      const column = async (id: number, name: string): Promise<unknown> =>
        (await executeQuery(`SELECT ${name}::text AS value FROM members WHERE id = ${id}`)).rows[0]
          ?.value

      await test.step('APP-AUTOSAVE-045: a tick changed on an empty field is stored, even onto the default', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Malik Benali' } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: number }
        await page.goto(`/members/${id}`)
        const newsletter = page.getByRole('checkbox', { name: 'Newsletter' })
        await expect(newsletter).toBeEnabled()
        const shownTicked = await newsletter.isChecked()
        await newsletter.setChecked(!shownTicked)
        await expect
          .poll(() => column(id, 'newsletter'), { timeout: 10_000 })
          .toBe(String(!shownTicked))
        await newsletter.setChecked(shownTicked)
        await expect
          .poll(() => column(id, 'newsletter'), { timeout: 10_000 })
          .toBe(String(shownTicked))
      })

      await test.step('APP-AUTOSAVE-046: a number is stored as typed, to the last digit', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', deposit: '12345678901234567.89' } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: number }
        await page.goto(`/members/${id}`)
        const deposit = page.locator('input[name="deposit"]')
        await expect(deposit).toHaveValue('12345678901234567.89')
        await deposit.fill('12345678901234567.88')
        await expect
          .poll(() => column(id, 'deposit'), { timeout: 10_000 })
          .toBe('12345678901234567.88')
      })

      await test.step('APP-AUTOSAVE-047: the value left while a save is on its way is what is stored', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa', desk: 'A1' } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: number }
        const slowAnswer = Promise.withResolvers<void>()
        const second = Promise.withResolvers<void>()
        let writes = 0
        await page.route(new RegExp(`/api/tables/members/records/${id}$`), async (route) => {
          if (route.request().method() !== 'PATCH') return route.continue()
          writes += 1
          if (writes !== 2) return route.continue()
          const response = await route.fetch()
          second.resolve()
          await slowAnswer.promise
          await route.fulfill({ response })
        })
        await page.goto(`/members/${id}/desk`)
        const name = page.locator('input[name="name"]')
        const desk = page.locator('input[name="desk"]')
        await expect(name).toHaveValue('Léa')
        await name.fill('Léa F')
        await desk.focus()
        await expect.poll(() => column(id, 'name')).toBe('Léa F')
        await name.fill('Léa Fo')
        await desk.focus()
        await second.promise
        await expect.poll(() => column(id, 'name')).toBe('Léa Fo')
        await name.fill('Léa F')
        await desk.focus()
        slowAnswer.resolve()
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        await expect(name).toHaveValue('Léa F')
        await expect.poll(() => column(id, 'name'), { timeout: 10_000 }).toBe('Léa F')
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-AUTOSAVE-048: a list left alone is not written on open', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', badges: ['first-aider', 'keyholder'] } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: number }
        const before = await column(id, 'badges')
        const writes = countRecordWrites(page)
        await page.goto(`/members/${id}`)
        await expect(page.locator('input[name="name"]')).toHaveValue('Léa Fontaine')
        await page.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
        expect(writes.count()).toBe(0)
        expect(await column(id, 'badges')).toBe(before)
        await page.locator('input[name="name"]').fill('Léa Fontaine-Roche')
        await expect.poll(() => column(id, 'name'), { timeout: 10_000 }).toBe('Léa Fontaine-Roche')
        expect(await column(id, 'badges')).toBe(before)
      })

      await test.step('APP-AUTOSAVE-049: a date and time in another zone than the browser opens on its own wall clock, unwritten', async () => {
        const created = await page.request.post('/api/tables/members/records', {
          data: { fields: { name: 'Léa Fontaine', arrives: '2026-03-10T09:00:00.000Z' } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: number }
        const before = await column(id, 'arrives')
        const onUtc = await browser.newContext({
          timezoneId: 'UTC',
          baseURL: new URL(page.url()).origin,
        })
        try {
          const reader = await onUtc.newPage()
          const writes = countRecordWrites(reader)
          await reader.goto(`/members/${id}`)
          await expect(reader.locator('input[name="name"]')).toHaveValue('Léa Fontaine')
          await reader.waitForTimeout(SEVERAL_SAVE_WINDOWS_MS)
          await expect(reader.getByLabel('Arrives', { exact: true })).toHaveValue(
            '2026-03-10T10:00'
          )
          expect(writes.count()).toBe(0)
          expect(await column(id, 'arrives')).toBe(before)
        } finally {
          await onUtc.close()
        }
      })
    }
  )
})
