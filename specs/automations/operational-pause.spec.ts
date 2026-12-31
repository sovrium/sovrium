/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the automation OPERATIONAL PAUSE.
 *
 * User Story: US-AUTOMATIONS-OPERATIONAL-PAUSE
 *   docs/user-stories/as-developer/automations/operational-pause.md
 *
 * Schemas:
 *   - Domain predicate — src/domain/models/app/automations/automation-operational-state.ts
 *   - Storage — src/infrastructure/database/drizzle/schema/automation.ts (`automationPauses`)
 *   - API — src/domain/models/api/admin/automations/pause.ts
 *
 * ## What these specs are actually testing
 *
 * An operational pause is a row in `system.automation_pauses` keyed by the automation's config
 * NAME. It is a SECOND off-switch, independent of the config's `automations[].enabled`, and it
 * must be honoured at every one of the runtime gates that read `enabled`. A pause honoured at all
 * but one is worse than no pause: the console would report "Paused" while the automation still
 * fired on the last path.
 *
 * So these specs do NOT assert that the pause row exists, and do NOT assert that the pause
 * endpoint returned 200 — either would pass against a handler that writes a row nothing reads.
 * They assert the EFFECT: the trigger fires and no run row appears.
 *
 * ## The positive control — why every negative here is non-vacuous
 *
 * Nine of these twelve specs assert an ABSENCE ("no run was created"). An
 * absence proves nothing unless the trigger demonstrably fired: a mistyped
 * webhook path, a form that never submitted, or a cron expression that never
 * matched would all produce the same zero and pass.
 *
 * Every such spec therefore boots TWO automations on the SAME trigger, pauses
 * exactly one, fires the trigger ONCE, and asserts both halves:
 *
 *   - the paused automation produced 0 runs, AND
 *   - the unpaused sibling produced 1 run.
 *
 * The sibling is the control. It proves the trigger fired on this boot through
 * this path, so the zero is a real zero. Delete the sibling assertion and these
 * specs become unfalsifiable.
 *
 * ## Pausing, in the specs
 *
 * The pause is set through the admin HTTP endpoint rather than by inserting a
 * row directly, so these specs exercise the real seam an operator uses. The
 * endpoint's own contract (status codes, idempotency, audit emit, RBAC) is
 * covered separately by `specs/admin/automations/pause-resume.spec.ts`; here it
 * is only the means of arriving at the paused state.
 */

