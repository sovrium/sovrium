/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { instantOf } from '@/specs/fixtures/settled-values'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E specs for **field-type cell editors** in the table grid.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-EDITORS
 *
 * The grid picks its editor per field type: a plain `<input type="text">` LOOKS editable and
 * silently accepts prose for a `checkbox`, a `rating` or a `datetime`, and cannot express the value
 * of a multi-select, a relationship or an attachment at all.
 *
 * `src/presentation/design/field-type-behavior.ts` is a `satisfies Record<FieldType,
 * FieldTypeBehavior>` dispatch that breaks at compile time when a field type is added; both
 * CRUD-form views and the grid route through it. `-014` is the guard that the grid uses it.
 *
 * Each test's FIRST assertion anchors on the EDITOR CONTROL appearing, never on the persisted
 * value. A value assertion could fail for two different reasons (no editor, or an editor that
 * writes wrongly) and could pass vacuously against a text box, which happily accepts `.fill()` of
 * anything.
 *
 * Assertions are on EFFECTS: after every commit the record is read back through the API and its
 * TYPE checked. An array must be an array and a boolean a boolean — a repainted cell over an
 * unwritten (or wrongly-typed) row is the "confident and wrong" shape this suite exists to catch.
 *
 * Dialects: `@spec` runs on Postgres (the fixture default) — the dialect where
 * `text[]` and `jsonb` writes actually fail and where SQLite would prove
 * nothing. `eachDialect` wraps the `@regression` only, per its own docblock and
 * the CI runtime budget.
 */

// ---------------------------------------------------------------------------
// Shared config helpers
// ---------------------------------------------------------------------------

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/**
 * A one-page app mounting a `parts` grid (table id 1) over the supplied fields
 * and columns. Every test builds its own narrow app from this so a failure
 * names one field type rather than a shared fixture.
 *
 * The type parameters are `const` and deliberately unconstrained so the caller's
 * literals flow through UNWIDENED to `startServerWithSchema`, which is where
 * AppSchema actually type-checks them. Typing the parameters as
 * `Record<string, unknown>` would compile every config in this file — including
 * a misspelled field type — and is the same defect as suppressing the error.
 */
function partsApp<const F, const C, const E extends object = Record<never, never>>(
  fields: readonly F[],
  columns: readonly C[],
  extras: E = {} as E,
  /**
   * Group the grid. Grouping is configuration on the table — a view's
   * `groupBy` — so a grouped grid binds a view of `parts` rather than carrying
   * a `groupBy` of its own.
   */
  groupBy?: { readonly field: string; readonly direction?: 'asc' | 'desc' }
) {
  return {
    name: 'datatable-cell-editors',
    tables: [
      {
        id: 1,
        name: 'parts',
        permissions: FULL_ACCESS,
        fields,
        ...(groupBy ? { views: [{ id: 'parts_grouped', name: 'Parts grouped', groupBy }] } : {}),
      },
    ],
    pages: [
      {
        name: 'parts',
        path: '/parts',
        components: [
          {
            type: 'table',
            dataSource: groupBy ? { table: 'parts', view: 'parts_grouped' } : { table: 'parts' },
            columns,
            ...extras,
          },
        ],
      },
    ],
  }
}

/**
 * How long a "nothing was written" assertion waits before reading.
 *
 * A negative assertion cannot use `expect(...).toPass()`: that retries until it
 * succeeds, so it passes on its first attempt whenever the write it is meant to
 * catch is simply still in flight. A bounded settle is the only honest way to
 * claim an absence.
 */
const NO_WRITE_SETTLE_MS = 2000

/** Seed one record through the API so the write is dialect-neutral. */
async function seed(
  request: APIRequestContext,
  fields: Record<string, unknown>,
  tableId = 1
): Promise<void> {
  const res = await request.post(`/api/tables/${tableId}/records`, { data: { fields } })
  expect(res.ok(), `seeding ${JSON.stringify(fields)} failed: ${await res.text()}`).toBe(true)
}

/** Read record 1 back through the API. */
async function readRecord(
  request: APIRequestContext,
  tableId = 1,
  recordId = 1
): Promise<Record<string, unknown>> {
  const res = await request.get(`/api/tables/${tableId}/records/${recordId}`)
  const body = await res.json()
  return body.fields as Record<string, unknown>
}

/** Open the grid and wait for the island to hydrate. */
async function openGrid(page: Page): Promise<void> {
  await page.goto('/parts')
  await waitForIslandReady(page, '[data-island="table"]')
}

/**
 * A grid over a `code` column, plus a form over the same table.
 *
 * The form page is the CONTROL. `.cm-editor` is CodeMirror's own root class, so a spec that only
 * looked for it in the grid could fail because the class is wrong rather than because the grid is.
 * Mounting the form beside the grid settles that in the same run: the class is proved to appear in
 * the form's editor.
 */
function codeGridAndFormApp(language: string) {
  return {
    name: 'datatable-cell-editors',
    tables: [
      {
        id: 1,
        name: 'parts',
        permissions: FULL_ACCESS,
        fields: [
          { name: 'label', type: 'single-line-text' as const },
          { name: 'snippet', type: 'code' as const, language },
        ],
      },
    ],
    pages: [
      {
        name: 'parts',
        path: '/parts',
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'parts' },
            columns: [
              { field: 'label', label: 'Label' },
              { field: 'snippet', label: 'Snippet', editable: true },
            ],
          },
        ],
      },
      {
        name: 'parts-form',
        path: '/parts-form/:id',
        components: [
          {
            // An EDIT form over record 1: the page form's own control for a field.
            type: 'form' as const,
            props: { id: 'control-form' },
            dataSource: { table: 'parts', mode: 'single' as const, param: 'id' },
            fields: [{ field: 'snippet' }],
            action: { type: 'crud' as const, operation: 'update' as const, table: 'parts' },
          },
        ],
      },
    ],
  }
}

/**
 * A grid over TWO `code` columns that differ only in how much they declare.
 *
 * `snippet` declares the full set (`language`, `lineNumbers`, `tabSize`,
 * `minLines`); `note` declares the grammar and nothing else. The pair is the
 * whole point: one cell proves a declared property REACHES the grid, the other
 * proves an ABSENT one still lands on the editor's own default rather than on
 * `undefined` — which is the difference between forwarding a bag of keys and
 * forwarding a bag of keys correctly.
 */
