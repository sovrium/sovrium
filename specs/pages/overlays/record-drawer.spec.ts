/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the three GENERIC record-drawer capabilities
 * (US-PAGES-OVERLAYS-009). These prove the capabilities on PLAIN example apps —
 * a table-bound `drawer` + `dataSource` opened via the `?record=<id>` deep-link
 * self-open (no admin dashboard, no system endpoint) — so the capabilities are
 * available to ANY app config, not just the admin console that drives them.
 *
 *  - CAP-1 `actions`  — a footer slot of button-shaped actions that fire against
 *    the drawer's LOADED record (`$record.*` resolved at click time), reusing
 *    the standalone-button `action` + `confirm` dispatch.
 *  - CAP-2 `role`     — the surface's accessible role (`dialog` default |
 *    `region`) with a configurable accessible NAME (`props.title`).
 *  - CAP-3 `recordFields[].renderAs` — a per-field structured renderer so a
 *    nested object / array-of-objects renders readably instead of mangling to
 *    `[object Object]`.
 *
 * The @regression carries NO visual baseline.
 *
 * ## What `record-drawer` names here
 *
 * No component TYPE is named `record-drawer`: a drawer is record-bound because it declares a
 * `dataSource`.
 *
 * The ISLAND is `record-drawer`, and so is `data-island="record-drawer"`, the `record-drawer-*.tsx`
 * file set, and the `RecordDrawer*Schema` shapes that `drawerFields` imports. So a `record-drawer`
 * mentioned below is the island or one of those files, never a `type:` an author may write — and
 * the spec IDs (`APP-PAGES-RECORD-DRAWER-*`) name the capability.
 *
 * The consumer these shapes mirror: the admin automation-run DETAIL pane — a `region "Détail de
 * l'exécution"` (CAP-2) whose step list renders per-step input/output/error (CAP-3 `list`) and
 * whose "Réessayer" gesture is a confirm-gated `POST …/runs/:runId/retry` footer action (CAP-1).
 * The generic shapes below mirror that contract exactly.
 */

import { test, expect, eachDialect, freshOnFirstBoot } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/** Create one record on the plain (no-auth) example app; returns its id. */
async function seedRecord(
  page: Page,
  table: string,
  data: Record<string, unknown>
): Promise<string> {
  const created = await page.request.post(`/api/tables/${table}/records`, { data })
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

// ============================================================================
// CAP-1 — `actions` footer slot (US-PAGES-OVERLAYS-009).
//
// A record-bound `drawer` with a confirm-gated `fetch` footer action whose
// `url` interpolates `$record.id`. The retry-shaped contract: click the footer
// button → inline `alertdialog` named by `confirm` → confirm affordance re-uses
// the action `label` → confirming fires the fetch against the LOADED record.
// ============================================================================
const actionsApp = {
  name: 'record-drawer-actions-app',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Tâches' },
      components: [
        {
          type: 'sheet',
          id: 'task-detail',
          dataSource: { table: 'tasks' },
          recordFields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
          ],
          actions: [
            {
              label: 'Archiver',
              confirm: "Confirmer l'archivage",
              variant: 'secondary',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/tasks/records/$record.id',
                body: { status: 'archived' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-009: record-drawer actions footer slot', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-001: the actions slot renders a footer button inside the opened drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a plain app with a record-bound `drawer` carrying a footer action
      await startServerWithSchema(actionsApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })

      // WHEN: the drawer self-opens for the record via the ?record= deep-link
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the configured footer action renders as a button inside the drawer.
      await expect(drawer.getByRole('button', { name: 'Archiver' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-002: a confirm-gated footer action surfaces a confirm alertdialog and fires the fetch against the loaded record ($record.id resolved)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the drawer open for a seeded record
      await startServerWithSchema(actionsApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      // The drawer opens before its record lands, so wait for the record: an
      // action armed earlier would fire against the empty one.
      await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue('Write spec')

      // WHEN: the admin arms the footer action — the `confirm` prompt gates it —
      // and confirms (the inline alertdialog's confirm affordance re-uses the
      // action label, the standalone-button confirm contract).
      await drawer.getByRole('button', { name: 'Archiver' }).click()
      const confirm = page.getByRole('alertdialog', { name: "Confirmer l'archivage" })
      await expect(confirm).toBeVisible()
      const patch = page.waitForRequest(
        (req) => req.url().includes(`/api/tables/tasks/records/${id}`) && req.method() === 'PATCH'
      )
      await confirm.getByRole('button', { name: 'Archiver' }).click()

      // THEN: the fetch fires against the drawer's LOADED record — `$record.id`
      // resolved to the real id, NOT the literal token.
      const req = await patch
      expect(req.url()).toContain(`/api/tables/tasks/records/${id}`)
      expect(req.url()).not.toContain('$record')
    }
  )

  // The drawer opens BEFORE its record arrives, and a footer action resolves
  // `$record.id` at CLICK time. An action clicked in that window would resolve against the empty
  // record and send `PATCH /api/tables/tasks/records/` — no id, and a 404. The record GET is HELD
  // below rather than delayed by a timer: the window then lasts as long as the test needs, so the
  // early click is deterministic instead of a race the test usually loses.
  test(
    'APP-PAGES-RECORD-DRAWER-008: a footer action stays disabled until the drawer record has loaded and never fires against an empty record id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record-bound drawer with a confirm-gated footer action, and
      // the record GET held so the drawer is open while its record is not
      await startServerWithSchema(actionsApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })
      const releaseRecord = holdRecordRead(page, `/api/tables/tasks/records/${id}`)
      const patchPaths = trackPatchPaths(page, '/api/tables/tasks/records')

      // WHEN: the drawer self-opens for the record and its footer renders
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      const archive = drawer.getByRole('button', { name: 'Archiver' })
      await expect(archive).toBeVisible()
      // (the hold is real: the record's own field is still empty)
      await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue('')

      // THEN: while the record is still in flight the action is not actionable
      // — the rule the drawer's own fields and save button follow
      await expect(archive).toBeDisabled()

      // WHEN: the record arrives
      releaseRecord()
      await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue('Write spec')

      // THEN: the action becomes actionable and fires against the real id —
      // and nothing was ever sent against the empty one
      await expect(archive).toBeEnabled()
      await archive.click()
      const confirm = page.getByRole('alertdialog', { name: "Confirmer l'archivage" })
      await confirm.getByRole('button', { name: 'Archiver' }).click()
      await expect.poll(() => [...patchPaths]).toEqual([`/api/tables/tasks/records/${id}`])
    }
  )
})

/**
 * Hold the browser's GET of `path` until the returned release function is
 * called, then let it through to the real server.
 */
function holdRecordRead(page: Page, path: string): () => void {
  const gate = Promise.withResolvers<void>()
  void page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().method() === 'GET') await gate.promise
      await route.fallback()
    }
  )
  return () => gate.resolve()
}

/** Record the pathname of every PATCH the page sends under `prefix`. */
function trackPatchPaths(page: Page, prefix: string): readonly string[] {
  const paths: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'PATCH' && pathname.startsWith(prefix)) paths.push(pathname)
  })
  return paths
}

// ============================================================================
// CAP-2 — configurable accessible role + name (US-PAGES-OVERLAYS-009).
//
// A record-bound `drawer` with `role: region` + `props.title` presents as a named
// `region` instead of the hardcoded `dialog "Détail de l'enregistrement"`.
// ============================================================================
const regionApp = {
  name: 'record-drawer-region-app',
  tables: [
    {
      name: 'tasks',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Tâches' },
      components: [
        {
          type: 'sheet',
          id: 'task-detail',
          role: 'region',
          props: { title: 'Détail de la tâche' },
          dataSource: { table: 'tasks' },
          recordFields: [{ name: 'title', type: 'single-line-text' }],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-009: record-drawer configurable role + accessible name', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-003: role: region + props.title renders a named region (not the default dialog)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record-bound `drawer` configured as a region with a custom accessible name
      await startServerWithSchema(regionApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec' })

      // WHEN: the drawer self-opens (role-agnostic open) and fetches the record
      const recordLoad = page.waitForRequest(
        (req) => req.url().includes('/api/tables/tasks/records/') && req.method() === 'GET'
      )
      await page.goto(`/board?record=${id}`)
      await recordLoad

      // THEN: the surface announces as `region "Détail de la tâche"` and the
      // hardcoded default `dialog "Détail de l'enregistrement"` is gone.
      await expect(page.getByRole('region', { name: 'Détail de la tâche' })).toBeVisible()
      await expect(page.getByRole('dialog', { name: "Détail de l'enregistrement" })).toHaveCount(0)
    }
  )
})

// ============================================================================
// CAP-3 — structured per-field renderer (US-PAGES-OVERLAYS-009).
//
// A record-bound `drawer` over a table with `json` fields. A nested OBJECT
// renders readably with `renderAs: json`; an ARRAY-OF-OBJECTS renders as a
// readable list with `renderAs: list` — instead of mangling to `[object Object]`.
// ============================================================================
const structuredApp = {
  name: 'record-drawer-structured-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'meta', type: 'json' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          dataSource: { table: 'runs' },
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'meta', type: 'json', renderAs: 'json' },
            { name: 'steps', type: 'json', renderAs: 'list' },
          ],
        },
      ],
    },
  ],
} as const

const SEED_META = { note: 'hello world', retries: 3 }
const SEED_STEPS = [
  { name: 'fetch', status: 'ok' },
  { name: 'save', status: 'failed', error: 'boom' },
]

test.describe('US-PAGES-OVERLAYS-009: record-drawer structured field renderer', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-004: renderAs: json renders a nested object as readable JSON (not [object Object], not a text input)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record whose `meta` json field holds a nested object
      await startServerWithSchema(structuredApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        meta: SEED_META,
        steps: SEED_STEPS,
      })

      // WHEN: the drawer opens for the record
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the `meta` field renders the nested object as readable JSON — its
      // keys/values are visible text — and it is NOT an editable text input.
      await expect(drawer).toContainText('hello world')
      await expect(drawer).toContainText('note')
      await expect(drawer.getByRole('textbox', { name: 'meta' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-005: renderAs: list renders an array-of-objects as a readable list (not [object Object])',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record whose `steps` json field holds an array-of-objects
      await startServerWithSchema(structuredApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        meta: SEED_META,
        steps: SEED_STEPS,
      })

      // WHEN: the drawer opens for the record
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the `steps` field renders each element as a readable list item with
      // its labelled key/values — never `[object Object]`.
      await expect(drawer.getByRole('listitem')).not.toHaveCount(0)
      await expect(drawer).toContainText('fetch')
      await expect(drawer).toContainText('save')
      await expect(drawer).toContainText('boom')
      await expect(drawer).not.toContainText('[object Object]')
    }
  )
})

