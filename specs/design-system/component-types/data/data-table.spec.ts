/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Data Table
 *
 * Source: src/presentation/islands/data-table/island/data-table-view.tsx
 *         src/presentation/islands/data-table/body-header.tsx
 *         src/presentation/design/table-default-classes.ts
 *         src/presentation/render/registry/island-data-components.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt table island:
 *
 *  - ISLAND-DEFAULTS  zero-config renders a styled, non-transparent table surface,
 *                     and the header is SEPARATED from the body by a rule drawn in
 *                     the `border` role, under a label in the `foreground` role —
 *                     shadcn/ui's `TableHead` on base-nova
 *  - ISLAND-RETHEME   an author `border` token reaches BOTH the frame and that
 *                     separating rule, and a row selected via the selection
 *                     checkbox repaints to a real, non-transparent surface
 *
 * The table hydrates standalone (`table` is in ISLAND_COMPONENT_TYPES):
 * the SSR `[data-component="data-table"]` skeleton is replaced by the client
 * island, which renders its own `[data-component="data-table"]` container
 * (`data-table-view.tsx`, drawn from `computeTableShellClasses` — a raised
 * surface framed in the `border` role).
 *
 * ## Why the header is asserted as a RULE, not as a fill
 * The header/body separation is the header CELL's bottom rule, exactly as
 * shadcn/ui's `TableHead` draws it on base-nova: `border-b` in the `border`
 * role, with the label in `text-foreground`. What this spec pins is that the rule EXISTS (a
 * non-zero width) and is drawn in a theme role — the one the frame binds — rather than a literal
 * colour.
 *
 * A header band's ABSENCE is deliberately NOT asserted: an author who adds one
 * has added a signal, not removed one. (A bound grid reads only the `chip`
 * part of `design.components.table`; the `header` part styles the static
 * table's header cells, not this grid's.)
 */

/**
 * Colour roles, `--color-*` theme variable first and the shadcn variable as fallback
 * (`specs/fixtures/token-contract.ts`).
 */
const CARD_SURFACE = ['--color-card', '--card'] as const
const BORDER = ['--color-border', '--border'] as const
const FOREGROUND = ['--color-foreground', '--foreground'] as const
const SELECTED_SURFACE = ['--color-muted', '--muted'] as const

/** The width of an element's top border, read from its box rather than its style. */
const topRuleWidth = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => (element as HTMLElement).clientTop)

/** Builds a table app schema; `design` is spread in when provided. */
function dataTableAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-data-table',
    ...(design ? { design } : {}),
    tables: [
      {
        // Spec-unique table name to avoid colliding with other specs that
        // define a generic `orders` table in CI shared-container mode (the
        // Postgres database is reused across test apps; a name collision with a
        // divergent schema aborts boot with a destructive-migration error).
        name: 'datatable_orders',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'amount', type: 'integer' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'orders',
        path: '/',
        meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'datatable_orders' },
            selection: { mode: 'multiple' },
          },
        ],
      },
    ],
  } as const
}