function twoCodeColumnsApp() {
  return {
    name: 'datatable-cell-editors-code-settings',
    tables: [
      {
        id: 1,
        name: 'parts',
        permissions: FULL_ACCESS,
        fields: [
          { name: 'label', type: 'single-line-text' as const },
          {
            name: 'snippet',
            type: 'code' as const,
            language: 'sql',
            lineNumbers: false,
            tabSize: 4,
            minLines: 10,
          },
          { name: 'note', type: 'code' as const, language: 'sql' },
        ],
      },
    ],
    pages: [
      {
        name: 'parts',
        path: '/parts',
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'parts' },
            columns: [
              { field: 'label', label: 'Label' },
              { field: 'snippet', label: 'Snippet', editable: true },
              { field: 'note', label: 'Note', editable: true },
            ],
          },
        ],
      },
      {
        // The same CONTROL `codeGridAndFormApp` carries, for the same reason:
        // `.cm-editor` is CodeMirror's own class, so a spec looking for it only
        // in a grid could fail because the class is wrong rather than because
        // the grid is. Having it here lets the regression run every code step
        // against one app.
        name: 'parts-form',
        path: '/parts-form/:id',
        components: [
          {
            // An EDIT form over record 1: the page form's own control for a field.
            type: 'form' as const,
            props: { id: 'control-form' },
            dataSource: { table: 'parts', mode: 'single' as const, param: 'id' },
            fields: [{ field: 'snippet' }],
            action: { type: 'crud' as const, operation: 'update' as const, table: 'parts' },
          },
        ],
      },
    ],
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-EDITORS: Field-type cell editors', () => {
  // -------------------------------------------------------------------------
  // 001 — multi-select
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-001: a multi-select cell picks its declared options and stores an array',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a grid whose editable column is a multi-select with three options
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'tags', type: 'multi-select', options: ['urgent', 'backend', 'frontend'] },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'tags', label: 'Tags', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt', tags: ['urgent'] })
      await openGrid(page)

      // WHEN: the tags cell is opened
      const tagsCell = page.locator('td[data-field="tags"]').first()
      await tagsCell.dblclick()

      // THEN: the editor OFFERS the declared options.
      const editor = page.getByRole('listbox').or(page.getByRole('dialog')).first()
      await expect(editor.getByRole('option', { name: 'backend' })).toBeVisible()
      await expect(editor.getByRole('option', { name: 'frontend' })).toBeVisible()

      // WHEN: a second option is added to the existing one
      await editor.getByRole('option', { name: 'backend' }).click()
      await page.keyboard.press('Escape')

      // THEN: the stored value is an ARRAY of both values — not `urgent,backend`. The type check is
      // the point: a text box would store the joined string and satisfy any assertion that only
      // reads the text.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(Array.isArray(fields.tags)).toBe(true)
        expect([...(fields.tags as string[])].sort()).toEqual(['backend', 'urgent'])
        // AND: the sibling column is untouched.
        expect(fields.label).toBe('Bolt')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 002 — relationship
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-002: a relationship cell searches displayField and stores the foreign key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: `parts.supplier` links to `suppliers`, displayed by `company`: `displayField` is
      // what lets the picker offer names instead of primary keys.
      await startServerWithSchema({
        name: 'datatable-cell-editors',
        tables: [
          {
            id: 2,
            name: 'suppliers',
            permissions: FULL_ACCESS,
            fields: [{ name: 'company', type: 'single-line-text' }],
          },
          {
            id: 1,
            name: 'parts',
            permissions: FULL_ACCESS,
            fields: [
              { name: 'label', type: 'single-line-text' },
              {
                name: 'supplier',
                type: 'relationship',
                relatedTable: 'suppliers',
                relationType: 'many-to-one',
                displayField: 'company',
              },
            ],
          },
        ],
        pages: [
          {
            name: 'parts',
            path: '/parts',
            components: [
              {
                type: 'table',
                dataSource: { table: 'parts' },
                columns: [
                  { field: 'label', label: 'Label' },
                  { field: 'supplier', label: 'Supplier', editable: true },
                ],
              },
            ],
          },
        ],
      })
      await seed(request, { company: 'Acme Fasteners' }, 2)
      await seed(request, { company: 'Borealis Metals' }, 2)
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the supplier cell is opened and searched
      const supplierCell = page.locator('td[data-field="supplier"]').first()
      await supplierCell.dblclick()

      // THEN: a searchable picker appears.
      const search = page.getByRole('combobox')
      await expect(search).toBeVisible()
      await search.fill('Borealis')

      // AND: it searches `company`, the declared displayField — so the matching
      // supplier is offered by NAME and the non-matching one is filtered out.
      // Asserting both halves is what makes this a search rather than a list:
      // an unfiltered picker would satisfy the positive assertion alone.
      await expect(page.getByRole('option', { name: 'Borealis Metals' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Acme Fasteners' })).toHaveCount(0)

      // WHEN: the match is chosen
      await page.getByRole('option', { name: 'Borealis Metals' }).click()

      // THEN: the FOREIGN KEY is stored — the id of the chosen supplier (2),
      // not its display text. A picker that wrote the label would render
      // identically in the cell and be wrong in the column.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(String(fields.supplier)).toBe('2')
        expect(fields.label).toBe('Bolt')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 003 — user
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-003: a user cell picks a directory entry by name and never exposes an email',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a grid with an editable `user` field.
      //
      // `UserFieldSchema` declares only `type` and `allowMultiple`: the picker's candidates come
      // from the app's own user directory, and this spec states the contract that read satisfies.
      await startServerWithSchema({
        name: 'datatable-cell-editors',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'parts',
            permissions: FULL_ACCESS,
            fields: [
              { name: 'label', type: 'single-line-text' },
              { name: 'owner', type: 'user' },
            ],
          },
        ],
        pages: [
          {
            name: 'parts',
            path: '/parts',
            components: [
              {
                type: 'table',
                dataSource: { table: 'parts' },
                columns: [
                  { field: 'label', label: 'Label' },
                  { field: 'owner', label: 'Owner', editable: true },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'dana.reyes@example.com',
        password: 'SecurePass123!',
        name: 'Dana Reyes',
      })
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the owner cell is opened
      const ownerCell = page.locator('td[data-field="owner"]').first()
      await ownerCell.dblclick()

      // THEN: the directory entry is offered by DISPLAY NAME.
      await expect(page.getByRole('option', { name: 'Dana Reyes' })).toBeVisible()

      // AND: the email is nowhere in the picker. A directory listing is the
      // one control here that touches other people's PII, and a picker needs a
      // label, not an address — so this is asserted, not assumed.
      await expect(page.getByRole('listbox')).not.toContainText('dana.reyes@example.com')

      // WHEN: the entry is chosen
      await page.getByRole('option', { name: 'Dana Reyes' }).click()

      // THEN: the user id is stored (the column is an FK to the auth user
      // table), and it is a non-empty scalar rather than the display name.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.owner).toBeTruthy()
        expect(String(fields.owner)).not.toBe('Dana Reyes')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 004 — attachments
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-004: an attachment cell uploads through the bucket and writes what its column accepts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: TWO single-attachment columns that differ only by `storeMetadata`.
      // That flag is not cosmetic — it promotes the column from VARCHAR(255) to
      // JSONB, so the editor must write a bare key into one and a metadata
      // object into the other. One editor writing one shape breaks one of them.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'logo', type: 'single-attachment' },
            { name: 'datasheet', type: 'single-attachment', storeMetadata: true },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'logo', label: 'Logo', editable: true },
            { field: 'datasheet', label: 'Datasheet', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the VARCHAR-backed attachment cell is opened
      const logoCell = page.locator('td[data-field="logo"]').first()
      await logoCell.dblclick()

      // THEN: a file control is offered.
      const logoInput = page.locator('input[type="file"]')
      await expect(logoInput).toBeVisible()

      // WHEN: a file is chosen
      await logoInput.setInputFiles({
        name: 'logo.png',
        mimeType: 'image/png',
        buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
      })

      // THEN: the column holds a bare storage KEY. Writing the metadata object
      // here would exceed / mistype VARCHAR(255) on Postgres.
      //
      // Asserted through the ENRICHED read shape rather than on `typeof`. The
      // records API promotes a bare storage-key string into
      // `{ key, signedUrl, signedUrlExpiresAt }` on the way out (DEC-071 §4,
      // pinned by APP-BUCKETS-SIGNED-URLS-032), so a VARCHAR-backed attachment
      // can never read back as a string however it was written — `typeof` here
      // would fail for the platform's reason rather than this story's. What
      // still separates the two column shapes is the ABSENCE of metadata: a
      // promoted bare key carries `key` and no `name`, while the JSONB variant
      // below carries `name`. A metadata object mistakenly written into this
      // VARCHAR column would surface here as exactly that `name`.
      await expect(async () => {
        const logo = (await readRecord(request)).logo as Record<string, unknown>
        expect(String(logo.key)).toContain('logo')
        expect(logo.name).toBeUndefined()
      }).toPass({ timeout: 15_000 })

      // WHEN: the JSONB-backed cell is opened and uploaded to
      const sheetCell = page.locator('td[data-field="datasheet"]').first()
      await sheetCell.dblclick()
      await page.locator('input[type="file"]').setInputFiles({
        name: 'datasheet.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4'),
      })

      // THEN: THIS column holds the metadata OBJECT, keyed by name. The two
      // assertions together are the point — a single hard-coded write shape
      // satisfies one and fails the other.
      await expect(async () => {
        const fields = await readRecord(request)
        const sheet = fields.datasheet as Record<string, unknown> | string
        expect(typeof sheet).toBe('object')
        expect((sheet as Record<string, unknown>).name).toBe('datasheet.pdf')
      }).toPass({ timeout: 15_000 })

      // AND: no <img> was rendered: AppSchema declares no attachment thumbnail (ecoconception R1).
      await expect(page.locator('td[data-field="logo"] img')).toHaveCount(0)
    }
  )

  // -------------------------------------------------------------------------
  // 005 — checkbox
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-005: a checkbox cell toggles on a single click and does not select its row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: an editable checkbox column in a SINGLE-SELECTION grid. The selection mode is
      // load-bearing: a row is clickable when it has a row action OR when `selectionMode` is
      // `'single'`, so a click inside an editable cell must not toggle row selection either.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'discontinued', type: 'checkbox' },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'discontinued', label: 'Discontinued', editable: true },
          ],
          { selection: { mode: 'single' } }
        )
      )
      await seed(request, { label: 'Bolt', discontinued: false })
      await openGrid(page)

      // WHEN: the checkbox is clicked ONCE — no double-click to open first
      const cell = page.locator('td[data-field="discontinued"]').first()
      const box = cell.getByRole('checkbox')
      // THEN: the cell exposes a checkbox role.
      await expect(box).toBeVisible()
      await box.click()

      // THEN: a BOOLEAN is stored. `true` — not `'true'`, not `1`.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.discontinued).toBe(true)
        expect(typeof fields.discontinued).toBe('boolean')
      }).toPass({ timeout: 10_000 })

      // AND: the row was NOT selected by that click.
      await expect(page.locator('tbody tr[aria-selected="true"]')).toHaveCount(0)

      // AND (control): a click OUTSIDE an editable cell still selects the row,
      // so the guard above cannot be satisfied by suppressing selection wholesale.
      await page.locator('td[data-field="label"]').first().click()
      await expect(page.locator('tbody tr[aria-selected="true"]')).toHaveCount(1)
    }
  )

  // -------------------------------------------------------------------------
  // 006 — rating
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-006: a rating cell scores on a single click and clears to null, never zero',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a 5-star rating column. `max` emits CHECK (col >= 1 AND col <= 5)
      // — the implicit minimum is 1 and the schema declares no `min`, so 0 is
      // not a writable value and "clear" must mean NULL.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'quality', type: 'rating', max: 5, style: 'stars' },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'quality', label: 'Quality', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt', quality: 2 })
      await openGrid(page)

      const cell = page.locator('td[data-field="quality"]').first()

      // WHEN: the fourth glyph is clicked once. THEN: the glyphs are individually clickable
      // targets. The read-only renderer also draws five glyphs, so this asserts the EDITOR
      // affordance — a radio/button per glyph — not the drawing.
      const fourth = cell.getByRole('radio').nth(3)
      await expect(fourth).toBeVisible()
      await fourth.click()

      // THEN: the score is stored as a NUMBER
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.quality).toBe(4)
        expect(typeof fields.quality).toBe('number')
      }).toPass({ timeout: 10_000 })

      // WHEN: the CURRENT value is clicked again (the clear gesture)
      await cell.getByRole('radio').nth(3).click()

      // THEN: it clears to NULL. Writing 0 would violate the CHECK constraint —
      // this asserts the distinction rather than merely "not 4".
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.quality).toBeNull()
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 007 — datetime
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-007: a datetime cell edits in its declared timeZone and round-trips an instant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a datetime column declaring `timeZone: 'UTC'` (capital Z — the
      // spelling `display-formatter.ts` actually reads). The schema also
      // declares a lowercase `timezone` with no reader anywhere; configuring
      // that one would prove nothing while appearing to prove timezone handling.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'inspected_at', type: 'datetime', timeZone: 'UTC' },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'inspected_at', label: 'Inspected', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt', inspected_at: '2026-03-05T09:30:00Z' })
      await openGrid(page)

      // WHEN: the cell is opened
      const cell = page.locator('td[data-field="inspected_at"]').first()
      await cell.dblclick()

      // THEN: a datetime control, not a text box.
      const editor = cell.locator('input[type="datetime-local"]')
      await expect(editor).toBeVisible()

      // AND: it is preset to the stored instant RESOLVED INTO THE DECLARED ZONE.
      // 09:30Z in UTC is 09:30 — asserting the value is what separates "a
      // datetime control appeared" from "it shows the right moment".
      await expect(editor).toHaveValue('2026-03-05T09:30')

      // WHEN: a new instant is entered and committed
      await editor.fill('2026-03-06T14:15')
      await editor.press('Enter')

      // THEN: an INSTANT is stored, parseable and equal to the entered moment
      // in the declared zone — not the literal string the box held.
      await expect(async () => {
        const fields = await readRecord(request)
        const stored = instantOf(fields.inspected_at)
        expect(Number.isNaN(stored.getTime())).toBe(false)
        expect(stored.toISOString()).toBe('2026-03-06T14:15:00.000Z')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 008 — rich-text
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-008: a rich-text cell opens the declared toolbar and budgets against stored HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a rich-text column declaring a two-action toolbar and a
      // maxLength. `maxLength` emits CHECK (LENGTH(col) <= 40) measured on the
      // STORED HTML, while the editor's CharacterCount counts visible text —
      // so the budget the operator sees and the one the database enforces are
      // different numbers unless the editor budgets against the serialization.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            {
              name: 'notes',
              type: 'rich-text',
              toolbar: ['bold', 'italic'],
              maxLength: 40,
              placeholder: 'Inspection notes',
            },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'notes', label: 'Notes', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the notes cell is opened
      await page.locator('td[data-field="notes"]').first().dblclick()

      // THEN: the rich-text surface opens with its DECLARED toolbar.
      const surface = page.locator('[contenteditable="true"]')
      await expect(surface).toBeVisible()
      await expect(page.getByRole('button', { name: /bold/i })).toBeVisible()
      // AND: only the declared actions — an undeclared one must not appear, or
      // `toolbar` is decorative and the assertion above passes on a default bar.
      await expect(page.getByRole('button', { name: /image/i })).toHaveCount(0)

      // WHEN: text is typed and marked bold
      await surface.click()
      await page.keyboard.type('Check torque')
      // `ControlOrMeta`, not `Control`: on macOS Chromium, Control+A is the
      // emacs "move to start of line" binding, so it leaves the selection
      // COLLAPSED — `toggleBold` then only sets a stored mark for the next
      // keystroke and the text stays unmarked, which reads as a broken toolbar
      // rather than as a platform keybinding. Select-all is Meta+A there and
      // Control+A everywhere else, which is exactly what `ControlOrMeta` means.
      await surface.press('ControlOrMeta+a')
      await page.getByRole('button', { name: /bold/i }).click()
      await page.keyboard.press('Escape')

      // THEN: the stored value is HTML carrying the mark — the whole reason a
      // rich-text field is not a long-text one.
      await expect(async () => {
        const fields = await readRecord(request)
        const html = String(fields.notes)
        expect(html).toContain('Check torque')
        expect(html).toMatch(/<(strong|b)\b/)
        // AND: it fits the column's real budget, measured the way the CHECK
        // constraint measures it. 'Check torque' is 12 visible characters but
        // ~29 as stored HTML — a counter budgeting the former would have let a
        // value through that the database rejects.
        expect(html.length).toBeLessThanOrEqual(40)
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 009-011 — Tab, per widget CLASS that can capture it
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-009: Tab commits a select-like editor and advances instead of being swallowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: two editable columns — a single-select followed by a text column to advance INTO.
      //
      // Tab in the select must commit and advance, not merely move the native focus. `onTabNext` is
      // only wired when `saveMode` is 'auto' or 'onBlur' — hence the autoSave block.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'status', type: 'single-select', options: ['draft', 'shipped'] },
            { name: 'label', type: 'single-line-text' },
          ],
          [
            { field: 'status', label: 'Status', editable: true },
            { field: 'label', label: 'Label', editable: true },
          ],
          { autoSave: { saveMode: 'auto' } }
        )
      )
      await seed(request, { status: 'draft', label: 'Bolt' })
      await openGrid(page)

      // WHEN: the select cell is opened, changed, and Tab is pressed
      const statusCell = page.locator('td[data-field="status"]').first()
      await statusCell.dblclick()
      const select = statusCell.getByRole('combobox')
      await expect(select).toBeVisible()
      await select.selectOption('shipped')
      await select.press('Tab')

      // THEN: the editor MOVED to the next editable column — the label cell now holds an open
      // editor.
      const labelEditor = page.locator('td[data-field="label"] input')
      await expect(labelEditor).toBeFocused()

      // AND: the select's value was committed on the way out, not discarded.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.status).toBe('shipped')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-010: Tab commits the attachment editor and advances past its file control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: an attachment column followed by an editable text column. A file
      // input is one of the three control classes that plausibly captures Tab
      // (it has its own internal button), so it gets its own coverage.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'logo', type: 'single-attachment' },
            { name: 'label', type: 'single-line-text' },
          ],
          [
            { field: 'logo', label: 'Logo', editable: true },
            { field: 'label', label: 'Label', editable: true },
          ],
          { autoSave: { saveMode: 'auto' } }
        )
      )
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the attachment cell is opened, a file chosen, and Tab pressed
      const logoCell = page.locator('td[data-field="logo"]').first()
      await logoCell.dblclick()
      const fileInput = page.locator('input[type="file"]')
      await expect(fileInput).toBeVisible()
      await fileInput.setInputFiles({
        name: 'logo.png',
        mimeType: 'image/png',
        buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
      })
      await fileInput.press('Tab')

      // THEN: the editor advanced to the next editable cell rather than the file control keeping
      // focus or the browser wandering off-grid.
      await expect(page.locator('td[data-field="label"] input')).toBeFocused()

      // AND: the upload was committed on the way out. Read through the
      // promoted `{ key, signedUrl, … }` shape — see -004 for why the raw
      // string never survives the records API.
      await expect(async () => {
        const logo = (await readRecord(request)).logo as Record<string, unknown>
        expect(String(logo.key)).toContain('logo')
      }).toPass({ timeout: 15_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-011: Tab leaves the rich-text surface instead of indenting inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a rich-text column followed by an editable text column. A Tiptap
      // surface binds Tab for list indentation — the single most likely control
      // to swallow it — so this is asserted on its own rather than assumed.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'notes', type: 'rich-text', toolbar: ['bold'] },
            { name: 'label', type: 'single-line-text' },
          ],
          [
            { field: 'notes', label: 'Notes', editable: true },
            { field: 'label', label: 'Label', editable: true },
          ],
          { autoSave: { saveMode: 'auto' } }
        )
      )
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: the rich-text cell is opened, typed into, and Tab pressed
      await page.locator('td[data-field="notes"]').first().dblclick()
      const surface = page.locator('[contenteditable="true"]')
      await expect(surface).toBeVisible()
      await surface.click()
      await page.keyboard.type('Torque to spec')
      await surface.press('Tab')

      // THEN: focus advanced to the next editable cell.
      await expect(page.locator('td[data-field="label"] input')).toBeFocused()

      // AND: the typed text was committed, and Tab did NOT land in the content
      // as an indent — asserting the absence alone would pass on an editor that
      // never opened, so it rides behind the positive assertion.
      await expect(async () => {
        const fields = await readRecord(request)
        const html = String(fields.notes)
        expect(html).toContain('Torque to spec')
        expect(html).not.toContain('\t')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 012 — grouped grid
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-012: the new editors open and persist inside a grouped grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a GROUPED grid carrying a checkbox and a multi-select column. Flat and grouped rows
      // owe the same editors, so the grouped path is asserted on its own.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'category', type: 'single-line-text' },
            { name: 'discontinued', type: 'checkbox' },
            { name: 'tags', type: 'multi-select', options: ['urgent', 'backend'] },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'category', label: 'Category' },
            { field: 'discontinued', label: 'Discontinued', editable: true },
            { field: 'tags', label: 'Tags', editable: true },
          ],
          {},
          { field: 'category', direction: 'asc' }
        )
      )
      await seed(request, { label: 'Bolt', category: 'fasteners', discontinued: false })
      await openGrid(page)

      // GIVEN (control): the grid really is grouped — otherwise this spec would
      // pass by silently exercising the flat renderer it is meant to indict.
      await expect(page.locator('[data-group-header]')).not.toHaveCount(0)

      // WHEN: the checkbox is toggled inside a grouped row
      const box = page.locator('td[data-field="discontinued"]').first().getByRole('checkbox')
      await expect(box).toBeVisible()
      await box.click()

      // THEN: it persisted from the grouped path
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.discontinued).toBe(true)
      }).toPass({ timeout: 10_000 })

      // AND: an option-picking editor opens in a grouped row too
      await page.locator('td[data-field="tags"]').first().dblclick()
      await expect(page.getByRole('option', { name: 'backend' })).toBeVisible()
    }
  )

  // -------------------------------------------------------------------------
  // 013 — Escape
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-013: Escape dismisses a new editor without writing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a multi-select column seeded with one tag.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'tags', type: 'multi-select', options: ['urgent', 'backend'] },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'tags', label: 'Tags', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt', tags: ['urgent'] })
      await openGrid(page)

      // WHEN: the editor is opened, then Escape pressed
      //
      // Note what this does NOT do: pick an option first. An option click COMMITS — that is what
      // -001 and the regression both assert. A dismissal test cannot be built on a value the editor
      // is concurrently writing.
      const cell = page.locator('td[data-field="tags"]').first()
      await cell.dblclick()
      const option = page.getByRole('option', { name: 'backend' })
      // THEN: the option-picking editor exists to dismiss
      await expect(option).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: the editor closed.
      await expect(page.getByRole('option', { name: 'backend' })).toHaveCount(0)

      // AND: NOTHING was written — opening and closing an editor is not an
      // edit. Asserting the ORIGINAL value (rather than merely "not backend")
      // is what makes a silently-cleared field fail this test too.
      //
      // The settle is load-bearing and cannot be a `toPass` retry: this is a NEGATIVE assertion,
      // and a retry loop passes on its first attempt whenever a write is merely still in flight.
      await page.waitForTimeout(NO_WRITE_SETTLE_MS)
      const fields = await readRecord(request)
      expect([...(fields.tags as string[])]).toEqual(['urgent'])
    }
  )

  // -------------------------------------------------------------------------
  // 014 — the architectural guard
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-014: the grid resolves every editable type through the total dispatch',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: one grid carrying every field type this story covers, plus a
      // `single-line-text` column as the POSITIVE CONTROL. Without that control
      // a "no bare text box" assertion could pass because the selector is wrong
      // or no editor opened at all.
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'tags', type: 'multi-select', options: ['urgent'] },
            { name: 'discontinued', type: 'checkbox' },
            { name: 'quality', type: 'rating', max: 5, style: 'stars' },
            { name: 'inspected_at', type: 'datetime', timeZone: 'UTC' },
            { name: 'notes', type: 'rich-text', toolbar: ['bold'] },
          ],
          [
            { field: 'label', label: 'Label', editable: true },
            { field: 'tags', label: 'Tags', editable: true },
            { field: 'discontinued', label: 'Discontinued', editable: true },
            { field: 'quality', label: 'Quality', editable: true },
            { field: 'inspected_at', label: 'Inspected', editable: true },
            { field: 'notes', label: 'Notes', editable: true },
          ]
        )
      )
      await seed(request, { label: 'Bolt' })
      await openGrid(page)

      // WHEN: each editable column in turn is opened for editing.
      //
      // CONTROL first: the text column DOES open a bare text box. This proves the selector below
      // finds one when it is there.
      await page.locator('td[data-field="label"]').first().dblclick()
      await expect(page.locator('td[data-field="label"] input[type="text"]')).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: no other editable type falls through to that same text box.
      // Each is the dispatch decision the total table would have forced.
      for (const field of ['tags', 'discontinued', 'quality', 'inspected_at', 'notes']) {
        const cell = page.locator(`td[data-field="${field}"]`).first()
        await cell.dblclick()
        await expect(
          cell.locator('input[type="text"]'),
          `${field} fell through to a bare text box — the grid's editor dispatch is not total`
        ).toHaveCount(0)
        await page.keyboard.press('Escape')
      }
    }
  )

  // -------------------------------------------------------------------------
  // 015..016 — code
  //
  // The grid's READ path renders `CodeInlineCell`, so the cell shows the source styled as code; its
  // editor (`islands/data-table/editors/editor-registry.tsx`) is the CodeMirror surface the SAME
  // field gets in a form (`islands/parts/crud-form/code-field-boundary.tsx` →
  // `parts/code-editor-field/`), configured from the field's own `language`.
  //
  // -014 above catches a text box on five other types; "not a text box" would say too little here,
  // where the contract is "the editor the form gives you".
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-015: a code cell opens the CodeMirror editor its field language declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a grid whose editable column is a `code` field in SQL, and a form
      // over the same table as the control
      await startServerWithSchema(codeGridAndFormApp('sql'))
      await seed(request, { label: 'Bolt', snippet: 'SELECT 1' })

      // THEN (control): the form gives this field a CodeMirror surface, so
      // `.cm-editor` is a locator that resolves in this app
      await page.goto('/parts-form/1')
      await expect(page.locator('.cm-editor')).toBeVisible()

      // WHEN: the same field's cell is opened in the grid
      await openGrid(page)
      const cell = page.locator('td[data-field="snippet"]').first()
      await cell.dblclick()

      // THEN: the grid opens a CodeMirror surface too. The anchor is the editor, never a persisted
      // value, so the test cannot pass against a text box that happily accepts `.fill()`.
      await expect(page.locator('.cm-editor')).toBeVisible()
      await expect(cell.locator('input[type="text"]')).toHaveCount(0)

      // AND: the editor loaded the field's LANGUAGE, not a bare text surface.
      // A CodeMirror with no language extension leaves the line as unwrapped
      // text; a language mode wraps each token, so the SQL keyword arrives in
      // an element of its own. That element is the DOM-observable form of
      // "`language: sql` was honoured".
      await expect(
        page.locator('.cm-editor .cm-line span').filter({ hasText: 'SELECT' }).first()
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-016: a code cell accepts multi-line source and stores the newlines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the same grid, seeded with a one-line statement
      await startServerWithSchema(codeGridAndFormApp('sql'))
      await seed(request, { label: 'Bolt', snippet: 'SELECT 1' })
      await openGrid(page)

      // WHEN: the cell is opened and the statement is rewritten over two lines
      const cell = page.locator('td[data-field="snippet"]').first()
      await cell.dblclick()
      const surface = page.locator('.cm-editor .cm-content')
      await expect(surface).toBeVisible()
      await surface.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('SELECT label')
      await page.keyboard.press('Enter')
      await page.keyboard.type('FROM parts')

      // THEN: Enter opened a second line instead of committing. An `<input type="text">` holds no
      // newline, so a code cell edited through one would silently flatten whatever was typed.
      await expect(page.locator('.cm-editor .cm-line')).toHaveCount(2)

      // WHEN: the edit is committed. Tab is the commit gesture this suite
      // already establishes for a surface editor (-011), precisely because Enter
      // belongs to the surface.
      await page.keyboard.press('Tab')

      // THEN: the stored source keeps its line break — read back through the API,
      // because a repainted cell over an unwritten row is the shape this file
      // exists to catch.
      await expect(async () => {
        const fields = await readRecord(request)
        expect(fields.snippet).toBe('SELECT label\nFROM parts')
        // AND: the sibling column is untouched.
        expect(fields.label).toBe('Bolt')
      }).toPass({ timeout: 10_000 })
    }
  )

  // -------------------------------------------------------------------------
  // 017 — the cell editor is drawn from EVERY property the field declares
  //
  // `-015` proves the grid opens CodeMirror and loads the field's grammar; this one covers the rest
  // of the field's editor settings. The cell meta is an ALLOWLIST (`EDIT_META_KEYS`, in
  // `render/props/resolve-field-cell-meta.ts`), so a property missing from it would reach the
  // browser as nothing at all and the cell would draw a differently-shaped editor from the form
  // beside it.
  //
  // The second column is the clause that matters. Forwarding every key
  // UNCONDITIONALLY would satisfy every assertion made on the declared column
  // while overwriting the editor's own defaults with `undefined` on every field
  // that declares nothing — so a one-column spec would credit the broken
  // implementation. `note` declares only its grammar and must come out of the
  // grid looking like an undeclared editor: gutter on, shorter box.
  //
  // ─── WHAT IS DELIBERATELY NOT ASSERTED HERE ────────────────────────────────
  //
  // `tabSize`. It is CodeMirror's `EditorState.tabSize` — the DISPLAY WIDTH of a
  // literal tab character — not an indent unit, and no `indentUnit` extension is
  // configured. A grid cell additionally runs with `indentWithTab={false}`, so
  // Tab commits the cell and no keystroke inserts indentation at all. An
  // assertion that "indentation inserts four spaces" would be asserting
  // something the product does not do, in either surface.
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-017: a code cell is drawn from every editor property its field declares, and an undeclared one keeps the default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: two `code` columns — one fully declared, one grammar-only
      await startServerWithSchema(twoCodeColumnsApp())
      await seed(request, { label: 'Bolt', snippet: 'SELECT 1', note: 'SELECT 2' })
      await openGrid(page)

      // WHEN: the fully-declared cell is opened
      await page.locator('td[data-field="snippet"]').first().dblclick()
      const declared = page.locator('.cm-editor')
      await expect(declared).toBeVisible()

      // THEN: `lineNumbers: false` reached the grid — no line-number gutter.
      //
      // The locator is `.cm-lineNumbers`, NOT `.cm-gutters`. `foldGutter` defaults to `true` and
      // draws its own `.cm-gutters` wrapper, so the broader selector resolves on BOTH columns and
      // the assertion would fail against a correct product.
      await expect(
        declared.locator('.cm-lineNumbers'),
        'the cell editor drew a line-number gutter on a field declaring lineNumbers: false'
      ).toHaveCount(0)

      // AND: `minLines: 10` reached it too. Measured against the sibling rather
      // than a pixel constant — the height is `minLines * 1.5em` against a `6em`
      // default, so the comparison is the assertion and the font size is nobody's
      // business here.
      const declaredBox = await declared.boundingBox()
      expect(declaredBox, 'the declared editor has no box at all').not.toBeNull()

      // WHEN: the grammar-only cell is opened instead.
      //
      // On a FRESH load of the grid rather than by dismissing the first editor
      // in place: Escape on a code surface COMMITS its draft (see
      // `code-editor.tsx`), so closing one editor and opening another races the
      // write it just issued. Re-opening the page is the same observation with
      // no sequencing to get wrong.
      await openGrid(page)
      await page.locator('td[data-field="note"]').first().dblclick()
      const bare = page.locator('.cm-editor')
      await expect(bare).toBeVisible()

      // THEN — THE CLAUSE THAT MATTERS: an absent key keeps the EDITOR'S default
      // rather than sending `undefined`. `lineNumbers` defaults to `true`, so
      // this editor draws the gutter the one above did not. An implementation
      // forwarding every key unconditionally passes everything above and fails
      // exactly here.
      await expect(
        bare.locator('.cm-lineNumbers'),
        'a code field declaring only its language lost the default line-number gutter, so an absent key is being forwarded as undefined'
      ).toHaveCount(1)

      // AND: it is the SHORTER of the two — the 6em default against a declared
      // ten-line minimum. This is also the positive control for the height half:
      // without it, "the declared editor has a box" says nothing.
      const bareBox = await bare.boundingBox()
      expect(bareBox, 'the default editor has no box at all').not.toBeNull()
      expect(
        declaredBox?.height ?? 0,
        'the declared minLines: 10 editor is not taller than the 6em default, so minLines did not reach the grid'
      ).toBeGreaterThan(bareBox?.height ?? 0)
    }
  )

  // -------------------------------------------------------------------------
  // 018 — a transition rule narrows the select editor to the moves it allows
  // -------------------------------------------------------------------------

  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-018: a grid offers, in the editor of a field a transition rule moves, only the values the record may move to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a parts grid whose status moves draft → approved → shipped, or to
      // cancelled before it ships, and a draft part
      const fields = [
        {
          name: 'status',
          type: 'single-select',
          options: ['draft', 'approved', 'shipped', 'cancelled'],
        },
        { name: 'label', type: 'single-line-text' },
      ] as const
      const grid = partsApp(fields, [
        { field: 'status', label: 'Status', editable: true },
        { field: 'label', label: 'Label', editable: true },
      ])
      await startServerWithSchema({
        ...grid,
        tables: [
          {
            id: 1,
            name: 'parts',
            permissions: FULL_ACCESS,
            fields,
            rules: [
              {
                name: 'part-status-flow',
                kind: 'transition',
                field: 'status',
                allow: [
                  { from: 'draft', to: ['approved', 'cancelled'] },
                  { from: 'approved', to: ['shipped', 'cancelled'] },
                ],
                message: 'A part moves from draft to approved, then to shipped.',
              },
            ],
          },
        ],
      })
      await seed(request, { status: 'draft', label: 'Hex bolt M8' })
      await openGrid(page)

      // WHEN: the draft part's status cell is opened
      const statusCell = page.locator('td[data-field="status"]').first()
      await statusCell.dblclick()
      const select = statusCell.getByRole('combobox')
      await expect(select).toBeVisible()

      // THEN: the editor offers the value the part holds and the two moves the rule allows
      await expect(select.locator('option[value="draft"]')).toHaveCount(1)
      await expect(select.locator('option[value="approved"]')).toHaveCount(1)
      await expect(select.locator('option[value="cancelled"]')).toHaveCount(1)

      // AND: not the move the rule refuses from draft
      await expect(select.locator('option[value="shipped"]')).toHaveCount(0)
    }
  )

  // -------------------------------------------------------------------------
  // 019 — datetime with no zone of its own, on the operator clock
  // -------------------------------------------------------------------------

  test.describe('a datetime cell read from a browser in another zone', () => {
    // The inspector's browser is in New York; the workshop runs on Paris time.
    test.use({ timezoneId: 'America/New_York' })

    test(
      'APP-PAGES-DATATABLE-CELLEDITOR-019: a datetime cell whose column names no zone reads and writes on the operator zone clock, as an edit form does, whatever the browser zone',
      { tag: ['@spec', '@domain:pages'] },
      async ({ page, request, startServerWithSchema }) => {
        // GIVEN: a Paris workshop (`SOVRIUM_TIMEZONE=Europe/Paris`) whose
        // `inspected_at` column names no zone, and a part inspected on
        // 2 February 2026 at 14:00 UTC — 15:00 in Paris, 09:00 in New York
        await startServerWithSchema(
          partsApp(
            [
              { name: 'label', type: 'single-line-text' },
              { name: 'inspected_at', type: 'datetime' },
            ],
            [
              { field: 'label', label: 'Label' },
              { field: 'inspected_at', label: 'Inspected', editable: true },
            ]
          ),
          { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
        )
        await seed(request, { label: 'Hydraulic pump', inspected_at: '2026-02-02T14:00:00Z' })
        await openGrid(page)
        await expect(page.locator('html')).toHaveAttribute('data-timezone', 'Europe/Paris')

        // WHEN: the inspector opens the cell
        const cell = page.locator('td[data-field="inspected_at"]').first()
        await cell.dblclick()
        const editor = cell.locator('input[type="datetime-local"]')
        await expect(editor).toBeVisible()

        // THEN: it opens on the Paris clock, as the cell beside it prints and an
        // edit form reads it — never on the browser's 09:00
        await expect(editor).toHaveValue('2026-02-02T15:00')

        // WHEN: she types 10 December 2026, 10:00, and commits
        await editor.fill('2026-12-10T10:00')
        await editor.press('Enter')

        // THEN: the instant stored is 10:00 in Paris, 09:00 UTC in winter — the
        // instant an edit form stores for the same typed time (APP-PAGES-FORM-092)
        await expect(async () => {
          const fields = await readRecord(request)
          expect(instantOf(fields.inspected_at).toISOString()).toBe('2026-12-10T09:00:00.000Z')
        }).toPass({ timeout: 10_000 })

        // WHEN: the grid is opened again
        await openGrid(page)

        // THEN: the cell shows the time she typed, and its editor opens on it
        const reloaded = page.locator('td[data-field="inspected_at"]').first()
        await expect(reloaded).toContainText('10:00')
        await reloaded.dblclick()
        await expect(reloaded.locator('input[type="datetime-local"]')).toHaveValue(
          '2026-12-10T10:00'
        )
      }
    )
  })
})