// ============================================================================
// REGRESSION (@regression) — one optimized workflow over all three capabilities
// on a single combined drawer, run against BOTH dialects via eachDialect (the
// json round-trip + record fetch are dialect-sensitive).
// ============================================================================
const comboApp = {
  name: 'record-drawer-caps-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          role: 'region',
          props: { title: "Détail de l'exécution" },
          dataSource: { table: 'runs' },
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
            { name: 'steps', type: 'json', renderAs: 'list' },
          ],
          actions: [
            {
              label: 'Réessayer',
              confirm: 'Confirmer la nouvelle tentative',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/runs/records/$record.id',
                body: { status: 'retried' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

eachDialect('US-PAGES-OVERLAYS-009 record-drawer capabilities regression workflow', (dialect) => {
  test(
    'APP-PAGES-RECORD-DRAWER-REGRESSION: a record-drawer presents as a named region with a structured step list and a confirm-gated footer action firing against the loaded record',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      createAuthenticatedAdmin,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
    }) => {
      let id = ''

      await test.step('Setup: boot the combined-capabilities drawer + seed one record', async () => {
        await startServerWithSchema(comboApp, { databaseEngine: dialect })
        id = await seedRecord(page, 'runs', {
          name: 'nightly',
          status: 'failed',
          steps: SEED_STEPS,
        })
      })

      await test.step('APP-PAGES-RECORD-DRAWER-003: the surface presents as a named region', async () => {
        const recordLoad = page.waitForRequest(
          (req) => req.url().includes('/api/tables/runs/records/') && req.method() === 'GET'
        )
        await page.goto(`/board?record=${id}`)
        await recordLoad
        await expect(page.getByRole('region', { name: "Détail de l'exécution" })).toBeVisible()
        await expect(page.getByRole('dialog', { name: "Détail de l'enregistrement" })).toHaveCount(
          0
        )
      })

      const surface = page.getByRole('region', { name: "Détail de l'exécution" })

      await test.step('APP-PAGES-RECORD-DRAWER-005: the steps field renders as a readable list', async () => {
        await expect(surface.getByRole('listitem')).not.toHaveCount(0)
        await expect(surface).toContainText('fetch')
        await expect(surface).toContainText('save')
        await expect(surface).not.toContainText('[object Object]')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-004: a json field renders readable nested data, not a text input', async () => {
        await expect(surface.getByRole('textbox', { name: 'steps' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-001: the footer action renders inside the surface', async () => {
        await expect(surface.getByRole('button', { name: 'Réessayer' })).toBeVisible()
      })

      await test.step('APP-PAGES-RECORD-DRAWER-002: confirming the footer action fires the fetch against the loaded record', async () => {
        await surface.getByRole('button', { name: 'Réessayer' }).click()
        const confirm = page.getByRole('alertdialog', { name: 'Confirmer la nouvelle tentative' })
        await expect(confirm).toBeVisible()
        const patch = page.waitForRequest(
          (req) => req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'PATCH'
        )
        await confirm.getByRole('button', { name: 'Réessayer' }).click()
        const req = await patch
        expect(req.url()).not.toContain('$record')
      })

      await test.step('APP-PAGES-RECORD-DRAWER-008: the footer action waits for the record before it can fire', async () => {
        const releaseRecord = holdRecordRead(page, `/api/tables/runs/records/${id}`)
        await page.goto(`/board?record=${id}`)
        const retry = surface.getByRole('button', { name: 'Réessayer' })
        await expect(retry).toBeVisible()
        await expect(surface.getByRole('textbox', { name: 'name' })).toHaveValue('')
        await expect(retry).toBeDisabled()
        releaseRecord()
        await expect(surface.getByRole('textbox', { name: 'name' })).toHaveValue('nightly')
        await expect(retry).toBeEnabled()
      })

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { id, drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-DERIVED-REGRESSION: a table-bound drawer with no declared recordFields still presents the full record and saves an edit', async () => {
            await startServerWithSchema(derivedFieldsApp, { freshDatabase: true })
            const id = await seedRecord(page, 'tasks', DERIVED_SEED)
            await page.goto(`/board?record=${id}`)
            const drawer = page.getByRole('dialog')
            await expect(drawer).toBeVisible()

            return { id, drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-006: the drawer derives one control per table field', async () => {
          await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue(
            'Write the migration'
          )
          await expect(drawer.getByRole('textbox', { name: 'status' })).toHaveValue('in-progress')
          await expect(drawer.getByRole('textbox', { name: 'owner' })).toHaveValue('alice')
          await expect(drawer.getByRole('textbox')).toHaveCount(3)
        })

        await test.step('a derived field round-trips through the drawer save', async () => {
          await drawer.getByRole('textbox', { name: 'status' }).fill('done')
          // The RESPONSE, not the request: `waitForRequest` resolves the moment the
          // PATCH is issued, so the re-read below would race the write it is meant
          // to verify and could read the record back pre-commit.
          const patch = page.waitForResponse(
            (res) =>
              res.url().includes(`/api/tables/tasks/records/${id}`) &&
              res.request().method() === 'PATCH'
          )
          await drawer.getByRole('button', { name: /Enregistrer|Save/ }).click()
          await patch

          const reread = await page.request.get(`/api/tables/tasks/records/${id}`)
          expect(((await reread.json()) as { status?: string }).status).toBe('done')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-RECORD-DRAWER-LABEL-REGRESSION: per-entry labels name both a table-bound and a system-bound drawer while unlabelled entries keep the raw key', async () => {
          await startServerWithSchema(labelledFieldsApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-007: the entry label overrides the bound field label', async () => {
          const id = await seedRecord(page, 'invoices', {
            unit_price: 42.5,
            client_ref: 'ACME-001',
          })
          await page.goto(`/factures?record=${id}`)
          const drawer = page.getByRole('dialog')
          await expect(drawer).toBeVisible()
          await expect(drawer.getByText('Montant HT')).toBeVisible()
          await expect(drawer.getByLabel('Montant HT')).toBeVisible()
          await expect(drawer.getByText('Prix unitaire')).toHaveCount(0)
          await expect(drawer.getByText('client_ref')).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-004: the entry label names a system-bound entry with no table behind it', async () => {
          const runId = await seedRecord(page, 'runs', { status: 'failed', attempt_count: 3 })
          await page.goto(`/executions?record=${runId}`)
          const surface = page.getByRole('region', { name: "Détail de l'exécution" })
          await expect(surface).toBeVisible()
          await expect(surface.getByText('État')).toBeVisible()
          await expect(surface.getByText('status', { exact: true })).toHaveCount(0)
          await expect(surface).toContainText('failed')
          await expect(surface.getByText('attempt_count')).toBeVisible()
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { id, drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-CHILDREN-REGRESSION: an author composes content beside a record and it reads that record', async () => {
            await startServerWithSchema(childrenApp, { freshDatabase: true })
            const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })
            await page.goto(`/board?record=${id}`)
            const drawer = page.getByRole('dialog')
            await expect(drawer).toContainText('Write spec')

            return { id, drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-CHILDREN-001: the slot renders between the record and the footer', async () => {
          await expect(drawer).toContainText('Historique de la tâche')
          await expect(drawer).toContainText('Créée')
          const [field, marker, footer] = await drawerTextPositions(page, [
            'Write spec',
            'Historique de la tâche',
            'Archiver',
          ])
          expect(marker).toBeGreaterThan(field ?? -1)
          expect(footer).toBeGreaterThan(marker ?? -1)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-CHILDREN-002: a $record token in the slot resolves against the loaded record', async () => {
          await expect(drawer).toContainText('Suivi de : Write spec')
          await expect(drawer).not.toContainText('$record.title')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-CHILDREN-003: the childless sibling is untouched', async () => {
          await page.goto(`/plain?record=${id}`)
          const plain = page.getByRole('dialog')
          await expect(plain).toContainText('Write spec')
          await expect(plain).not.toContainText('Historique de la tâche')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // The refusals come first, because they are about configs that never
        // start: an author meets them before anything renders.
        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-REGRESSION: an author draws one addressable row per element of an array on the opened record — APP-PAGES-RECORD-DRAWER-REPEAT-004: two row sources on one container are refused', async () => {
          await expect(
            startServerWithSchema(
              repeatRefusalApp([
                stepRail({ dataSource: { system: { endpoint: '/api/x', rowsKey: 'steps' } } }),
              ]) as AppEncoded,
              { freshDatabase: true }
            )
          ).rejects.toThrow(/mutually exclusive/i)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-005: a per-element gate inside a repeat is refused in v1', async () => {
          await expect(
            startServerWithSchema(
              repeatRefusalApp([
                stepRail({
                  children: [
                    {
                      type: 'container',
                      visibility: { record: { field: 'status', equals: 'failed' } },
                      children: [{ type: 'text', element: 'h3', content: '$record.name' }],
                    },
                  ],
                }),
              ]) as AppEncoded
            )
          ).rejects.toThrow(/visibility\.record/)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-006: a $record-carrying system read in the slot is refused, not silently emptied', async () => {
          await expect(
            startServerWithSchema(
              repeatRefusalApp([
                {
                  type: 'container',
                  dataSource: {
                    system: {
                      endpoint: '/api/admin/automations/runs/$record.id',
                      rowsKey: 'steps',
                    },
                  },
                  children: [{ type: 'text', element: 'h3', content: '$record.name' }],
                },
              ]) as AppEncoded
            )
          ).rejects.toThrow(/\$record\./)
        })

        // The positive control for all three, and the app the rest of the
        // workflow runs against: the same shapes without the offending key boot.
        await startServerWithSchema(repeatApp)
        const twoSteps = await seedRecord(page, 'runs', {
          name: 'nightly',
          scope: 'production',
          steps: REPEAT_STEPS,
        })
        const noSteps = await seedRecord(page, 'runs', {
          name: 'no-op',
          scope: 'production',
          steps: [],
        })
        await page.goto(`/board?record=${twoSteps}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toContainText('nightly')
        const rail = drawer.getByRole('region', { name: 'Étapes' })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-001: one copy of the children per element, and the container itself once', async () => {
          await expect(rail).toHaveCount(1)
          await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(2)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-002: each copy reads its own element, and the drawer record does not leak', async () => {
          await expect(rail.getByRole('heading', { name: 'fetch' })).toBeVisible()
          await expect(rail.getByRole('heading', { name: 'save' })).toBeVisible()
          await expect(rail).not.toContainText('production')
          await expect(rail).not.toContainText('[object Object]')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-007: inside a copy a $record token in a data attribute resolves against THAT element', async () => {
          // Located by its text, asserted on the attribute that is the subject — so the two can
          // only agree PER ELEMENT. A pass cannot be had by resolving against the drawer, which
          // carries no `status` and would leave both empty.
          const fetchStep = rail.getByRole('heading', { name: 'fetch' })
          const saveStep = rail.getByRole('heading', { name: 'save' })
          await expect(fetchStep).toHaveAttribute('data-step-status', 'ok')
          await expect(saveStep).toHaveAttribute('data-step-status', 'failed')

          // AND the drawer record does not leak through a prop any more than
          // through content: `scope` is on the record and on no element, so inside
          // a repeat it is the empty string.
          await expect(fetchStep).toHaveAttribute('data-step-scope', '')
          await expect(saveStep).toHaveAttribute('data-step-scope', '')

          // AND an OBJECT-valued key is NOT coerced. This half earns its place
          // against the WRONG fix: a pass that resolves attributes without going
          // through `repeatElementScalars` prints `[object Object]` here, and a
          // surviving token is the one answer that names the key that did not
          // resolve.
          await expect(fetchStep).toHaveAttribute('data-step-payload', '$record.payload')
          await expect(fetchStep).not.toHaveAttribute('data-step-payload', '[object Object]')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-001: an empty array draws zero copies, not one unsubstituted template', async () => {
          await page.goto(`/board?record=${noSteps}`)
          await expect(drawer).toContainText('no-op')
          await expect(
            drawer.getByRole('region', { name: 'Étapes' }).getByRole('heading')
          ).toHaveCount(0)
          await expect(drawer).not.toContainText('$record.name')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-003: the repeat-less sibling still renders exactly once', async () => {
          await page.goto(`/plain?record=${twoSteps}`)
          const plain = page.getByRole('dialog')
          await expect(plain).toContainText('nightly')
          await expect(
            plain.getByRole('region', { name: 'Étapes' }).getByRole('heading', { level: 3 })
          ).toHaveCount(1)
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // The refusals first: they are configs that never start.
        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-REGRESSION-2: an author draws a two-level list on the opened record, and every misnamed or misplaced as is refused — APP-PAGES-RECORD-DRAWER-REPEAT-010: a grammar namespace or a non-identifier as is refused', async () => {
          const reserved = await bootRefusal(
            freshOnFirstBoot(startServerWithSchema),
            tripApp([legRail({ record: 'legs', as: 'record' }, { record: 'stops', as: 'stop' })])
          )
          expect(reserved).toMatch(/repeat\.as/)
          const notAnIdentifier = await bootRefusal(
            startServerWithSchema,
            tripApp([legRail({ record: 'legs', as: 'my-leg' }, { record: 'stops', as: 'stop' })])
          )
          expect(notAnIdentifier).toMatch(/repeat\.as/)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-011: nesting under an unnamed repeat, and a re-used name, are refused', async () => {
          expect(
            await bootRefusal(
              startServerWithSchema,
              tripApp([legRail({ record: 'legs' }, { record: 'stops', as: 'stop' })])
            )
          ).toMatch(/repeat\.as/)
          expect(
            await bootRefusal(
              startServerWithSchema,
              tripApp([legRail({ record: 'legs', as: 'leg' }, { record: 'stops', as: 'leg' })])
            )
          ).toMatch(/repeat\.as/)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-012: a stray named token, and a third level, are refused', async () => {
          const strayToken = await bootRefusal(
            startServerWithSchema,
            tripApp([
              {
                type: 'container',
                element: 'section',
                props: { 'aria-label': 'Legs' },
                repeat: { record: 'legs', as: 'leg' },
                children: [
                  { type: 'text', element: 'h2', content: '$leg.from, first stop $stop.city' },
                  {
                    type: 'container',
                    repeat: { record: 'stops', as: 'stop' },
                    children: [{ type: 'text', element: 'h3', content: '$stop.city' }],
                  },
                ],
              },
            ])
          )
          expect(strayToken).toContain('$stop.city')
          const tooDeep = await bootRefusal(
            startServerWithSchema,
            tripApp([
              {
                type: 'container',
                repeat: { record: 'legs', as: 'leg' },
                children: [
                  {
                    type: 'container',
                    repeat: { record: 'stops', as: 'stop' },
                    children: [
                      {
                        type: 'container',
                        repeat: { record: 'platforms', as: 'platform' },
                        children: [{ type: 'text', content: '$platform.name' }],
                      },
                    ],
                  },
                ],
              },
            ])
          )
          expect(tooDeep).toMatch(/deeper than two/i)
        })

        // The positive control for all three, and the app the rest of the
        // workflow runs against.
        expect(await bootRefusal(startServerWithSchema, namedTripApp)).toBe('')
        const id = await seedRecord(page, 'trips', {
          name: 'Alps crossing',
          traveller: 'Ada Martin',
          legs: TRIP_LEGS,
        })
        await page.goto(`/trips?record=${id}`)
        const drawer = page.getByRole('dialog')
        await expect(drawer).toContainText('Alps crossing')
        const legs = drawer.getByRole('region', { name: 'Legs' })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-008: a named token reads the element, and $record still reads the drawer record', async () => {
          await expect(legs.getByRole('heading', { name: 'Lyon → Turin' })).toBeVisible()
          await expect(legs.getByRole('heading', { name: 'Turin → Milan' })).toBeVisible()
          await expect(legs.getByText('Traveller: Ada Martin')).toHaveCount(2)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-009: each leg draws its own stops, and an empty list draws none', async () => {
          const firstLeg = legs
            .getByRole('article')
            .filter({ has: page.getByRole('heading', { name: 'Lyon → Turin' }) })
          await expect(firstLeg.getByRole('heading', { level: 3 })).toHaveCount(2)
          await expect(firstLeg.getByText('Leg from Lyon')).toHaveCount(2)
          const secondLeg = legs
            .getByRole('article')
            .filter({ has: page.getByRole('heading', { name: 'Turin → Milan' }) })
          await expect(secondLeg.getByRole('heading', { level: 3 })).toHaveCount(0)
          await expect(drawer).not.toContainText('$stop.')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { seed, drawer, contacts, deals, notes, dataRows } =
          await test.step('APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION: a drawer lists the records related to the one it opened, and a reader moves from one to the next', async () => {
            await startServerWithSchema(relatedAuthApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
            const seed = await seedRelatedCrm(page)
            await seedRecord(page, 'notes', {
              body: 'Relance prévue après le comité de novembre.',
              company: Number(seed.lumen),
            })
            const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
            const contacts = drawer.getByRole('region', { name: 'Contacts' })
            const deals = drawer.getByRole('region', { name: 'Affaires' })
            const notes = drawer.getByRole('region', { name: 'Notes internes' })
            const dataRows = (section: typeof contacts) =>
              section.getByRole('row').filter({ has: page.getByRole('cell') })

            return { seed, drawer, contacts, deals, notes, dataRows }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-001: label, columns, sort order', async () => {
          await openCompany(page, seed.lumen)
          await expect(contacts.getByRole('columnheader')).toHaveText(['Nom', 'Fonction'])
          await expect(dataRows(contacts)).toHaveText([
            /Alice Martin/,
            /Bruno Leroy/,
            /Chloé Dubois/,
          ])
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-002: filtered to the opened record', async () => {
          await expect(contacts.getByRole('row', { name: /David Petit/ })).toHaveCount(0)
          await openCompany(page, seed.boreal)
          await expect(contacts.getByRole('row', { name: /Émile Roux/ })).toBeVisible()
          await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-003: the empty state message', async () => {
          await openCompany(page, seed.studio)
          await expect(contacts).toContainText('Aucun contact pour cette entreprise.')
          await expect(contacts.getByRole('cell')).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-006: two independent sections', async () => {
          await openCompany(page, seed.atelier)
          await expect(contacts).toContainText('Aucun contact pour cette entreprise.')
          await expect(deals.getByRole('row', { name: /Maintenance annuelle/ })).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-004: a row opens its own drawer', async () => {
          await openCompany(page, seed.lumen)
          await contacts.getByRole('row', { name: /Alice Martin/ }).click()
          const contact = page.getByRole('region', { name: 'Fiche contact' })
          await expect(contact.getByRole('textbox', { name: 'name' })).toHaveValue('Alice Martin')
          await expect(drawer).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-004: a row follows a path', async () => {
          await openCompany(page, seed.lumen)
          await deals.getByRole('row', { name: /Renouvellement licence/ }).click()
          await expect(page).toHaveURL(new RegExp(`/deals\\?record=${seed.renewal}$`))
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-005: permissions gate the sections', async () => {
          await openCompany(page, seed.lumen)
          await expect(contacts.getByRole('button', { name: 'Nouvel enregistrement' })).toHaveCount(
            1
          )
          await expect(notes).toContainText('Relance prévue')
          await page.context().clearCookies()
          await openCompany(page, seed.lumen)
          await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toBeVisible()
          await expect(contacts.getByRole('button', { name: 'Nouvel enregistrement' })).toHaveCount(
            0
          )
          await expect(notes).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-007: a wrong field is refused', async () => {
          await expectRelatedFieldRefused(startServerWithSchema(relatedRefusalApp('role')), 'role')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { user, drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION: a reader opens a deal and reads its owner and company by name', async () => {
            await startServerWithSchema(labelledDealApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'camille.roux@kestrel.example',
              name: 'Camille Roux',
            })
            await executeQuery(LABELLED_DEAL_ROWS(user.id))
            await page.goto('/pipeline?record=1')
            const drawer = page.getByRole('dialog')
            await expect(drawer).toContainText('Harbor renewal')

            return { user, drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-LABELS-001: the owner is named', async () => {
          await expect(drawer.locator('[data-field="owner"]')).toContainText('Camille Roux')
          await expect(drawer).not.toContainText(user.id)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-LABELS-002: the company is named, the bare relationship is not', async () => {
          await expect(drawer.locator('[data-field="company"]')).toHaveText('Harbor Studio')
          await expect(drawer.locator('[data-field="region"]')).toHaveText('2')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { drawer } =
          await test.step('APP-PAGES-RECORD-DRAWER-LABELS-REGRESSION-2: a reader opens a deal and reads its contacts and its value as the grid shows them', async () => {
            await startServerWithSchema(labelledDealApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'camille.roux@kestrel.example',
              name: 'Camille Roux',
            })
            await executeQuery(LABELLED_DEAL_ROWS(user.id))
            await page.goto('/pipeline?record=1')
            const drawer = page.getByRole('dialog')
            await expect(drawer).toContainText('Harbor renewal')

            return { drawer }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-LABELS-003: one chip per contact', async () => {
          const contacts = drawer.locator('[data-field="contacts"]')
          await expect(contacts.getByText('Champion', { exact: true })).toBeVisible()
          await expect(contacts.getByText('Technical', { exact: true })).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-LABELS-004: the value in euros', async () => {
          await expect(drawer.locator('[data-field="value"]')).toHaveText('€48,500.00')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { user, row } =
          await test.step('APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION-2: a reader opens a company and reads its deals by stage, owner and amount', async () => {
            await startServerWithSchema(relatedLabelsApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'hannah.okonkwo@orrin.example',
              name: 'Hannah Okonkwo',
            })
            await executeQuery(RELATED_LABEL_ROWS(user.id))
            const row = await openHarborDeals(page)

            return { user, row }
          })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-008: the stage is named', async () => {
          await expect(row.getByRole('cell').nth(1)).toHaveText('Proposal')
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-009: the owner is named', async () => {
          await expect(row.getByRole('cell').nth(2)).toHaveText('Hannah Okonkwo')
          await expect(row).not.toContainText(user.id)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-010: the amount is in euros', async () => {
          await expect(row.getByRole('cell').nth(3)).toHaveText('€84,000.00')
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-RECORD-DRAWER-TITLE-REGRESSION: a reader opens two employees and each drawer is named after its person', async () => {
          await startServerWithSchema(titledDrawerApp, { freshDatabase: true })
          await executeQuery(EMPLOYEE_ROWS)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-TITLE-001: the title is the record name', async () => {
          await page.goto('/directory?record=1')
          await expect(page.getByRole('dialog', { name: 'Tomás Ferreira' })).toBeVisible()
          await page.goto('/directory?record=2')
          await expect(page.getByRole('dialog', { name: 'Priya Raman' })).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-TITLE-002: text and token read as one sentence', async () => {
          await page.goto('/roles?record=1')
          await expect(page.getByRole('region', { name: 'Role of Tomás Ferreira' })).toBeVisible()
        })

        await test.step('APP-PAGES-RECORD-DRAWER-TITLE-003: a plain title stays plain', async () => {
          await page.goto('/plain?record=1')
          await expect(page.getByRole('dialog', { name: 'Employee record' })).toBeVisible()
        })
      }

      // This step runs in the Postgres arm only.
      if (dialect === 'postgres') {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step("APP-PAGES-RECORD-DRAWER-RELATED-REGRESSION-3: a member reads a company's deals without a column she may not read", async () => {
          await startServerWithSchema(relatedPermissionsApp, { freshDatabase: true })
          await executeQuery("INSERT INTO companies (name) VALUES ('Acme')")
          await executeQuery(
            "INSERT INTO deals (title, stage, margin_pct, company) VALUES ('Alpha', 'Won', 37, 1)"
          )
          await createAuthenticatedMember({ email: 'omar@accounts.example' })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-RELATED-011: a related section with no columns names only the fields its reader may read', async () => {
          await page.goto('/companies?record=1')
          const deals = page.getByRole('region', { name: 'Deals' })
          await expect(deals).toContainText('Alpha')
          await expect(deals).not.toContainText('margin_pct')
          expect(await (await page.request.get('/companies?record=1')).text()).not.toContain(
            'margin_pct'
          )
        })
      }

      // Runs on both engines: the json round-trip and the system detail fetch are
      // dialect-sensitive.
      {
        let id = ''
        const patchHits: string[] = []
        page.on('request', (req) => {
          if (req.method() === 'PATCH') patchHits.push(req.url())
        })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-REGRESSION: a system-bound record-drawer presents as a named region with a structured step list and a confirm-gated footer action firing once against the system-fetched record', async () => {
          await startServerWithSchema(systemApp, { freshDatabase: true, databaseEngine: dialect })
          id = await seedRecord(page, 'runs', {
            name: 'nightly',
            status: 'failed',
            steps: SEED_STEPS,
          })
        })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-001: the surface presents as a named region fed by the system detail endpoint', async () => {
          const detailLoad = page.waitForRequest(
            (req) => req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'GET'
          )
          await page.goto(`/board?record=${id}`)
          await detailLoad
          await expect(page.getByRole('region', { name: "Détail de l'exécution" })).toBeVisible()
          await expect(
            page.getByRole('dialog', { name: "Détail de l'enregistrement" })
          ).toHaveCount(0)
        })

        const surface = page.getByRole('region', { name: "Détail de l'exécution" })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-002: the steps field renders as a readable list, not a text input', async () => {
          await expect(surface.getByRole('listitem')).not.toHaveCount(0)
          await expect(surface).toContainText('fetch')
          await expect(surface).toContainText('save')
          await expect(surface).not.toContainText('[object Object]')
          await expect(surface.getByRole('textbox', { name: 'steps' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-003: the footer action renders and is read-only-safe (no Enregistrer)', async () => {
          await expect(surface.getByRole('button', { name: 'Réessayer' })).toBeVisible()
          await expect(surface.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-RECORD-DRAWER-SYSTEM-003: confirming the footer action fires once against the system-fetched record', async () => {
          await surface.getByRole('button', { name: 'Réessayer' }).click()
          const confirm = page.getByRole('alertdialog', {
            name: 'Confirmer la nouvelle tentative',
          })
          await expect(confirm).toBeVisible()
          const patch = page.waitForRequest(
            (req) =>
              req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'PATCH'
          )
          await confirm.getByRole('button', { name: 'Réessayer' }).click()
          const req = await patch
          expect(req.url()).not.toContain('$record')
          await expect(() => expect(patchHits).toHaveLength(1)).toPass()
        })
      }
    }
  )
})

// ============================================================================
// SYSTEM BINDINGS — the trio composes with `dataSource.system`, not just `.table`.
//
// The three capabilities above are proven on DB-table-bound drawers. They ALSO compose when the
// drawer binds to a system DETAIL endpoint (`dataSource.system` — a `SystemDetailSourceSchema`):
// the island fetches the single record from the named detail endpoint (the bound id injected into
// the `:param` slot) and threads it through the SAME shared body, so a system-bound drawer gets a
// configurable role/name (CAP-2), structured `renderAs` fields (CAP-3), and a `$record.*`-resolving
// footer-action slot (CAP-1) exactly as a table-bound one does. The admin automation-run detail
// pane (a `region` over `/api/admin/automations/runs/:runId`) is such a drawer.
//
// The detail endpoint here is the in-app single-record records GET
// (`/api/tables/runs/records/:id`) bound via `dataSource.system` (NOT
// `dataSource.table`) — a real, no-auth, single-record system endpoint that
// returns the record (id + flat field aliases) at the top level. Because the
// binding is `system` (and `table` is absent), the island takes the system
// detail-fetch path, never the DB-table records fetch.
// ============================================================================
const systemApp = {
  name: 'record-drawer-system-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          role: 'region',
          props: { title: "Détail de l'exécution" },
          // System DETAIL-endpoint binding — the `?record=` deep-link id is
          // injected into the `:id` slot of the single-record records GET. The
          // island fetches it via the system detail path, never the table path.
          dataSource: {
            system: { endpoint: '/api/tables/runs/records/:id', param: 'id' },
          },
          // READ-ONLY: a system source has no records table to PATCH.
          canEdit: false,
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
            { name: 'steps', type: 'json', renderAs: 'list' },
          ],
          actions: [
            {
              label: 'Réessayer',
              confirm: 'Confirmer la nouvelle tentative',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/runs/records/$record.id',
                body: { status: 'retried' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-009: record-drawer capabilities compose with a system binding', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-SYSTEM-001: role: region + props.title renders a named region for a system-bound drawer (over dataSource.system)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a system-bound `drawer` configured as a named region
      await startServerWithSchema(systemApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        status: 'failed',
        steps: SEED_STEPS,
      })

      // WHEN: the drawer self-opens via ?record= and fetches the record from the
      // SYSTEM detail endpoint (the bound id injected into the :id slot).
      const detailLoad = page.waitForRequest(
        (req) => req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'GET'
      )
      await page.goto(`/board?record=${id}`)
      await detailLoad

      // THEN: the surface announces as `region "Détail de l'exécution"` — the
      // configurable role + name compose with a system binding.
      await expect(page.getByRole('region', { name: "Détail de l'exécution" })).toBeVisible()
      await expect(page.getByRole('dialog', { name: "Détail de l'enregistrement" })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-SYSTEM-002: renderAs: list renders a system field array-of-objects as a readable list (over dataSource.system)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a system-bound drawer whose `steps` field is `renderAs: list`
      await startServerWithSchema(systemApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        status: 'failed',
        steps: SEED_STEPS,
      })

      // WHEN: the drawer self-opens and fetches the system record
      await page.goto(`/board?record=${id}`)
      const surface = page.getByRole('region', { name: "Détail de l'exécution" })
      await expect(surface).toBeVisible()

      // THEN: the system-fetched `steps` renders as a readable list (one labelled
      // item per element) — NOT `[object Object]`, NOT a text input. The structured
      // renderer reads the SYSTEM-fetched nested field.
      await expect(surface.getByRole('listitem')).not.toHaveCount(0)
      await expect(surface).toContainText('fetch')
      await expect(surface).toContainText('save')
      await expect(surface).toContainText('boom')
      await expect(surface).not.toContainText('[object Object]')
      await expect(surface.getByRole('textbox', { name: 'steps' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-SYSTEM-003: a confirm-gated footer action fires once against the system-fetched record ($record.id resolved) (over dataSource.system)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the system-bound drawer open for a seeded record
      await startServerWithSchema(systemApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        status: 'failed',
        steps: SEED_STEPS,
      })

      // Record every PATCH so we can prove the action fires EXACTLY once.
      const patchHits: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'PATCH') patchHits.push(req.url())
      })

      await page.goto(`/board?record=${id}`)
      const surface = page.getByRole('region', { name: "Détail de l'exécution" })
      await expect(surface).toBeVisible()
      // The surface opens before its record lands, so wait for the record: an
      // action armed earlier would fire against the empty one.
      await expect(surface).toContainText('nightly')

      // WHEN: the operator arms the footer action (the `confirm` prompt gates it)
      // and confirms.
      await surface.getByRole('button', { name: 'Réessayer' }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Confirmer la nouvelle tentative' })
      await expect(confirm).toBeVisible()
      const patch = page.waitForRequest(
        (req) => req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'PATCH'
      )
      await confirm.getByRole('button', { name: 'Réessayer' }).click()

      // THEN: the fetch fires against the SYSTEM-fetched record — `$record.id`
      // resolved to the real id (not the literal token) — and EXACTLY once.
      const req = await patch
      expect(req.url()).toContain(`/api/tables/runs/records/${id}`)
      expect(req.url()).not.toContain('$record')
      await expect(() => expect(patchHits).toHaveLength(1)).toPass()
    }
  )
})

// ============================================================================
// SCHEMA-DERIVED FIELDS — a drawer bound to a table but declaring no
// `recordFields` (APP-PAGES-RECORD-DRAWER-006).
//
// `recordFields` is OPTIONAL in AppSchema (`drawerFields.recordFields`), and a drawer that omits it
// derives its form from the bound table: one component serving EVERY table, because the control
// list is built from the field schema at render time.
//
// Without that derivation, omitting `recordFields` would open a drawer with NO fields at all: an
// empty shell with a save button.
//
// Every other spec in this file declares `recordFields` explicitly, so none of
// them can catch this.
// ============================================================================
const derivedFieldsApp = {
  name: 'record-drawer-derived-app',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
        { name: 'owner', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Tâches' },
      components: [
        {
          type: 'sheet',
          id: 'task-detail',
          dataSource: { table: 'tasks' },
          // No `recordFields`: the fields must come from the bound table.
        },
      ],
    },
  ],
} as const

const DERIVED_SEED = {
  title: 'Write the migration',
  status: 'in-progress',
  owner: 'alice',
}

test.describe('US-PAGES-OVERLAYS-009: record-drawer derives its fields from the bound table', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-006: a drawer with a dataSource but no recordFields renders one control per table field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record-bound `drawer` over a three-field table, declaring no recordFields
      await startServerWithSchema(derivedFieldsApp)
      const id = await seedRecord(page, 'tasks', DERIVED_SEED)

      // WHEN: the drawer self-opens and fetches the record
      const recordLoad = page.waitForRequest(
        (req) => req.url().includes('/api/tables/tasks/records/') && req.method() === 'GET'
      )
      await page.goto(`/board?record=${id}`)
      await recordLoad

      // Control: the drawer itself opened and loaded. It is what separates "the drawer is broken"
      // from "the drawer renders no fields" — without it, every assertion below could fail for the
      // wrong reason.
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the drawer derives one labelled control per field of the bound
      // table, each carrying that record's value — the "serves EVERY table"
      // contract.
      await expect(drawer.getByRole('textbox', { name: 'title' })).toHaveValue(
        'Write the migration'
      )
      await expect(drawer.getByRole('textbox', { name: 'status' })).toHaveValue('in-progress')
      await expect(drawer.getByRole('textbox', { name: 'owner' })).toHaveValue('alice')

      // AND: it derives exactly the table's fields — not a partial set, and not
      // an unbounded dump of internal columns.
      await expect(drawer.getByRole('textbox')).toHaveCount(3)
    }
  )
})

// ============================================================================
// CAP-4 — `recordFields[].label` (APP-PAGES-RECORD-DRAWER-007 / SYSTEM-004).
//
// The field-level `label` (US-TABLES-FIELD-TYPES-COMMON-LABEL) names a drawer
// entry when the drawer is bound to a TABLE. That resolution has nowhere to go
// on a `dataSource.system` drawer: a system DETAIL endpoint has no table behind
// it, so there is no field schema to read a `label` from and the entry prints the raw response key.
// The per-entry override is the only way to name such an entry — the same reason
// `FieldColumnSchema.label` ("Override header text (default: field name)") exists on the table
// column.
//
// Resolution order asserted here: `recordFields[].label` -> the bound field's
// `label` -> the raw `name` verbatim.
//
// ============================================================================
const labelledFieldsApp = {
  name: 'record-drawer-labelled-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        // The FIELD declares one label; the drawer entry below declares another.
        // Only one of the two may reach the panel, which is what 007 pins down.
        { name: 'unit_price', type: 'decimal', label: 'Prix unitaire' },
        { name: 'client_ref', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      // Backs the system DETAIL endpoint bound below. The drawer reaches it via
      // `dataSource.system`, NOT `dataSource.table`, so the island takes the
      // system-detail path and never resolves this table's field schema — which
      // is exactly the condition SYSTEM-004 exercises.
      name: 'runs',
      fields: [
        { name: 'status', type: 'single-line-text' },
        { name: 'attempt_count', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/factures',
      meta: { lang: 'fr-FR', title: 'Factures' },
      components: [
        {
          type: 'sheet',
          id: 'invoice-detail',
          dataSource: { table: 'invoices' },
          recordFields: [
            { name: 'unit_price', type: 'decimal', label: 'Montant HT' },
            // No entry label: this one must fall through to the raw `name`,
            // proving the override is per-entry and not a blanket switch.
            { name: 'client_ref', type: 'single-line-text' },
          ],
        },
      ],
    },
    {
      id: 'runs',
      name: 'runs',
      path: '/executions',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          role: 'region',
          props: { title: "Détail de l'exécution" },
          // System DETAIL binding — no table, so nothing to resolve a field
          // `label` from. The per-entry label is the ONLY naming available.
          dataSource: { system: { endpoint: '/api/tables/runs/records/:id', param: 'id' } },
          canEdit: false,
          recordFields: [
            { name: 'status', type: 'single-line-text', label: 'État' },
            { name: 'attempt_count', type: 'integer' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-009: record-drawer per-entry label override', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-007: recordFields[].label names a panel entry, overriding the bound field label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a table-bound drawer whose entry declares "Montant HT" over a
      // field that declares "Prix unitaire"
      await startServerWithSchema(labelledFieldsApp)
      const id = await seedRecord(page, 'invoices', {
        unit_price: 42.5,
        client_ref: 'ACME-001',
      })

      // WHEN: the drawer self-opens for that record
      await page.goto(`/factures?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the ENTRY's label wins — it is what the reader sees and what the
      // control answers to.
      await expect(drawer.getByText('Montant HT')).toBeVisible()
      await expect(drawer.getByLabel('Montant HT')).toBeVisible()

      // AND: the field's own label is NOT also rendered. Without this the test
      // would pass with both strings on screen, which is not an override.
      await expect(drawer.getByText('Prix unitaire')).toHaveCount(0)
      await expect(drawer.getByText('unit_price')).toHaveCount(0)

      // AND: the entry that declares no label still falls through to the raw
      // `name` — the override is per-entry, not a mode the drawer switches into.
      await expect(drawer.getByText('client_ref')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-SYSTEM-004: recordFields[].label names an entry on a system-bound drawer with no table to resolve from',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a drawer bound to a system DETAIL endpoint — no table, therefore
      // no field schema, therefore no field-level `label` to fall back on
      await startServerWithSchema(labelledFieldsApp)
      const id = await seedRecord(page, 'runs', { status: 'failed', attempt_count: 3 })

      // WHEN: the drawer self-opens and fetches from the system endpoint
      const detailLoad = page.waitForRequest(
        (req) => req.url().includes(`/api/tables/runs/records/${id}`) && req.method() === 'GET'
      )
      await page.goto(`/executions?record=${id}`)
      await detailLoad
      const surface = page.getByRole('region', { name: "Détail de l'exécution" })
      await expect(surface).toBeVisible()

      // THEN: the per-entry label names the entry — the only naming this surface
      // can have — and the raw response key is gone.
      await expect(surface.getByText('État')).toBeVisible()
      await expect(surface.getByText('status', { exact: true })).toHaveCount(0)

      // AND: the system-fetched value is still displayed under it, so the label
      // was applied to a live entry rather than to an empty shell.
      await expect(surface).toContainText('failed')

      // AND: the unlabelled entry keeps the raw key — the same per-entry
      // fallthrough as the table-bound case, with no table involved.
      await expect(surface.getByText('attempt_count')).toBeVisible()
    }
  )
})

// ============================================================================
// CAP-5 — `children`, the composed-content slot (US-PAGES-OVERLAYS-009).
//
// `children` is accepted on a `drawer`: `drawer` sits in `CONTAINER_TYPES`
// (`component-type-union.ts`), so `buildComponentUnion` injects the field and `{ type: 'drawer',
// dataSource, children }` decodes cleanly. A record-bound drawer renders them, as the plain
// (dataSource-less) drawer does: children accepted and SILENTLY DROPPED is the failure these specs
// hold off.
//
// So this is a RENDERER contract, not a schema one.
//
// WHERE THEY GO: after the record fields, before the footer actions. The fields
// are the record's FACTS; children are composed content ABOUT those facts, so
// they read after them; and `actions` is a documented FOOTER slot anchored at
// the bottom, so putting children below it would place content under the commit
// affordance. One position, not a `childrenPosition` key — a key with no call
// site is the inert-config class this schema refuses.
//
// WHAT THE SLOT CAN SEE: the drawer's record is fetched CLIENT-SIDE by the
// island (`record-drawer-island.tsx` → `fetch('/api/tables/:t/records/:id')`),
// and at SSR the record id is not even known — it arrives from a future
// `sovrium:open-drawer` dispatch or a `?record=` deep link. A child SSR'd with
// `$record.title` in it therefore ships the LITERAL TOKEN, and a slot that
// stopped there would be decorative. `-CHILDREN-002` is what makes it not:
// after the record loads, the island resolves `$record.<field>` in the slot the same way
// `page-record-system-island.tsx` distributes a client-fetched record across a page's descendant
// text nodes, and the same way the footer actions resolve `$record.*` at click time. One grammar
// (`substitute-record-vars.ts`), three resolution points.
//
// WHAT THE SLOT DOES NOT DO ON ITS OWN: iterate. Rendering a child once per element of an array
// hanging off the record (`$record.steps`) takes a key of its own (DEC-148), because widening
// `dataSource` to mean "an array on my parent's record" would mis-teach every consumer of a key
// that means "go and read" everywhere else. That capability is CAP-6 at the foot of this file; this
// block describes the slot, not the iteration.
// ============================================================================
const childrenApp = {
  name: 'record-drawer-children-app',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Tâches' },
      components: [
        {
          type: 'sheet',
          id: 'task-detail',
          dataSource: { table: 'tasks' },
          // READ-ONLY, so the record's values render as TEXT rather than as
          // input values. Composed content beside a record is a reading surface
          // (the run detail that drives this is `canEdit: false` for the same
          // reason), and it is also what lets the document-order assertions
          // below read a position out of `textContent`.
          canEdit: false,
          recordFields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
          ],
          children: [
            { type: 'text', element: 'p', content: 'Historique de la tâche' },
            {
              type: 'timeline',
              children: [
                { type: 'text', content: 'Créée' },
                { type: 'text', content: 'Assignée' },
              ],
            },
            { type: 'text', element: 'p', content: 'Suivi de : $record.title' },
          ],
          actions: [
            {
              label: 'Archiver',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/tasks/records/$record.id',
                body: { status: 'archived' },
              },
            },
          ],
        },
      ],
    },
    {
      // The SAME drawer with the slot omitted — the control for CAP-5's default.
      id: 'plain',
      name: 'plain',
      path: '/plain',
      meta: { lang: 'fr-FR', title: 'Tâches (sans enfants)' },
      components: [
        {
          type: 'sheet',
          id: 'task-detail-plain',
          dataSource: { table: 'tasks' },
          canEdit: false,
          recordFields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
          ],
          actions: [
            {
              label: 'Archiver',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/tasks/records/$record.id',
                body: { status: 'archived' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Document-order positions of three strings inside the opened drawer.
 *
 * `textContent` concatenates in document order, so an index comparison IS a
 * position comparison — and it needs no `data-*` attribute invented for the
 * test, which would be a hook the production surface carries only because a
 * spec asked for it.
 */
const drawerTextPositions = (page: Page, needles: readonly string[]): Promise<readonly number[]> =>
  page.evaluate((probes: string[]) => {
    const surface = document.querySelector('[role="dialog"], [role="region"]')
    const text = surface?.textContent ?? ''
    return probes.map((probe) => text.indexOf(probe))
  }, needles as string[])

test.describe('US-PAGES-OVERLAYS-009: record-drawer children slot', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-CHILDREN-001: authored children render inside the opened drawer, after the record fields and before the footer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record-bound drawer carrying three authored children — a
      // heading, a structural `timeline` with its own children, and a line of
      // text — beside its two record fields and one footer action
      await startServerWithSchema(childrenApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })

      // WHEN: the drawer self-opens for that record
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      // Barrier: the surface renders before the record arrives, so every
      // assertion below would otherwise race the GET.
      await expect(drawer).toContainText('Write spec')

      // THEN: the authored content is on the surface — including a CONTAINER
      // child's own children, which is what proves the slot renders real
      // components rather than flattening to one string
      await expect(drawer).toContainText('Historique de la tâche')
      await expect(drawer).toContainText('Créée')
      await expect(drawer).toContainText('Assignée')

      // AND: it sits between the record and the commit affordance. The fields
      // are the facts; the children are composed content about them; the footer
      // is where the reader acts.
      const [field, marker, footer] = await drawerTextPositions(page, [
        'Write spec',
        'Historique de la tâche',
        'Archiver',
      ])
      expect(field).toBeGreaterThanOrEqual(0)
      expect(marker).toBeGreaterThan(field ?? -1)
      expect(footer).toBeGreaterThan(marker ?? -1)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHILDREN-002: a $record token inside a child resolves against the loaded record rather than shipping as literal text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one of the children carries `$record.title`. It is SSR'd before
      // the record id is even known, so the token reaches the browser literally;
      // the island is what has to resolve it once the GET lands.
      await startServerWithSchema(childrenApp)
      const id = await seedRecord(page, 'tasks', { title: 'Write spec', status: 'open' })

      // WHEN: the drawer opens and its record loads
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Write spec')

      // THEN: the child reads the record. This is the assertion that decides
      // whether the slot is a binding or a decoration — without it, children
      // could render perfectly and still say nothing about the record they sit
      // inside.
      await expect(drawer).toContainText('Suivi de : Write spec')

      // AND: the raw token is gone. On its own this would pass on a drawer that
      // dropped the children entirely, so it is the SECOND half of the pair, never the test.
      await expect(drawer).not.toContainText('$record.title')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-CHILDREN-003: a drawer that declares no children renders its record and its footer alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same drawer with the slot omitted.
      //
      // The control for CAP-5's default. It fails the day an implementation renders a slot
      // container, a separator or a spacer unconditionally, which is the ordinary way an additive
      // key stops being additive.
      await startServerWithSchema(childrenApp)
      const id = await seedRecord(page, 'tasks', { title: 'Ship it', status: 'open' })

      // WHEN: the childless drawer opens for the record
      await page.goto(`/plain?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: the record and the footer are there, unchanged — the positive
      // control, without which the absence below would hold on an empty drawer
      await expect(drawer).toContainText('Ship it')
      await expect(drawer.getByRole('button', { name: 'Archiver' })).toBeVisible()

      // AND: nothing from the sibling page's slot has leaked in
      await expect(drawer).not.toContainText('Historique de la tâche')
      await expect(drawer).not.toContainText('Suivi de :')
    }
  )
})

// ============================================================================
// CAP-6 — `repeat`, a child rendered once per element of the record's array
// (US-PAGES-OVERLAYS-009, DEC-148).
//
// CAP-5 gives the drawer a slot and the slot a record. This key renders a child once per element of
// an ARRAY hanging off that record, as the admin console's run-detail step rail needs.
//
// THE KEY: `repeat: { record: '<field>' }`, declared on `container` and on
// nothing else. Not a third `dataSource` arm, because `dataSource` means "go
// and read" to every consumer in the tree — `isSystemRowTemplate`, the table
// lookup in `resolveComponent`, and `classifyPageCacheability`, which marks a
// page dynamic on the mere PRESENCE of the key — while this means "look at what
// you already have". Not injected onto every container type either: 30 of them
// could not read it, and inert config with no symptom is what the rule tables
// next door exist to refuse.
//
// THE SCOPE INSIDE A COPY: `$record.<key>` resolves against THE ELEMENT, not
// against the drawer's record. One grammar re-scoped, exactly as `expandDataSourceChildren` does
// per row. That is what `-REPEAT-002` discriminates, and it needs care: the fixture below gives the
// record AND each element a `name`, so a drawer-scoped resolution prints one value twice where a
// per-element one prints two different values. A key only the elements carry could not tell those
// apart.
//
// THE COERCION, AND WHY IT BOUNDS v1: `substituteRecordVars` has ONE contract —
// `undefined`/`null` to the empty string, everything else `String(value)` — shared by every place a
// record token is resolved. So an OBJECT-valued key cannot be printed, and v1 does not try: the
// expander projects each element to its SCALARS before substituting, and an object- or array-valued
// key is left as its own token, VERBATIM. Three candidate behaviours, and the choice is the
// diagnosable one: `[object Object]` looks like data; an empty string is indistinguishable from a
// null column, which is a real and DIFFERENT fact; a literal `$record.payload` can only mean "this
// binding did not resolve", and it names the key. Per-step objects therefore stay out of the rail:
// a structured renderer inside a repeat is its own capability.
//
// WHAT IS REFUSED AT DECODE, AND WHY EACH IS NOT LEFT INERT: a `repeat` beside
// a `dataSource` (two row sources, one node, nothing to choose between them); a
// `repeat` outside the drawer slot (no record, so nothing to iterate); a
// `repeat` inside another (`$record.` would name a key on two elements at once);
// a `visibility.record` on or under one (the gate fires on the SERVER for a row
// template and would silently do nothing in a BROWSER-side repeat — an access
// shape that holds in one path and evaporates in the other); and a `{ system }`
// read in the slot whose binding carries `$record.` — which would draw a silent empty region.
//
// ============================================================================

/**
 * Two steps, each carrying a `name` the RECORD also carries with a different
 * value. That collision is deliberate: it is what makes `-REPEAT-002`
 * discriminating rather than merely present.
 */
const REPEAT_STEPS = [
  { name: 'fetch', status: 'ok', payload: { attempts: 1 } },
  { name: 'save', status: 'failed', payload: { attempts: 3 } },
]

const repeatApp = {
  name: 'record-drawer-repeat-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        // A key the RECORD carries and no element does — the other half of the
        // scope discrimination. Inside a repeat it must resolve to nothing.
        { name: 'scope', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          dataSource: { table: 'runs' },
          canEdit: false,
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'scope', type: 'single-line-text' },
          ],
          children: [
            {
              type: 'container',
              element: 'section',
              props: { 'aria-label': 'Étapes' },
              repeat: { record: 'steps' },
              children: [
                // One heading per copy: a semantic count anchor, so the
                // COUNT and SCOPE assertions need no `data-*` hook that the
                // production surface would carry only because a spec asked
                // for it.
                //
                // Its three `data-*` props are a different thing, and they are
                // here because they are the SUBJECT of `-REPEAT-007` rather
                // than a convenience for locating anything: each one is read as
                // an ATTRIBUTE, never as a locator, and each names a key of a
                // different class — one the element carries, one only the
                // RECORD carries, and one the element carries as an OBJECT.
                // `-001` / `-002` / `-003` never read them, so their meaning is
                // unchanged by their presence: an attribute contributes nothing
                // to `textContent`, which is what every other assertion in this
                // block reads.
                {
                  type: 'text',
                  element: 'h3',
                  props: {
                    // The element's OWN key, and deliberately NOT the one the
                    // heading prints: `-007` locates a copy by its text
                    // (`fetch`) and asserts this attribute (`ok`), so the two
                    // can only agree if the prop resolved against the SAME
                    // element the content did.
                    'data-step-status': '$record.status',
                    // A key the RECORD carries and no element does — the leak
                    // half, identical in kind to `Portée :` below.
                    'data-step-scope': '$record.scope',
                    // An OBJECT-valued key, which must survive as its own token
                    // rather than be coerced (`repeatElementScalars`).
                    'data-step-payload': '$record.payload',
                  },
                  content: '$record.name',
                },
                { type: 'text', element: 'p', content: 'Statut : $record.status' },
                { type: 'text', element: 'p', content: 'Portée : $record.scope' },
                { type: 'text', element: 'p', content: 'Charge : $record.payload' },
              ],
            },
          ],
          actions: [
            {
              label: 'Réessayer',
              action: {
                type: 'fetch',
                method: 'PATCH',
                url: '/api/tables/runs/records/$record.id',
                body: { scope: 'retried' },
              },
            },
          ],
        },
      ],
    },
    {
      // The SAME slot with `repeat` omitted — the control for CAP-6's default.
      id: 'plain',
      name: 'plain',
      path: '/plain',
      meta: { lang: 'fr-FR', title: 'Exécutions (sans repeat)' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail-plain',
          dataSource: { table: 'runs' },
          canEdit: false,
          recordFields: [{ name: 'name', type: 'single-line-text' }],
          children: [
            {
              type: 'container',
              element: 'section',
              props: { 'aria-label': 'Étapes' },
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A record-bound drawer whose slot holds exactly `children` — the one shape
 * every decode refusal below varies, so each refusal is asserted against a
 * config that differs from a BOOTING one by the offending key alone.
 */
const repeatRefusalApp = (children: readonly unknown[]): unknown => ({
  name: 'record-drawer-repeat-refusal-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        {
          type: 'sheet',
          id: 'run-detail',
          dataSource: { table: 'runs' },
          canEdit: false,
          recordFields: [{ name: 'name', type: 'single-line-text' }],
          children,
        },
      ],
    },
  ],
})

/** The repeat container the refusal cases vary. */
const stepRail = (extra: Record<string, unknown> = {}): unknown => ({
  type: 'container',
  element: 'section',
  props: { 'aria-label': 'Étapes' },
  repeat: { record: 'steps' },
  children: [{ type: 'text', element: 'h3', content: '$record.name' }],
  ...extra,
})

test.describe('US-PAGES-OVERLAYS-009: record-drawer child iteration', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-001: a repeat container renders its children once per element of the record array, and zero times for an empty one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a record-bound drawer whose slot holds ONE container declaring
      // `repeat: { record: 'steps' }`, over a record carrying two steps — and a
      // second record whose `steps` array is empty
      await startServerWithSchema(repeatApp)
      const twoSteps = await seedRecord(page, 'runs', {
        name: 'nightly',
        scope: 'production',
        steps: REPEAT_STEPS,
      })
      const noSteps = await seedRecord(page, 'runs', {
        name: 'no-op',
        scope: 'production',
        steps: [],
      })

      // WHEN: the drawer self-opens for the two-step record
      await page.goto(`/board?record=${twoSteps}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      // Barrier: the surface renders before the record arrives, and the copies
      // cannot exist until it has, so every assertion below would race the GET.
      await expect(drawer).toContainText('nightly')

      // THEN: the container itself rendered ONCE — it is the wrapper, and only
      // its children repeat. A container cloned per element would give the page
      // two regions with one accessible name between them.
      const rail = drawer.getByRole('region', { name: 'Étapes' })
      await expect(rail).toHaveCount(1)

      // AND: its children rendered once per element — two steps, two headings
      await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(2)

      // WHEN: the drawer opens for the record whose array is EMPTY
      await page.goto(`/board?record=${noSteps}`)
      await expect(drawer).toContainText('no-op')

      // THEN: zero copies — and, the half that matters, NOT one unsubstituted
      // template. With nothing to substitute against, `$record.name` would reach
      // the browser as literal text and read to the author as "the record has no
      // steps" while in fact naming a field it failed to resolve.
      await expect(drawer.getByRole('region', { name: 'Étapes' }).getByRole('heading')).toHaveCount(
        0
      )
      await expect(drawer).not.toContainText('$record.name')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-002: inside a copy a $record token resolves against THAT element, not against the drawer record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the record and each of its elements BOTH carry a `name`, with
      // different values. A drawer-scoped resolution prints "nightly" twice; a
      // per-element one prints "fetch" and "save". A key only the elements
      // carried could not tell those two builds apart.
      await startServerWithSchema(repeatApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        scope: 'production',
        steps: REPEAT_STEPS,
      })

      // WHEN: the drawer opens and its record loads
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('nightly')
      const rail = drawer.getByRole('region', { name: 'Étapes' })

      // THEN: each copy reads ITS OWN element
      await expect(rail.getByRole('heading', { name: 'fetch' })).toBeVisible()
      await expect(rail.getByRole('heading', { name: 'save' })).toBeVisible()
      await expect(rail).toContainText('Statut : ok')
      await expect(rail).toContainText('Statut : failed')

      // AND: the drawer record does NOT leak into the copies. `scope` is on the
      // record and on no element, so inside a repeat it resolves to nothing —
      // this is the assertion that fails a build resolving copies against the
      // drawer instead of the element.
      await expect(rail).not.toContainText('production')

      // AND: an OBJECT-valued key is left as its own token rather than coerced.
      // `String({})` is `[object Object]`, which looks like data; the literal
      // token can only mean the binding did not resolve, and it names the key.
      await expect(rail).not.toContainText('[object Object]')
      await expect(rail).toContainText('Charge : $record.payload')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-003: a drawer child with no repeat renders exactly once, against the drawer record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same slot with `repeat` omitted.
      //
      // The control for CAP-6's default. It fails the day an additive key stops being additive: an
      // expander that ran unconditionally would find no array on a container without `repeat` and
      // could drop the child altogether.
      await startServerWithSchema(repeatApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        scope: 'production',
        steps: REPEAT_STEPS,
      })

      // WHEN: the repeat-less drawer opens for a record that HAS an array
      await page.goto(`/plain?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('nightly')

      // THEN: the child rendered once — the record has two steps, and a child
      // that did not ask to iterate them does not
      const rail = drawer.getByRole('region', { name: 'Étapes' })
      await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(1)

      // AND: its token resolved against the DRAWER record, as CAP-5 says
      await expect(rail.getByRole('heading', { name: 'nightly' })).toBeVisible()
      await expect(rail).not.toContainText('$record.name')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-004: a container declaring both repeat and dataSource is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: one container naming two row sources — an array the record
      // already carries, and a read of its own. Nothing decides between them,
      // so one would be applied and the other dropped in silence.
      // WHEN: the config is booted
      // THEN: it is refused at decode, naming both keys.
      //
      // The REASON is asserted, not merely that it threw: a bare
      // `rejects.toThrow()` is satisfied by any boot failure at all — a mistyped
      // page id, a missing table — so it would go green against a build that
      // never implemented this rule.
      await expect(
        startServerWithSchema(
          repeatRefusalApp([
            stepRail({ dataSource: { system: { endpoint: '/api/x', rowsKey: 'steps' } } }),
          ]) as AppEncoded
        )
      ).rejects.toThrow(/mutually exclusive/i)

      // AND — THE POSITIVE CONTROL, narrowed to what the refusal claims: the
      // same config without the second source boots. Without it the assertion
      // above passes against a build that refuses every `repeat`, or one whose
      // boot fails for a reason of its own.
      await startServerWithSchema(repeatRefusalApp([stepRail()]) as AppEncoded)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-005: a visibility.record gate inside a repeat is refused at boot in v1',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a per-element gate inside a repeat. It is evaluated on the SERVER
      // for a row template and a repeat expands in the BROWSER, so the gate
      // would silently apply to nothing and every element would render — a
      // filter that holds in one path and evaporates in the other.
      // WHEN: the config is booted
      // THEN: it is refused, and the message says v1 rather than never.
      await expect(
        startServerWithSchema(
          repeatRefusalApp([
            stepRail({
              children: [
                {
                  type: 'container',
                  visibility: { record: { field: 'status', equals: 'failed' } },
                  children: [{ type: 'text', element: 'h3', content: '$record.name' }],
                },
              ],
            }),
          ]) as AppEncoded
        )
      ).rejects.toThrow(/visibility\.record/)

      // AND — the positive control: the same nesting without the gate boots, so
      // the refusal is about the gate and not about nesting inside a repeat.
      await startServerWithSchema(
        repeatRefusalApp([
          stepRail({
            children: [
              {
                type: 'container',
                children: [{ type: 'text', element: 'h3', content: '$record.name' }],
              },
            ],
          }),
        ]) as AppEncoded
      )
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-006: a system read carrying a $record reference inside the drawer slot is refused, instead of expanding to nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a `{ system }` read in the slot whose binding carries `$record.id`. The row template
      // expander runs at SSR and walks `children` unconditionally; `drawer` is an island type and
      // is skipped, but a plain `container` nested in its slot is NOT. So this binding would be
      // expanded on the server against the literal `$record.id`, resolve to nothing, and fail-close
      // to `children: []` — an empty slot, no error, no log. An author would read it as "this run
      // has no steps".
      // WHEN: the config is booted
      // THEN: it is refused, naming the reference, because a silent empty
      // region is exactly the failure a decode rule exists to make loud.
      await expect(
        startServerWithSchema(
          repeatRefusalApp([
            {
              type: 'container',
              dataSource: {
                system: {
                  endpoint: '/api/admin/automations/runs/$record.id',
                  rowsKey: 'steps',
                },
              },
              children: [{ type: 'text', element: 'h3', content: '$record.name' }],
            },
          ]) as AppEncoded
        )
      ).rejects.toThrow(/\$record\./)

      // AND — the positive control, and the reason the rule is anchored on the
      // REFERENCE and not on the binding: a STATIC endpoint in the same slot
      // expands correctly and shows the same rows for every record, which is a
      // real thing to want. Refusing it would be a false refusal.
      await startServerWithSchema(
        repeatRefusalApp([
          {
            type: 'container',
            dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'runs' } },
            children: [{ type: 'text', element: 'h3', content: '$record.name' }],
          },
        ]) as AppEncoded
      )
    }
  )

  /**
   * `-REPEAT-007` — the same token, resolved in CONTENT and not in PROPS.
   *
   * A `data-*` attribute on a copy resolves its `$record.` token against the same element the
   * copy's text does.
   *
   * A token left verbatim, `data-step-index="$record.index"` say, would be a selector that matches
   * nothing and, worse, an attribute that states a fact about a step which is not true of it.
   *
   * ─── WHY THE TWO PATHS MUST AGREE ─────────────
   *
   * The SSR record substituter resolves `$record.` into a component's props,
   * its content, its typed fields and its `dataSource` alike
   * (`substituteRecordInComponent` → `substituteRecordInProps`). That is how a server-expanded row
   * mints a per-row `data-*` attribute. One grammar that answered in four places on one path and in
   * one place on the other would produce a silent wrong answer rather than an absent capability.
   *
   * ─── WHY THE CRITERION IS `data-*` AND NOT EVERY PROP ───────────────────
   *
   * Two reasons, and they point the same way:
   *
   *  - This spec is about the repeat: a `$record.` in a prop of a NON-repeated drawer child is not
   *   asserted here either way.
   *  - A browser-side pass resolves ATTRIBUTES, not a typed component tree, so
   *    "every prop" would drag in the escaping questions the SSR path answers
   *    per destination — `style` with a `url(`, an `href` with a scheme. A
   *    `data-*` attribute can navigate nothing, fetch nothing and style
   *    nothing, so it is the half that needs no such answer. A wider pass that also resolves other
   *    props is a SUPERSET of this criterion and passes it
   *    unchanged; nothing below forbids one.
   */
  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-007: inside a copy a $record token in a data attribute resolves against THAT element, exactly as the same token in content does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the CAP-6 fixture, whose per-copy heading carries three `data-*`
      // props — one naming a key the element carries, one naming a key only the
      // RECORD carries, one naming an object-valued key — beside the content token.
      await startServerWithSchema(repeatApp)
      const id = await seedRecord(page, 'runs', {
        name: 'nightly',
        scope: 'production',
        steps: REPEAT_STEPS,
      })

      // WHEN: the drawer opens and its record loads
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('nightly')
      const rail = drawer.getByRole('region', { name: 'Étapes' })

      // THEN — the POSITIVE CONTROL first, and it is doing real work: the same
      // token in CONTENT resolved, once per element. Without it every assertion
      // below would also fail on a drawer that never expanded the repeat at
      // all, and the spec could not tell "props do not resolve" from "nothing
      // rendered".
      await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(2)
      const fetchStep = rail.getByRole('heading', { name: 'fetch' })
      const saveStep = rail.getByRole('heading', { name: 'save' })
      await expect(fetchStep).toBeVisible()
      await expect(saveStep).toBeVisible()

      // AND: the prop on that SAME element resolved against that SAME element.
      // Each copy is located by its text and asserted on its attribute, so the two can only agree
      // per element — a pass here cannot be had by resolving the attribute against the drawer,
      // which carries no `status` and would leave both empty.
      await expect(fetchStep).toHaveAttribute('data-step-status', 'ok')
      await expect(saveStep).toHaveAttribute('data-step-status', 'failed')

      // AND: the drawer record does not leak through a prop any more than it
      // does through content. `scope` is on the record and on no element, so
      // inside a repeat it is absent — the empty string, which is what a key
      // that resolved to nothing means everywhere else in this grammar.
      await expect(fetchStep).toHaveAttribute('data-step-scope', '')
      await expect(saveStep).toHaveAttribute('data-step-scope', '')

      // AND: an OBJECT-valued key is NOT coerced. A pass that walks no attribute would leave the
      // token there by doing nothing, so this half is never the test. It earns its place against
      // the WRONG fix: a pass that resolves attributes without going through `repeatElementScalars`
      // prints `[object Object]` here, which is the exact string CAP-6 chose against, and a
      // surviving token is the only one of the three candidate answers that names the key that did
      // not resolve.
      await expect(fetchStep).toHaveAttribute('data-step-payload', '$record.payload')
      await expect(fetchStep).not.toHaveAttribute('data-step-payload', '[object Object]')
    }
  )
})

// ============================================================================
// CAP-7 `container.repeat.as` (US-PAGES-OVERLAYS-009) — a NAME for the element,
// and with it a second level of iteration.
//
// WHY A NAME. CAP-6 re-scopes `$record.` to the element, which answers one
// array and no more: inside a copy the drawer's own record is unreachable, and
// a repeat nested in another would make `$record.` name a key on two elements at
// once. So a repeat may name its element — `repeat: { record: 'legs', as: 'leg' }`
// — and inside it `$leg.<key>` reads the element while `$record.<key>` keeps
// reading the drawer's record. Nothing is shadowed.
//
// WHAT `record` NAMES. A field of the nearest record in scope: the enclosing
// repeat's element when there is one, otherwise the bound record. That is what
// lets a leg's copy iterate THAT leg's `stops`.
//
// THE FIXTURE is a generic itinerary on purpose: a trip carries two legs, the
// first with two stops and the second with none, and the trip and each stop
// share no key with each other — so a copy resolving against the wrong scope
// prints nothing where the right one prints a city, which is discriminating
// rather than merely present. The trip's `traveller` is on the RECORD and on no
// leg: inside a named copy `$record.traveller` must still resolve, which is the half CAP-6 does not
// express.
//
// THE FIVE REFUSALS (-010 .. -012) are asserted by the reason they give, never
// by a bare throw, and each carries a positive control that differs from it by
// the offending name alone. The messages name `repeat.as` (refusals 1–3), the
// stray token (4) or the depth bound (5), because those are what the author has
// to change.
// ============================================================================

/**
 * Two legs: the first with two stops, the second with none. `from` / `to` /
 * `city` exist only on the elements and `traveller` only on the record, so
 * every assertion below can tell which scope a token resolved against.
 */
const TRIP_LEGS = [
  {
    from: 'Lyon',
    to: 'Turin',
    stops: [
      { city: 'Chambéry', minutes: 12 },
      { city: 'Modane', minutes: 25 },
    ],
  },
  { from: 'Turin', to: 'Milan', stops: [] },
]

/** A leg rail whose copies each carry a nested stop rail — CAP-7's full shape. */
const legRail = (legRepeat: Record<string, unknown>, stopRepeat: Record<string, unknown>) => ({
  type: 'container',
  element: 'section',
  props: { 'aria-label': 'Legs' },
  repeat: legRepeat,
  children: [
    {
      type: 'container',
      element: 'article',
      children: [
        {
          type: 'text',
          element: 'h2',
          props: { 'data-leg-to': '$leg.to' },
          content: '$leg.from → $leg.to',
        },
        { type: 'text', element: 'p', content: 'Traveller: $record.traveller' },
        {
          type: 'container',
          element: 'div',
          repeat: stopRepeat,
          children: [
            { type: 'text', element: 'h3', content: '$stop.city ($stop.minutes min)' },
            { type: 'text', element: 'p', content: 'Leg from $leg.from' },
          ],
        },
      ],
    },
  ],
})

/** The trip app: one record-bound drawer whose slot holds `children`. */
const tripApp = (children: readonly unknown[]): unknown => ({
  name: 'record-drawer-trip-app',
  tables: [
    {
      name: 'trips',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'traveller', type: 'single-line-text' },
        { name: 'legs', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'trips',
      name: 'trips',
      path: '/trips',
      meta: { lang: 'en-US', title: 'Trips' },
      components: [
        {
          type: 'sheet',
          id: 'trip-detail',
          dataSource: { table: 'trips' },
          canEdit: false,
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'traveller', type: 'single-line-text' },
          ],
          children,
        },
      ],
    },
  ],
})

/** The booting CAP-7 config: two named levels, every token inside its own scope. */
const namedTripApp = tripApp([
  legRail({ record: 'legs', as: 'leg' }, { record: 'stops', as: 'stop' }),
])

/** Boot a config and return the reason it was refused — `''` when it booted. */
async function bootRefusal(
  start: (app: AppEncoded) => Promise<unknown>,
  app: unknown
): Promise<string> {
  try {
    await start(app as AppEncoded)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

test.describe('US-PAGES-OVERLAYS-009: record-drawer named and nested repeat', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-008: with as, a named token reads the element while $record keeps reading the drawer record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a drawer whose slot holds ONE named repeat over the trip's legs,
      // each copy printing the leg through `$leg.` and the trip through
      // `$record.` — no nested repeat, so this is the name alone
      await startServerWithSchema(
        tripApp([
          {
            type: 'container',
            element: 'section',
            props: { 'aria-label': 'Legs' },
            repeat: { record: 'legs', as: 'leg' },
            children: [
              { type: 'text', element: 'h2', content: '$leg.from → $leg.to' },
              { type: 'text', element: 'p', content: 'Traveller: $record.traveller' },
            ],
          },
        ]) as AppEncoded
      )
      const id = await seedRecord(page, 'trips', {
        name: 'Alps crossing',
        traveller: 'Ada Martin',
        legs: TRIP_LEGS,
      })

      // WHEN: the drawer opens for the trip and its record loads
      await page.goto(`/trips?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Alps crossing')
      const legs = drawer.getByRole('region', { name: 'Legs' })

      // THEN: one copy per leg, each reading ITS OWN leg through the name
      await expect(legs.getByRole('heading', { level: 2 })).toHaveCount(2)
      await expect(legs.getByRole('heading', { name: 'Lyon → Turin' })).toBeVisible()
      await expect(legs.getByRole('heading', { name: 'Turin → Milan' })).toBeVisible()

      // AND: `$record.` still reads the DRAWER's record inside a named copy —
      // once per copy. This is the half CAP-6 does not express: there `$record.` means the element,
      // which carries no `traveller`.
      await expect(legs.getByText('Traveller: Ada Martin')).toHaveCount(2)

      // AND: no token reached the browser as text
      await expect(legs).not.toContainText('$leg.')
      await expect(legs).not.toContainText('$record.')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-009: a repeat nested in a named repeat iterates the enclosing element array, and the outer name stays reachable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the two-level itinerary — legs, and inside each leg its stops
      await startServerWithSchema(namedTripApp as AppEncoded)
      const id = await seedRecord(page, 'trips', {
        name: 'Alps crossing',
        traveller: 'Ada Martin',
        legs: TRIP_LEGS,
      })

      // WHEN: the drawer opens for the trip
      await page.goto(`/trips?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Alps crossing')
      const legs = drawer.getByRole('region', { name: 'Legs' })
      await expect(legs.getByRole('article')).toHaveCount(2)

      // THEN: the first leg draws ITS two stops — `stops` named a field of the
      // enclosing element, not of the trip, which has none
      const firstLeg = legs
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'Lyon → Turin' }) })
      await expect(firstLeg.getByRole('heading', { level: 3 })).toHaveCount(2)
      await expect(firstLeg.getByRole('heading', { name: 'Chambéry (12 min)' })).toBeVisible()
      await expect(firstLeg.getByRole('heading', { name: 'Modane (25 min)' })).toBeVisible()

      // AND: the OUTER name resolves inside the inner copy, against the leg
      // that copy belongs to
      await expect(firstLeg.getByText('Leg from Lyon')).toHaveCount(2)

      // AND: a data attribute on the outer copy resolves through the name too —
      // the same token contract CAP-6 set for `$record.` (`-REPEAT-007`)
      await expect(legs.getByRole('heading', { name: 'Lyon → Turin' })).toHaveAttribute(
        'data-leg-to',
        'Turin'
      )

      // AND: the second leg's EMPTY stop list draws zero copies — never one
      // unsubstituted template reading `$stop.city`
      const secondLeg = legs
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'Turin → Milan' }) })
      await expect(secondLeg.getByRole('heading', { level: 3 })).toHaveCount(0)
      await expect(drawer).not.toContainText('$stop.')
      await expect(drawer).not.toContainText('$leg.')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-010: an as that is a grammar namespace, or not a plain identifier, is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: two names the grammar cannot take — `record`, which the page
      // grammar already reads (a `$record.` token would then mean two things),
      // and `my-leg`, which no `$<as>.` token can spell
      // WHEN: each is booted
      // THEN: each is refused, naming the key and the value
      const reserved = await bootRefusal(
        startServerWithSchema,
        tripApp([legRail({ record: 'legs', as: 'record' }, { record: 'stops', as: 'stop' })])
      )
      expect(reserved).toMatch(/repeat\.as/)
      expect(reserved).toMatch(/[`'"]record[`'"]/)

      const notAnIdentifier = await bootRefusal(
        startServerWithSchema,
        tripApp([legRail({ record: 'legs', as: 'my-leg' }, { record: 'stops', as: 'stop' })])
      )
      expect(notAnIdentifier).toMatch(/repeat\.as/)
      expect(notAnIdentifier).toMatch(/[`'"]my-leg[`'"]/)

      // AND — the positive control, differing by the name alone: `leg` boots.
      // Without it both assertions above pass on a build refusing every `as`.
      expect(await bootRefusal(startServerWithSchema, namedTripApp)).toBe('')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-011: a repeat nested under an unnamed repeat, and a name an enclosing repeat already uses, are refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an outer repeat with NO name. Its inner repeat is still ambiguous
      // — `$record.` would name a key on the leg and on the stop at once — so CAP-6's nesting
      // refusal holds here, and says what would lift it.
      // WHEN: that config is booted
      const unnamedOuter = await bootRefusal(
        startServerWithSchema,
        tripApp([legRail({ record: 'legs' }, { record: 'stops', as: 'stop' })])
      )
      // THEN: it is refused, naming the key that would lift the refusal
      expect(unnamedOuter).toMatch(/repeat\.as/)

      // AND: an inner repeat re-using the outer name — `$leg.` inside it could
      // mean either element, so the inner one would silently shadow the outer
      const shadowing = await bootRefusal(
        startServerWithSchema,
        tripApp([legRail({ record: 'legs', as: 'leg' }, { record: 'stops', as: 'leg' })])
      )
      expect(shadowing).toMatch(/repeat\.as/)
      expect(shadowing).toMatch(/[`'"]leg[`'"]/)

      // AND — the positive control: two DIFFERENT names on two levels boot.
      expect(await bootRefusal(startServerWithSchema, namedTripApp)).toBe('')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-012: a named token outside its repeat, and repeats nested deeper than two, are refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a `$stop.` token on the LEG's heading — outside the repeat that
      // declares `stop`, where nothing could ever resolve it, so it would ship
      // as literal text on every leg
      // WHEN: that config is booted
      const strayToken = await bootRefusal(
        startServerWithSchema,
        tripApp([
          {
            type: 'container',
            element: 'section',
            props: { 'aria-label': 'Legs' },
            repeat: { record: 'legs', as: 'leg' },
            children: [
              { type: 'text', element: 'h2', content: '$leg.from, first stop $stop.city' },
              {
                type: 'container',
                repeat: { record: 'stops', as: 'stop' },
                children: [{ type: 'text', element: 'h3', content: '$stop.city' }],
              },
            ],
          },
        ])
      )
      // THEN: refused, naming the token the author wrote
      expect(strayToken).toContain('$stop.city')

      // GIVEN: a third level under two named ones
      const tooDeep = await bootRefusal(
        startServerWithSchema,
        tripApp([
          {
            type: 'container',
            repeat: { record: 'legs', as: 'leg' },
            children: [
              {
                type: 'container',
                repeat: { record: 'stops', as: 'stop' },
                children: [
                  {
                    type: 'container',
                    repeat: { record: 'platforms', as: 'platform' },
                    children: [{ type: 'text', content: '$platform.name' }],
                  },
                ],
              },
            ],
          },
        ])
      )
      // THEN: refused, naming the depth bound — the same two levels the system
      // row templates carry
      expect(tooDeep).toMatch(/deeper than two/i)

      // AND — the positive control: the same two levels, every token inside its
      // own repeat, boot
      expect(await bootRefusal(startServerWithSchema, namedTripApp)).toBe('')
    }
  )
})

// ============================================================================
// CAP-8 — `related`, the records that point at the one the drawer opened
// (US-PAGES-OVERLAYS-009, DEC-169).
//
// CAP-6 iterates what the record already carries. A company's contacts are not
// on the company: they live in `contacts` and point back through a relationship
// column. Listing them takes a SECOND read filtered by the opened record's id, which `dataSource`
// cannot express — `dataSource.filters` accepts `$param.*` and `$currentUser.*`, never `$record.*`,
// so a `table` nested in the CAP-5 slot cannot be told which record it belongs to.
//
// THE KEY: `related: [{ label, table, field, columns?, sort?, limit?,
// emptyMessage?, onRowClick? }]` on a drawer bound to a table. `field` is the
// relationship column ON `table` that points at the drawer's own table. Each
// entry draws a compact, read-only list — a `region` named by `label` holding a
// table — read when the drawer opens, under the related table's own
// permissions, with the grid's create gate.
//
// FIXTURES: two companies with contacts and deals, one company with deals only,
// one with nothing. Records are seeded through the records API inside each
// test, after `startServerWithSchema` — the server (and its database) is per
// test in this file, so a `beforeAll` seed would land in a database the test
// never reads.
// ============================================================================

const relatedTables = [
  {
    name: 'companies',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'city', type: 'single-line-text' },
    ],
  },
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'role', type: 'single-line-text' },
      {
        name: 'company',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-one',
        displayField: 'name',
      },
    ],
  },
  {
    name: 'deals',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'amount', type: 'integer' },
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

const companyDrawer = {
  type: 'sheet',
  id: 'company-detail',
  role: 'region',
  props: { title: 'Fiche entreprise' },
  dataSource: { table: 'companies' },
  recordFields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'city', type: 'single-line-text' },
  ],
  related: [
    {
      label: 'Contacts',
      table: 'contacts',
      field: 'company',
      columns: [
        { field: 'name', label: 'Nom' },
        { field: 'role', label: 'Fonction' },
      ],
      sort: [{ field: 'name', direction: 'asc' }],
      limit: 3,
      emptyMessage: 'Aucun contact pour cette entreprise.',
      onRowClick: { action: 'openSheet', component: 'contact-detail' },
    },
    {
      label: 'Affaires',
      table: 'deals',
      field: 'company',
      columns: [
        { field: 'title', label: 'Affaire' },
        { field: 'amount', label: 'Montant' },
      ],
      sort: [{ field: 'amount', direction: 'desc' }],
      emptyMessage: 'Aucune affaire en cours.',
      onRowClick: { type: 'navigate', path: '/deals?record=$record.id' },
    },
  ],
} as const

const contactDrawer = {
  type: 'sheet',
  id: 'contact-detail',
  role: 'region',
  props: { title: 'Fiche contact' },
  dataSource: { table: 'contacts' },
  recordFields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'role', type: 'single-line-text' },
  ],
} as const

const dealsPage = {
  id: 'deals',
  name: 'deals',
  path: '/deals',
  meta: { lang: 'fr-FR', title: 'Affaires' },
  components: [
    {
      type: 'sheet',
      id: 'deal-detail',
      role: 'region',
      props: { title: 'Fiche affaire' },
      dataSource: { table: 'deals' },
      recordFields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
      ],
    },
  ],
} as const

const relatedApp = {
  name: 'record-drawer-related-app',
  // No auth here: the tables say outright that a visitor reads and writes them.
  tables: relatedTables.map((table) => ({
    ...table,
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  })),
  pages: [
    {
      id: 'companies',
      name: 'companies',
      path: '/companies',
      meta: { lang: 'fr-FR', title: 'Entreprises' },
      components: [companyDrawer, contactDrawer],
    },
    dealsPage,
  ],
} as const

/**
 * The same CRM with auth on, for `-005` and the regression: companies,
 * contacts and deals readable by anyone and created by admins only, plus
 * internal notes that only an admin may read at all — listed by a THIRD
 * related entry, so an unreadable section sits beside readable ones.
 */
const adminOnly = { create: ['admin'], update: ['admin'], delete: ['admin'] } as const
const [companiesTable, contactsTable, dealsTable] = relatedTables
const relatedAuthApp = {
  name: 'record-drawer-related-auth-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { ...companiesTable, permissions: { read: 'all', ...adminOnly } },
    { ...contactsTable, permissions: { read: 'all', ...adminOnly } },
    { ...dealsTable, permissions: { read: 'all', ...adminOnly } },
    {
      name: 'notes',
      permissions: { read: ['admin'], ...adminOnly },
      fields: [
        { name: 'body', type: 'long-text' },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
  ],
  pages: [
    {
      id: 'companies',
      name: 'companies',
      path: '/companies',
      meta: { lang: 'fr-FR', title: 'Entreprises' },
      components: [
        {
          ...companyDrawer,
          related: [
            ...companyDrawer.related,
            {
              label: 'Notes internes',
              table: 'notes',
              field: 'company',
              columns: [{ field: 'body', label: 'Note' }],
            },
          ],
        },
        contactDrawer,
      ],
    },
    dealsPage,
  ],
} as const

interface RelatedSeed {
  readonly lumen: string
  readonly boreal: string
  readonly atelier: string
  readonly studio: string
  readonly alice: string
  readonly renewal: string
}

/**
 * Seed the CRM fixture through the records API. Lumen Conseil has FOUR
 * contacts, so the `limit: 3` on the Contacts entry has a row to drop, and the
 * fourth one sorts last by name so the dropped row is predictable.
 */
async function seedRelatedCrm(page: Page): Promise<RelatedSeed> {
  const lumen = await seedRecord(page, 'companies', { name: 'Lumen Conseil', city: 'Lyon' })
  const boreal = await seedRecord(page, 'companies', { name: 'Boréal Logistique', city: 'Lille' })
  const atelier = await seedRecord(page, 'companies', { name: 'Atelier Nord', city: 'Rouen' })
  const studio = await seedRecord(page, 'companies', { name: 'Studio Vide', city: 'Nantes' })

  const alice = await seedRecord(page, 'contacts', {
    name: 'Alice Martin',
    role: 'Directrice financière',
    company: Number(lumen),
  })
  await seedRecord(page, 'contacts', {
    name: 'Bruno Leroy',
    role: 'Acheteur',
    company: Number(lumen),
  })
  await seedRecord(page, 'contacts', {
    name: 'Chloé Dubois',
    role: 'Office manager',
    company: Number(lumen),
  })
  await seedRecord(page, 'contacts', {
    name: 'David Petit',
    role: 'Stagiaire',
    company: Number(lumen),
  })
  await seedRecord(page, 'contacts', {
    name: 'Émile Roux',
    role: 'Responsable entrepôt',
    company: Number(boreal),
  })

  const renewal = await seedRecord(page, 'deals', {
    title: 'Renouvellement licence',
    amount: 18_000,
    company: Number(lumen),
  })
  await seedRecord(page, 'deals', {
    title: 'Audit sécurité',
    amount: 42_000,
    company: Number(lumen),
  })
  await seedRecord(page, 'deals', {
    title: 'Maintenance annuelle',
    amount: 9500,
    company: Number(atelier),
  })

  return { lumen, boreal, atelier, studio, alice, renewal }
}

/** Open the company drawer on one record and wait for its record read. */
async function openCompany(page: Page, id: string): Promise<void> {
  const recordLoad = page.waitForRequest(
    (req) => req.url().includes(`/api/tables/companies/records/${id}`) && req.method() === 'GET'
  )
  await page.goto(`/companies?record=${id}`)
  await recordLoad
}

test.describe('US-PAGES-OVERLAYS-009: record-drawer related records', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-001: a related entry renders as a section named by its label, with its columns, in its sort order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a company drawer listing the contacts that point at the company
      await startServerWithSchema(relatedApp)
      const seed = await seedRelatedCrm(page)

      // WHEN: the drawer opens on Lumen Conseil
      await openCompany(page, seed.lumen)
      const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
      // Control: the drawer itself opened on the right record.
      await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Lumen Conseil')

      // THEN: a region named by the entry label holds the related list
      const contacts = drawer.getByRole('region', { name: 'Contacts' })
      await expect(contacts).toBeVisible()

      // AND: its headers are the declared column labels, in order
      await expect(contacts.getByRole('columnheader')).toHaveText(['Nom', 'Fonction'])

      // AND: its rows are the related contacts sorted by name ascending
      await expect(contacts.getByRole('row').filter({ has: page.getByRole('cell') })).toHaveText([
        /Alice Martin.*Directrice financière/,
        /Bruno Leroy.*Acheteur/,
        /Chloé Dubois.*Office manager/,
      ])
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-002: a related section lists only the rows pointing at the opened record, capped at its limit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two companies, each with its own contacts
      await startServerWithSchema(relatedApp)
      const seed = await seedRelatedCrm(page)
      const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
      const contacts = drawer.getByRole('region', { name: 'Contacts' })

      // WHEN: the drawer opens on Lumen Conseil
      await openCompany(page, seed.lumen)

      // THEN: Lumen contacts are listed and the Boréal contact is not
      await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toBeVisible()
      await expect(contacts.getByRole('row', { name: /Émile Roux/ })).toHaveCount(0)

      // AND: the fourth Lumen contact is dropped by `limit: 3`, and only it
      await expect(contacts.getByRole('row').filter({ has: page.getByRole('cell') })).toHaveCount(3)
      await expect(contacts.getByRole('row', { name: /David Petit/ })).toHaveCount(0)

      // WHEN: the same drawer opens on Boréal Logistique instead
      await openCompany(page, seed.boreal)

      // THEN: the section is read again for the new record, not kept from the first
      await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Boréal Logistique')
      await expect(contacts.getByRole('row', { name: /Émile Roux/ })).toBeVisible()
      await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-003: a related section with no matching record shows its emptyMessage',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a company that no contact points at
      await startServerWithSchema(relatedApp)
      const seed = await seedRelatedCrm(page)

      // WHEN: the drawer opens on Studio Vide
      await openCompany(page, seed.studio)
      const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
      await expect(drawer.getByRole('textbox', { name: 'name' })).toHaveValue('Studio Vide')

      // THEN: the Contacts section is still drawn, and says it is empty in its own words
      const contacts = drawer.getByRole('region', { name: 'Contacts' })
      await expect(contacts).toContainText('Aucun contact pour cette entreprise.')

      // AND: it lists no row, and no other company contact leaks in
      await expect(contacts.getByRole('cell')).toHaveCount(0)
      await expect(contacts).not.toContainText('Alice Martin')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-004: a related row click opens that record in its own drawer, or follows a path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Contacts rows open the contact drawer; Affaires rows navigate
      await startServerWithSchema(relatedApp)
      const seed = await seedRelatedCrm(page)
      await openCompany(page, seed.lumen)
      const company = page.getByRole('region', { name: 'Fiche entreprise' })

      // WHEN: the reader clicks the Alice Martin row in Contacts
      const contactLoad = page.waitForRequest(
        (req) =>
          req.url().includes(`/api/tables/contacts/records/${seed.alice}`) && req.method() === 'GET'
      )
      await company
        .getByRole('region', { name: 'Contacts' })
        .getByRole('row', { name: /Alice Martin/ })
        .click()
      await contactLoad

      // THEN: the contact drawer opens on that contact, in place of the company drawer
      const contact = page.getByRole('region', { name: 'Fiche contact' })
      await expect(contact.getByRole('textbox', { name: 'name' })).toHaveValue('Alice Martin')
      await expect(contact.getByRole('textbox', { name: 'role' })).toHaveValue(
        'Directrice financière'
      )
      await expect(company).toHaveCount(0)

      // WHEN: the reader reopens the company and clicks a deal row in Affaires
      await openCompany(page, seed.lumen)
      await page
        .getByRole('region', { name: 'Fiche entreprise' })
        .getByRole('region', { name: 'Affaires' })
        .getByRole('row', { name: /Renouvellement licence/ })
        .click()

      // THEN: the browser follows the path with the clicked row id substituted
      await expect(page).toHaveURL(new RegExp(`/deals\\?record=${seed.renewal}$`))
      await expect(
        page.getByRole('region', { name: 'Fiche affaire' }).getByRole('textbox', { name: 'title' })
      ).toHaveValue('Renouvellement licence')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-005: a related section follows the related table permissions for create and read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: contacts are readable by anyone but created by admins only, and
      // internal notes are readable by admins only
      await startServerWithSchema(relatedAuthApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'Admin123!' })
      const lumen = await seedRecord(page, 'companies', { name: 'Lumen Conseil', city: 'Lyon' })
      await seedRecord(page, 'contacts', {
        name: 'Alice Martin',
        role: 'Directrice financière',
        company: Number(lumen),
      })
      await seedRecord(page, 'notes', {
        body: 'Relance prévue après le comité de novembre.',
        company: Number(lumen),
      })

      // WHEN: the admin opens the company drawer
      await openCompany(page, lumen)
      const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
      const contacts = drawer.getByRole('region', { name: 'Contacts' })

      // THEN (positive control): the admin is offered the create affordance and
      // sees the admin-only notes, so the absences below are about permission
      await expect(contacts.getByRole('button', { name: 'Nouvel enregistrement' })).toHaveCount(1)
      await expect(drawer.getByRole('region', { name: 'Notes internes' })).toContainText(
        'Relance prévue après le comité de novembre.'
      )

      // WHEN: an anonymous visitor opens the same drawer
      await page.context().clearCookies()
      await openCompany(page, lumen)

      // THEN: the visitor reads the contacts but is not offered to create one
      await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toBeVisible()
      await expect(contacts.getByRole('button', { name: 'Nouvel enregistrement' })).toHaveCount(0)

      // AND: the unreadable notes table draws no section at all, and no error
      await expect(drawer.getByRole('region', { name: 'Notes internes' })).toHaveCount(0)
      await expect(drawer).not.toContainText('Relance prévue')
      await expect(drawer.getByRole('alert')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-006: two related entries render as two independent sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a drawer declaring Contacts and Affaires over two different tables
      await startServerWithSchema(relatedApp)
      const seed = await seedRelatedCrm(page)
      const drawer = page.getByRole('region', { name: 'Fiche entreprise' })
      const contacts = drawer.getByRole('region', { name: 'Contacts' })
      const deals = drawer.getByRole('region', { name: 'Affaires' })

      // WHEN: the drawer opens on Lumen Conseil, which has both
      await openCompany(page, seed.lumen)

      // THEN: each section lists its own table, in its own sort order
      await expect(deals.getByRole('row').filter({ has: page.getByRole('cell') })).toHaveText([
        /Audit sécurité/,
        /Renouvellement licence/,
      ])
      await expect(contacts.getByRole('row', { name: /Alice Martin/ })).toBeVisible()
      await expect(contacts).not.toContainText('Audit sécurité')
      await expect(deals).not.toContainText('Alice Martin')

      // WHEN: the drawer opens on Atelier Nord, which has a deal and no contact
      await openCompany(page, seed.atelier)

      // THEN: the empty Contacts section does not blank the Affaires one
      await expect(contacts).toContainText('Aucun contact pour cette entreprise.')
      await expect(deals.getByRole('row', { name: /Maintenance annuelle/ })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-007: a related field that is not a relationship to the drawer table is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN (positive control): the correct relationship column boots, so every
      // refusal below is about the column and not about the key
      await startServerWithSchema(relatedRefusalApp('company'))

      // WHEN: `field` names a plain text column of contacts
      // THEN: the boot is refused, naming the path, the column and the drawer table
      await expectRelatedFieldRefused(startServerWithSchema(relatedRefusalApp('role')), 'role')

      // WHEN: `field` names a relationship that points at another table
      await expectRelatedFieldRefused(
        startServerWithSchema(relatedRefusalApp('supplier')),
        'supplier'
      )

      // WHEN: `field` names no column of contacts at all
      await expectRelatedFieldRefused(
        startServerWithSchema(relatedRefusalApp('employer')),
        'employer'
      )
    }
  )
})

/**
 * A minimal app for `-007` whose Contacts entry points `field` at the given
 * column of `contacts`. Only `company` is a relationship to the drawer table
 * (`companies`); `supplier` is a relationship to ANOTHER table, `role` is plain
 * text, and `employer` does not exist.
 */
function relatedRefusalApp(field: string): AppEncoded {
  const app = {
    name: 'record-drawer-related-refusal-app',
    tables: [
      {
        name: 'companies',
        fields: [{ name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        name: 'suppliers',
        fields: [{ name: 'name', type: 'single-line-text' }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        name: 'contacts',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'role', type: 'single-line-text' },
          {
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
            displayField: 'name',
          },
          {
            name: 'supplier',
            type: 'relationship',
            relatedTable: 'suppliers',
            relationType: 'many-to-one',
            displayField: 'name',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: 'companies',
        name: 'companies',
        path: '/companies',
        meta: { lang: 'fr-FR', title: 'Entreprises' },
        components: [
          {
            type: 'sheet',
            id: 'company-detail',
            dataSource: { table: 'companies' },
            recordFields: [{ name: 'name', type: 'single-line-text' }],
            related: [{ label: 'Contacts', table: 'contacts', field }],
          },
        ],
      },
    ],
  } as const
  return app
}

/**
 * Assert that a boot is refused for a wrong `related[0].field`, and that the
 * message says where and why: the `related[0].field` path, the offending
 * column, and the drawer table the relationship had to point at. Named
 * `expect*` on purpose — the progress checker counts a call whose name starts
 * with `expect` as an assertion, and a caller whose only assertions live in a
 * helper named otherwise reports as having none.
 */
async function expectRelatedFieldRefused(boot: Promise<unknown>, column: string): Promise<void> {
  const message = await boot.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  expect(message, 'the config booted, but a wrong related field must be refused').not.toBe('')
  expect(message).toMatch(/related\[0\]\.field/)
  expect(message).toContain(column)
  expect(message).toContain('companies')
}

// ============================================================================
// CAP-9 — a read-only drawer reads in labels, not keys (US-PAGES-OVERLAYS-009).
//
// A `user` field in `recordFields` prints the account's name, never its stored id, and a
// relationship whose field declares `displayField` prints that label, never the related row id — as
// the grid cell for the same column does.
// ============================================================================
const labelledDealApp = {
  name: 'record-drawer-labels-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'regions',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ name: 'label', type: 'single-line-text' }],
    },
    {
      id: 3,
      name: 'deals',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'owner', type: 'user' },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          name: 'region',
          type: 'relationship',
          relatedTable: 'regions',
          relationType: 'many-to-one',
        },
        {
          name: 'contacts',
          type: 'multi-select',
          options: ['Champion', 'Technical', 'Budget holder'],
        },
        { name: 'value', type: 'currency', currency: 'EUR', precision: 2 },
      ],
    },
  ],
  pages: [
    {
      id: 'pipeline',
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Deals with their owner and company' },
      components: [
        {
          type: 'sheet',
          id: 'deal-detail',
          canEdit: false,
          dataSource: { table: 'deals' },
          recordFields: [
            { name: 'name', type: 'single-line-text', label: 'Deal' },
            { name: 'owner', type: 'user', label: 'Owner' },
            { name: 'company', type: 'relationship', label: 'Company' },
            { name: 'region', type: 'relationship', label: 'Region' },
            { name: 'contacts', type: 'multi-select', label: 'Contacts' },
            { name: 'value', type: 'currency', label: 'Value' },
          ],
        },
      ],
    },
    {
      id: 'deals-grid',
      name: 'deals-grid',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Every deal in a grid' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'contacts', label: 'Contacts' },
            { field: 'value', label: 'Value', format: 'currency' },
          ],
        },
      ],
    },
  ],
} as const

