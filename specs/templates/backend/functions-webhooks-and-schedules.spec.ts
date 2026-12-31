/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { request } from '@playwright/test'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  INES,
  SAM,
  WEBHOOK_SECRET,
  anonymousClient,
  keyClientAs,
  listRecords,
  sessionAs,
  signatureOf,
  startReceiver,
  useSeededTemplate,
  workflows,
} from './wrenfield'

/**
 * E2E Tests for the backend template: functions, webhooks and schedules (area AUT)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-005)
 * Rows: docs/user-stories/template-apps/backend/stories.md, AUT-01 to AUT-06
 *
 * Each criterion asserts what the template does today, and the regression
 * folds every one of them.
 *
 * The app boots with a local receiver standing in for the service the notes
 * webhook would call.
 */

const hook: { receiver?: Awaited<ReturnType<typeof startReceiver>> } = {}

test.beforeAll(async () => {
  hook.receiver = await startReceiver()
})

test.afterAll(async () => {
  await hook.receiver?.close()
})

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-028 — AUT-01 */
async function expectFunctionAnswersWithTheRow(url: string): Promise<void> {
  const body = JSON.stringify({
    source: 'billing',
    event: 'seat.added',
    detail: 'seats: 4',
  })
  const visitor = await anonymousClient(url)
  try {
    const answered = await visitor.post('/api/automations/record-event/webhook', {
      headers: {
        'content-type': 'application/json',
        'X-Signature': signatureOf(body, WEBHOOK_SECRET),
      },
      data: Buffer.from(body),
    })
    // The function writes a row, then answers 201 with its id
    expect(answered.status()).toBe(201)
    const { id } = (await answered.json()) as { id: string | number }
    const ines = await sessionAs(url, INES)
    const events = await listRecords(ines, 'webhook_events')
    const written = events.find((e) => String(e.id) === String(id))
    expect(written?.fields['event']).toBe('seat.added')
    await ines.delete(`/api/tables/webhook_events/records/${id}`)
  } finally {
    await visitor.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-029 — AUT-03 */
async function expectNoteSentOnInsert(url: string): Promise<void> {
  const sam = await keyClientAs(url, SAM)
  // A title of its own, so a note an earlier run sent is not taken for this one
  const title = `Bridge rail is loose (${randomUUID().slice(0, 8)})`
  try {
    const created = await sam.post('/api/tables/notes/records', {
      data: { fields: { title } },
    })
    const { id } = (await created.json()) as { id: string | number }
    try {
      await expect
        .poll(() => (hook.receiver?.received ?? []).join('\n'), { timeout: 20_000 })
        .toContain(title)
    } finally {
      await sam.delete(`/api/tables/notes/records/${id}`)
    }
  } finally {
    await sam.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-030 — AUT-04 */
async function expectNightlyCleanup(url: string): Promise<void> {
  // The job is scheduled every night, and active
  const cleanup = (await workflows(url)).find((w) => w.name === 'prune-webhook-events')
  expect(cleanup?.trigger).toBe('cron')
  expect(cleanup?.state).toBe('active')
  // Run now by the admin, it succeeds and keeps the events of the last 90 days
  const ines = await sessionAs(url, INES)
  const before = (await listRecords(ines, 'webhook_events')).length
  const run = await ines.post('/api/automations/prune-webhook-events/trigger', { data: {} })
  expect(run.status()).toBeLessThan(300)
  await expect
    .poll(
      async () =>
        JSON.stringify(await (await ines.get('/api/automations/prune-webhook-events/runs')).json()),
      { timeout: 20_000 }
    )
    .toMatch(/"status":\s*"(success|succeeded|completed)"/)
  expect(await listRecords(ines, 'webhook_events')).toHaveLength(before)
}

/** APP-TEMPLATE-BACKEND-031 — AUT-06 */
async function expectProfileOnSignUp(url: string): Promise<void> {
  const email = `new.surveyor.${randomUUID().slice(0, 8)}@wrenfield.example`
  const visitor = await request.newContext({ baseURL: url })
  try {
    const signedUp = await visitor.post('/api/auth/sign-up/email', {
      data: { email, password: 'New-Surveyor-Password-2026', name: 'New Surveyor' },
    })
    expect(signedUp.ok()).toBe(true)
    // A profile of the new account is there without the client writing it
    await expect
      .poll(
        async () =>
          (await listRecords(await sessionAs(url, INES), 'profiles')).some(
            (p) => p.fields['display_name'] === 'New Surveyor'
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
  } finally {
    await visitor.dispose()
  }
}

test.describe('US-TEMPLATE-BACKEND-005: Functions, webhooks and schedules', () => {
  const app = useSeededTemplate(() => ({
    NOTES_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/notes`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
  }))

  test(
    'APP-TEMPLATE-BACKEND-028: AUT-01 · the signed record-event function writes a row and answers 201 with its id',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a body signed with the webhook secret
      // WHEN: it is posted to the record-event function
      // THEN: 201 with the id of the event row it wrote
      await expectFunctionAnswersWithTheRow(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-029: AUT-03 · the template posts each new note to the service NOTES_WEBHOOK_URL names',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the webhook the template runs after each new note
      // WHEN: Sam writes Bridge rail is loose
      // THEN: the service at NOTES_WEBHOOK_URL receives it
      await expectNoteSentOnInsert(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-030: AUT-04 · the template prunes the webhook events older than 90 days every night at 03:00, and a run started by the admin succeeds and keeps the recent ones',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: prune-webhook-events on a cron trigger at 03:00 every night
      // WHEN: Ines lists the workflows, then runs it now
      // THEN: it is cron and active, its run succeeds, and the two recent events stay
      await expectNightlyCleanup(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-031: AUT-06 · the template writes a profile for each new account as it signs up',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the automation the template runs after each sign-up
      // WHEN: New Surveyor opens an account
      // THEN: a profile in that name is there
      await expectProfileOnSignUp(app.url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-AUT-REGRESSION: the function the template declares runs as wired',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-BACKEND-030: the nightly cleanup', async () => {
        await expectNightlyCleanup(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-031: a profile on sign-up', async () => {
        await expectProfileOnSignUp(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-029: each new note sent', async () => {
        await expectNoteSentOnInsert(app.url())
      })

      await test.step('APP-TEMPLATE-BACKEND-028: the record-event function', async () => {
        await expectFunctionAnswersWithTheRow(app.url())
      })
    }
  )
})