test.describe('US-THEMING-ISLANDS-DATA-TABLE-SURFACE: Data Table Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT — ISLAND-DEFAULTS: zero-config renders a styled table surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-001: zero-config table renders a non-transparent, styled surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app with NO design tokens set at all — pure zero-config
      await startServerWithSchema(dataTableAppSchema())
      await executeQuery([
        "INSERT INTO datatable_orders (name, amount) VALUES ('Order Alpha', 500)",
        "INSERT INTO datatable_orders (name, amount) VALUES ('Order Beta', 1200)",
      ])

      // WHEN: the page renders the table island container
      await page.goto('/')
      const container = page.locator('[data-component="data-table"]')
      await expect(container).toBeVisible()

      // THEN: the always-present default token layer styles the table surface:
      // it paints the card role, never nothing.
      await expectTokenBound(container, 'background-color', CARD_SURFACE)

      // AND: the container is framed, in the border role.
      expect(await topRuleWidth(container)).toBeGreaterThan(0)
      await expectTokenBound(container, 'border-top-color', BORDER)

      // AND: the header is separated from the body by its own bottom rule. Every
      // header cell is drawn by `computeTableHeaderCellClasses`, so the first one
      // carries the contract as well as any — including the selection column's,
      // which goes through the same generic header path.
      const headerCell = container.getByRole('columnheader').first()
      await expect(headerCell).toBeVisible()
      // A table cell reports no border in its box metrics, so the rule's width
      // is the one style value read here.
      await expect(headerCell).not.toHaveCSS('border-bottom-width', '0px')

      // AND: that rule is drawn in the `border` role, as shadcn/ui's
      // `TableHead` draws it — a theme role, never a literal colour, so a
      // retheme moves it with the frame.
      await expectTokenBound(headerCell, 'border-bottom-color', BORDER)

      // AND: the header label reads in the `foreground` role (base-nova's
      // `TableHead` is `text-foreground`, not a muted caption).
      await expectTokenBound(headerCell, 'color', FOREGROUND)
    }
  )

  // ==========================================================================
  // CONTRACT — ISLAND-RETHEME: author tokens reach the table chrome + selection.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-002: author border + primary tokens recolor the table chrome',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a theme with explicit author `border` + `primary` tokens.
      await startServerWithSchema(
        dataTableAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
      )
      await executeQuery([
        "INSERT INTO datatable_orders (name, amount) VALUES ('Order Alpha', 500)",
        "INSERT INTO datatable_orders (name, amount) VALUES ('Order Beta', 1200)",
      ])

      // WHEN: the page renders the table island container
      await page.goto('/')
      const container = page.locator('[data-component="data-table"]')
      await expect(container).toBeVisible()

      // THEN: the author border token wins on the table surface (the container
      // uses `border-border`, which bridges to `--color-border`). This is the
      // path where author surface intent flows through to the migrated chrome.
      expect(await topRuleWidth(container)).toBeGreaterThan(0)
      await expectTokenValue(container, BORDER, '#cccccc')
      await expectTokenBound(container, 'border-top-color', BORDER)

      // AND: the same author token reaches the rule that SEPARATES the header
      // from the body — the header cell draws its rule in the same `border`
      // role as the frame, so the two can never visibly disagree.
      const headerCell = container.getByRole('columnheader').first()
      await expect(headerCell).toBeVisible()
      await expect(headerCell).not.toHaveCSS('border-bottom-width', '0px')
      await expectTokenValue(headerCell, BORDER, '#cccccc')
      await expectTokenBound(headerCell, 'border-bottom-color', BORDER)

      // AND: selecting a row via the selection checkbox repaints it, in the
      // neutral selected-row surface. Deliberately NOT the author's `primary`
      // hue: a chrome surface washed in a saturated brand colour takes a
      // channel that belongs to controls (`computeTableRowClasses`). Pick the
      // first body-row checkbox; the header one toggles all rows.
      const rowCheckbox = container.locator('tbody').getByRole('checkbox').first()
      await expect(rowCheckbox).toBeVisible()
      await rowCheckbox.check()

      const selectedRow = container.locator('tbody tr[aria-selected="true"]').first()
      await expect(selectedRow).toBeVisible()
      // The pointer still rests on the checkbox it just pressed, and a hovered
      // row paints the half-strength hover well (`hover:bg-muted/50`). The
      // contract is the selected surface AT REST, so the pointer leaves first.
      await page.mouse.move(0, 0)
      await expectTokenBound(selectedRow, 'background-color', SELECTED_SURFACE)

      // AND: the container surface still paints the card role.
      await expectTokenBound(container, 'background-color', CARD_SURFACE)
    }
  )
})

// ============================================================================
// @regression — combined table theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-DATA-TABLE-SURFACE: Data Table Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DATA-TABLE-REGRESSION: zero-config and author-token table surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-001: zero-config table renders a non-transparent, styled surface', async () => {
        await startServerWithSchema(dataTableAppSchema())
        await executeQuery([
          "INSERT INTO datatable_orders (name, amount) VALUES ('Order Alpha', 500)",
          "INSERT INTO datatable_orders (name, amount) VALUES ('Order Beta', 1200)",
        ])
        await page.goto('/')
        const container = page.locator('[data-component="data-table"]')
        await expect(container).toBeVisible()
        await expectTokenBound(container, 'background-color', CARD_SURFACE)
        expect(await topRuleWidth(container)).toBeGreaterThan(0)
        await expectTokenBound(container, 'border-top-color', BORDER)
        const headerCell = container.getByRole('columnheader').first()
        // A table cell reports no border in its box metrics, so the rule's width
        // is the one style value read here.
        await expect(headerCell).not.toHaveCSS('border-bottom-width', '0px')
        await expectTokenBound(headerCell, 'border-bottom-color', BORDER)
        await expectTokenBound(headerCell, 'color', FOREGROUND)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DATA-002: author border + primary tokens recolor the table chrome', async () => {
        await startServerWithSchema(
          dataTableAppSchema({ colors: { primary: '#7c3aed', border: '#cccccc' } })
        )
        await executeQuery([
          "INSERT INTO datatable_orders (name, amount) VALUES ('Order Alpha', 500)",
          "INSERT INTO datatable_orders (name, amount) VALUES ('Order Beta', 1200)",
        ])
        await page.goto('/')
        const container = page.locator('[data-component="data-table"]')
        await expect(container).toBeVisible()
        expect(await topRuleWidth(container)).toBeGreaterThan(0)
        await expectTokenValue(container, BORDER, '#cccccc')
        await expectTokenBound(container, 'border-top-color', BORDER)
        const headerCell = container.getByRole('columnheader').first()
        await expect(headerCell).not.toHaveCSS('border-bottom-width', '0px')
        await expectTokenValue(headerCell, BORDER, '#cccccc')
        await expectTokenBound(headerCell, 'border-bottom-color', BORDER)
        const rowCheckbox = container.locator('tbody').getByRole('checkbox').first()
        await rowCheckbox.check()
        const selectedRow = container.locator('tbody tr[aria-selected="true"]').first()
        await expect(selectedRow).toBeVisible()
        await page.mouse.move(0, 0)
        await expectTokenBound(selectedRow, 'background-color', SELECTED_SURFACE)
      })
    }
  )
})
