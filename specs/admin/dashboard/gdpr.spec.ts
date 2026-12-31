/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Data & GDPR** self-service page
 * (`/_admin/gdpr`, US-ADMIN-DASHBOARD-GDPR) — export, erasure (hard-delete with a
 * 7-day grace, S5), and cancel of the SIGNED-IN admin's OWN account.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/gdpr.md
 *
 * -- THE CONTRACT (Consoles-as-Config, ADR-022) --
 *
 * The self-service surface is generic config:
 *
 *   - IDENTITY  → a session-bound `text` (`session: 'email'` / the `$session.email`
 *     token) renders the signed-in operator's OWN email
 *     (model: specs/pages/interactivity/interactive-patterns/session-bound-text.spec.ts);
 *   - EXPORT    → a standalone `button` whose config `fetch` action is `mode: download`
 *     to `GET /api/account/export` (native `my-account.json`) with a persistent
 *     `onSuccess.status` "Export ready. The download has started."
 *     (model: standalone-button-fetch-action.spec.ts + action-onsuccess-client-state-effects.spec.ts);
 *   - ERASE     → a destructive `button` whose object `confirm` is a type-to-confirm
 *     gate (`role: 'alertdialog'`, `input.matchValue: '$session.email'`, confirm
 *     disabled until the operator retypes their own email) over a config `fetch` POST
 *     `/api/account/delete { confirm: true }`, with a persistent `onSuccess.status`
 *     "Deletion scheduled"
 *     (model: object-form-confirm-gate.spec.ts — the type-to-confirm mechanics; the
 *      destructive-erase confirm is rendered as an `alertdialog`, `role` and `input`
 *      being orthogonal ConfirmGate fields);
 *   - PENDING   → a generic system-source `table` bound to
 *     `GET /api/account/pending-erasure` (`rowsKey: 'items'`), a `relative-time`
 *     due column, an `emptyMessage`, and a per-row "Cancel" config `fetch`
 *     action POST `/api/account/delete { cancel: true }` (confirm-gated) that
 *     redraws the table back to empty after the write
 *     (companion endpoint: specs/account/pending-erasure.spec.ts).
 *
 * -- post-erase asserts a persistent STATUS, not a refreshed pending table.
 * ────────────────────────────────────────────────────────────────────────────── Scheduling an
 * erasure (`POST /api/account/delete { confirm: true }`) REVOKES every caller session by design
 * (API-ACCOUNT-DELETE-003) — so the very session that requested the erasure can no longer read `GET
 * /api/account/pending-erasure`. The table's re-read after the write would be an UNAUTHENTICATED
 * read. So after an erasure is confirmed, the surface paints the PERSISTENT `onSuccess.status`
 * region ONLY ("Deletion scheduled"); the pending table is not asserted there. The pending-table +
 * CANCEL path (below) is exercised by SEEDING a pending erasure via the API then RE-SIGNING-IN (a
 * fresh session) — cancel does NOT revoke the session, so the table's re-read back to empty is a
 * valid, live-observable effect. The pending-erasure API state itself is fully covered by
 * specs/account/pending-erasure.spec.ts (schedule → one item → cancel → empty).
 *
 * -- THE ABSENCE GUARD --
 *
 * The page is authored as config in `src/admin/config/pages/gdpr.ts`, and
 * `[data-island="admin-gdpr"]` `toHaveCount(0)` says no bespoke island draws it. On its own an
 * absence proves nothing — a 404 satisfies it — so it is never the whole of a test. Each one sits
 * beside a positive reading taken on the SAME load: the session-bound identity email, the `h1`/`h2`
 * structure and the export / erase / grace affordances in -001, the persistent `role="status"`
 * regions in -002 and -004, the system-source pending table and its per-row cancel in -005.
 *
 * ──────────────────────────────────────────────────────────────────────────────
 * FLAT SURFACE — headings name the actions; the CONTROL marks the irreversible
 * ──────────────────────────────────────────────────────────────────────────────
 * `-001` reads the NAME off the row's `h2`, the TONE off the erase BUTTON. The constants block
 * below carries the full rationale, including why a `region` (or a `group`) per row was rejected —
 * read it before adding a landmark per row.
 *
 * The self-service EXPORT dialect guard (`ADMIN-DASHBOARD-GDPR-007`) below is separate (an
 * API-level `eachDialect` probe of the authored-record discovery introspection path, run on BOTH
 * engines).
 */

import { clickRowAction } from '@/specs/admin/_row-actions'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/**
 * A second admin who can sign in. Scheduling one's own erasure refuses the LAST
 * admin who can still sign in with 409 and schedules nothing (the last-admin
 * rail, owned by API-ACCOUNT-IMMEDIATE-DELETE-013), so every scenario below in
 * which ADMIN erases themself keeps this one in the app first.
 */
const KEEPER = {
  email: 'keeper-admin@example.com',
  password: 'KeeperPass123!',
  name: 'Remaining Admin',
}

/**
 * An auth-enabled app: the dashboard auto-mounts (ADR-021) and the RGPD self-service
 * page is part of it. A table seeds the rest of the app but is irrelevant to this page
 * (every affordance is session-bound to the caller).
 */
