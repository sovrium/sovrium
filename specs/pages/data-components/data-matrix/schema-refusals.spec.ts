/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for what a mis-declared `matrix` meets at BOOT.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-matrix.md
 * Schema: src/domain/models/app/pages/components/component-types/data/matrix/schema.ts
 *
 * These refusals belong to the schema: an empty `endpoint`, an unknown `glyph`, a DB-table binding
 * and a half-declared `flag` are refused by `sovrium validate`, and the unit tests beside the
 * schema pin each one.
 *
 * The `-REFUSAL-REGRESSION` below also needs the RENDERER: its last step boots a VALID matrix and
 * watches it draw, which is the control that keeps five refusals from passing vacuously.
 *
 * ─── WHY THERE IS NO `@ts-expect-error` ANYWHERE HERE ──────────────────────
 *
 * Every invalid shape below is TYPE-VALID and schema-REFUSED, which is the only
 * honest way to write a refusal spec: `@ts-expect-error` would suppress a real
 * type error and leave a config referencing a shape AppSchema cannot describe.
 * `endpoint: ''` is a string; `glyph: 'sparkle'` reaches the decoder because
 * the encoded page-component type is deliberately wide. Each fails at DECODE,
 * which is where an author meets it.
 *
 * ─── AND WHAT IS NOT REFUSED ───────────────────────────────────────────────
 *
 * The app schema is not `strictKeys`, so an unrecognised key — `rowsKey`, the
 * word an author reaching for the shared rows-list vocabulary would write — is
 * silently STRIPPED rather than refused. That is a platform-wide property, not
 * a matrix one, and it is pinned in `schema.test.ts` beside the schema so this
 * file's list is not mistaken for covering it.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Matrix Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/** A matrix that boots, with one key replaced per scenario. */
const VALID_MATRIX = {
  type: 'matrix' as const,
  props: { id: 'org-matrix' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  rows: { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], groupBy: 'family' },
  columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' as const },
  cell: {
    from: 'edges',
    kind: 'grant',
    glyph: 'quadrant' as const,
    opsField: 'ops',
    flag: { field: 'viaOpenRung', label: 'granted through the open rung' },
  },
  label: 'Who can do what to what',
  emptyMessage: 'No grants declared.',
}

const appWith = (component: Record<string, unknown>) => ({
  name: 'matrix-refusal-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 80 }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['engineer'],
        create: ['engineer'],
        update: ['engineer'],
        delete: ['engineer'],
      },
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'Who can do what to what' },
      components: [component],
    },
  ],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-SCHEMA-REFUSALS: a mis-declared matrix is met at boot, not at render', () => {
  test(
    'APP-PAGES-MATRIX-022: an empty endpoint is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a binding whose endpoint is the empty string. Type-valid — it is
      // a string — and meaningless: an empty path resolves against the page's
      // own URL, so the grid would try to read the HTML document as a graph.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(
        appWith({ ...VALID_MATRIX, dataSource: { system: { endpoint: '' } } })
      )

      // THEN: refused offline, naming where it sits rather than only that
      // something was wrong
      await expect(boot).rejects.toThrow(/endpoint/)
    }
  )

  test(
    'APP-PAGES-MATRIX-023: a glyph outside the closed set is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a glyph the renderer has no drawing for. Left to decode, this is
      // a grid of cells the renderer cannot fill — a component that silently
      // draws nothing, with nothing anywhere saying why, which is exactly the
      // reason the set is closed.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(
        appWith({ ...VALID_MATRIX, cell: { ...VALID_MATRIX.cell, glyph: 'sparkle' } })
      )

      // THEN: refused, naming the offending value
      await expect(boot).rejects.toThrow(/sparkle/)
    }
  )

  test(
    'APP-PAGES-MATRIX-024: a DB-table dataSource is refused rather than decoding and rendering nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the binding every other data component accepts, on the one that
      // cannot use it. Nothing in a table says which rows are the axes and
      // which cells connect them, so admitting this arm would advertise a
      // capability, pass decode, and fail silently at render.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(
        appWith({ ...VALID_MATRIX, dataSource: { table: 'invoices' } })
      )

      // THEN: refused. `invoices` is a REAL declared table in this config, so
      // the refusal is about the shape rather than about an unknown name —
      // which is the distinction that would otherwise make this test pass for
      // the wrong reason.
      await expect(boot).rejects.toThrow(/system/)
    }
  )

  test(
    'APP-PAGES-MATRIX-025: a flag with a field and no label is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: half a flag. A `field` with no `label` is a mark on the drawing
      // that the accessible twin cannot name — so it is a fact available to a
      // sighted reader and to nobody else, which is the one shape the
      // accessibility contract may not permit.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(
        appWith({
          ...VALID_MATRIX,
          cell: { ...VALID_MATRIX.cell, flag: { field: 'viaOpenRung' } },
        })
      )

      // THEN: refused, naming the missing half
      await expect(boot).rejects.toThrow(/label/)
    }
  )

  test(
    'APP-PAGES-MATRIX-026: an empty kinds list is refused rather than read as "admit nothing"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `kinds: []`. Absence already means "admit every node the graph
      // returns", so the empty array has no reading of its own — it would be an
      // empty grid spelled as a filter, and an author who wrote it meant
      // something else.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(
        appWith({ ...VALID_MATRIX, rows: { kinds: [], groupBy: 'family' } })
      )

      // THEN: refused, naming the axis
      await expect(boot).rejects.toThrow(/kinds/)
    }
  )

  test(
    'APP-PAGES-MATRIX-REFUSAL-REGRESSION: every mis-declaration is met at boot, and the valid config beside it still boots',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('APP-PAGES-MATRIX-022: an empty endpoint', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_MATRIX, dataSource: { system: { endpoint: '' } } })
          )
        ).rejects.toThrow(/endpoint/)
      })

      await test.step('APP-PAGES-MATRIX-023: an unknown glyph', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_MATRIX, cell: { ...VALID_MATRIX.cell, glyph: 'sparkle' } })
          )
        ).rejects.toThrow(/sparkle/)
      })

      await test.step('APP-PAGES-MATRIX-024: a DB-table binding', async () => {
        await expect(
          startServerWithSchema(appWith({ ...VALID_MATRIX, dataSource: { table: 'invoices' } }))
        ).rejects.toThrow(/system/)
      })

      await test.step('APP-PAGES-MATRIX-025: half a flag', async () => {
        await expect(
          startServerWithSchema(
            appWith({
              ...VALID_MATRIX,
              cell: { ...VALID_MATRIX.cell, flag: { field: 'viaOpenRung' } },
            })
          )
        ).rejects.toThrow(/label/)
      })

      await test.step('APP-PAGES-MATRIX-026: an empty kinds list', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_MATRIX, rows: { kinds: [], groupBy: 'family' } })
          )
        ).rejects.toThrow(/kinds/)
      })

      await test.step('the valid config beside them boots and draws', async () => {
        // The control that makes all five refusals mean something. Without it,
        // a matrix that failed to boot under EVERY config would pass this file
        // top to bottom — the exact vacuity a refusal-only spec invites.
        await startServerWithSchema(appWith(VALID_MATRIX), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-component-type="matrix"]')).toBeVisible()
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()
      })
    }
  )
})