// ---------------------------------------------------------------------------
// Regression — both dialects
// ---------------------------------------------------------------------------

/**
 * Cross-dialect because the COLUMN TYPES differ where it matters: `multi-select` is `text[]` on
 * Postgres and JSON text on SQLite, attachments are `jsonb`, and `checkbox` is `BOOLEAN` on
 * Postgres but `INTEGER` on SQLite. An array write can fail on one engine and pass unseen on the
 * other.
 *
 * Deliberately NOT asserted on the SQLite arm: `Array.isArray` on a multi-select read-back, since
 * the SQLite read may return the JSON text of the array. The set membership is asserted
 * dialect-tolerantly instead.
 */
eachDialect('US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-EDITORS regression workflow', (dialect) => {
  test(
    'APP-PAGES-DATATABLE-CELLEDITOR-REGRESSION: an operator edits every field type inline, flat and grouped',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedUser }) => {
      await startServerWithSchema(
        partsApp(
          [
            { name: 'label', type: 'single-line-text' },
            { name: 'category', type: 'single-line-text' },
            { name: 'tags', type: 'multi-select', options: ['urgent', 'backend', 'frontend'] },
            { name: 'discontinued', type: 'checkbox' },
            { name: 'quality', type: 'rating', max: 5, style: 'stars' },
            { name: 'inspected_at', type: 'datetime', timeZone: 'UTC' },
            { name: 'notes', type: 'rich-text', toolbar: ['bold', 'italic'] },
            { name: 'datasheet', type: 'single-attachment', storeMetadata: true },
          ],
          [
            { field: 'label', label: 'Label' },
            { field: 'category', label: 'Category' },
            { field: 'tags', label: 'Tags', editable: true },
            { field: 'discontinued', label: 'Discontinued', editable: true },
            { field: 'quality', label: 'Quality', editable: true },
            { field: 'inspected_at', label: 'Inspected', editable: true },
            { field: 'notes', label: 'Notes', editable: true },
            { field: 'datasheet', label: 'Datasheet', editable: true },
          ],
          {},
          { field: 'category', direction: 'asc' }
        ),
        { databaseEngine: dialect }
      )
      await seed(request, {
        label: 'Bolt',
        category: 'fasteners',
        tags: ['urgent'],
        discontinued: false,
        quality: 2,
        inspected_at: '2026-03-05T09:30:00Z',
      })
      await openGrid(page)
      await expect(page.locator('[data-group-header]')).not.toHaveCount(0)

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-001: multi-select stores a set, not a joined string', async () => {
        await page.locator('td[data-field="tags"]').first().dblclick()
        await page.getByRole('option', { name: 'backend' }).click()
        await page.keyboard.press('Escape')
        await expect(async () => {
          const fields = await readRecord(request)
          // Dialect-tolerant: Postgres returns an array, SQLite may return the JSON text of one.
          const raw = fields.tags
          const values = Array.isArray(raw) ? raw : (JSON.parse(String(raw)) as string[])
          expect([...values].sort()).toEqual(['backend', 'urgent'])
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-005 + APP-PAGES-DATATABLE-CELLEDITOR-012: checkbox toggles in a grouped row', async () => {
        await page.locator('td[data-field="discontinued"]').first().getByRole('checkbox').click()
        await expect(async () => {
          const fields = await readRecord(request)
          // BOOLEAN on Postgres, INTEGER 0/1 on SQLite — assert truthiness of
          // the stored value, never the JavaScript type, across dialects.
          expect(Boolean(fields.discontinued)).toBe(true)
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-006: rating scores on a single click', async () => {
        await page.locator('td[data-field="quality"]').first().getByRole('radio').nth(3).click()
        await expect(async () => {
          const fields = await readRecord(request)
          expect(Number(fields.quality)).toBe(4)
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-007: datetime round-trips an instant', async () => {
        const cell = page.locator('td[data-field="inspected_at"]').first()
        await cell.dblclick()
        const editor = cell.locator('input[type="datetime-local"]')
        await editor.fill('2026-03-06T14:15')
        await editor.press('Enter')
        await expect(async () => {
          const fields = await readRecord(request)
          expect(instantOf(fields.inspected_at).toISOString()).toBe('2026-03-06T14:15:00.000Z')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-008: rich-text stores marked HTML', async () => {
        await page.locator('td[data-field="notes"]').first().dblclick()
        const surface = page.locator('[contenteditable="true"]')
        await surface.click()
        await page.keyboard.type('Torque')
        // ControlOrMeta — see -008: Control+A does not select-all on macOS.
        await surface.press('ControlOrMeta+a')
        await page.getByRole('button', { name: /bold/i }).click()
        await page.keyboard.press('Escape')
        await expect(async () => {
          const html = String((await readRecord(request)).notes)
          expect(html).toContain('Torque')
          expect(html).toMatch(/<(strong|b)\b/)
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-004: attachment uploads into its JSONB column', async () => {
        await page.locator('td[data-field="datasheet"]').first().dblclick()
        await page.locator('input[type="file"]').setInputFiles({
          name: 'datasheet.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4'),
        })
        await expect(async () => {
          const fields = await readRecord(request)
          const sheet = fields.datasheet
          const parsed =
            typeof sheet === 'string' ? (JSON.parse(sheet) as Record<string, unknown>) : sheet
          expect((parsed as Record<string, unknown>).name).toBe('datasheet.pdf')
        }).toPass({ timeout: 15_000 })
      })

      await test.step('APP-PAGES-DATATABLE-CELLEDITOR-013: Escape dismisses an editor without writing', async () => {
        // Asserted on `tags`, not on `quality`. A rating is a SINGLE-GESTURE control: it commits on
        // one click and has no editor to open, so `dblclick` on that cell does not open anything to
        // dismiss — it lands on a glyph and scores the row twice. Dismissal only means something
        // for a control that opens.
        const before = String((await readRecord(request)).tags)
        await page.locator('td[data-field="tags"]').first().dblclick()
        await expect(page.getByRole('option', { name: 'frontend' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('option', { name: 'frontend' })).toHaveCount(0)
        // Settle before a negative assertion — see NO_WRITE_SETTLE_MS.
        await page.waitForTimeout(NO_WRITE_SETTLE_MS)
        expect(String((await readRecord(request)).tags)).toBe(before)
      })

      // The picker/keyboard and code-cell stories are single-dialect by design:
      // nothing in them is dialect-sensitive (the diverging column types are
      // exercised above on both engines), so they run in the Postgres arm only.
      if (dialect === 'postgres') {
        {
          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-CODE-REGRESSION: an operator rewrites a stored query from the grid, over two lines', async () => {
            // `twoCodeColumnsApp` rather than `codeGridAndFormApp`: it carries the same
            // form control plus the second `code` column `-017` needs, so all three
            // code criteria run against one boot.
            await startServerWithSchema(twoCodeColumnsApp(), {
              freshDatabase: true,
              databaseEngine: 'postgres',
            })
            await seed(request, { label: 'Bolt', snippet: 'SELECT 1', note: 'SELECT 2' })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-015: a code cell opens the CodeMirror editor its field language declares', async () => {
            await page.goto('/parts-form/1')
            await expect(page.locator('.cm-editor')).toBeVisible()

            await openGrid(page)
            const cell = page.locator('td[data-field="snippet"]').first()
            await cell.dblclick()
            await expect(page.locator('.cm-editor')).toBeVisible()
            await expect(cell.locator('input[type="text"]')).toHaveCount(0)
            await expect(
              page.locator('.cm-editor .cm-line span').filter({ hasText: 'SELECT' }).first()
            ).toBeVisible()
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-016: a code cell accepts multi-line source and stores the newlines', async () => {
            const surface = page.locator('.cm-editor .cm-content')
            await surface.click()
            await page.keyboard.press('ControlOrMeta+a')
            await page.keyboard.type('SELECT label')
            await page.keyboard.press('Enter')
            await page.keyboard.type('FROM parts')
            await expect(page.locator('.cm-editor .cm-line')).toHaveCount(2)
            await page.keyboard.press('Tab')
            await expect(async () => {
              const fields = await readRecord(request)
              expect(fields.snippet).toBe('SELECT label\nFROM parts')
            }).toPass({ timeout: 10_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-017: a code cell is drawn from every editor property its field declares, and an undeclared one keeps the default', async () => {
            await openGrid(page)
            await page.locator('td[data-field="snippet"]').first().dblclick()
            const declared = page.locator('.cm-editor')
            await expect(declared).toBeVisible()
            await expect(declared.locator('.cm-lineNumbers')).toHaveCount(0)
            const declaredBox = await declared.boundingBox()

            await openGrid(page)
            await page.locator('td[data-field="note"]').first().dblclick()
            const bare = page.locator('.cm-editor')
            await expect(bare).toBeVisible()
            await expect(bare.locator('.cm-lineNumbers')).toHaveCount(1)
            const bareBox = await bare.boundingBox()
            expect(declaredBox?.height ?? 0).toBeGreaterThan(bareBox?.height ?? 0)
          })
        }

        {
          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-PICKERS-REGRESSION: an operator fills a row from the keyboard, through every picker', async () => {
            await startServerWithSchema(
              {
                name: 'datatable-cell-editors',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 2,
                    name: 'suppliers',
                    permissions: FULL_ACCESS,
                    fields: [{ name: 'company', type: 'single-line-text' }],
                  },
                  {
                    id: 1,
                    name: 'parts',
                    permissions: FULL_ACCESS,
                    fields: [
                      {
                        name: 'status',
                        type: 'single-select',
                        options: ['draft', 'approved', 'shipped', 'cancelled'],
                      },
                      {
                        name: 'supplier',
                        type: 'relationship',
                        relatedTable: 'suppliers',
                        relationType: 'many-to-one',
                        displayField: 'company',
                      },
                      { name: 'owner', type: 'user' },
                      { name: 'logo', type: 'single-attachment' },
                      { name: 'notes', type: 'rich-text', toolbar: ['bold'] },
                      { name: 'label', type: 'single-line-text' },
                    ],
                    // A draft ships or is cancelled, never approved (CELLEDITOR-018).
                    rules: [
                      {
                        name: 'part-status-flow',
                        kind: 'transition',
                        field: 'status',
                        allow: [{ from: 'draft', to: ['shipped', 'cancelled'] }],
                        message: 'A draft part ships or is cancelled.',
                      },
                    ],
                  },
                ],
                pages: [
                  {
                    name: 'parts',
                    path: '/parts',
                    components: [
                      {
                        type: 'table',
                        dataSource: { table: 'parts' },
                        // Column ORDER is the spec here: Tab walks this list, so each
                        // editor class is followed by the next one it must reach.
                        columns: [
                          { field: 'status', label: 'Status', editable: true },
                          { field: 'supplier', label: 'Supplier', editable: true },
                          { field: 'owner', label: 'Owner', editable: true },
                          { field: 'logo', label: 'Logo', editable: true },
                          { field: 'notes', label: 'Notes', editable: true },
                          { field: 'label', label: 'Label', editable: true },
                        ],
                        autoSave: { saveMode: 'auto' },
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: 'postgres' }
            )
            await createAuthenticatedUser({
              email: 'dana.reyes@example.com',
              password: 'SecurePass123!',
              name: 'Dana Reyes',
            })
            await seed(request, { company: 'Acme Fasteners' }, 2)
            await seed(request, { company: 'Borealis Metals' }, 2)
            await seed(request, { status: 'draft', label: 'Bolt' })
            await openGrid(page)
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-014: no editable type falls through to a bare text box', async () => {
            // The `label` column is the positive control — it SHOULD be a text box.
            await page.locator('td[data-field="label"]').first().dblclick()
            await expect(page.locator('td[data-field="label"] input[type="text"]')).toBeVisible()
            await page.keyboard.press('Escape')

            for (const field of ['supplier', 'owner', 'logo', 'notes']) {
              const cell = page.locator(`td[data-field="${field}"]`).first()
              await cell.dblclick()
              await expect(
                cell.locator('input[type="text"]'),
                `${field} fell through to a bare text box — the editor dispatch is not total`
              ).toHaveCount(0)
              await page.keyboard.press('Escape')
            }
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-009: Tab commits the select and advances', async () => {
            const statusCell = page.locator('td[data-field="status"]').first()
            await statusCell.dblclick()
            const select = statusCell.getByRole('combobox')
            await select.selectOption('shipped')
            await select.press('Tab')
            // Focus landed in the NEXT editable column, and the select committed.
            await expect(
              page.locator(
                'td[data-field="supplier"] input, td[data-field="supplier"] [role="combobox"]'
              )
            ).toBeFocused()
            await expect(async () => {
              expect((await readRecord(request)).status).toBe('shipped')
            }).toPass({ timeout: 10_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-002: the relationship picker searches displayField and stores the FK', async () => {
            const search = page.getByRole('combobox')
            await search.fill('Borealis')
            await expect(page.getByRole('option', { name: 'Borealis Metals' })).toBeVisible()
            await expect(page.getByRole('option', { name: 'Acme Fasteners' })).toHaveCount(0)
            await page.getByRole('option', { name: 'Borealis Metals' }).click()
            await expect(async () => {
              expect(String((await readRecord(request)).supplier)).toBe('2')
            }).toPass({ timeout: 10_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-003: the user picker offers a name and never an email', async () => {
            await page.locator('td[data-field="owner"]').first().dblclick()
            await expect(page.getByRole('option', { name: 'Dana Reyes' })).toBeVisible()
            await expect(page.getByRole('listbox')).not.toContainText('dana.reyes@example.com')
            await page.getByRole('option', { name: 'Dana Reyes' }).click()
            await expect(async () => {
              const owner = (await readRecord(request)).owner
              expect(owner).toBeTruthy()
              expect(String(owner)).not.toBe('Dana Reyes')
            }).toPass({ timeout: 10_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-010: Tab commits the attachment and advances past the file control', async () => {
            await page.locator('td[data-field="logo"]').first().dblclick()
            const fileInput = page.locator('input[type="file"]')
            await fileInput.setInputFiles({
              name: 'logo.png',
              mimeType: 'image/png',
              buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
            })
            await fileInput.press('Tab')
            await expect(
              page.locator('td[data-field="notes"] [contenteditable="true"]')
            ).toBeFocused()
            await expect(async () => {
              const logo = (await readRecord(request)).logo as Record<string, unknown>
              expect(String(logo.key)).toContain('logo')
            }).toPass({ timeout: 15_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-011: Tab leaves the rich-text surface rather than indenting in it', async () => {
            await page.keyboard.type('Torque')
            await page.locator('[contenteditable="true"]').press('Tab')
            await expect(page.locator('td[data-field="label"] input')).toBeFocused()
            await expect(async () => {
              const html = String((await readRecord(request)).notes)
              expect(html).toContain('Torque')
              expect(html).not.toContain('\t')
            }).toPass({ timeout: 10_000 })
          })

          await test.step('APP-PAGES-DATATABLE-CELLEDITOR-018: the select editor of a field a transition rule moves offers only the values the record may move to', async () => {
            await seed(request, { status: 'draft', label: 'Hex bolt M8' })
            await openGrid(page)
            const statusCell = page.locator('tbody tr').nth(1).locator('td[data-field="status"]')
            await statusCell.dblclick()
            const select = statusCell.getByRole('combobox')
            await expect(select).toBeVisible()
            await expect(select.locator('option[value="draft"]')).toHaveCount(1)
            await expect(select.locator('option[value="shipped"]')).toHaveCount(1)
            await expect(select.locator('option[value="cancelled"]')).toHaveCount(1)
            await expect(select.locator('option[value="approved"]')).toHaveCount(0)
          })
        }

        await test.step('APP-PAGES-DATATABLE-CELLEDITOR-019: a datetime cell whose column names no zone reads and writes on the operator zone clock, whatever the browser zone', async () => {
          await startServerWithSchema(
            partsApp(
              [
                { name: 'label', type: 'single-line-text' },
                { name: 'inspected_at', type: 'datetime' },
              ],
              [
                { field: 'label', label: 'Label' },
                { field: 'inspected_at', label: 'Inspected', editable: true },
              ]
            ),
            {
              freshDatabase: true,
              databaseEngine: 'postgres',
              env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
            }
          )
          await seed(request, { label: 'Hydraulic pump', inspected_at: '2026-02-02T14:00:00Z' })
          // The inspector's browser is in New York; the workshop runs on Paris time.
          const context = await browser.newContext({
            baseURL: new URL(page.url()).origin,
            timezoneId: 'America/New_York',
          })
          const reader = await context.newPage()
          await openGrid(reader)
          await expect(reader.locator('html')).toHaveAttribute('data-timezone', 'Europe/Paris')
          const cell = reader.locator('td[data-field="inspected_at"]').first()
          await cell.dblclick()
          const editor = cell.locator('input[type="datetime-local"]')
          await expect(editor).toHaveValue('2026-02-02T15:00')
          await editor.fill('2026-12-10T10:00')
          await editor.press('Enter')
          await expect(async () => {
            const fields = await readRecord(request)
            expect(instantOf(fields.inspected_at).toISOString()).toBe('2026-12-10T09:00:00.000Z')
          }).toPass({ timeout: 10_000 })
          await openGrid(reader)
          const reloaded = reader.locator('td[data-field="inspected_at"]').first()
          await expect(reloaded).toContainText('10:00')
          await reloaded.dblclick()
          await expect(reloaded.locator('input[type="datetime-local"]')).toHaveValue(
            '2026-12-10T10:00'
          )
          await context.close()
        })
      }
    }
  )
})
