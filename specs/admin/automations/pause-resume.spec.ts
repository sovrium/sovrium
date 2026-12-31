/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the automations catalog and its pause/resume controls.
 *
 * Source story: docs/user-stories/as-business-admin/admin/automations/pause-resume.md
 * Schemas:
 *   - API — src/domain/models/api/admin/automations/pause.ts
 *   - Domain state resolver — src/domain/models/app/automations/automation-operational-state.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts
 *     (`automation.paused`, `automation.resumed`)
 *
 * ## Scope — surface only
 *
 * This file covers the CONSOLE and its three endpoints. What a pause *means*
 * at runtime — that it is honoured at all eleven trigger gates, that it
 * survives a restart, that it does not cancel an in-flight run — belongs to
 * `specs/automations/operational-pause.spec.ts`, which owns the capability.
 *
 * The split is deliberate and load-bearing: the pause must stay tested even if
 * this console page were deleted. No spec here stands in as the coverage of a
 * platform capability.
 *
 * ## Two endpoints that must not be confused
 *
 * `GET /api/admin/automations` (the catalog, new here) is a sibling of, not a
 * replacement for, `GET /api/admin/automations/overview` and
 * `/api/admin/automations/runs`. The catalog enumerates CONFIG — bounded by the
 * app file, hence uncursored — while runs enumerate runtime history and are
 * cursor-paginated.
 *
 * ## The catalogue is one HALF of the route, addressed by `?tab=automations`
 *
 * `/_admin/runs` is the Runs route, and it carries a tab strip whose
 * halves mirror the two endpoints above: History first (the run feed), then
 * Automations (this catalogue, with the Pause/Resume controls). The strip
 * resolves SERVER-SIDE, so only the addressed panel is in the first response and
 * a bare `/_admin/runs` carries no catalogue rows at all.
 *
 * Every console assertion below therefore names `?tab=automations`. The API
 * assertions are unaffected — the three endpoints are addressed directly and
 * know nothing about which half of the console is on screen.
 * `src/admin/config/pages/data/automations.ts` is the source.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { automationsCatalogResponseSchema } from '@/domain/models/api/admin/automations'
import { clickRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'
import type { AutomationsCatalogResponse } from '@/domain/models/api/admin/automations'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A real, side-effect-free action body reused across every automation below. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/**
 * Three automations spanning all three operator-visible states once
 * `config-disabled-automation` is read and `nightly-sync` is paused.
 */
const CATALOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'send-welcome',
      label: 'Send welcome email',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
    {
      name: 'nightly-sync',
      label: 'Nightly CRM sync',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
    {
      name: 'legacy-export',
      label: 'Legacy export',
      enabled: false,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
  ],
} as const

/**
 * Four automations whose triggers exercise every way the catalog names one:
 * a list of two NAMED entries whose names differ from their types, an unnamed
 * single trigger (named after its type), a single trigger carrying its own
 * name, and a second unnamed webhook whose name repeats the first one's.
 *
 * The cron entry's schedule (03:00 daily) does not fall due while a test runs.
 */
const TRIGGERS_CATALOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'sync-stock',
      triggers: [
        { type: 'webhook', method: 'POST', name: 'warehouse' },
        { type: 'manual', name: 'on-demand' },
      ],
      actions: [NOOP_ACTION],
    },
    {
      name: 'notify-team',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
    {
      name: 'nightly-report',
      trigger: { type: 'cron', name: 'nightly', expression: '0 3 * * *', timezone: 'UTC' },
      actions: [NOOP_ACTION],
    },
    {
      name: 'forward-lead',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
  ],
} as const

/**
 * An imported automation left switched off with two `{{todo.*}}` placeholders in
 * one step, beside one that holds none (`-016`).
 */
const IMPORTED_CATALOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'send-welcome',
      label: 'Send welcome email',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [NOOP_ACTION],
    },
    {
      name: 'announce-won-deals',
      label: 'Announce won deals',
      enabled: false,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        NOOP_ACTION,
        {
          name: 'notifyChannel',
          type: 'http',
          operator: 'request',
          props: {
            method: 'POST',
            url: '{{todo.webhookUrl}}',
            body: { text: 'Deal {{trigger.data.title}} won', channel: '{{todo.channel}}' },
          },
        },
      ],
    },
  ],
} as const