const gdprApp = {
  name: 'admin-dashboard-gdpr-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'orders', fields: [{ name: 'total', type: 'number' }] }],
} as const

// ── Console copy. --
/** Export button. */
const EXPORT_BUTTON = 'Generate export'
/** Persistent export-success status (the config `onSuccess.status` message). */
const EXPORT_STATUS = 'Export ready. The download has started.'
/** Native download filename. */
const EXPORT_FILENAME = 'my-account.json'
/** Erase button. */
const ERASE_BUTTON = 'Request erasure'
/**
 * ─── WHAT NAMES THE TWO ACTIONS, AND WHAT MARKS THE IRREVERSIBLE ONE ────────
 *
 * Neither action is a `region` of its own, and the erase one is not a tinted zone:
 * `docs/user-stories/as-business-admin/admin/dashboard/gdpr.md` carries the decision.
 *
 * The NAMING is on the heading ladder. `/gdpr` and `/profile` are one settings cluster split
 * across two routes, built from the same `row()` helper, and that helper now emits each row's
 * label as an `h2`. So the page is an `h1` (the account's own name) followed by one `h2` per row
 * — the primary within-page navigation aid, for exactly the shape it was designed for: a flat
 * sequence of one object's named properties. A `region` per row is wrong on three counts: on a
 * four-row page the landmark list would BE the page; `/profile`'s rows already name their own
 * `<form>`, a landmark by role, so a same-named `region` would nest two landmarks under one
 * name; and a `group` announces a boundary on entry and exit while buying no navigation. The
 * page keeps ONE landmark — the `<section>` holding every row — and these assertions scope to
 * it, which is also what keeps the console SIDEBAR (which emits its own `h2`s, before the page
 * `h1` in document order) from satisfying a heading lookup that the page ought to satisfy on its
 * own.
 *
 * The IRREVERSIBILITY is on the control. The erase BUTTON names the destructive tone, with the
 * type-to-confirm `alertdialog` behind it. The colour below is a reading rather than a class
 * check: a class the theme never mints stays in the class attribute and emits no rule, so
 * `background-color` computes transparent while every markup-level check passes.
 *
 * The region name is still resolved with `exact: true` — an accessible name
 * matches case-insensitively by SUBSTRING, so a loose lookup starts matching a
 * neighbour the day a heading grows a word.
 */
/** The page's ONE landmark: the `<section aria-label>` that holds every row. */
const ROWS_REGION = 'My data (GDPR)'
/** The erase row's `h2` — the named structure the erase action now carries. */
const ERASE_HEADING = 'Erase my account'
/** The export row's `h2` — its neighbour, and the control case for the tone below. */
const EXPORT_HEADING = 'Export my data'
/** The erase control, whose destructive tone is the mark of irreversibility. */
const ERASE_BUTTON_ID = '#gdpr-erase-btn'
/** The export control beside it: the same page, the ordinary tone. */
const EXPORT_BUTTON_ID = '#gdpr-export-btn'
/** The erase control's fill binds the destructive role. */
const DESTRUCTIVE_TOKENS = ['--color-destructive', '--destructive'] as const
/** The 7-day grace, stated in the erase row before anything is pressed. */
const GRACE_CALLOUT = 'Scheduled in 7 days. You can cancel until then from this page.'
/** The point of no return, stated under the grace. */
const FINAL_CALLOUT =
  'After that, your account and your data are deleted for good. They can’t be restored.'
/** Erase type-to-confirm gate — accessible name. */
const CONFIRM_TITLE = 'Erase your account?'
/** Erase type-to-confirm input label. */
const CONFIRM_INPUT = 'Type your email address to confirm'
/** Erase confirm affordance label: the verb again, never a bare "Erase". */
const CONFIRM_LABEL = 'Request erasure'
/** Persistent erasure-scheduled status. */
const ERASE_STATUS = 'Deletion scheduled'
/** The pending-erasure table's accessible name (its row heading, as `aria-label`). */
const PENDING_TABLE = 'Requests in progress'
/** The pending-erasure table's empty message, read once its first read answered empty. */
const PENDING_EMPTY = 'No erasure request in progress'
/** Pending-erasure cancel row action. */
const CANCEL_BUTTON = 'Cancel erasure'
/** Cancel confirm gate — its accessible name. */
const CANCEL_CONFIRM_TITLE = 'Cancel your erasure request?'
/** Cancel confirm affordance: it repeats the verb rather than saying a second "Cancel". */
const CANCEL_CONFIRM_AFFIRM = 'Cancel erasure'

/**
 * Wait until the pending-erasure table has mounted and its FIRST read has
 * answered — the signal an erasure must wait for.
 *
 * Scheduling an erasure revokes the session that asked for it, so a read the
 * page has not made yet is refused once the POST lands, and a refused grid read
 * sends the console to sign-in ("Your session ended"), taking the "Deletion
 * scheduled" status with it. `page.goto()` returns on `load`, and an island
 * whose chunk is still being fetched mounts just AFTER it — so on a loaded
 * machine the table could start its first read only after the erasure. The
 * readiness flag says the island replaced its skeleton; `aria-busy` leaving
 * says its read answered. The empty message then reads that answer.
 */
