/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `table` field-column **`valueLabels`** capability.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS
 *
 * A field column renders raw record values verbatim, and `cellStyle` colours a cell but cannot
 * RELABEL it. The optional `valueLabels` map does — raw value (key) -> friendly label (value) —
 * applied at RENDER time only:
 *
 *   - field: status
 *     valueLabels: { active: Actif, expiring: Bientôt expiré, expired: Expiré }
 *
 * Contract this spec locks (driven by a plain subscriptions directory: any Sovrium app config can
 * use it):
 *  1. A mapped raw value renders its friendly label instead of the raw value.
 *  2. The relabel is RENDER-ONLY: the underlying record value and the records API
 *     payload are unchanged (the friendly label never appears in the API). This is
 *     the whole point — the live endpoints are `.strict()` and their API specs
 *     assert the RAW enum, so the humanization MUST be a column-render concern.
 *  3. A raw value with NO mapping renders verbatim (passthrough fallback); a second
 *     column's own `valueLabels` map applies independently.
 */

const valueLabelsApp = {
  name: 'data-table-valuelabels-app',
  tables: [
    {
      name: 'subscriptions',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'plan', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'subscriptions',
      name: 'subscriptions',
      path: '/subscriptions',
      meta: { lang: 'fr-FR', title: 'Abonnements', description: 'Subscriptions directory' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'subscriptions' },
          columns: [
            { field: 'name', label: 'Compte' },
            {
              field: 'plan',
              label: 'Forfait',
              // Intentionally maps only free/pro — `enterprise` has NO entry, so it
              // must render verbatim (passthrough fallback).
              valueLabels: { free: 'Gratuit', pro: 'Pro' },
            },
            {
              field: 'status',
              label: 'Statut',
              valueLabels: {
                active: 'Actif',
                expiring: 'Bientôt expiré',
                expired: 'Expiré',
                cancelled: 'Annulé',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

const SUBSCRIPTION_ROWS = [
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Acme', 'pro', 'active')",
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Globex', 'free', 'expired')",
  "INSERT INTO subscriptions (name, plan, status) VALUES ('Initech', 'enterprise', 'cancelled')",
]

/**
 * A `valueLabels` map over a field that already paints coloured chips. The mapped label is drawn
 * INSIDE the chip, in the option colour (-004); the unmapped value falls back to the option's own
 * `label`, chip and colour.
 */
const REVIEW_STATUS = { draft: '#C9CED7', published: '#92AA58' } as const

const reviewQueueApp = {
  name: 'data-table-valuelabels-chip-app',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'draft', label: 'Brouillon', color: REVIEW_STATUS.draft },
            { value: 'published', label: 'Publié', color: REVIEW_STATUS.published },
          ],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'revue',
      name: 'revue',
      path: '/revue',
      meta: { lang: 'fr-FR', title: 'Relecture', description: 'File de relecture' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts' },
          columns: [
            { field: 'title', label: 'Titre' },
            // This queue names a draft by what the reader must do with it
            { field: 'status', label: 'État', valueLabels: { draft: 'À relire' } },
          ],
        },
      ],
    },
  ],
} as const

const REVIEW_ROWS = [
  "INSERT INTO posts (title, status) VALUES ('Atelier robotique', 'draft')",
  "INSERT INTO posts (title, status) VALUES ('Portes ouvertes', 'published')",
]

/**
 * A `valueLabels` map over a column that draws its TEXT value as a chip (`badgeForm`) coloured by
 * `cellStyle` (-005): an invoice's state spelled by a single-line text, its risk computed by a text
 * formula. The chip and its tone stay under the label on the two text columns, as they do on the
 * option column. The rule's `when` is written against the stored value, so it must keep matching
 * under the label.
 */
const invoicesChipApp = {
  name: 'data-table-valuelabels-text-chip-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'ref', type: 'single-line-text' },
        { name: 'state', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
        {
          name: 'risk',
          type: 'formula',
          formula: "CASE WHEN amount > 100 THEN 'high' ELSE 'low' END",
          resultType: 'text',
        },
        { name: 'state_option', type: 'single-select', options: ['paid', 'late'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'factures',
      name: 'factures',
      path: '/factures',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Invoices to chase' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'ref', label: 'Ref' },
            {
              field: 'state',
              label: 'State',
              badgeForm: 'outline-dot',
              valueLabels: { paid: 'Paid', late: 'Late' },
              cellStyle: [{ when: { eq: 'late' }, tone: 'error' }],
            },
            {
              field: 'risk',
              label: 'Risk',
              badgeForm: 'outline-dot',
              valueLabels: { high: 'High', low: 'Low' },
              cellStyle: [{ when: { eq: 'high' }, tone: 'error' }],
            },
            {
              field: 'state_option',
              label: 'State (option)',
              badgeForm: 'outline-dot',
              valueLabels: { paid: 'Paid', late: 'Late' },
              cellStyle: [{ when: { eq: 'late' }, tone: 'error' }],
            },
          ],
        },
      ],
    },
  ],
} as const