/** Seed one deal owned by `ownerId`, at Harbor Studio (company 1), region 2. */
const LABELLED_DEAL_ROWS = (ownerId: string): string[] => [
  "INSERT INTO companies (name) VALUES ('Harbor Studio'), ('Northwind Traders')",
  "INSERT INTO regions (label) VALUES ('West'), ('North')",
  `INSERT INTO deals (name, owner, company, region, contacts, value) VALUES ('Harbor renewal', '${ownerId}', 1, 2, ARRAY['Champion', 'Technical'], 48500)`,
]

test.describe('US-PAGES-OVERLAYS-009: record-drawer reads in labels, not keys', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-LABELS-001: a user field in a read-only drawer shows the account name, not the user id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a deal owned by Camille Roux, and a read-only drawer listing
      // `owner` — a `user` field — among its record fields
      await startServerWithSchema(labelledDealApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(LABELLED_DEAL_ROWS(user.id))

      // WHEN: the drawer opens on the deal by its deep link
      await page.goto('/pipeline?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Harbor renewal')

      // THEN: the Owner field names her
      await expect(drawer.locator('[data-field="owner"]')).toContainText('Camille Roux')

      // AND: the stored key is nowhere in the drawer
      await expect(drawer).not.toContainText(user.id)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-LABELS-002: a relationship with a display field shows its label in the drawer, and one without keeps the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same deal, at company 1 (Harbor Studio, `displayField: name`)
      // and region 2 (a relationship declaring no display column)
      await startServerWithSchema(labelledDealApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(LABELLED_DEAL_ROWS(user.id))

      // WHEN: the drawer opens on the deal
      await page.goto('/pipeline?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Harbor renewal')

      // THEN: the Company field names the company, exactly as a grid cell on
      // `company` does
      await expect(drawer.locator('[data-field="company"]')).toHaveText('Harbor Studio')

      // AND (control): the Region field keeps the key 2 — the engine never
      // invents a label the author did not declare
      await expect(drawer.locator('[data-field="region"]')).toHaveText('2')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-LABELS-003: a multi-select field in a read-only drawer shows each chosen option as its own chip, as the grid cell does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the deal, whose contacts are a Champion and a Technical buyer
      await startServerWithSchema(labelledDealApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(LABELLED_DEAL_ROWS(user.id))

      // THEN (control): the grid cell on the same field draws one chip per option
      await page.goto('/deals')
      const cell = page.getByTestId('deals-grid').locator('td[data-field="contacts"]')
      await expect(cell.getByText('Champion', { exact: true })).toBeVisible()
      await expect(cell.getByText('Technical', { exact: true })).toBeVisible()

      // WHEN: the drawer opens on the deal
      await page.goto('/pipeline?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Harbor renewal')

      // THEN: the Contacts field draws the same two chips — not "Champion,Technical"
      const contacts = drawer.locator('[data-field="contacts"]')
      await expect(contacts.getByText('Champion', { exact: true })).toBeVisible()
      await expect(contacts.getByText('Technical', { exact: true })).toBeVisible()
      await expect(contacts).not.toContainText('Champion,Technical')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-LABELS-004: a currency field in a read-only drawer reads as the same amount the grid cell prints',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the deal, worth 48,500 euros on an English page
      await startServerWithSchema(labelledDealApp)
      const { user } = await createAuthenticatedUser({
        email: 'camille.roux@kestrel.example',
        name: 'Camille Roux',
      })
      await executeQuery(LABELLED_DEAL_ROWS(user.id))

      // THEN (control): the grid cell prints the amount in the column's currency
      await page.goto('/deals')
      await expect(page.getByTestId('deals-grid').locator('td[data-field="value"]')).toHaveText(
        '€48,500.00'
      )

      // WHEN: the drawer opens on the deal
      await page.goto('/pipeline?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Harbor renewal')

      // THEN: the Value field prints the same amount, not the stored 48500
      await expect(drawer.locator('[data-field="value"]')).toHaveText('€48,500.00')
    }
  )
})