async function awaitPendingTableRead(page: Page): Promise<void> {
  const pending = page.getByRole('table', { name: PENDING_TABLE, exact: true })
  await expect(page.locator('[data-island="table"]').filter({ has: pending })).toHaveAttribute(
    'data-island-ready',
    'true'
  )
  await expect(pending).not.toHaveAttribute('aria-busy', 'true')
  await expect(pending.getByText(PENDING_EMPTY, { exact: true })).toBeVisible()
}

test.describe('US-ADMIN-DASHBOARD-GDPR: the GDPR self-service surface converted onto generic config (session-bound identity, config export/erase actions, system-source pending-erasure table)', () => {
  test(
    'ADMIN-DASHBOARD-GDPR-001: the account page is generic config (bespoke admin-gdpr island GONE) — a session-bound identity shows the operator’s own email, each action is named by its own h2 under that name inside the page’s one region, the erase CONTROL is painted destructive (and the export one is not), and the export + erase affordances and the 7-day-grace callout render',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Data & GDPR page
      await page.goto('/_admin/gdpr')

      // THEN: no `admin-gdpr` island host — the surface is generic config. It proves
      // nothing alone (a 404 would satisfy it), which is why the positive readings
      // below are taken on this same load.
      await expect(page.locator('[data-island="admin-gdpr"]')).toHaveCount(0)

      // AND: the session-bound identity `text` renders the operator's OWN email
      // (resolved client-side from the session through a `session: email` binding).
      await expect(page.getByText(ADMIN.email).first()).toBeVisible()

      // AND: the export + erase affordances and the irreversibility / 7-day-grace
      // callout (S5) render.
      await expect(page.getByRole('button', { name: EXPORT_BUTTON })).toBeVisible()
      await expect(page.getByRole('button', { name: ERASE_BUTTON })).toBeVisible()
      await expect(page.getByText(GRACE_CALLOUT, { exact: true })).toBeVisible()
      await expect(page.getByText(FINAL_CALLOUT, { exact: true })).toBeVisible()

      // AND: each of the two actions is NAMED by a heading of its own, one level
      // under the page title the page opens with (My data) — the structure a reader
      // navigating by heading actually travels. Scoped to the page's one
      // landmark, because the console sidebar emits `h2`s of its own BEFORE the
      // page `h1`: an unscoped lookup would let the chrome answer for the page.
      const rows = page.getByRole('region', { name: ROWS_REGION, exact: true })
      await expect(rows).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'My data', exact: true })
      ).toBeVisible()
      await expect(
        page.locator('#admin-surface-content').getByText(ADMIN.name, { exact: true })
      ).toBeVisible()
      await expect(
        rows.getByRole('heading', { level: 2, name: EXPORT_HEADING, exact: true })
      ).toBeVisible()
      await expect(
        rows.getByRole('heading', { level: 2, name: ERASE_HEADING, exact: true })
      ).toBeVisible()

      // AND: the erase CONTROL is actually painted destructive — it is the one
      // irreversible thing on this page, and its tone is what says so before the
      // operator reads a word. base-nova draws a destructive button as a tint,
      // so the role is carried by its INK — the label in the error colour on a
      // faint ground of it (APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007); the export
      // button beside it is written in its own secondary ink, so the two must
      // not compute the same colour, and the erase button must not compute to
      // nothing at all.
      //
      // Read back off the element as the colour role it binds rather than
      // asserted as a class name, for the reason the constants above record: an
      // unminted class emits no rule, so the control draws on the page ground
      // and binds no role while every markup-level check still passes.
      await expectTokenBound(page.locator(ERASE_BUTTON_ID), 'color', DESTRUCTIVE_TOKENS)
      await expectTokenNotBound(page.locator(EXPORT_BUTTON_ID), 'color', DESTRUCTIVE_TOKENS)
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-002: exporting is a config mode:download fetch action to GET /api/account/export (native my-account.json) that ALSO paints a persistent role="status" saying the export is ready',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin on the GDPR page
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/gdpr')

      // The surface is generic config, with no bespoke island host.
      await expect(page.locator('[data-island="admin-gdpr"]')).toHaveCount(0)

      // WHEN: the admin generates an export. The export is a `mode: download` config
      // `fetch` action: it consults the self-service export endpoint AND issues a NATIVE
      // browser download named by `filename` (not a background fetch+toast).
      const exportReq = page.waitForRequest(
        (req) => req.url().includes('/api/account/export') && req.method() === 'GET'
      )
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: EXPORT_BUTTON }).click()

      // THEN: the export endpoint is consulted, the native file saves under the config
      // `filename`, AND the persistent `onSuccess.status` region confirms the export —
      // the download and the status must both fire from the one click
      // (action-onsuccess-client-state-effects: performDownload runs onSuccess too).
      await exportReq
      const file = await download
      expect(file.suggestedFilename()).toBe(EXPORT_FILENAME)
      await expect(page.getByRole('status', { name: EXPORT_STATUS })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-003: requesting an erasure opens a MODAL type-to-confirm role="alertdialog" with a visibly labelled email field — the "Effacer" affordance stays disabled until the operator retypes their OWN email ($session.email), and Escape dismisses it without erasing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin on the GDPR page
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/gdpr')

      // WHEN: the admin requests erasure of their own account
      await page.getByRole('button', { name: ERASE_BUTTON }).click()

      // THEN: a config type-to-confirm gate opens as an `alertdialog` (the destructive
      // erase default) whose accessible NAME is the title and whose body states the
      // irreversibility (S5).
      const confirm = page.getByRole('alertdialog', { name: CONFIRM_TITLE })
      await expect(confirm).toBeVisible()
      await expect(confirm.getByText(/deleted for good\. They can’t be restored\./)).toBeVisible()

      // AND: the gate is MODAL — shadcn's AlertDialog, on the account's one
      // irreversible gesture. Inline, it would sit after the button with the page live
      // around it and focus left on the trigger.
      await expect(confirm).toHaveAttribute('aria-modal', 'true')
      await expect
        .poll(() => confirm.evaluate((dialog) => dialog.contains(document.activeElement)))
        .toBe(true)

      // AND: the email field is labelled in VISIBLE text, not only by an
      // aria-label a sighted operator never reads
      await expect(confirm.getByText(CONFIRM_INPUT, { exact: true })).toBeVisible()

      // AND: the "Effacer" affordance is DISABLED until the type-to-confirm input
      // matches the caller's OWN email — the `input.matchValue: '$session.email'`
      // composition (object-form-confirm-gate contract).
      const confirmButton = confirm.getByRole('button', { name: CONFIRM_LABEL })
      const input = confirm.getByRole('textbox', { name: CONFIRM_INPUT })
      await expect(confirmButton).toBeDisabled()
      await input.fill('someone-else@example.com')
      await expect(confirmButton).toBeDisabled()
      await input.fill(ADMIN.email)
      await expect(confirmButton).toBeEnabled()

      // AND: Escape dismisses the gate without requesting the erasure
      const erasures: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().includes('/api/account/delete')) {
          erasures.push(req.url())
        }
      })
      await page.keyboard.press('Escape')
      await expect(confirm).toBeHidden()
      expect(erasures, 'dismissing the gate requested the erasure').toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-004: confirming the erasure fires a config fetch action POSTing /api/account/delete { confirm: true } and paints a persistent role="status" "Deletion scheduled" — STATUS ONLY (session revoked by design; the pending table is not re-asserted here)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin }) => {
      // GIVEN: a signed-in admin, who is not the app's last one, with the erasure
      // type-to-confirm gate armed
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(KEEPER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/gdpr')
      await awaitPendingTableRead(page)
      await page.getByRole('button', { name: ERASE_BUTTON }).click()
      const confirm = page.getByRole('alertdialog', { name: CONFIRM_TITLE })
      await confirm.getByRole('textbox', { name: CONFIRM_INPUT }).fill(ADMIN.email)

      // WHEN: the admin confirms — the config `fetch` action POSTs the erasure.
      // The wait is on the RESPONSE, armed before the press: the status below is
      // painted by that response, so on a loaded database the status assertion's
      // own timeout must not also be spent waiting for the server.
      const deleteRes = page.waitForResponse(
        (res) => res.url().includes('/api/account/delete') && res.request().method() === 'POST'
      )
      await confirm.getByRole('button', { name: CONFIRM_LABEL }).click()

      // THEN: the POST targets the account-delete endpoint with the `{ confirm: true }`
      // body (scheduling the hard-delete after the 7-day grace, S5), and succeeds...
      const del = await deleteRes
      expect((del.request().postDataJSON() as { confirm?: boolean }).confirm).toBe(true)
      expect(del.ok()).toBe(true)

      // ...AND the persistent `onSuccess.status` region confirms it was scheduled.
      // This is asserted as a STATUS ONLY. Scheduling an erasure REVOKES the caller
      // session (API-ACCOUNT-DELETE-003), so a config pending-table re-read after the
      // write would be an UNAUTHENTICATED read. The pending-table + cancel path is
      // exercised (seeded) in ADMIN-DASHBOARD-GDPR-005; the API state itself is covered
      // by specs/account/pending-erasure.spec.ts.
      await expect(page.getByRole('status', { name: ERASE_STATUS })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-005: a SEEDED pending erasure renders in a generic system-source table (GET /api/account/pending-erasure, relative-time due date); its per-row "Cancel" confirm-gated fetch POSTs { cancel: true } and refetches the table to empty',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin }) => {
      // GIVEN: a signed-in admin who SEEDS a pending erasure via the API. Scheduling
      // (202) REVOKES the session, so the admin signs back in to a fresh session — the
      // valid way to observe the live pending state (mirrors pending-erasure.spec.ts).
      // A second admin stays, so the schedule is not refused as the last admin's.
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(KEEPER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const schedule = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the GDPR page
      await page.goto('/_admin/gdpr')

      // THEN: the pending erasure is a generic system-source `table`, with no bespoke
      // island host.
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
      await expect(page.locator('[data-island="admin-gdpr"]')).toHaveCount(0)

      // AND: the seeded pending row carries the operator's OWN email and a relative-time
      // due date (a signed, locale-aware "dans N j" — always a number).
      const row = page.getByRole('row', { name: new RegExp(ADMIN.email) })
      await expect(row).toBeVisible()
      await expect(row.locator('[data-field="scheduledErasureAt"]')).toContainText(/\d/)

      // WHEN: the admin cancels the pending erasure — the row's config `fetch` action
      // is confirm-gated (a distinct `alertdialog` so the "Annuler" trigger does not
      // collide with the confirm affordance); confirming POSTs the cancel.
      const cancelReq = page.waitForRequest(
        (req) => req.url().includes('/api/account/delete') && req.method() === 'POST'
      )
      await clickRowAction(row, CANCEL_BUTTON)
      const cancelConfirm = page.getByRole('alertdialog', { name: CANCEL_CONFIRM_TITLE })
      await expect(cancelConfirm).toBeVisible()
      await cancelConfirm.getByRole('button', { name: CANCEL_CONFIRM_AFFIRM, exact: true }).click()

      // THEN: the cancel POSTs `{ cancel: true }` (the self-service cancel-during-grace
      // path — it does NOT revoke the session) and the write re-reads the
      // system source, which now returns `{ items: [] }` → the pending row clears.
      const cancel = await cancelReq
      expect((cancel.postDataJSON() as { cancel?: boolean }).cancel).toBe(true)
      await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-008: the erasure row and its confirm say the same thing: scheduled in seven days and cancellable until then, then final, and Cancel sits left of the verb',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a signed-in admin on the GDPR page
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/gdpr')

      // THEN: the row states the grace period, then what follows it
      const main = page.getByRole('main')
      await expect(
        main.getByText('Scheduled in 7 days. You can cancel until then from this page.')
      ).toBeVisible()
      await expect(
        main.getByText(
          'After that, your account and your data are deleted for good. They can’t be restored.'
        )
      ).toBeVisible()

      // WHEN: the admin requests erasure
      await page.getByRole('button', { name: ERASE_BUTTON }).click()
      const confirm = page.getByRole('alertdialog', { name: 'Erase your account?' })

      // THEN: the dialog carries the same two facts, and never the contradiction
      await expect(confirm).toContainText('Scheduled in 7 days')
      await expect(confirm).toContainText('deleted for good')
      await expect(confirm).not.toContainText('permanent and irreversible')

      // AND: Cancel comes first, as in every console confirm
      await expect(confirm.getByRole('button')).toHaveText(['Cancel', 'Request erasure'])
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-009: while an erasure is pending the page offers only Cancel erasure, whose confirm says the account stays, and Request erasure returns once it is cancelled, without a reload',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin }) => {
      // GIVEN: an admin with a pending erasure, another admin keeping the app run
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(KEEPER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const schedule = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the GDPR page
      await page.goto('/_admin/gdpr')
      const row = page.getByRole('row', { name: new RegExp(ADMIN.email) })
      await expect(row).toBeVisible()

      // THEN: a second request is not on offer
      await expect(page.getByRole('button', { name: ERASE_BUTTON })).toHaveCount(0)

      // WHEN: the admin cancels, on a document marked so a reload would show
      await page.evaluate(() => {
        ;(window as unknown as { __gdprMark?: string }).__gdprMark = 'same-document'
      })
      // Cancel erasure sits in the row's action menu, as on every console grid
      await clickRowAction(row, CANCEL_BUTTON)
      const confirm = page.getByRole('alertdialog', { name: 'Cancel your erasure request?' })

      // THEN: the confirm says what stays, and offers a way out that is not the verb
      await expect(confirm).toContainText(
        'Your account and your data stay. You can request erasure again later.'
      )
      await expect(confirm.getByRole('button')).toHaveText(['Back', 'Cancel erasure'])

      // WHEN: the admin confirms
      await confirm.getByRole('button', { name: 'Cancel erasure' }).click()

      // THEN: the request is gone, and erasure can be asked for again — on the
      // same page, without a reload (the button follows the pending grid's read)
      await expect(row).toHaveCount(0)
      await expect(page.getByRole('button', { name: ERASE_BUTTON })).toBeVisible()
      expect(
        await page.evaluate(() => (window as unknown as { __gdprMark?: string }).__gdprMark)
      ).toBe('same-document')
    }
  )

  test(
    'ADMIN-DASHBOARD-GDPR-010: a one-row requests table carries no count line, and a finished export says so in one plain line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin }) => {
      // GIVEN: an admin with one pending erasure, on the GDPR page
      await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
      await createAuthenticatedAdmin(KEEPER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const schedule = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(schedule.status()).toBe(202)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/gdpr')
      await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) })).toBeVisible()

      // THEN: the table embedded in the page does not count its one row
      await expect(page.getByRole('main').getByText(/^1 (request|row|erasure)/)).toHaveCount(0)

      // WHEN: the admin generates an export
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: EXPORT_BUTTON }).click()
      await download

      // THEN: the page confirms it in plain words
      await expect(
        page.getByRole('main').getByText('Export ready. The download has started.')
      ).toBeVisible()
    }
  )

  // ADMIN-DASHBOARD-GDPR-006 is not used: the operator's identity is the session-bound
  // `text` asserted in ADMIN-DASHBOARD-GDPR-001.

  // ==========================================================================
  // REGRESSION (@regression) — ONE optimized self-service workflow over the surface.
  // FUNCTIONAL only — no pixel baseline (see
  // docs/architecture/testing-strategy/19-per-platform-snapshots.md). Single-dialect
  // (the RGPD surface is engine-independent — its config-binding + presentational
  // contract is identical on both engines; the dialect-sensitive export introspection
  // path is locked by the GDPR-007 `eachDialect` probe below). Folds the
  // config-fetch-action mechanics (mode:download filename, POST {confirm}, POST
  // {cancel}) into the export/erase/cancel steps.
  // ==========================================================================
  eachDialect('ADMIN-DASHBOARD-GDPR-REGRESSION', (dialect) => {
    test(
      'ADMIN-DASHBOARD-GDPR-REGRESSION: an admin opens the converted GDPR page (identity email + export/erase/grace), exports their data (mode:download my-account.json + status), requests an erasure (type-to-confirm alertdialog → POST {confirm}) that paints the persistent scheduled status, then re-signs-in to see the pending erasure in the system-source table and cancels it (POST {cancel}) back to empty — self-service, all via generic config',
      { tag: ['@regression', '@domain:admin'] },
      async ({
        startServerWithSchema,
        page,
        signIn,
        createAuthenticatedAdmin,
        request,
        createAuthenticatedUser,
      }) => {
        test.setTimeout(110_000)

        if (dialect === 'postgres') {
          await test.step('ADMIN-DASHBOARD-GDPR-001: the account page is generic config (island gone), the session-bound identity shows the operator email, each action is named by its own h2 under the page title, and the export/erase affordances + the 7-day-grace callout render', async () => {
            await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN })
            // A second admin stays, so ADMIN may schedule their own erasure below.
            await createAuthenticatedAdmin(KEEPER)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/gdpr')
            await expect(page.locator('[data-island="admin-gdpr"]')).toHaveCount(0)
            await expect(page.getByText(ADMIN.email).first()).toBeVisible()
            const rows = page.getByRole('region', { name: ROWS_REGION, exact: true })
            await expect(
              page.getByRole('heading', { level: 1, name: 'My data', exact: true })
            ).toBeVisible()
            await expect(
              page.locator('#admin-surface-content').getByText(ADMIN.name, { exact: true })
            ).toBeVisible()
            await expect(
              rows.getByRole('heading', { level: 2, name: EXPORT_HEADING, exact: true })
            ).toBeVisible()
            await expect(
              rows.getByRole('heading', { level: 2, name: ERASE_HEADING, exact: true })
            ).toBeVisible()
            await expect(page.getByRole('button', { name: EXPORT_BUTTON })).toBeVisible()
            await expect(page.getByRole('button', { name: ERASE_BUTTON })).toBeVisible()
            await expect(page.getByText(GRACE_CALLOUT, { exact: true })).toBeVisible()
            await expect(page.getByText(FINAL_CALLOUT, { exact: true })).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-GDPR-002: exporting fires a mode:download config action (native "my-account.json") over GET /api/account/export and paints the persistent status saying the export is ready', async () => {
            const exportReq = page.waitForRequest(
              (req) => req.url().includes('/api/account/export') && req.method() === 'GET'
            )
            const download = page.waitForEvent('download')
            await page.getByRole('button', { name: EXPORT_BUTTON }).click()
            await exportReq
            const file = await download
            expect(file.suggestedFilename()).toBe(EXPORT_FILENAME)
            await expect(page.getByRole('status', { name: EXPORT_STATUS })).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-GDPR-003 + ADMIN-DASHBOARD-GDPR-004: requesting an erasure opens the type-to-confirm alertdialog gated on $session.email, then confirming POSTs /api/account/delete { confirm: true } and paints the persistent "Deletion scheduled" status (STATUS ONLY — session revoked by design)', async () => {
            await awaitPendingTableRead(page)
            await page.getByRole('button', { name: ERASE_BUTTON }).click()
            const confirm = page.getByRole('alertdialog', { name: CONFIRM_TITLE })
            await expect(confirm).toBeVisible()
            await expect(
              confirm.getByText(/deleted for good\. They can’t be restored\./)
            ).toBeVisible()
            await expect(confirm).toHaveAttribute('aria-modal', 'true')
            await expect(confirm.getByText(CONFIRM_INPUT, { exact: true })).toBeVisible()
            const confirmButton = confirm.getByRole('button', { name: CONFIRM_LABEL })
            await expect(confirmButton).toBeDisabled()
            await confirm.getByRole('textbox', { name: CONFIRM_INPUT }).fill(ADMIN.email)
            await expect(confirmButton).toBeEnabled()
            // Wait on the response that paints the status, armed before the press,
            // so a slow database is waited for here and not inside the status check.
            const deleteRes = page.waitForResponse(
              (res) =>
                res.url().includes('/api/account/delete') && res.request().method() === 'POST'
            )
            await confirmButton.click()
            const del = await deleteRes
            expect((del.request().postDataJSON() as { confirm?: boolean }).confirm).toBe(true)
            expect(del.ok()).toBe(true)
            await expect(page.getByRole('status', { name: ERASE_STATUS })).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-GDPR-005: re-signing in (the prior erasure revoked the session), the pending erasure renders in the system-source table (relative-time due date), and a confirm-gated per-row "Cancel" POSTs { cancel: true } and refetches the table to empty', async () => {
            // The erasure scheduled above REVOKED the session — sign back in to a fresh
            // session to observe the live pending state, then cancel it (cancel does NOT
            // revoke the session, so the refetch-to-empty is valid).
            await signIn({ email: ADMIN.email, password: ADMIN.password })

            // The two things this step assumes, declared. The table renders its
            // `emptyMessage` both when the read returns `{ items: [] }` and when it
            // 401s on a session that did not survive the erasure above — so a missing
            // row below would be indistinguishable from "the erasure was never
            // scheduled" and from "the fresh session cannot read". Reading the source
            // through the page's OWN context (`page.request` shares the browser cookie
            // jar) separates all three: if this fails the cause is auth or data, and
            // only if it PASSES is a missing row a rendering fault.
            const pending = await page.request.get('/api/account/pending-erasure')
            expect(pending.status()).toBe(200)
            expect((await pending.json()).items).toHaveLength(1)

            await page.goto('/_admin/gdpr')
            await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()
            const row = page.getByRole('row', { name: new RegExp(ADMIN.email) })
            await expect(row).toBeVisible()
            await expect(row.locator('[data-field="scheduledErasureAt"]')).toContainText(/\d/)
            const cancelReq = page.waitForRequest(
              (req) => req.url().includes('/api/account/delete') && req.method() === 'POST'
            )
            await clickRowAction(row, CANCEL_BUTTON)
            const cancelConfirm = page.getByRole('alertdialog', { name: CANCEL_CONFIRM_TITLE })
            await cancelConfirm
              .getByRole('button', { name: CANCEL_CONFIRM_AFFIRM, exact: true })
              .click()
            const cancel = await cancelReq
            expect((cancel.postDataJSON() as { cancel?: boolean }).cancel).toBe(true)
            await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) })).toHaveCount(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GDPR-007 ──
        {
          await test.step(`ADMIN-DASHBOARD-GDPR-007: GET /api/account/export returns the caller's own data on ${dialect}`, async () => {
            // GIVEN: an app whose table carries a `created-by` column, so the export's
            // authored-record discovery runs the dialect-sensitive table/column
            // introspection path.
            await startServerWithSchema(
              {
                name: 'gdpr-export-dialect-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'orders',
                    fields: [
                      { id: 1, name: 'total', type: 'number' },
                      { id: 2, name: 'created_by', type: 'created-by' },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )

            // GIVEN: an authenticated user who authored a record
            await createAuthenticatedUser({
              email: 'gdpr-export@example.com',
              password: 'ExportPass123!',
              name: 'Export Subject',
            })
            const created = await request.post('/api/tables/1/records', {
              headers: { 'Content-Type': 'application/json' },
              data: { fields: { total: 42 } },
            })
            expect(created.status()).toBe(201)

            // WHEN: the caller generates a self-service GDPR export of their own data
            const response = await request.get('/api/account/export')

            // THEN: the export succeeds on BOTH dialects and carries the documented
            // payload sections.
            expect(response.status()).toBe(200)
            const body = await response.json()
            expect(body.format).toBe('json')
            expect(body.profile.email).toBe('gdpr-export@example.com')
            expect(Array.isArray(body.sessions)).toBe(true)
            expect(Array.isArray(body.accounts)).toBe(true)
            expect(Array.isArray(body.authoredRecords)).toBe(true)
            // AND: the record the caller authored is surfaced (proving the authored-record
            // discovery + scan ran on the active dialect).
            expect(body.authoredRecords.length).toBeGreaterThanOrEqual(1)
            expect(body.authoredRecords[0].tableSlug).toBe('orders')
          })
        }

        if (dialect === 'postgres') {
          await test.step('ADMIN-DASHBOARD-GDPR-008: the erasure row and its confirm say the same thing: scheduled in seven days and cancellable until then, then final, and Cancel sits left of the verb', async () => {
            // Fresh: the -007 step above left a table this app does not declare
            await startServerWithSchema(gdprApp, { adminBootstrap: ADMIN, freshDatabase: true })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/gdpr')
            const main = page.getByRole('main')
            await expect(
              main.getByText('Scheduled in 7 days. You can cancel until then from this page.')
            ).toBeVisible()
            await expect(
              main.getByText(
                'After that, your account and your data are deleted for good. They can’t be restored.'
              )
            ).toBeVisible()
            await page.getByRole('button', { name: ERASE_BUTTON }).click()
            const confirm = page.getByRole('alertdialog', { name: 'Erase your account?' })
            await expect(confirm).toContainText('Scheduled in 7 days')
            await expect(confirm).toContainText('deleted for good')
            await expect(confirm).not.toContainText('permanent and irreversible')
            await expect(confirm.getByRole('button')).toHaveText(['Cancel', 'Request erasure'])
            await page.keyboard.press('Escape')
          })

          await test.step('ADMIN-DASHBOARD-GDPR-010: a one-row requests table carries no count line, and a finished export says so in one plain line', async () => {
            await createAuthenticatedAdmin(KEEPER)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const schedule = await page.request.post('/api/account/delete', {
              headers: { 'Content-Type': 'application/json' },
              data: { confirm: true },
            })
            expect(schedule.status()).toBe(202)
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/gdpr')
            await expect(page.getByRole('row', { name: new RegExp(ADMIN.email) })).toBeVisible()
            await expect(page.getByRole('main').getByText(/^1 (request|row|erasure)/)).toHaveCount(
              0
            )
            const download = page.waitForEvent('download')
            await page.getByRole('button', { name: EXPORT_BUTTON }).click()
            await download
            await expect(
              page.getByRole('main').getByText('Export ready. The download has started.')
            ).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-GDPR-009: while an erasure is pending the page offers only Cancel erasure, whose confirm says the account stays, and Request erasure returns once it is cancelled, without a reload', async () => {
            // Same boot and session as the step above, whose erasure is still pending
            const row = page.getByRole('row', { name: new RegExp(ADMIN.email) })
            await expect(row).toBeVisible()
            await expect(page.getByRole('button', { name: ERASE_BUTTON })).toHaveCount(0)
            await page.evaluate(() => {
              ;(window as unknown as { __gdprMark?: string }).__gdprMark = 'same-document'
            })
            await clickRowAction(row, CANCEL_BUTTON)
            const confirm = page.getByRole('alertdialog', { name: 'Cancel your erasure request?' })
            await expect(confirm).toContainText(
              'Your account and your data stay. You can request erasure again later.'
            )
            await expect(confirm.getByRole('button')).toHaveText(['Back', 'Cancel erasure'])
            await confirm.getByRole('button', { name: 'Cancel erasure' }).click()
            await expect(row).toHaveCount(0)
            await expect(page.getByRole('button', { name: ERASE_BUTTON })).toBeVisible()
            expect(
              await page.evaluate(() => (window as unknown as { __gdprMark?: string }).__gdprMark)
            ).toBe('same-document')
          })
        }
      }
    )
  })
})