const INVOICE_ROWS = [
  "INSERT INTO invoices (ref, state, amount, state_option) VALUES ('F-1', 'late', 250, 'late')",
  "INSERT INTO invoices (ref, state, amount, state_option) VALUES ('F-2', 'paid', 40, 'paid')",
]

/** The chip (`data-component-type="badge"`) inside one column's cell of a grid row. */
const textChip = (page: Page, rowText: string, field: string) =>
  page
    .locator('tbody tr[data-row-id]')
    .filter({ hasText: rowText })
    .locator(`td[data-field="${field}"] [data-component-type="badge"]`)

/** The theme variable the `error` tone paints. */
const ERROR_ROLE = ['--color-error'] as const

/** The option chip (`data-component-type="badge"`) of a grid row whose text is exactly `text`. */
const chipIn = (page: Page, rowText: string, text: string) =>
  page
    .locator('tbody tr[data-row-id]')
    .filter({ hasText: rowText })
    .locator('[data-component-type="badge"]')
    .filter({ hasText: new RegExp(`^${text}$`) })

/**
 * `#RRGGBB` as the browser serialises a computed colour, `rgb(r, g, b)`. The
 * colour is the option's own, authored in the app config, so it is read as a
 * value: no token or token rename stands between the author and the chip.
 */
const cssRgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS: column value-label display map', () => {
  test(
    'APP-PAGES-DATATABLE-VALUELABELS-001: a mapped raw value renders its friendly label instead of the raw value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a status column with valueLabels { active: Actif, expired: Expiré, ... }
      await startServerWithSchema(valueLabelsApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // status: active
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' }) // status: expired

      // THEN: the status cells render the friendly labels, not the raw enum.
      await expect(acmeRow).toContainText('Actif')
      await expect(acmeRow).not.toContainText('active')
      await expect(globexRow).toContainText('Expiré')
      await expect(globexRow).not.toContainText('expired')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VALUELABELS-002: the relabel is render-only — the record value and the records API payload are unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same valueLabels grid with one active subscription
      await startServerWithSchema(valueLabelsApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders AND the records API is queried directly
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const res = await page.request.get('/api/tables/subscriptions/records')
      const payload = await res.text()

      // THEN: the API contract is untouched — it still serves the RAW enum value,
      // and the French render-only label NEVER leaks into the API payload.
      expect(res.ok()).toBe(true)
      expect(payload).toContain('active')
      expect(payload).not.toContain('Actif')

      // ...while the grid cell renders the friendly label.
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' })
      await expect(acmeRow).toContainText('Actif')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VALUELABELS-003: an unmapped value renders verbatim (passthrough fallback); a second column maps independently',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a plan column whose valueLabels maps free/pro but NOT enterprise
      await startServerWithSchema(valueLabelsApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      // WHEN: the grid renders
      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' }) // plan: pro (mapped)
      const initechRow = page.getByRole('row').filter({ hasText: 'Initech' }) // plan: enterprise (unmapped)

      // THEN: the mapped plan value renders its label...
      await expect(acmeRow).toContainText('Pro')
      // ...and the UNMAPPED plan value renders verbatim — fallback passthrough.
      await expect(initechRow).toContainText('enterprise')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VALUELABELS-004: on a coloured option field, a mapped label is drawn inside the option chip in its colour, and an unmapped value shows the option label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a status column relabelling draft as "À relire", over options
      // that declare their own label and colour
      await startServerWithSchema(reviewQueueApp)
      for (const statement of REVIEW_ROWS) await executeQuery(statement)

      // WHEN: the review queue renders
      await page.goto('/revue')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)

      // THEN: the mapped value reads the column's label, still drawn as the
      // draft option's chip — the relabel changes the words, not the badge
      const aRelire = chipIn(page, 'Atelier robotique', 'À relire')
      await expect(aRelire).toBeVisible()
      await expect(aRelire).toHaveCSS('background-color', cssRgb(REVIEW_STATUS.draft))

      // AND: the unmapped value falls back to its option's own label and colour
      const publie = chipIn(page, 'Portes ouvertes', 'Publié')
      await expect(publie).toBeVisible()
      await expect(publie).toHaveCSS('background-color', cssRgb(REVIEW_STATUS.published))

      // AND: no stored value is printed
      await expect(page.getByRole('table')).not.toContainText('published')
    }
  )

  test(
    'APP-PAGES-DATATABLE-VALUELABELS-005: on a text or text-formula column drawn as a chip, a mapped label stays in the chip and keeps the tone its cellStyle gives the stored value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoices grid whose state (a text) and risk (a text formula)
      // are drawn as outlined chips with a dot, relabelled for the reader, and
      // toned error when the STORED value is late or high
      await startServerWithSchema(invoicesChipApp)
      for (const statement of INVOICE_ROWS) await executeQuery(statement)

      // WHEN: the accountant opens the invoices
      await page.goto('/factures')
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(2)

      // THEN: the late invoice's state reads "Late", inside its chip, and the
      // chip's dot is in the error colour: the rule matched the stored "late"
      const late = textChip(page, 'F-1', 'state')
      await expect(late).toHaveText('Late')
      await expectTokenBound(late.locator('[data-badge-dot]'), 'background-color', ERROR_ROLE)

      // AND: the formula's risk reads "High" inside its chip, toned error
      const high = textChip(page, 'F-1', 'risk')
      await expect(high).toHaveText('High')
      await expectTokenBound(high.locator('[data-badge-dot]'), 'background-color', ERROR_ROLE)

      // AND: a value no rule matches is still a chip with its label, and no tone
      const paid = textChip(page, 'F-2', 'state')
      await expect(paid).toHaveText('Paid')
      await expect(paid.locator('[data-badge-dot]')).toHaveCount(0)

      // AND (control): the option column relabels inside its chip
      const optionLate = textChip(page, 'F-1', 'state_option')
      await expect(optionLate).toHaveText('Late')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow. Single-dialect (postgres):
  // valueLabels relabel is a render-only client-side mapping (the API payload
  // stays raw), so the behavior is dialect-agnostic.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-VALUELABELS-REGRESSION: mapped values relabel at render time, the API payload stays raw, unmapped values pass through, and a relabelled option keeps its chip',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(valueLabelsApp)
      await executeQuery(SUBSCRIPTION_ROWS)

      await page.goto('/subscriptions')
      await expect(page.getByRole('table')).toBeVisible()
      const acmeRow = page.getByRole('row').filter({ hasText: 'Acme' })
      const globexRow = page.getByRole('row').filter({ hasText: 'Globex' })
      const initechRow = page.getByRole('row').filter({ hasText: 'Initech' })

      await test.step('APP-PAGES-DATATABLE-VALUELABELS-001: mapped raw values render their friendly labels', async () => {
        await expect(acmeRow).toContainText('Actif')
        await expect(acmeRow).not.toContainText('active')
        await expect(globexRow).toContainText('Expiré')
      })

      await test.step('APP-PAGES-DATATABLE-VALUELABELS-002: the records API payload stays raw (render-only)', async () => {
        const res = await page.request.get('/api/tables/subscriptions/records')
        const payload = await res.text()
        expect(res.ok()).toBe(true)
        expect(payload).toContain('active')
        expect(payload).not.toContain('Actif')
      })

      await test.step('APP-PAGES-DATATABLE-VALUELABELS-003: unmapped value passes through; second column maps independently', async () => {
        await expect(acmeRow).toContainText('Pro')
        await expect(initechRow).toContainText('enterprise')
      })

      await test.step('APP-PAGES-DATATABLE-VALUELABELS-004: a mapped label is drawn inside the option chip, and an unmapped value shows the option label', async () => {
        await startServerWithSchema(reviewQueueApp, { freshDatabase: true })
        for (const statement of REVIEW_ROWS) await executeQuery(statement)
        await page.goto('/revue')
        await expect(chipIn(page, 'Atelier robotique', 'À relire')).toHaveCSS(
          'background-color',
          cssRgb(REVIEW_STATUS.draft)
        )
        await expect(chipIn(page, 'Portes ouvertes', 'Publié')).toHaveCSS(
          'background-color',
          cssRgb(REVIEW_STATUS.published)
        )
      })

      await test.step('APP-PAGES-DATATABLE-VALUELABELS-005: a text or text-formula chip keeps its chip and the tone of the stored value under a label', async () => {
        await startServerWithSchema(invoicesChipApp, { freshDatabase: true })
        for (const statement of INVOICE_ROWS) await executeQuery(statement)
        await page.goto('/factures')
        const late = textChip(page, 'F-1', 'state')
        await expect(late).toHaveText('Late')
        await expectTokenBound(late.locator('[data-badge-dot]'), 'background-color', ERROR_ROLE)
        const high = textChip(page, 'F-1', 'risk')
        await expect(high).toHaveText('High')
        await expectTokenBound(high.locator('[data-badge-dot]'), 'background-color', ERROR_ROLE)
        await expect(textChip(page, 'F-2', 'state').locator('[data-badge-dot]')).toHaveCount(0)
      })
    }
  )
})