// ============================================================================
// CAP-10 — a related section reads like the grid (US-PAGES-OVERLAYS-009).
//
// The section is a read surface like any other: it reads the `_display` labels (DEC-175) and the
// money rule (DEC-182) the grid and the drawer's own fields follow — the field type decides, no
// `format` key.
// ============================================================================
const relatedLabelsApp = {
  name: 'record-drawer-related-labels-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ name: 'name', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'stages',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ name: 'label', type: 'single-line-text' }],
    },
    {
      id: 3,
      name: 'deals',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          name: 'stage',
          type: 'relationship',
          relatedTable: 'stages',
          relationType: 'many-to-one',
          displayField: 'label',
        },
        { name: 'owner', type: 'user' },
        { name: 'value', type: 'currency', currency: 'EUR', precision: 2 },
      ],
    },
  ],
  pages: [
    {
      id: 'companies',
      name: 'companies',
      path: '/companies',
      meta: { lang: 'en-US', title: 'Companies', description: 'Companies and their deals' },
      components: [
        {
          type: 'sheet',
          id: 'company-detail',
          role: 'region',
          props: { title: 'Company' },
          canEdit: false,
          dataSource: { table: 'companies' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Company' }],
          related: [
            {
              label: 'Deals',
              table: 'deals',
              field: 'company',
              columns: [
                { field: 'name', label: 'Deal' },
                { field: 'stage', label: 'Stage' },
                { field: 'owner', label: 'Owner' },
                { field: 'value', label: 'Value' },
              ],
              sort: [{ field: 'name', direction: 'asc' }],
            },
          ],
        },
      ],
    },
    {
      id: 'deals-grid',
      name: 'deals-grid',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Every deal in a grid' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage' },
            { field: 'owner', label: 'Owner' },
            { field: 'value', label: 'Value', format: 'currency' },
          ],
        },
      ],
    },
  ],
} as const