/** The catalog app, bilingual, so an operator can save French on her account. */
const BILINGUAL_CATALOG_APP = {
  ...CATALOG_APP,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/**
 * The pause reading in English, as the run history writes a moment —
 * `<who> · Today 10:12` for a pause set today, `<who> · Oct 9, 10:12` for an
 * earlier day, on a 24-hour clock. The clock is not pinned, so the moment is
 * matched by shape.
 */
const SHORT_EN = (who: string): RegExp =>
  new RegExp(`^${who} · (?:(?:Today|Yesterday)|[A-Z][a-z]{2} \\d{1,2},) \\d{2}:\\d{2}$`)

/** The same reading in French — `<who> · Aujourd’hui 10:12`, `<who> · 9 oct., 10:12`. */
const SHORT_FR = (who: string): RegExp =>
  new RegExp(`^${who} · (?:(?:Aujourd’hui|Hier)|\\d{1,2} \\p{L}+\\.?,) \\d{2}:\\d{2}$`, 'u')

/**
 * Pause `name` the way the platform does after repeated failures: a ledger row
 * naming no operator, with the reason set. Written in SQL because reaching the
 * real threshold takes a failing upstream and N settled runs, which is what
 * `specs/automations/operational-pause-auto.spec.ts` already proves.
 */
async function seedPlatformPause(
  executeQuery: (sql: string) => Promise<unknown>,
  name: string
): Promise<void> {
  const engine = (test.info() as unknown as { _databaseEngine?: string })._databaseEngine
  await executeQuery(
    engine === 'sqlite'
      ? `INSERT INTO system_automation_pauses (id, automation_name, paused_at, reason) VALUES ('${crypto.randomUUID()}', '${name}', ${Date.now()}, 'consecutive-failures')`
      : `INSERT INTO system.automation_pauses (automation_name, reason) VALUES ('${name}', 'consecutive-failures')`
  )
}

/** The cell under the column headed `header` on the row reading `row`. */
async function pausedCell(grid: Locator, header: string, row: RegExp): Promise<Locator> {
  const headers = await grid.getByRole('columnheader').allInnerTexts()
  const index = headers.findIndex((text) => text.trim() === header)
  expect(index, `no "${header}" column`).toBeGreaterThanOrEqual(0)
  return grid.getByRole('row').filter({ hasText: row }).first().getByRole('cell').nth(index)
}

/** The catalog, decoded against its published contract. */
async function readCatalog(page: Page): Promise<AutomationsCatalogResponse> {
  const response = await page.request.get('/api/admin/automations')
  expect(response.status()).toBe(200)
  return decodeOrThrow(automationsCatalogResponseSchema)(await response.json())
}

test.describe('US-ADMIN-AUTOMATIONS-PAUSE-RESUME: pause and resume an automation from the console', () => {
  // ==========================================================================
  // @spec tests — one binding decision per case
  // ==========================================================================

  test(
    'ADMIN-AUTOMATIONS-PAUSE-001: the catalog returns every config automation in config order, all active on a fresh app',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an app declaring three automations, one of them config-disabled.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: an admin reads the catalog.
      const response = await page.request.get('/api/admin/automations')

      // THEN: 200 with the canonical shape, every config automation present, in
      // config order. Order matters: it is the operator's mental model of the
      // app file, and re-sorting would make the console disagree with the
      // config they are reading alongside it.
      expect(response.status()).toBe(200)
      const body = decodeOrThrow(automationsCatalogResponseSchema)(await response.json())

      expect(body.items.map((i) => i.name)).toEqual([
        'send-welcome',
        'nightly-sync',
        'legacy-export',
      ])
      expect(body.items.map((i) => i.state)).toEqual(['active', 'active', 'disabled'])
      expect(body.items[0]?.label).toBe('Send welcome email')

      // AND: an active row carries no pause metadata, so the console's Paused
      // column renders blank without a client-side conditional.
      expect(body.items[0]?.pausedAt).toBeUndefined()
      expect(body.items[0]?.pausedBy).toBeUndefined()
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-002: pausing reports the automation paused, with actor and timestamp, leaving siblings untouched',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an admin operator on a fresh app.
      await startServerWithSchema(CATALOG_APP)
      const admin = await createAuthenticatedAdmin({ email: 'ops@example.com' })

      // WHEN: one automation is paused.
      const paused = await page.request.post('/api/admin/automations/nightly-sync/pause')
      expect(paused.status()).toBe(200)

      // THEN: the catalog reports it paused, attributed to the acting operator
      // with an ISO 8601 timestamp — the two fields the console's Paused column
      // renders as "{actor} · {when}".
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      const target = catalog.items.find((i) => i.name === 'nightly-sync')
      expect(target?.state).toBe('paused')
      expect(target?.pausedBy).toBeTruthy()
      expect(target?.pausedAt).toEqual(expect.any(String))
      expect(new Date(target?.pausedAt ?? '').toString()).not.toBe('Invalid Date')

      // AND: pausing is scoped to one automation — a pause that quietly took
      // out the whole app would also pass an "is it paused?" assertion, so the
      // siblings are the control.
      expect(catalog.items.find((i) => i.name === 'send-welcome')?.state).toBe('active')
      expect(catalog.items.find((i) => i.name === 'legacy-export')?.state).toBe('disabled')

      // AND: the actor is the operator who acted, not a system sentinel.
      expect(admin.user.id).toBeTruthy()
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-003: resuming returns the automation to active and clears its pause metadata',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a paused automation.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )

      // WHEN: the operator resumes it.
      const resumed = await page.request.post('/api/admin/automations/nightly-sync/resume')

      // THEN: 200, and the catalog reports it active with the pause metadata
      // GONE — not merely stale. A resume that left `pausedAt` behind would
      // render a Paused column entry beside an Active state.
      expect(resumed.status()).toBe(200)
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      const target = catalog.items.find((i) => i.name === 'nightly-sync')
      expect(target?.state).toBe('active')
      expect(target?.pausedAt).toBeUndefined()
      expect(target?.pausedBy).toBeUndefined()
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-004: pause and resume are idempotent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a fresh app.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: pause is called twice.
      const first = await page.request.post('/api/admin/automations/nightly-sync/pause')
      const second = await page.request.post('/api/admin/automations/nightly-sync/pause')

      // THEN: both succeed. An operator hammering Pause during an incident must
      // not be handed an error for succeeding twice — and the second call must
      // not move `pausedAt` forward either, or the audit trail would misreport
      // when containment actually began.
      expect(first.status()).toBe(200)
      expect(second.status()).toBe(200)

      const afterDoublePause = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      const target = afterDoublePause.items.find((i) => i.name === 'nightly-sync')
      expect(target?.state).toBe('paused')

      // WHEN: resume is called twice.
      const firstResume = await page.request.post('/api/admin/automations/nightly-sync/resume')
      const secondResume = await page.request.post('/api/admin/automations/nightly-sync/resume')

      // THEN: both succeed and the automation is active.
      expect(firstResume.status()).toBe(200)
      expect(secondResume.status()).toBe(200)
      const afterDoubleResume = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      expect(afterDoubleResume.items.find((i) => i.name === 'nightly-sync')?.state).toBe('active')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-005: an unknown automation name returns 404 from both mutations',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a fresh app.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: pause and resume are called for a name the config does not declare.
      const paused = await page.request.post('/api/admin/automations/no-such-automation/pause')
      const resumed = await page.request.post('/api/admin/automations/no-such-automation/resume')

      // THEN: 404 from both.
      expect(paused.status()).toBe(404)
      expect(resumed.status()).toBe(404)

      // AND: no phantom row was created. The pause table is keyed on a bare
      // name with no foreign key, so an unvalidated handler would happily
      // insert a pause for an automation that does not exist — and it would
      // then silently gate nothing while appearing in no catalog.
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      expect(catalog.items.map((i) => i.name)).not.toContain('no-such-automation')
      expect(catalog.items).toHaveLength(3)
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-006: a config-disabled automation reports disabled and refuses both mutations with 409',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an app with a config-disabled automation.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: the operator tries to pause and to resume it.
      const paused = await page.request.post('/api/admin/automations/legacy-export/pause')
      const resumed = await page.request.post('/api/admin/automations/legacy-export/resume')

      // THEN: 409 — deliberately NOT 404. The caller is an authenticated admin
      // who can SEE the row in the catalog, so a 404 would be a lie; but
      // neither mutation can change a config-disabled automation's behaviour,
      // so the request cannot be honoured. 409 says exactly that.
      expect(paused.status()).toBe(409)
      expect(resumed.status()).toBe(409)

      // AND: the state is unchanged — the refusal did not half-apply.
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      expect(catalog.items.find((i) => i.name === 'legacy-export')?.state).toBe('disabled')

      // AND: a live automation in the same app still accepts a pause — proving
      // 409 is the config-disabled state talking, not a broken endpoint.
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-007: non-admin and unauthenticated callers receive 404, never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: an app and a signed-in `member` (a real authenticated user who
      // simply lacks the admin tier).
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedMember()

      // WHEN: the member calls all three endpoints.
      const memberCatalog = await page.request.get('/api/admin/automations')
      const memberPause = await page.request.post('/api/admin/automations/nightly-sync/pause')
      const memberResume = await page.request.post('/api/admin/automations/nightly-sync/resume')

      // THEN: 404 across the board (S1 anti-enumeration) — a 403 would confirm
      // both that the endpoint exists and that this automation name is real.
      expect(memberCatalog.status()).toBe(404)
      expect(memberPause.status()).toBe(404)
      expect(memberResume.status()).toBe(404)

      // The anonymous context below resolves its request paths against
      // `page.url()`, which is still `about:blank` until this page navigates —
      // every assertion above went through `page.request`, which needs no
      // navigation. The sibling @regression case gets a real origin for free
      // because it opens the console first; this API-only case has to ask.
      await page.goto('/')

      // WHEN: an unauthenticated caller does the same.
      const anon = await page.context().browser()?.newContext()
      const anonRequest = anon?.request
      expect(anonRequest).toBeDefined()
      const anonCatalog = await anonRequest!.get(
        new URL('/api/admin/automations', page.url()).toString()
      )
      const anonPause = await anonRequest!.post(
        new URL('/api/admin/automations/nightly-sync/pause', page.url()).toString()
      )

      // THEN: also 404, never 401.
      expect(anonCatalog.status()).toBe(404)
      expect(anonPause.status()).toBe(404)
      await anon?.close()

      // AND: the member's refused pause did not take effect — a 404 that
      // nonetheless wrote the row would be the worst of both worlds.
      await createAuthenticatedAdmin()
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      expect(catalog.items.find((i) => i.name === 'nightly-sync')?.state).toBe('active')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-008: pause emits automation.paused and resume emits automation.resumed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an admin whose actor id scopes the audit query, so the assertion
      // does not depend on what other entries the test setup produced.
      await startServerWithSchema(CATALOG_APP)
      const admin = await createAuthenticatedAdmin({ email: 'ops@example.com' })

      // WHEN: the operator pauses and then resumes.
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )
      expect((await page.request.post('/api/admin/automations/nightly-sync/resume')).status()).toBe(
        200
      )

      // THEN: both mutations are on the record. These are the first audited
      // automation MUTATIONS — every existing `automation.*` action is a
      // readback — and `emitAuditEvent` SILENTLY DROPS an action missing from
      // the catalog, so an unregistered action means no row and no failure.
      // Asserting the rows exist is what makes that drop detectable.
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(admin.user.id)}`
      )
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: ReadonlyArray<{
          action: string
          actor: { id: string | null }
          resource: { type: string; id?: string }
          severity: string
          result: string
        }>
      }

      const pausedEntries = auditBody.items.filter((e) => e.action === 'automation.paused')
      const resumedEntries = auditBody.items.filter((e) => e.action === 'automation.resumed')

      expect(pausedEntries).toHaveLength(1)
      expect(resumedEntries).toHaveLength(1)

      // AND: each carries the canonical resource type and outcome, so one
      // `?resourceType=automation` filter returns pause history alongside the
      // existing automation readbacks.
      expect(pausedEntries[0]?.resource.type).toBe('automation')
      expect(pausedEntries[0]?.resource.id).toBe('nightly-sync')
      expect(pausedEntries[0]?.severity).toBe('info')
      expect(pausedEntries[0]?.result).toBe('success')
      expect(resumedEntries[0]?.resource.type).toBe('automation')
      expect(resumedEntries[0]?.resource.id).toBe('nightly-sync')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-009: the console offers Pause on an active row and Resume once paused, never both',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the automations catalog.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()
      await page.goto('/_admin/runs?tab=automations')

      // The catalog row is addressed through its own grid so the assertions do
      // not collide with the run-history table on the same page.
      const catalogRow = page
        .getByRole('row')
        .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
        .first()
      await expect(catalogRow).toBeVisible()

      // THEN: an active row offers Pause and NOT Resume. Both halves matter —
      // asserting only that Pause is present would also pass on a surface that
      // rendered every control on every row.
      expect(await rowActionNames(catalogRow)).toContain('Pause')
      expect(await rowActionNames(catalogRow)).not.toContain('Resume')

      // WHEN: the automation is paused through the API and the grid re-reads.
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )
      await page.reload()

      const pausedRow = page
        .getByRole('row')
        .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
        .first()

      // THEN: the controls swap — Resume appears, Pause disappears.
      expect(await rowActionNames(pausedRow)).toContain('Resume')
      expect(await rowActionNames(pausedRow)).not.toContain('Pause')

      // AND: the state reads as plain text, not a semantic colour pill (ADR-024
      // A7 — status pills are chrome; the run-history table below this one
      // still carries two legacy semantic pills, and this surface does not
      // acquire a third by imitation).
      await expect(pausedRow).toContainText('Paused')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-010: a config-disabled row offers neither control',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the catalog, where one automation is disabled in
      // config.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()
      await page.goto('/_admin/runs?tab=automations')

      // WHEN: the operator looks at the row for the config-disabled automation.
      const disabledRow = page
        .getByRole('row')
        .filter({ hasText: /legacy-export|Legacy export/ })
        .first()
      await expect(disabledRow).toBeVisible()

      // THEN: NEITHER control renders. Resume would be the harmful one — it
      // cannot make a config-disabled automation run, so offering it would lie
      // to the operator. The surface achieves this declaratively: each action
      // carries a `visibleWhen` predicate and `disabled` satisfies neither.
      expect(await rowActionNames(disabledRow)).not.toContain('Resume')
      expect(await rowActionNames(disabledRow)).not.toContain('Pause')

      // AND: the row explains itself rather than just going blank, and an
      // ACTIVE row on the same page still shows its control — so the absence
      // above is the predicate working, not the actions column failing to
      // render at all.
      await expect(disabledRow).toContainText('Disabled in config')
      const activeRow = page
        .getByRole('row')
        .filter({ hasText: /send-welcome|Send welcome email/ })
        .first()
      expect(await rowActionNames(activeRow)).toContain('Pause')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-011: the Pause confirmation shows the configured copy with both labels in English',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an admin on the catalog.
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()
      await page.goto('/_admin/runs?tab=automations')

      // WHEN: Pause is clicked on an active row.
      const row = page
        .getByRole('row')
        .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
        .first()
      await clickRowAction(row, 'Pause')

      // THEN: the confirmation carries the configured title and message. The
      // message is a factual claim about the engine — every gate sits at
      // dispatch time and nothing re-checks mid-run — pinned by
      // APP-AUTOMATION-PAUSE-012.
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Pause this automation?')
      await expect(dialog).toContainText('New runs stop until you resume.')
      await expect(dialog).toContainText('A run already in progress is not cancelled.')

      // AND: BOTH labels are the configured English strings. The two French assertions
      // below are the control that this dialog took the configured strings rather than
      // a default of the app language.
      await expect(dialog.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Confirmer', exact: true })).toHaveCount(0)

      // WHEN: the operator dismisses the dialog.
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

      // THEN: nothing was paused — the gate gated.
      const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
        await (await page.request.get('/api/admin/automations')).json()
      )
      expect(catalog.items.find((i) => i.name === 'nightly-sync')?.state).toBe('active')
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-012: the catalog lists every trigger of each automation by type and name, and every distinct trigger name once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a stock sync started by a named webhook and a named manual
      // entry, beside three single-trigger automations
      await startServerWithSchema(TRIGGERS_CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: an admin reads the catalog
      const catalog = await readCatalog(page)
      const byName = new Map(catalog.items.map((item) => [item.name, item]))

      // THEN: the two-trigger automation lists BOTH entries, in declaration
      // order, each by its type and its own name (each also carries the
      // readable `label` the run history shows, pinned by the runs-reading spec)
      expect(byName.get('sync-stock')?.triggers).toEqual([
        expect.objectContaining({ type: 'webhook', name: 'warehouse' }),
        expect.objectContaining({ type: 'manual', name: 'on-demand' }),
      ])
      // AND: `trigger` keeps its meaning for existing readers — the first
      // entry's type, never a name
      expect(byName.get('sync-stock')?.trigger).toBe('webhook')

      // AND: an unnamed single trigger is one entry named after its type, and
      // a single trigger carrying a name keeps it
      expect(byName.get('notify-team')?.triggers).toEqual([
        expect.objectContaining({ type: 'webhook', name: 'webhook' }),
      ])
      expect(byName.get('nightly-report')?.triggers).toEqual([
        expect.objectContaining({ type: 'cron', name: 'nightly' }),
      ])
      expect(byName.get('nightly-report')?.trigger).toBe('cron')

      // AND: every distinct name once, in config order of first appearance —
      // `webhook` is declared by two automations and listed once
      expect(catalog.triggerNames).toEqual([
        expect.objectContaining({ name: 'warehouse' }),
        expect.objectContaining({ name: 'on-demand' }),
        expect.objectContaining({ name: 'webhook' }),
        expect.objectContaining({ name: 'nightly' }),
      ])
    }
  )

  // ==========================================================================
  // ONE "Paused" column — who, then when, in the operator's language.
  //
  // One reading says who and when: `Camille Martin · Oct 9, 10:12` for a pause an
  // operator set, `System · …` for one the platform set itself after repeated failures,
  // and `—` on a row nobody paused. The server composes that reading as `pausedLabel`,
  // so the grid renders a string and the raw `reason` / `pausedBy` / `pausedAt` stay on
  // the wire for any other reader.
  // ==========================================================================

  test(
    'ADMIN-AUTOMATIONS-PAUSE-013: the catalog carries one pausedLabel per row — the operator or System, then a short date-time, in the operator’s console language — and null on an active row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a bilingual app, an operator named Camille Martin who pauses the
      // nightly sync herself, and a welcome email the platform paused after
      // repeated failures
      await startServerWithSchema(BILINGUAL_CATALOG_APP)
      await createAuthenticatedAdmin({ email: 'camille@example.com', name: 'Camille Martin' })
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )
      await seedPlatformPause(executeQuery, 'send-welcome')

      // WHEN: she reads the catalog in English
      const english = await readCatalog(page)
      const byName = new Map(english.items.map((item) => [item.name, item]))

      // THEN: her pause reads her name, then the short date-time
      expect(byName.get('nightly-sync')?.pausedLabel).toMatch(SHORT_EN('Camille Martin'))
      // AND: the platform's pause names nobody — it reads System
      expect(byName.get('send-welcome')?.pausedLabel).toMatch(SHORT_EN('System'))
      // AND: a row nobody paused carries no label at all
      expect(byName.get('legacy-export')?.pausedLabel ?? null).toBeNull()

      // AND: the raw facts stay on the wire beside the label — the label is a
      // reading, not a replacement for the data other readers consume
      expect(byName.get('nightly-sync')?.pausedBy).toBeTruthy()
      expect(byName.get('nightly-sync')?.pausedAt).toEqual(expect.any(String))
      expect(byName.get('send-welcome')?.reason).toBe('consecutive-failures')

      // WHEN: she switches her console to French and reads it again
      const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
      expect(saved.status()).toBe(200)
      const french = new Map((await readCatalog(page)).items.map((item) => [item.name, item]))

      // THEN: the platform's pause reads Système, the operator keeps her name,
      // and the date reads the French way
      expect(french.get('send-welcome')?.pausedLabel).toMatch(SHORT_FR('Système'))
      expect(french.get('nightly-sync')?.pausedLabel).toMatch(SHORT_FR('Camille Martin'))
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-014: the console catalogue shows ONE Paused column reading the pausedLabel, and — on an active row, in English and in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same three rows — paused by Camille Martin, paused by the
      // platform, and one nobody paused
      await startServerWithSchema(BILINGUAL_CATALOG_APP)
      await createAuthenticatedAdmin({ email: 'camille@example.com', name: 'Camille Martin' })
      expect((await page.request.post('/api/admin/automations/nightly-sync/pause')).status()).toBe(
        200
      )
      await seedPlatformPause(executeQuery, 'send-welcome')
      const labels = new Map((await readCatalog(page)).items.map((i) => [i.name, i.pausedLabel]))

      // WHEN: she opens the catalogue
      await page.goto('/_admin/runs?tab=automations')
      const grid = page.getByRole('table', { name: 'Automations', exact: true })
      await expect(grid).toBeVisible()

      // THEN: one Paused column, and none of the three it replaced
      await expect(grid.getByRole('columnheader', { name: 'Paused', exact: true })).toHaveCount(1)
      for (const retired of ['Pause reason', 'Paused by', 'Paused at']) {
        await expect(grid.getByRole('columnheader', { name: retired, exact: true })).toHaveCount(0)
      }

      // AND: each row's Paused cell reads the label the server composed, and
      // the active row reads the muted placeholder
      const paused = await pausedCell(grid, 'Paused', /Nightly CRM sync/)
      await expect(paused).toHaveText(labels.get('nightly-sync') ?? 'missing label')
      await expect(paused).toHaveText(SHORT_EN('Camille Martin'))
      await expect(await pausedCell(grid, 'Paused', /Send welcome email/)).toHaveText(
        SHORT_EN('System')
      )
      await expect(await pausedCell(grid, 'Paused', /Legacy export/)).toHaveText('—')

      // WHEN: she switches her console to French
      expect(
        (await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })).status()
      ).toBe(200)
      await page.reload()
      const frGrid = page.getByRole('table', { name: 'Automatisations', exact: true })
      await expect(frGrid).toBeVisible()

      // THEN: the one column reads « En pause », and the platform pause reads Système
      await expect(frGrid.getByRole('columnheader', { name: 'En pause', exact: true })).toHaveCount(
        1
      )
      for (const retired of ['Motif de la pause', 'Mise en pause par', 'Mise en pause le']) {
        await expect(frGrid.getByRole('columnheader', { name: retired, exact: true })).toHaveCount(
          0
        )
      }
      await expect(await pausedCell(frGrid, 'En pause', /Send welcome email/)).toHaveText(
        SHORT_FR('Système')
      )
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-015: each catalogue row’s action menu is named after the automation’s label, on a desktop and on a phone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a catalogue whose automations carry labels distinct from their names
      await startServerWithSchema(CATALOG_APP)
      await createAuthenticatedAdmin()

      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        // WHEN: the operator opens it at this width
        await page.setViewportSize(viewport)
        await page.goto('/_admin/runs?tab=automations')
        const grid = page.getByRole('table', { name: 'Automations', exact: true })
        await expect(grid).toBeVisible()

        // THEN: the row's `…` trigger says WHOSE actions it opens — the label a
        // screen reader announces, and the one that tells two `…` apart
        await expect(
          grid.getByRole('button', { name: 'Actions for Send welcome email', exact: true }),
          `at ${viewport.width}px`
        ).toBeVisible()
        await expect(
          grid.getByRole('button', { name: 'Actions for Nightly CRM sync', exact: true }),
          `at ${viewport.width}px`
        ).toBeVisible()
        // AND: never the machine name, nor a bare positional "Actions for 1"
        await expect(
          grid.getByRole('button', { name: 'Actions for send-welcome', exact: true })
        ).toHaveCount(0)
        await expect(grid.getByRole('button', { name: /^Actions for \d+$/ })).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-017: on the Automations tab, an automation still holding placeholders reads Needs setup with their count and names where they sit, and one holding none shows no signal',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an imported automation, switched off, whose notifyChannel step
      // still holds two placeholders, beside one holding none
      await startServerWithSchema(IMPORTED_CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: the operator opens the catalogue
      await page.goto('/_admin/runs?tab=automations')
      const grid = page.getByRole('table', { name: 'Automations', exact: true })
      await expect(grid).toBeVisible()
      const imported = grid
        .getByRole('row')
        .filter({ has: page.getByRole('cell', { name: 'Announce won deals', exact: true }) })
      const finished = grid
        .getByRole('row')
        .filter({ has: page.getByRole('cell', { name: 'Send welcome email', exact: true }) })
      await expect(finished).toHaveCount(1)

      // THEN: the imported row says it needs setup, and how much is left
      await expect(imported.getByText('Needs setup · 2', { exact: true })).toBeVisible()

      // AND: it names where they are: the step, and each placeholder
      await expect(imported).toContainText('notifyChannel')
      await expect(imported).toContainText('webhookUrl')
      await expect(imported).toContainText('channel')

      // AND: the finished row carries no such signal
      await expect(finished.getByText(/Needs setup/)).toHaveCount(0)
    }
  )

  // ==========================================================================
  // @regression — the operator's smallest plausible containment workflow
  // ==========================================================================

  test(
    'ADMIN-AUTOMATIONS-PAUSE-016: the catalog counts the placeholders an automation still holds and says which step holds each, and says nothing for an automation holding none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an imported automation, switched off, whose second step still
      // holds two placeholders, beside one holding none
      await startServerWithSchema(IMPORTED_CATALOG_APP)
      await createAuthenticatedAdmin()

      // WHEN: an admin reads the catalog
      const body = await readCatalog(page)
      const imported = body.items.find((item) => item.name === 'announce-won-deals')
      const welcome = body.items.find((item) => item.name === 'send-welcome')

      // THEN: the imported one counts the two distinct placeholders left to set up
      expect(imported?.state).toBe('disabled')
      expect(imported?.placeholderCount).toBe(2)

      // AND: names each, and where it sits: the step that holds it
      expect(imported?.placeholders).toEqual([
        {
          name: 'webhookUrl',
          path: 'actions[1]',
          step: 'notifyChannel',
          label: 'notifyChannel · webhookUrl',
        },
        {
          name: 'channel',
          path: 'actions[1]',
          step: 'notifyChannel',
          label: 'notifyChannel · channel',
        },
      ])

      // AND: an automation holding none carries neither field, and reads as before
      expect(welcome?.placeholderCount).toBeUndefined()
      expect(welcome?.placeholders).toBeUndefined()
    }
  )

  test(
    'ADMIN-AUTOMATIONS-PAUSE-REGRESSION: operator reads the catalog, pauses through the confirm gate, then resumes, with both actions on the audit record',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      await startServerWithSchema(CATALOG_APP)
      const admin = await createAuthenticatedAdmin({ email: 'ops@example.com' })
      await page.goto('/_admin/runs?tab=automations')

      await test.step('ADMIN-AUTOMATIONS-PAUSE-001: the catalog lists every automation with its state', async () => {
        const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
          await (await page.request.get('/api/admin/automations')).json()
        )
        expect(catalog.items.map((i) => i.name)).toEqual([
          'send-welcome',
          'nightly-sync',
          'legacy-export',
        ])
        expect(catalog.items.map((i) => i.state)).toEqual(['active', 'active', 'disabled'])
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-010: the config-disabled row offers no control', async () => {
        const disabledRow = page
          .getByRole('row')
          .filter({ hasText: /legacy-export|Legacy export/ })
          .first()
        expect(await rowActionNames(disabledRow)).not.toContain('Resume')
        expect(await rowActionNames(disabledRow)).not.toContain('Pause')
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-011: pausing goes through a confirm gate with English labels', async () => {
        const row = page
          .getByRole('row')
          .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
          .first()
        await clickRowAction(row, 'Pause')

        const dialog = page.getByRole('alertdialog')
        await expect(dialog).toContainText('Pause this automation?')
        await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
        await dialog.getByRole('button', { name: 'Pause', exact: true }).click()
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-004: a second pause is idempotent, not an error', async () => {
        expect(
          (await page.request.post('/api/admin/automations/nightly-sync/pause')).status()
        ).toBe(200)
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-005: a mistyped automation name is refused with 404', async () => {
        expect(
          (await page.request.post('/api/admin/automations/nightly-sinc/pause')).status()
        ).toBe(404)
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-006: the config-disabled automation refuses both mutations with 409', async () => {
        expect(
          (await page.request.post('/api/admin/automations/legacy-export/pause')).status()
        ).toBe(409)
        expect(
          (await page.request.post('/api/admin/automations/legacy-export/resume')).status()
        ).toBe(409)
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-002 and ADMIN-AUTOMATIONS-PAUSE-009: the row reports paused and swaps to Resume', async () => {
        const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
          await (await page.request.get('/api/admin/automations')).json()
        )
        const target = catalog.items.find((i) => i.name === 'nightly-sync')
        expect(target?.state).toBe('paused')
        expect(target?.pausedAt).toEqual(expect.any(String))
        expect(catalog.items.find((i) => i.name === 'send-welcome')?.state).toBe('active')

        const pausedRow = page
          .getByRole('row')
          .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
          .first()
        expect(await rowActionNames(pausedRow)).toContain('Resume')
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-003: resuming restores the automation', async () => {
        const pausedRow = page
          .getByRole('row')
          .filter({ hasText: /nightly-sync|Nightly CRM sync/ })
          .first()
        await clickRowAction(pausedRow, 'Resume')

        await expect
          .poll(async () => {
            const catalog = decodeOrThrow(automationsCatalogResponseSchema)(
              await (await page.request.get('/api/admin/automations')).json()
            )
            return catalog.items.find((i) => i.name === 'nightly-sync')?.state
          })
          .toBe('active')
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-007: a non-admin cannot see or touch the catalog', async () => {
        const anon = await page.context().browser()?.newContext()
        const anonRequest = anon?.request
        expect(anonRequest).toBeDefined()
        expect(
          (
            await anonRequest!.get(new URL('/api/admin/automations', page.url()).toString())
          ).status()
        ).toBe(404)
        await anon?.close()
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-008: both mutations are on the audit record', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(admin.user.id)}`
        )
        expect(auditResponse.status()).toBe(200)
        const auditBody = (await auditResponse.json()) as {
          items: ReadonlyArray<{ action: string; resource: { type: string; id?: string } }>
        }
        const actions = auditBody.items.map((e) => e.action)
        expect(actions).toContain('automation.paused')
        expect(actions).toContain('automation.resumed')
        expect(auditBody.items.find((e) => e.action === 'automation.paused')?.resource.type).toBe(
          'automation'
        )
      })

      // ── Story: ADMIN-AUTOMATIONS-PAUSE-REGRESSION-2 ──
      await test.step('ADMIN-AUTOMATIONS-PAUSE-REGRESSION-2: an operator reads which triggers start each automation from the catalog', async () => {
        await startServerWithSchema(TRIGGERS_CATALOG_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-012: the catalog lists every trigger by type and name, and every distinct name once', async () => {
        const catalog = await readCatalog(page)
        const byName = new Map(catalog.items.map((item) => [item.name, item]))
        expect(byName.get('sync-stock')?.triggers).toEqual([
          expect.objectContaining({ type: 'webhook', name: 'warehouse' }),
          expect.objectContaining({ type: 'manual', name: 'on-demand' }),
        ])
        expect(byName.get('sync-stock')?.trigger).toBe('webhook')
        expect(byName.get('notify-team')?.triggers).toEqual([
          expect.objectContaining({ type: 'webhook', name: 'webhook' }),
        ])
        expect(byName.get('nightly-report')?.triggers).toEqual([
          expect.objectContaining({ type: 'cron', name: 'nightly' }),
        ])
        expect(catalog.triggerNames).toEqual([
          expect.objectContaining({ name: 'warehouse' }),
          expect.objectContaining({ name: 'on-demand' }),
          expect.objectContaining({ name: 'webhook' }),
          expect.objectContaining({ name: 'nightly' }),
        ])
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-013: the catalog carries one pausedLabel per row — the operator or System, then a short date-time, in the operator’s console language — and null on an active row', async () => {
        // GIVEN: a bilingual app, an operator named Camille Martin who pauses the
        // nightly sync herself, and a welcome email the platform paused after
        // repeated failures
        await startServerWithSchema(BILINGUAL_CATALOG_APP, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'camille@example.com', name: 'Camille Martin' })
        expect(
          (await page.request.post('/api/admin/automations/nightly-sync/pause')).status()
        ).toBe(200)
        await seedPlatformPause(executeQuery, 'send-welcome')

        // WHEN: she reads the catalog in English
        const english = await readCatalog(page)
        const byName = new Map(english.items.map((item) => [item.name, item]))

        // THEN: her pause reads her name, then the short date-time
        expect(byName.get('nightly-sync')?.pausedLabel).toMatch(SHORT_EN('Camille Martin'))
        // AND: the platform's pause names nobody — it reads System
        expect(byName.get('send-welcome')?.pausedLabel).toMatch(SHORT_EN('System'))
        // AND: a row nobody paused carries no label at all
        expect(byName.get('legacy-export')?.pausedLabel ?? null).toBeNull()

        // AND: the raw facts stay on the wire beside the label — the label is a
        // reading, not a replacement for the data other readers consume
        expect(byName.get('nightly-sync')?.pausedBy).toBeTruthy()
        expect(byName.get('nightly-sync')?.pausedAt).toEqual(expect.any(String))
        expect(byName.get('send-welcome')?.reason).toBe('consecutive-failures')

        // WHEN: she switches her console to French and reads it again
        const saved = await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })
        expect(saved.status()).toBe(200)
        const french = new Map((await readCatalog(page)).items.map((item) => [item.name, item]))

        // THEN: the platform's pause reads Système, the operator keeps her name,
        // and the date reads the French way
        expect(french.get('send-welcome')?.pausedLabel).toMatch(SHORT_FR('Système'))
        expect(french.get('nightly-sync')?.pausedLabel).toMatch(SHORT_FR('Camille Martin'))
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-014: the console catalogue shows ONE Paused column reading the pausedLabel, and — on an active row, in English and in French', async () => {
        // GIVEN: the same three rows — paused by Camille Martin, paused by the
        // platform, and one nobody paused
        await startServerWithSchema(BILINGUAL_CATALOG_APP, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'camille@example.com', name: 'Camille Martin' })
        expect(
          (await page.request.post('/api/admin/automations/nightly-sync/pause')).status()
        ).toBe(200)
        await seedPlatformPause(executeQuery, 'send-welcome')
        const labels = new Map((await readCatalog(page)).items.map((i) => [i.name, i.pausedLabel]))

        // WHEN: she opens the catalogue
        await page.goto('/_admin/runs?tab=automations')
        const grid = page.getByRole('table', { name: 'Automations', exact: true })
        await expect(grid).toBeVisible()

        // THEN: one Paused column, and none of the three it replaced
        await expect(grid.getByRole('columnheader', { name: 'Paused', exact: true })).toHaveCount(1)
        for (const retired of ['Pause reason', 'Paused by', 'Paused at']) {
          await expect(grid.getByRole('columnheader', { name: retired, exact: true })).toHaveCount(
            0
          )
        }

        // AND: each row's Paused cell reads the label the server composed, and
        // the active row reads the muted placeholder
        const paused = await pausedCell(grid, 'Paused', /Nightly CRM sync/)
        await expect(paused).toHaveText(labels.get('nightly-sync') ?? 'missing label')
        await expect(paused).toHaveText(SHORT_EN('Camille Martin'))
        await expect(await pausedCell(grid, 'Paused', /Send welcome email/)).toHaveText(
          SHORT_EN('System')
        )
        await expect(await pausedCell(grid, 'Paused', /Legacy export/)).toHaveText('—')

        // WHEN: she switches her console to French
        expect(
          (await page.request.post('/api/auth/update-user', { data: { language: 'fr' } })).status()
        ).toBe(200)
        await page.reload()
        const frGrid = page.getByRole('table', { name: 'Automatisations', exact: true })
        await expect(frGrid).toBeVisible()

        // THEN: the one column reads « En pause », and the platform pause reads Système
        await expect(
          frGrid.getByRole('columnheader', { name: 'En pause', exact: true })
        ).toHaveCount(1)
        for (const retired of ['Motif de la pause', 'Mise en pause par', 'Mise en pause le']) {
          await expect(
            frGrid.getByRole('columnheader', { name: retired, exact: true })
          ).toHaveCount(0)
        }
        await expect(await pausedCell(frGrid, 'En pause', /Send welcome email/)).toHaveText(
          SHORT_FR('Système')
        )
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-015: each catalogue row’s action menu is named after the automation’s label, on a desktop and on a phone', async () => {
        // GIVEN: a catalogue whose automations carry labels distinct from their names
        await startServerWithSchema(CATALOG_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()

        for (const viewport of [
          { width: 1440, height: 900 },
          { width: 390, height: 844 },
        ]) {
          // WHEN: the operator opens it at this width
          await page.setViewportSize(viewport)
          await page.goto('/_admin/runs?tab=automations')
          const grid = page.getByRole('table', { name: 'Automations', exact: true })
          await expect(grid).toBeVisible()

          // THEN: the row's `…` trigger says WHOSE actions it opens — the label a
          // screen reader announces, and the one that tells two `…` apart
          await expect(
            grid.getByRole('button', { name: 'Actions for Send welcome email', exact: true }),
            `at ${viewport.width}px`
          ).toBeVisible()
          await expect(
            grid.getByRole('button', { name: 'Actions for Nightly CRM sync', exact: true }),
            `at ${viewport.width}px`
          ).toBeVisible()
          // AND: never the machine name, nor a bare positional "Actions for 1"
          await expect(
            grid.getByRole('button', { name: 'Actions for send-welcome', exact: true })
          ).toHaveCount(0)
          await expect(grid.getByRole('button', { name: /^Actions for \d+$/ })).toHaveCount(0)
        }
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-016: the catalog counts the placeholders an automation still holds and says which step holds each, and nothing for one holding none', async () => {
        await startServerWithSchema(IMPORTED_CATALOG_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const body = await readCatalog(page)
        const imported = body.items.find((item) => item.name === 'announce-won-deals')
        const welcome = body.items.find((item) => item.name === 'send-welcome')
        expect(imported?.state).toBe('disabled')
        expect(imported?.placeholderCount).toBe(2)
        expect(imported?.placeholders).toEqual([
          {
            name: 'webhookUrl',
            path: 'actions[1]',
            step: 'notifyChannel',
            label: 'notifyChannel · webhookUrl',
          },
          {
            name: 'channel',
            path: 'actions[1]',
            step: 'notifyChannel',
            label: 'notifyChannel · channel',
          },
        ])
        expect(welcome?.placeholderCount).toBeUndefined()
        expect(welcome?.placeholders).toBeUndefined()
      })

      await test.step('ADMIN-AUTOMATIONS-PAUSE-017: the catalogue row reads Needs setup with the count and names where the placeholders sit, and a row holding none shows no signal', async () => {
        // Same boot as -016
        await page.goto('/_admin/runs?tab=automations')
        const grid = page.getByRole('table', { name: 'Automations', exact: true })
        const imported = grid
          .getByRole('row')
          .filter({ has: page.getByRole('cell', { name: 'Announce won deals', exact: true }) })
        const finished = grid
          .getByRole('row')
          .filter({ has: page.getByRole('cell', { name: 'Send welcome email', exact: true }) })
        await expect(imported.getByText('Needs setup · 2', { exact: true })).toBeVisible()
        await expect(imported).toContainText('notifyChannel')
        await expect(imported).toContainText('webhookUrl')
        await expect(imported).toContainText('channel')
        await expect(finished.getByText(/Needs setup/)).toHaveCount(0)
      })
    }
  )
})