// The config-action mechanics ARE the export/erase/cancel behaviours, so they are
// asserted in the core specs above: `-002` the mode:download filename, `-004` the
// confirm-gated POST {confirm}, and `-005` the confirm-gated POST {cancel}.

// -- CROSS-DIALECT (@regression) — the GDPR self-service EXPORT works on the
// zero-config SQLite default as well as on Postgres.
//
// The export's authored-record discovery enumerates which app tables carry a
// `created-by` column, and that introspection differs per engine (`information_schema`
// is Postgres-only). Every browser @spec above boots the default Postgres engine and
// says nothing about SQLite.
//
// This `eachDialect` probe drives `GET /api/account/export` at the API level on BOTH
// `[postgres]` and `[sqlite]`. The app declares a table WITH a `created-by` column so
// the introspection path runs. It asserts the export returns 200 with the documented
// payload shape (profile + sessions + accounts + authoredRecords) on either engine. --
eachDialect(
  'US-ADMIN-DASHBOARD-GDPR: self-service export works on both database dialects',
  (dialect) => {
    test(
      `ADMIN-DASHBOARD-GDPR-007: GET /api/account/export returns the caller's own data on ${dialect}`,
      { tag: ['@spec', '@domain:admin'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: an app whose table carries a `created-by` column, so the export's
        // authored-record discovery runs the dialect-sensitive table/column
        // introspection path.
        await startServerWithSchema(
          {
            name: 'gdpr-export-dialect-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'orders',
                fields: [
                  { id: 1, name: 'total', type: 'number' },
                  { id: 2, name: 'created_by', type: 'created-by' },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // GIVEN: an authenticated user who authored a record
        await createAuthenticatedUser({
          email: 'gdpr-export@example.com',
          password: 'ExportPass123!',
          name: 'Export Subject',
        })
        const created = await request.post('/api/tables/1/records', {
          headers: { 'Content-Type': 'application/json' },
          data: { fields: { total: 42 } },
        })
        expect(created.status()).toBe(201)

        // WHEN: the caller generates a self-service GDPR export of their own data
        const response = await request.get('/api/account/export')

        // THEN: the export succeeds on BOTH dialects and carries the documented payload
        // sections.
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.format).toBe('json')
        expect(body.profile.email).toBe('gdpr-export@example.com')
        expect(Array.isArray(body.sessions)).toBe(true)
        expect(Array.isArray(body.accounts)).toBe(true)
        expect(Array.isArray(body.authoredRecords)).toBe(true)
        // AND: the record the caller authored is surfaced (proving the authored-record
        // discovery + scan ran on the active dialect).
        expect(body.authoredRecords.length).toBeGreaterThanOrEqual(1)
        expect(body.authoredRecords[0].tableSlug).toBe('orders')
      }
    )
  }
)