/** Harbor Studio (company 1) holds one deal, at stage 2, owned by `ownerId`. */
const RELATED_LABEL_ROWS = (ownerId: string): string[] => [
  "INSERT INTO companies (name) VALUES ('Harbor Studio'), ('Northwind Traders')",
  "INSERT INTO stages (label) VALUES ('Qualified'), ('Proposal')",
  `INSERT INTO deals (name, company, stage, owner, value) VALUES ('Harbor renewal', 1, 2, '${ownerId}', 84000)`,
]

/** Open the company drawer on Harbor Studio and return its Deals section. */
async function openHarborDeals(page: Page) {
  await page.goto('/companies?record=1')
  const drawer = page.getByRole('region', { name: 'Company' })
  await expect(drawer).toContainText('Harbor Studio')
  const deals = drawer.getByRole('region', { name: 'Deals' })
  const row = deals.getByRole('row').filter({ hasText: 'Harbor renewal' })
  await expect(row).toHaveCount(1)
  return row
}

test.describe('US-PAGES-OVERLAYS-009: a related section reads like the grid', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-008: a relationship column in a related section shows the related record label, as the grid cell does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Harbor Studio's deal sits at stage 2, "Proposal" — the `stage`
      // field declares `displayField: label`
      await startServerWithSchema(relatedLabelsApp)
      const { user } = await createAuthenticatedUser({
        email: 'hannah.okonkwo@orrin.example',
        name: 'Hannah Okonkwo',
      })
      await executeQuery(RELATED_LABEL_ROWS(user.id))

      // THEN (control): the grid cell on the same field names the stage
      await page.goto('/deals')
      await expect(
        page.getByTestId('deals-grid').locator('td[data-field="stage"]').first()
      ).toHaveText('Proposal')

      // WHEN: the reader opens the company and reads its Deals section
      const row = await openHarborDeals(page)

      // THEN: the Stage column names the stage too, not the stored key 2
      await expect(row.getByRole('cell').nth(1)).toHaveText('Proposal')
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-009: a user column in a related section shows the account name, not the user id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the deal is owned by Hannah Okonkwo
      await startServerWithSchema(relatedLabelsApp)
      const { user } = await createAuthenticatedUser({
        email: 'hannah.okonkwo@orrin.example',
        name: 'Hannah Okonkwo',
      })
      await executeQuery(RELATED_LABEL_ROWS(user.id))

      // WHEN: the reader opens the company and reads its Deals section
      const row = await openHarborDeals(page)

      // THEN: the Owner column names her
      await expect(row.getByRole('cell').nth(2)).toHaveText('Hannah Okonkwo')

      // AND: her account id is nowhere in the row
      await expect(row).not.toContainText(user.id)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-010: a currency column in a related section reads as the amount the grid cell prints',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the deal is worth 84,000 euros, on an English page
      await startServerWithSchema(relatedLabelsApp)
      const { user } = await createAuthenticatedUser({
        email: 'hannah.okonkwo@orrin.example',
        name: 'Hannah Okonkwo',
      })
      await executeQuery(RELATED_LABEL_ROWS(user.id))

      // THEN (control): the grid cell prints the amount in the column's currency
      await page.goto('/deals')
      await expect(
        page.getByTestId('deals-grid').locator('td[data-field="value"]').first()
      ).toHaveText('€84,000.00')

      // WHEN: the reader opens the company and reads its Deals section
      const row = await openHarborDeals(page)

      // THEN: the Value column prints the same amount, not the stored 84000
      await expect(row.getByRole('cell').nth(3)).toHaveText('€84,000.00')
    }
  )
})