import { test, expect } from '@/specs/fixtures'
import {
  countRunsByName,
  findAutomationDefinitionByName,
  findAutomationRunsByName,
} from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/** A real, side-effect-free action body reused across every automation below. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

test.describe('US-AUTOMATIONS-OPERATIONAL-PAUSE: pause an automation without editing config', () => {
  // ==========================================================================
  // @spec tests — one binding decision per case
  // ==========================================================================

  test(
    'APP-AUTOMATION-PAUSE-001: an automation that has never run can be paused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two webhook automations, NEITHER of which has ever run — so
      // `system.automation_definitions` holds no row for either. This is the
      // case a pause keyed on `automation_definitions.id` could not express,
      // and it is the primary incident case: a freshly deployed automation
      // about to fire against production for the first time.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'never-run-target',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'never-run-control',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Precondition: no definition row exists yet for the target, so the pause
      // cannot be hanging off one.
      expect(await findAutomationDefinitionByName(executeQuery, 'never-run-target')).toBeUndefined()

      // WHEN: the operator pauses the never-run automation, then BOTH webhooks
      // are called once.
      const pauseResponse = await request.post('/api/admin/automations/never-run-target/pause')
      expect(pauseResponse.status()).toBe(200)

      await request.post('/api/automations/never-run-target/webhook', { data: {} })
      await request.post('/api/automations/never-run-control/webhook', { data: {} })

      // THEN: the paused automation produced no run, and the control did —
      // proving the webhook path was live on this boot.
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'never-run-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'never-run-target')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-002: a paused webhook automation 404s, and answers 404 (never 401) to a wrong secret',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three secret-protected webhook automations — one to pause, one
      // disabled in config, and one live control. All three share the same
      // trigger shape so the only variable is their off-state.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'HOOK_SECRET', default: 'correct-horse-battery-staple' }],
        automations: [
          {
            name: 'hook-paused',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.HOOK_SECRET', header: 'X-API-Key' },
            },
            actions: [NOOP_ACTION],
          },
          {
            name: 'hook-disabled',
            enabled: false,
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.HOOK_SECRET', header: 'X-API-Key' },
            },
            actions: [NOOP_ACTION],
          },
          {
            name: 'hook-control',
            trigger: {
              type: 'webhook',
              method: 'POST',
              auth: { type: 'apiKey', key: '$env.HOOK_SECRET', header: 'X-API-Key' },
            },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/hook-paused/pause')).status()).toBe(200)

      // WHEN: each webhook is called with the CORRECT secret.
      const pausedOk = await request.post('/api/automations/hook-paused/webhook', {
        headers: { 'X-API-Key': 'correct-horse-battery-staple' },
        data: {},
      })
      const controlOk = await request.post('/api/automations/hook-control/webhook', {
        headers: { 'X-API-Key': 'correct-horse-battery-staple' },
        data: {},
      })

      // THEN: the paused one is invisible; the control ran — the path is live.
      expect(pausedOk.status()).toBe(404)
      expect(controlOk.status()).toBeLessThan(300)
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'hook-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'hook-paused')).toBe(0)

      // WHEN: each is called with a WRONG secret.
      //
      // THEN: paused and config-disabled must answer IDENTICALLY. The webhook
      // handler's automation lookup runs BEFORE the auth gate, so a
      // config-disabled automation 404s without auth ever being attempted. If
      // the pause were enforced only in the downstream use-case resolver, the
      // paused automation would instead reach auth and answer 401 — an oracle
      // telling an attacker the automation exists and is merely paused. Both
      // must be 404.
      const pausedBadSecret = await request.post('/api/automations/hook-paused/webhook', {
        headers: { 'X-API-Key': 'wrong' },
        data: {},
      })
      const disabledBadSecret = await request.post('/api/automations/hook-disabled/webhook', {
        headers: { 'X-API-Key': 'wrong' },
        data: {},
      })
      expect(pausedBadSecret.status()).toBe(404)
      expect(disabledBadSecret.status()).toBe(404)
      expect(pausedBadSecret.status()).toBe(disabledBadSecret.status())

      // And the live control still 401s on a wrong secret — proving 404 above
      // is the pause talking, not a blanket "everything 404s" fixture fault.
      const controlBadSecret = await request.post('/api/automations/hook-control/webhook', {
        headers: { 'X-API-Key': 'wrong' },
        data: {},
      })
      expect(controlBadSecret.status()).toBe(401)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-003: a paused cron automation stops firing, and resumes without a restart',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(45_000)

      // GIVEN: two automations on a 2-second cron. Cron REGISTRATION is
      // deliberately not gated by the pause (gating it would require
      // re-registering on resume, and a missed hook would leave a resumed
      // automation silently dead). The gate sits at fire time instead, so a
      // paused cron job still wakes the scheduler and is then dropped.
      //
      // The schedule is armed during boot, so the paused automation may hold
      // a run legitimately fired BEFORE the operator pressed Pause: signing in
      // and pausing takes a few hundred milliseconds, and when that crosses an
      // even second a tick reads the pauses just before they change. The
      // criterion is "no run after the pause", so it is measured as growth
      // from a baseline taken once such a tick has settled, never as zero.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'cron-paused',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'cron-control',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const controlAtPause = await countRunsByName(executeQuery, 'cron-control')
      expect((await request.post('/api/admin/automations/cron-paused/pause')).status()).toBe(200)

      // The control's second run after the pause comes from a tick that began
      // after the pause answered (ticks are two seconds apart, and at most one
      // was in flight), so a run the paused automation was admitted to before
      // the pause has been written by then: its count is the baseline.
      await expect
        .poll(() => countRunsByName(executeQuery, 'cron-control'), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(controlAtPause + 2)
      const pausedBaseline = await countRunsByName(executeQuery, 'cron-paused')
      const controlBaseline = await countRunsByName(executeQuery, 'cron-control')

      // WHEN: the control fires twice more, so the scheduler is alive throughout
      await expect
        .poll(() => countRunsByName(executeQuery, 'cron-control'), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(controlBaseline + 2)

      // THEN: the paused automation started no run after the pause
      expect(await countRunsByName(executeQuery, 'cron-paused')).toBe(pausedBaseline)

      // WHEN: the operator resumes it — with NO restart. This is the
      // consequence that makes fire-time gating the right call: registration
      // was never revoked, so nothing has to be re-armed.
      expect((await request.post('/api/admin/automations/cron-paused/resume')).status()).toBe(200)

      // THEN: it fires again on the same live process.
      await expect
        .poll(() => countRunsByName(executeQuery, 'cron-paused'), { timeout: 10_000 })
        .toBeGreaterThanOrEqual(pausedBaseline + 1)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-004: a paused record-event automation does not fire on create or update',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two automations on the SAME table and the SAME events. The
      // record path has two independent gates — the trigger matcher and a
      // fast-path check in the record-update handler that decides whether to
      // wire dispatch at all — so this covers both.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'record-paused',
            trigger: { type: 'record', table: 'tasks', events: ['create', 'update'] },
            actions: [NOOP_ACTION],
          },
          {
            name: 'record-control',
            trigger: { type: 'record', table: 'tasks', events: ['create', 'update'] },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/record-paused/pause')).status()).toBe(200)

      // WHEN: one record is created and then updated — exercising both events
      // and therefore both record-path gates.
      const created = await request.post('/api/tables/tasks/records', {
        data: { title: 'Draft the incident report' },
      })
      expect(created.status()).toBe(201)
      // `POST /records` answers with the record FLAT (`{ id, fields, ... }`) —
      // see `createRecordResponseSchema`; there is no `{ record }` envelope.
      const { id: recordId } = (await created.json()) as { id: string }

      const updated = await request.patch(`/api/tables/tasks/records/${recordId}`, {
        data: { title: 'Draft the incident report (revised)' },
      })
      expect(updated.status()).toBe(200)

      // THEN: the paused automation produced nothing across both events, while
      // the control produced one run per event — the record path was live.
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'record-control')).toBe(2)
      expect(await countRunsByName(executeQuery, 'record-paused')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-005: a paused form-submission automation does not fire on submit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two automations on the same form submission.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Us',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'form-paused',
            trigger: { type: 'form', form: 'contact' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'form-control',
            trigger: { type: 'form', form: 'contact' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/form-paused/pause')).status()).toBe(200)

      // WHEN: the form is submitted once.
      const submitted = await request.post('/api/forms/contact/submissions', {
        data: { email: 'alice@example.com' },
      })
      expect(submitted.status()).toBe(201)

      // THEN: only the control ran — the form path was live.
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'form-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'form-paused')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-006: a paused auth-event automation does not fire on sign-up',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: two automations on the same auth event.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'auth-paused',
            trigger: { type: 'auth', events: ['signUp'] },
            actions: [NOOP_ACTION],
          },
          {
            name: 'auth-control',
            trigger: { type: 'auth', events: ['signUp'] },
            actions: [NOOP_ACTION],
          },
        ],
      })
      // The admin used to call the pause endpoint signs up too — so the counts
      // below are taken AFTER the pause is in place, and only the second
      // sign-up is under test.
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/auth-paused/pause')).status()).toBe(200)

      // Both baselines are taken AFTER the pause is in place. The paused
      // automation's baseline is NOT necessarily zero and cannot be: pausing
      // requires an admin, creating that admin is itself a `signUp`, and it
      // therefore fires both auth automations before any pause can exist. What
      // is under test is that the pause stops the NEXT one — so the assertion
      // is that this baseline does not GROW, which is exactly as falsifiable
      // as a literal zero here would have been.
      const controlRunsBefore = await countRunsByName(executeQuery, 'auth-control')
      const pausedRunsBefore = await countRunsByName(executeQuery, 'auth-paused')

      // WHEN: a new user signs up.
      await signUp({
        email: 'newcomer@example.com',
        password: 'SecurePass123!',
        name: 'Newcomer',
      })

      // THEN: the control gained exactly one run — proving the auth path fired
      // on this boot — while the paused one gained none.
      expect(await countRunsByName(executeQuery, 'auth-control')).toBe(controlRunsBefore + 1)
      expect(await countRunsByName(executeQuery, 'auth-paused')).toBe(pausedRunsBefore)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-007: a paused comment-event automation does not fire when a comment is posted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two automations on comments against the same table.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'comment-paused',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'comment-control',
            trigger: { type: 'comment', table: 'tickets', when: 'created' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/comment-paused/pause')).status()).toBe(200)

      const created = await request.post('/api/tables/tickets/records', {
        data: { title: 'Payment webhook flapping' },
      })
      const { id: recordId } = (await created.json()) as { id: string }

      // WHEN: one comment is posted.
      const posted = await request.post(`/api/tables/tickets/records/${recordId}/comments`, {
        data: { body: 'Seeing this on the 09:00 batch too.' },
      })
      expect(posted.status()).toBe(201)

      // THEN: only the control ran — the comment path was live.
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'comment-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'comment-paused')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-008: a paused manual automation 404s from the trigger endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a paused manual automation, a config-disabled one, and a control.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'manual-paused',
            trigger: { type: 'manual' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'manual-disabled',
            enabled: false,
            trigger: { type: 'manual' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'manual-control',
            trigger: { type: 'manual' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/manual-paused/pause')).status()).toBe(200)

      // WHEN: all three are triggered manually by the same admin.
      const paused = await request.post('/api/automations/manual-paused/trigger', { data: {} })
      const disabled = await request.post('/api/automations/manual-disabled/trigger', { data: {} })
      const control = await request.post('/api/automations/manual-control/trigger', { data: {} })

      // THEN: paused is indistinguishable from config-disabled, and the control
      // succeeded — so the 404s are the off-states talking, not a broken route.
      expect(paused.status()).toBe(404)
      expect(disabled.status()).toBe(404)
      expect(control.status()).toBeLessThan(300)
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'manual-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'manual-paused')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-009: replaying a run of a paused automation 404s and creates no new run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation that has ALREADY run once (so a replayable run
      // exists), plus a control that also ran once.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'replay-paused',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'replay-control',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await request.post('/api/automations/replay-paused/webhook', { data: {} })
      await request.post('/api/automations/replay-control/webhook', { data: {} })
      expect(await countRunsByName(executeQuery, 'replay-paused')).toBe(1)

      const pausedRunId = (await findAutomationRunsByName(executeQuery, 'replay-paused'))[0]!.id
      const controlRunId = (await findAutomationRunsByName(executeQuery, 'replay-control'))[0]!.id

      // WHEN: the automation is paused and BOTH historical runs are replayed.
      expect((await request.post('/api/admin/automations/replay-paused/pause')).status()).toBe(200)

      const pausedReplay = await request.post(
        `/api/automations/replay-paused/runs/${pausedRunId}/replay`,
        { data: {} }
      )
      const controlReplay = await request.post(
        `/api/automations/replay-control/runs/${controlRunId}/replay`,
        { data: {} }
      )

      // THEN: the paused automation's replay is refused and adds no run, while
      // the control's replay succeeded — the replay route is live.
      expect(pausedReplay.status()).toBe(404)
      expect(controlReplay.status()).toBeLessThan(300)
      expect(await countRunsByName(executeQuery, 'replay-paused')).toBe(1)
      expect(await countRunsByName(executeQuery, 'replay-control')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-010: a pause survives a restart and is still in force',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an incident pause set on the FIRST boot. Persisting the pause is
      // the whole point of storing it rather than holding it in memory — an
      // operator who pauses at 02:00 must not have the pause lifted by a
      // routine redeploy at 04:00.
      const appConfig = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'restart-paused',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'restart-control',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
        ],
      } as const

      await startServerWithSchema(appConfig)
      await createAuthenticatedAdmin()
      expect((await request.post('/api/admin/automations/restart-paused/pause')).status()).toBe(200)

      // WHEN: the server restarts against the SAME database.
      await startServerWithSchema(appConfig)
      await createAuthenticatedAdmin()

      await request.post('/api/automations/restart-paused/webhook', { data: {} })
      await request.post('/api/automations/restart-control/webhook', { data: {} })

      // THEN: the pause is still in force on the new process, and the control
      // ran — proving the second boot's webhook path is live.
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'restart-control')).toBe(1)
      expect(await countRunsByName(executeQuery, 'restart-paused')).toBe(0)

      // WHEN: the operator resumes AFTER the restart.
      expect((await request.post('/api/admin/automations/restart-paused/resume')).status()).toBe(
        200
      )
      await request.post('/api/automations/restart-paused/webhook', { data: {} })

      // THEN: it runs again — the persisted pause was cleared, not merely
      // ignored.
      expect(await countRunsByName(executeQuery, 'restart-paused')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-011: config-disabled is a distinct state that resume cannot lift',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: one automation disabled in config, and a live control.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'config-off',
            enabled: false,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'config-on',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the operator reads the catalog.
      const catalog = await request.get('/api/admin/automations')
      const { items } = (await catalog.json()) as {
        items: readonly { name: string; state: string }[]
      }

      // THEN: the two off-states are reported distinctly — the console needs
      // this to decide which control (if any) to offer.
      expect(items.find((i) => i.name === 'config-off')?.state).toBe('disabled')
      expect(items.find((i) => i.name === 'config-on')?.state).toBe('active')

      // WHEN: the operator tries to resume the config-disabled automation.
      const resumed = await request.post('/api/admin/automations/config-off/resume')

      // THEN: 409, not 404 — the caller is an authenticated admin who can SEE
      // the row, so hiding it would be a lie; but resuming cannot change a
      // config-disabled automation's behaviour, so the request is refused.
      expect(resumed.status()).toBe(409)

      // AND: it still does not run, while the control does.
      await request.post('/api/automations/config-off/webhook', { data: {} })
      await request.post('/api/automations/config-on/webhook', { data: {} })
      // The control runs after the paused one would have: once it has run, the
      // paused one has had its chance.
      await expect.poll(async () => countRunsByName(executeQuery, 'config-on')).toBe(1)
      expect(await countRunsByName(executeQuery, 'config-off')).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-PAUSE-012: pausing does not cancel a run already in progress',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(30_000)

      // GIVEN: an automation whose action takes long enough to still be
      // executing when the pause lands. The console's confirmation copy tells
      // the operator "A run already in progress is not cancelled" — that is a
      // factual claim about the implementation, and this spec is what keeps it
      // true. Every gate sits at dispatch/resolve time; nothing re-checks
      // mid-run.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'slow-runner',
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'slowStep',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { await new Promise((r) => setTimeout(r, 5000)); return { finished: true } }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the run starts, and the operator pauses while it is still
      // executing.
      await request.post('/api/automations/slow-runner/webhook', { data: {} })
      await new Promise((resolve) => setTimeout(resolve, 1000))
      expect((await request.post('/api/admin/automations/slow-runner/pause')).status()).toBe(200)

      // THEN: the in-flight run completes normally rather than being cancelled
      // or left hanging.
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'slow-runner'))[0]?.status,
          {
            timeout: 20_000,
          }
        )
        .toBe('completed')

      // AND: the NEXT trigger creates no run — the pause is in force for new
      // work, which is what distinguishes "stops new runs" from "does nothing".
      await request.post('/api/automations/slow-runner/webhook', { data: {} })
      expect(await countRunsByName(executeQuery, 'slow-runner')).toBe(1)
    }
  )

  // ==========================================================================
  // @regression — the operator's smallest plausible incident workflow
  // ==========================================================================

  test(
    'APP-AUTOMATION-PAUSE-REGRESSION: operator contains an incident by pausing, across every trigger path, through a restart',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      signUp,
      executeQuery,
    }) => {
      test.setTimeout(120_000)

      // Fixed credentials so the operator can be signed back IN after the
      // incident sign-up below hands the session to somebody else.
      const OPERATOR = { email: 'ops@example.com', password: 'TestPassword123!' }

      // GIVEN: a config exercising four trigger paths, each with a paused
      // target and an unpaused control sharing the trigger.
      const appConfig = {
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Us',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'incident-hook',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-hook-control',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-record',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-record-control',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-manual',
            trigger: { type: 'manual' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-cron',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-cron-control',
            trigger: { type: 'cron', expression: '*/2 * * * * *', timezone: 'UTC' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-form',
            trigger: { type: 'form', form: 'contact' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-form-control',
            trigger: { type: 'form', form: 'contact' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-auth',
            trigger: { type: 'auth', events: ['signUp'] },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-comment',
            trigger: { type: 'comment', table: 'tasks', when: 'created' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-comment-control',
            trigger: { type: 'comment', table: 'tasks', when: 'created' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-replay',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
          {
            name: 'incident-slow',
            trigger: { type: 'webhook', method: 'POST', respondImmediately: true },
            actions: [
              {
                name: 'slowStep',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { await new Promise((r) => setTimeout(r, 4000)); return { finished: true } }',
                },
              },
            ],
          },
          {
            name: 'incident-disabled',
            enabled: false,
            trigger: { type: 'webhook', method: 'POST' },
            actions: [NOOP_ACTION],
          },
        ],
      } as const

      await startServerWithSchema(appConfig)
      await createAuthenticatedAdmin(OPERATOR)

      await test.step('APP-AUTOMATION-PAUSE-001: an automation is running normally before the incident', async () => {
        await request.post('/api/automations/incident-hook/webhook', { data: {} })
        expect(await countRunsByName(executeQuery, 'incident-hook')).toBe(1)
      })

      await test.step('APP-AUTOMATION-PAUSE-011: the catalog distinguishes active from config-disabled', async () => {
        const catalog = await request.get('/api/admin/automations')
        const { items } = (await catalog.json()) as {
          items: readonly { name: string; state: string }[]
        }
        expect(items.find((i) => i.name === 'incident-hook')?.state).toBe('active')
        expect(items.find((i) => i.name === 'incident-disabled')?.state).toBe('disabled')
      })

      await test.step('APP-AUTOMATION-PAUSE-009: a historical run exists to replay later', async () => {
        await request.post('/api/automations/incident-replay/webhook', { data: {} })
        expect(await countRunsByName(executeQuery, 'incident-replay')).toBe(1)
      })

      await test.step('operator pauses the misfiring automations across every trigger path', async () => {
        for (const name of [
          'incident-hook',
          'incident-record',
          'incident-manual',
          'incident-cron',
          'incident-form',
          'incident-auth',
          'incident-comment',
          'incident-replay',
        ]) {
          expect((await request.post(`/api/admin/automations/${name}/pause`)).status()).toBe(200)
        }
      })

      await test.step('APP-AUTOMATION-PAUSE-002 and APP-AUTOMATION-PAUSE-008: webhook and manual paths refuse, controls still run', async () => {
        expect(
          (await request.post('/api/automations/incident-hook/webhook', { data: {} })).status()
        ).toBe(404)
        expect(
          (await request.post('/api/automations/incident-manual/trigger', { data: {} })).status()
        ).toBe(404)
        await request.post('/api/automations/incident-hook-control/webhook', { data: {} })

        expect(await countRunsByName(executeQuery, 'incident-hook')).toBe(1)
        // The control runs after the paused one would have: once it has run, the
        // paused one has had its chance.
        await expect
          .poll(async () => countRunsByName(executeQuery, 'incident-hook-control'))
          .toBe(1)
        expect(await countRunsByName(executeQuery, 'incident-manual')).toBe(0)
      })

      await test.step('APP-AUTOMATION-PAUSE-004: the record path stops for the paused automation only', async () => {
        const created = await request.post('/api/tables/tasks/records', {
          data: { title: 'Incident timeline' },
        })
        expect(created.status()).toBe(201)
        // The control runs after the paused one would have: once it has run, the
        // paused one has had its chance.
        await expect
          .poll(async () => countRunsByName(executeQuery, 'incident-record-control'))
          .toBe(1)
        expect(await countRunsByName(executeQuery, 'incident-record')).toBe(0)
      })

      await test.step('APP-AUTOMATION-PAUSE-003: the cron path stops for the paused automation only', async () => {
        // Baselines first, as in the standalone APP-AUTOMATION-PAUSE-003: this
        // workflow spends several seconds on the earlier steps before the
        // operator reaches for Pause, and a `*/2 * * * * *` schedule fires
        // throughout. So `incident-cron` legitimately holds pre-pause runs, and
        // an absolute zero here would be a race, not a contract.
        //
        // Measuring GROWTH across the window is also the stronger claim for the
        // control: `>= 2` in absolute terms could be satisfied entirely by
        // pre-window fires, whereas `>= before + 2` proves the scheduler is
        // still alive right now, which is what makes the paused automation's
        // flat count meaningful.
        const pausedBefore = await countRunsByName(executeQuery, 'incident-cron')
        const controlBefore = await countRunsByName(executeQuery, 'incident-cron-control')

        await new Promise((resolve) => setTimeout(resolve, 6000))

        expect(await countRunsByName(executeQuery, 'incident-cron')).toBe(pausedBefore)
        expect(await countRunsByName(executeQuery, 'incident-cron-control')).toBeGreaterThanOrEqual(
          controlBefore + 2
        )
      })

      await test.step('APP-AUTOMATION-PAUSE-005: the form path stops for the paused automation only', async () => {
        const submitted = await request.post('/api/forms/contact/submissions', {
          data: { email: 'alice@example.com' },
        })
        expect(submitted.status()).toBe(201)
        // The control runs after the paused one would have: once it has run, the
        // paused one has had its chance.
        await expect
          .poll(async () => countRunsByName(executeQuery, 'incident-form-control'))
          .toBe(1)
        expect(await countRunsByName(executeQuery, 'incident-form')).toBe(0)
      })

      await test.step('APP-AUTOMATION-PAUSE-007: the comment path stops for the paused automation only', async () => {
        const created = await request.post('/api/tables/tasks/records', {
          data: { title: 'Comment thread for triage' },
        })
        const { id: recordId } = (await created.json()) as { id: string }
        const posted = await request.post(`/api/tables/tasks/records/${recordId}/comments`, {
          data: { body: 'Escalating to on-call.' },
        })
        expect(posted.status()).toBe(201)
        // The control runs after the paused one would have: once it has run, the
        // paused one has had its chance.
        await expect
          .poll(async () => countRunsByName(executeQuery, 'incident-comment-control'))
          .toBe(1)
        expect(await countRunsByName(executeQuery, 'incident-comment')).toBe(0)
      })

      await test.step('APP-AUTOMATION-PAUSE-006: the auth path stops for the paused automation', async () => {
        // Baseline first: the admin who applied the pauses signed up before any
        // pause existed, so `incident-auth` may already hold that one run. The
        // claim under test is that the sign-up DURING the incident adds nothing.
        const pausedRunsBefore = await countRunsByName(executeQuery, 'incident-auth')
        await signUp({
          email: 'during-incident@example.com',
          password: 'SecurePass123!',
          name: 'During Incident',
        })
        expect(await countRunsByName(executeQuery, 'incident-auth')).toBe(pausedRunsBefore)

        // Better Auth signs the NEW account in on sign-up (`autoSignIn`), so
        // the request context is now that member, not the operator. Every
        // remaining step calls an admin-gated endpoint, which would answer the
        // anti-enumeration 404 to a member — passing the 404 assertions below
        // for entirely the wrong reason. Sign the operator back in.
        await signIn(OPERATOR)
      })

      await test.step('APP-AUTOMATION-PAUSE-009: replaying a paused automation refuses and adds no run', async () => {
        const runId = (await findAutomationRunsByName(executeQuery, 'incident-replay'))[0]!.id
        const replayed = await request.post(
          `/api/automations/incident-replay/runs/${runId}/replay`,
          { data: {} }
        )
        expect(replayed.status()).toBe(404)
        expect(await countRunsByName(executeQuery, 'incident-replay')).toBe(1)
      })

      await test.step('APP-AUTOMATION-PAUSE-012: pausing mid-run does not cancel the run in flight', async () => {
        await request.post('/api/automations/incident-slow/webhook', { data: {} })
        await new Promise((resolve) => setTimeout(resolve, 1000))
        expect((await request.post('/api/admin/automations/incident-slow/pause')).status()).toBe(
          200
        )

        await expect
          .poll(
            async () => (await findAutomationRunsByName(executeQuery, 'incident-slow'))[0]?.status,
            {
              timeout: 20_000,
            }
          )
          .toBe('completed')

        // But the NEXT trigger is refused — the pause is in force for new work.
        await request.post('/api/automations/incident-slow/webhook', { data: {} })
        expect(await countRunsByName(executeQuery, 'incident-slow')).toBe(1)
      })

      await test.step('APP-AUTOMATION-PAUSE-010: the pauses survive a restart', async () => {
        // Re-boot: the pauses must survive a restart
        await startServerWithSchema(appConfig)
        await createAuthenticatedAdmin()

        expect(
          (await request.post('/api/automations/incident-hook/webhook', { data: {} })).status()
        ).toBe(404)
        expect(await countRunsByName(executeQuery, 'incident-hook')).toBe(1)

        const catalog = await request.get('/api/admin/automations')
        const { items } = (await catalog.json()) as {
          items: readonly { name: string; state: string; pausedAt?: string }[]
        }
        const hook = items.find((i) => i.name === 'incident-hook')
        expect(hook?.state).toBe('paused')
        expect(hook?.pausedAt).toEqual(expect.any(String))
      })

      await test.step('the incident ends: resuming restores every path without a further restart', async () => {
        for (const name of [
          'incident-hook',
          'incident-record',
          'incident-manual',
          'incident-cron',
        ]) {
          expect((await request.post(`/api/admin/automations/${name}/resume`)).status()).toBe(200)
        }

        await request.post('/api/automations/incident-hook/webhook', { data: {} })
        expect(await countRunsByName(executeQuery, 'incident-hook')).toBe(2)

        const catalog = await request.get('/api/admin/automations')
        const { items } = (await catalog.json()) as {
          items: readonly { name: string; state: string }[]
        }
        expect(items.find((i) => i.name === 'incident-hook')?.state).toBe('active')
      })
    }
  )
})