// ============================================================================
// CAP-11 — a drawer is named by its record (US-PAGES-OVERLAYS-009).
//
// `props.title: $record.name` on a record-bound drawer resolves against the bound record, as the
// same token in a child does (CAP-5): the drawer's heading and accessible name are the record's,
// never the literal token.
// ============================================================================
const titledDrawerApp = {
  name: 'record-drawer-title-app',
  tables: [
    {
      id: 1,
      name: 'employees',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'role', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'directory',
      name: 'directory',
      path: '/directory',
      meta: { lang: 'en-US', title: 'Directory', description: 'Everyone at Meridian' },
      components: [
        {
          type: 'sheet',
          id: 'employee-detail',
          canEdit: false,
          props: { title: '$record.name' },
          dataSource: { table: 'employees' },
          recordFields: [{ name: 'role', type: 'single-line-text', label: 'Role' }],
        },
      ],
    },
    {
      id: 'roles',
      name: 'roles',
      path: '/roles',
      meta: { lang: 'en-US', title: 'Roles', description: 'Roles at Meridian' },
      components: [
        {
          type: 'sheet',
          id: 'role-detail',
          canEdit: false,
          role: 'region',
          props: { title: 'Role of $record.name' },
          dataSource: { table: 'employees' },
          recordFields: [{ name: 'role', type: 'single-line-text', label: 'Role' }],
        },
      ],
    },
    {
      id: 'plain',
      name: 'plain',
      path: '/plain',
      meta: { lang: 'en-US', title: 'Plain', description: 'A drawer with a fixed title' },
      components: [
        {
          type: 'sheet',
          id: 'plain-detail',
          canEdit: false,
          props: { title: 'Employee record' },
          dataSource: { table: 'employees' },
          recordFields: [{ name: 'role', type: 'single-line-text', label: 'Role' }],
        },
      ],
    },
  ],
} as const

const EMPLOYEE_ROWS = [
  "INSERT INTO employees (name, role) VALUES ('Tomás Ferreira', 'Senior Backend Engineer'), ('Priya Raman', 'Engineering Manager')",
]

test.describe('US-PAGES-OVERLAYS-009: a record drawer is named by its record', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-TITLE-001: a $record token in a record drawer title is the opened record value, in its heading and its accessible name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a directory whose employee drawer is titled `$record.name`
      await startServerWithSchema(titledDrawerApp)
      await executeQuery(EMPLOYEE_ROWS)

      // WHEN: the drawer opens on Tomás by its deep link
      await page.goto('/directory?record=1')

      // THEN: the drawer is named after him
      const drawer = page.getByRole('dialog', { name: 'Tomás Ferreira' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Senior Backend Engineer')

      // AND: the literal token is nowhere on the page
      await expect(page.locator('body')).not.toContainText('$record')

      // WHEN: the drawer opens on Priya instead
      await page.goto('/directory?record=2')

      // THEN: the title follows the record, not the first one opened
      await expect(page.getByRole('dialog', { name: 'Priya Raman' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TITLE-002: a title mixing text and a $record token reads as a sentence, on a region drawer too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a region drawer titled `Role of $record.name`
      await startServerWithSchema(titledDrawerApp)
      await executeQuery(EMPLOYEE_ROWS)

      // WHEN: it opens on Tomás
      await page.goto('/roles?record=1')

      // THEN: the region is named "Role of Tomás Ferreira"
      await expect(page.getByRole('region', { name: 'Role of Tomás Ferreira' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-TITLE-003: a title with no token stays the author text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a drawer titled "Employee record" (control: already the case)
      await startServerWithSchema(titledDrawerApp)
      await executeQuery(EMPLOYEE_ROWS)

      // WHEN: it opens on Tomás
      await page.goto('/plain?record=1')

      // THEN: the dialog keeps the author's words
      const drawer = page.getByRole('dialog', { name: 'Employee record' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Senior Backend Engineer')
    }
  )
})

// ============================================================================
// A related section with no `columns` names only what its reader may read.
//
// A section that declares no `columns` lists every field of the related table
// but the relationship itself, and that list is written into the page. It must
// name only the fields the reader may read — the fields the records API answers
// her — never a column header for a field whose values she is refused.
// ============================================================================
test.describe('US-PAGES-OVERLAYS-009: a related section names only what its reader may read', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-RELATED-011: a related section with no columns names only the fields its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Acme and its Alpha deal, whose margin only an admin reads, and
      // Omar, a member, signed in
      await startServerWithSchema(relatedPermissionsApp)
      await executeQuery("INSERT INTO companies (name) VALUES ('Acme')")
      await executeQuery(
        "INSERT INTO deals (title, stage, margin_pct, company) VALUES ('Alpha', 'Won', 37, 1)"
      )
      await createAuthenticatedMember({ email: 'omar@accounts.example' })

      // AND: the records API answers Omar the deal without its margin
      const api = await page.request.get('/api/tables/deals/records')
      expect(api.status()).toBe(200)
      const body = (await api.json()) as {
        readonly records: ReadonlyArray<{ readonly fields: Readonly<Record<string, unknown>> }>
      }
      expect(body.records[0]?.fields['title']).toBe('Alpha')
      expect(body.records[0]?.fields).not.toHaveProperty('margin_pct')

      // WHEN: he opens Acme in its drawer
      const html = await (await page.request.get('/companies?record=1')).text()
      await page.goto('/companies?record=1')
      const deals = page.getByRole('region', { name: 'Deals' })

      // THEN: the Deals section lists Alpha with the fields he may read
      await expect(deals).toContainText('Alpha')
      await expect(deals).toContainText('stage')

      // AND: the margin is named nowhere — not in the section, not in the page
      await expect(deals).not.toContainText('margin_pct')
      expect(html).not.toContain('margin_pct')
    }
  )
})

/**
 * A company drawer whose Deals section declares no `columns`
 * (APP-PAGES-RECORD-DRAWER-RELATED-011): every signed-in person reads companies
 * and deals, but only an admin reads a deal's margin.
 */
const relatedPermissionsApp = {
  name: 'record-drawer-related-permissions-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'companies',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'deals',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'margin_pct', type: 'integer' },
        {
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'margin_pct', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      id: 'companies',
      name: 'companies',
      path: '/companies',
      meta: { lang: 'en-US', title: 'Companies', description: 'Accounts' },
      components: [
        {
          type: 'sheet',
          id: 'company-detail',
          props: { title: 'Company' },
          dataSource: { table: 'companies' },
          recordFields: [{ name: 'name', type: 'single-line-text' }],
          related: [{ label: 'Deals', table: 'deals', field: 'company' }],
        },
      ],
    },
  ],
} as const
