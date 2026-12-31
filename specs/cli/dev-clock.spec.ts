/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the development clock (`SOVRIUM_DEV_CLOCK`)
 *
 * User Story: US-CLI-DEV-CLOCK
 * Source story: docs/user-stories/as-developer/cli/dev-clock.md
 *
 * A template seeded with `sovrium seed --today 2026-09-24` and read six days
 * later answers every "today" question with the real date: a filter on
 * `$today` and a formula over `CURRENT_DATE` both move, so an Overdue list
 * shows more tasks than it did on the seed's day. Pinning the browser's clock
 * does not pin the server's (DEC-244).
 *
 * The contract: `SOVRIUM_DEV_CLOCK=<ISO 8601 instant>` makes the server answer
 * every "today" and "now" at that instant — a relative-date filter and a
 * formula computed on write alike — and a server started with
 * `NODE_ENV=production` refuses to boot with it set, naming the variable.
 *
 * DATES: the pinned instant is in the past of any run of this suite, so the
 * pinned answer and the real-clock answer always differ.
 */

/** Wednesday 24 September 2026, 10:00 in Paris, the day the sample tasks are seeded for. */
const PINNED = '2026-09-24T10:00:00+02:00'

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** A task list with an Overdue view on `$today` and a schedule computed from `CURRENT_DATE`. */
const tasksApp = {
  name: 'dev-clock-tasks',
  tables: [
    {
      id: 1,
      name: 'tasks',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'due_on', type: 'date' },
        {
          id: 3,
          name: 'schedule',
          type: 'formula',
          formula: "CASE WHEN due_on < CURRENT_DATE THEN 'Overdue' ELSE 'On time' END",
          resultType: 'text',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'overdue',
      path: '/overdue',
      meta: { lang: 'en-US', title: 'Overdue', description: 'Tasks past their due date' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'overdue-grid' },
          dataSource: {
            table: 'tasks',
            filter: [{ field: 'due_on', operator: 'lt', value: '$today' }],
            sort: [{ field: 'due_on', direction: 'asc' }],
          },
          columns: [
            { field: 'title', label: 'Task' },
            { field: 'due_on', label: 'Due' },
          ],
        },
      ],
    },
  ],
} as const

/** Two days before the pinned day, the pinned day itself, and two days after it. */
const TASKS = [
  ['File the VAT return', '2026-09-22'],
  ['Archive the invoices', '2026-09-24'],
  ['Renew the SSL certificate', '2026-09-26'],
] as const

/** Create the three tasks through the records API, as a reader of the app would. */
const createTasks = async (page: Page): Promise<void> => {
  for (const [title, due] of TASKS) {
    const response = await page.request.post('/api/tables/1/records', {
      data: { fields: { title, due_on: due } },
    })
    expect(response.status(), `create ${title}`).toBe(201)
  }
}

/** The titles the Overdue grid lists, in its order. */
const overdueTitles = async (page: Page): Promise<readonly string[]> => {
  await page.goto('/overdue')
  const grid = page.getByTestId('overdue-grid')
  await expect(grid.locator('td[data-field="title"]').first()).toBeVisible()
  return grid.locator('td[data-field="title"]').allTextContents()
}

/** The boot error message, or '' when the server started. */
const bootMessage = (boot: Promise<unknown>): Promise<string> =>
  boot.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/** The pinned instant, in milliseconds since the epoch. */
const PINNED_MS = Date.parse(PINNED)

/** Whether an ISO stamp lies within a minute after the pinned instant. */
const nearPinned = (iso: string): boolean => {
  const at = Date.parse(iso)
  return at >= PINNED_MS && at < PINNED_MS + 60_000
}

const CLOCK_ADMIN = {
  email: 'operator@dev-clock.example',
  password: 'OperatorPass123!',
  name: 'Clock Operator',
} as const

/** The task list, with sign-in and an automation a webhook starts. */
const runsApp = {
  ...tasksApp,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  automations: [
    {
      name: 'nightly-archive',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'archive',
          type: 'code',
          operator: 'runTypescript',
          props: { code: 'async function execute() { return { archived: 3 } }' },
        },
      ],
    },
  ],
} as const

/**
 * The runs app with a second automation that always fails — an invoice export
 * whose accounting service refuses it — so the console's figures have failures
 * to count.
 */
const failingRunsApp = {
  ...runsApp,
  automations: [
    ...runsApp.automations,
    {
      name: 'invoice-export',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'export',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: "async function execute() { throw new Error('The accounting service refused invoice F-2026-0412') }",
          },
        },
      ],
    },
  ],
} as const

/** Start each automation by its webhook, and wait until the history holds `total` finished runs. */
const runAndSettle = async (
  page: Page,
  automations: readonly string[],
  total: number
): Promise<void> => {
  for (const automation of automations) {
    // The webhook answers the run's outcome: a run that failed answers 500,
    // and is still a run the history records.
    const started = await page.request.post(`/api/automations/${automation}/webhook`, {
      data: { batch: automation },
    })
    expect(started.status(), `start ${automation}`).not.toBe(404)
  }
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/admin/automations/runs')
      const { items } = (await response.json()) as {
        items: ReadonlyArray<{ readonly status: string }>
      }
      return items.filter(
        (run) => !['pending', 'queued', 'running', 'retrying'].includes(run.status)
      ).length
    })
    .toBe(total)
}

/** The task list, with sign-in and nothing else: the built-in agent answers its chat. */
const chatApp = {
  ...tasksApp,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/**
 * The task list taking site-visit requests through a form, site photos into a
 * bucket, and API keys for the scripts that read it.
 */
const intakeApp = {
  ...tasksApp,
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  forms: [
    {
      id: 1,
      name: 'visit-request',
      title: 'Visit request',
      path: '/visit-request',
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title', label: 'What should we look at?' }],
    },
  ],
  buckets: [{ name: 'site-photos', permissions: { upload: 'authenticated' } }],
} as const

test.describe('US-CLI-DEV-CLOCK: A development server answers today at a pinned instant', () => {
  test(
    'APP-CLI-DEV-CLOCK-001: with SOVRIUM_DEV_CLOCK set, a filter on $today answers on the pinned day',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the task list started with its clock pinned to 24 September 2026
      await startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_CLOCK: PINNED } })
      await createTasks(page)

      // WHEN: the reader opens the Overdue view
      const titles = await overdueTitles(page)

      // THEN: only the task due before the pinned day is overdue — not the one
      // due on it, not the one due two days later
      expect(titles).toEqual(['File the VAT return'])
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-002: with SOVRIUM_DEV_CLOCK set, a formula over CURRENT_DATE is computed on the pinned day',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the task list started with its clock pinned to 24 September 2026
      await startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_CLOCK: PINNED } })

      // WHEN: the three tasks are created and read back
      await createTasks(page)
      const response = await page.request.get('/api/tables/1/records?limit=10')
      expect(response.status()).toBe(200)
      const { records } = (await response.json()) as {
        records: readonly { fields: Record<string, unknown> }[]
      }
      const schedule = Object.fromEntries(
        records.map((record) => [record.fields['title'], record.fields['schedule']])
      )

      // THEN: the schedule is computed against the pinned day
      expect(schedule).toEqual({
        'File the VAT return': 'Overdue',
        'Archive the invoices': 'On time',
        'Renew the SSL certificate': 'On time',
      })
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-003: a production server refuses to start with SOVRIUM_DEV_CLOCK set, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same app, started as production with a pinned clock
      // WHEN: it boots
      const message = await bootMessage(
        startServerWithSchema(tasksApp, {
          env: { SOVRIUM_DEV_CLOCK: PINNED, NODE_ENV: 'production' },
        })
      )

      // THEN: it refuses, naming the variable, so a pinned clock never reaches
      // a deployed instance
      expect(message, 'a production boot with a pinned clock must be refused').not.toBe('')
      expect(message).toContain('SOVRIUM_DEV_CLOCK')
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-013: a server whose public origin is not loopback refuses to start with SOVRIUM_DEV_CLOCK set, naming the variable and BASE_URL, even with NODE_ENV unset',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same app deployed behind a public https origin with a pinned
      // clock, and NODE_ENV unset — as the binary and the container image leave it,
      // so APP-CLI-DEV-CLOCK-003's refusal alone does not cover it
      // WHEN: it boots
      const message = await bootMessage(
        startServerWithSchema(tasksApp, {
          env: { SOVRIUM_DEV_CLOCK: PINNED, NODE_ENV: '', BASE_URL: 'https://app.example.com' },
        })
      )

      // THEN: it refuses, naming the variable and the origin that makes the
      // deployment public, so a pinned clock never answers real visitors
      expect(message, 'a public boot with a pinned clock must be refused').not.toBe('')
      expect(message).toContain('SOVRIUM_DEV_CLOCK')
      expect(message).toContain('BASE_URL')
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-004: a SOVRIUM_DEV_CLOCK that is not an ISO 8601 instant is refused at boot, naming the format',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a clock written as a phrase rather than an instant
      // WHEN: the app boots
      const message = await bootMessage(
        startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_CLOCK: 'next wednesday' } })
      )

      // THEN: it refuses rather than running on the real clock, naming the value
      // and the shape it expects
      expect(message, 'an unreadable clock must be refused').not.toBe('')
      expect(message).toContain('SOVRIUM_DEV_CLOCK')
      expect(message).toContain('next wednesday')
      expect(message).toContain('ISO 8601')
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-005: with SOVRIUM_DEV_CLOCK set, an automation run is stamped at the pinned instant, and two runs keep the order they started in',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(runsApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: the automation is started twice, one run after the other
      const first = await page.request.post('/api/automations/nightly-archive/webhook', {
        data: { batch: 'first' },
      })
      expect(first.status()).toBeLessThan(300)
      const second = await page.request.post('/api/automations/nightly-archive/webhook', {
        data: { batch: 'second' },
      })
      expect(second.status()).toBeLessThan(300)
      const { id: secondId } = (await second.json()) as { readonly id: string }

      // THEN: the run history stamps both runs at the pinned instant, not at
      // the real time of the test
      let runs: ReadonlyArray<{ readonly id: string; readonly startedAt: string }> = []
      await expect
        .poll(async () => {
          const response = await page.request.get('/api/admin/automations/runs')
          runs = ((await response.json()) as { items: typeof runs }).items
          return runs.length
        })
        .toBe(2)
      for (const run of runs) expect(nearPinned(run.startedAt), run.startedAt).toBe(true)

      // AND: the run started second is listed first — newest first holds under
      // a pinned clock
      expect(runs[0]!.id).toBe(secondId)
      expect(Date.parse(runs[0]!.startedAt)).toBeGreaterThan(Date.parse(runs[1]!.startedAt))
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-006: with SOVRIUM_DEV_CLOCK set, a conversation and its messages are stamped at the pinned instant, and two conversations keep the order they were held in',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn, ai }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris,
      // whose built-in agent answers through the AI mock
      await startServerWithSchema(chatApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })
      await ai.seedResponse('VAT', 'The VAT return is due on 22 September.')
      await ai.seedResponse('invoices', 'The invoices are archived on the 24th.')

      // WHEN: the operator asks two questions, in two conversations, in order
      for (const [sessionId, message] of [
        ['clock-vat', 'When is the VAT return due?'],
        ['clock-invoices', 'When are the invoices archived?'],
      ] as const) {
        const turn = await page.request.post('/api/ai/chat', { data: { message, sessionId } })
        expect(turn.status()).toBe(200)
      }

      // THEN: the console lists both conversations as active at the pinned
      // instant, the one held second first
      const list = await page.request.get('/api/admin/agents/system/conversations')
      const { items } = (await list.json()) as {
        items: ReadonlyArray<{
          id: string
          title: string
          lastActivityAt: string
          createdAt: string
        }>
      }
      expect(items.map((item) => item.title)).toEqual([
        'When are the invoices archived?',
        'When is the VAT return due?',
      ])
      for (const item of items) {
        expect(nearPinned(item.createdAt), item.createdAt).toBe(true)
        expect(nearPinned(item.lastActivityAt), item.lastActivityAt).toBe(true)
      }

      // AND: each message of a thread is stamped at the pinned instant too
      const detail = await page.request.get(
        `/api/admin/agents/system/conversations/${items[0]!.id}`
      )
      const { messages } = (await detail.json()) as {
        messages: ReadonlyArray<{ createdAt: string }>
      }
      expect(messages).toHaveLength(2)
      for (const message of messages) {
        expect(nearPinned(message.createdAt), message.createdAt).toBe(true)
      }
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-007: with SOVRIUM_DEV_CLOCK set, the console counts the runs the pinned host made — in its 24-hour totals, its success rate, the Overview figure and the failures since the instance started — and its chart ends on the pinned day',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      // (08:00 UTC), signed in as its operator
      await startServerWithSchema(failingRunsApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: the host makes three runs: the archive succeeds, the invoice
      // export fails twice
      await runAndSettle(page, ['nightly-archive', 'invoice-export', 'invoice-export'], 3)

      // THEN: the automations overview counts all three in its 24-hour totals,
      // two of them failed — not the zero and the 100 % a window anchored at
      // the real clock reads, the pinned day being in the past
      const overview = await page.request.get('/api/admin/automations/overview?period=24h')
      expect(overview.status()).toBe(200)
      const body = (await overview.json()) as {
        totals: { runs_24h: number; failures_24h: number; success_rate: number }
        points: ReadonlyArray<{ timestamp: string; runs: number; failures: number }>
      }
      expect(body.totals.runs_24h).toBe(3)
      expect(body.totals.failures_24h).toBe(2)
      expect(body.totals.success_rate).toBeCloseTo(1 / 3, 5)

      // AND: the hourly series ends on the pinned hour, which holds the three runs
      const lastHour = body.points.at(-1)!
      expect(lastHour.timestamp.slice(0, 13)).toBe('2026-09-24T08')
      expect(lastHour.runs).toBe(3)
      expect(lastHour.failures).toBe(2)

      // AND: over seven days, the daily series ends on the pinned day
      const week = (await (
        await page.request.get('/api/admin/automations/overview?period=7d')
      ).json()) as { points: ReadonlyArray<{ timestamp: string; runs: number }> }
      expect(week.points.at(-1)!.timestamp.slice(0, 10)).toBe('2026-09-24')
      expect(week.points.at(-1)!.runs).toBe(3)

      // AND: the Overview's Runs figure reads the same three runs
      const home = (await (await page.request.get('/api/admin/overview')).json()) as {
        runs: { recent: number; successRate: number }
      }
      expect(home.runs.recent).toBe(3)
      expect(home.runs.successRate).toBeCloseTo(1 / 3, 5)

      // AND: the two failures count as « failed since this instance started »
      const attention = (await (await page.request.get('/api/admin/attention')).json()) as {
        failedRuns: number
      }
      expect(attention.failedRuns).toBe(2)
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-008: with SOVRIUM_DEV_CLOCK set, a pause is stamped at the pinned instant, not at the real time',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(runsApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: the operator pauses the nightly archive
      const paused = await page.request.post('/api/admin/automations/nightly-archive/pause')
      expect(paused.status()).toBe(200)

      // THEN: the catalogue stamps the pause at the pinned instant, as it
      // stamps the runs beside it
      const catalogue = (await (await page.request.get('/api/admin/automations')).json()) as {
        items: ReadonlyArray<{ name: string; state: string; pausedAt?: string }>
      }
      const archive = catalogue.items.find((item) => item.name === 'nightly-archive')!
      expect(archive.state).toBe('paused')
      expect(nearPinned(archive.pausedAt ?? ''), archive.pausedAt).toBe(true)
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-009: with SOVRIUM_DEV_CLOCK set, a form submission is received at the pinned instant',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(intakeApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: a visitor asks for a site visit through the form
      const submitted = await page.request.post('/api/forms/visit-request/submissions', {
        data: { title: 'Survey the Lefèvre kitchen before the quote' },
      })
      expect(submitted.status(), await submitted.text()).toBe(201)

      // THEN: the console lists the submission received at the pinned instant,
      // as it lists the runs and conversations beside it
      const listed = (await (
        await page.request.get('/api/admin/forms/visit-request/submissions')
      ).json()) as { items: ReadonlyArray<{ submittedAt: string }> }
      expect(listed.items).toHaveLength(1)
      expect(nearPinned(listed.items[0]!.submittedAt), listed.items[0]!.submittedAt).toBe(true)
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-012: with SOVRIUM_DEV_CLOCK set, the console counts the submissions received since the pinned host started — in its attention list and its Submissions figure',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(intakeApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: two visitors ask for a site visit through the form
      for (const title of ['Survey the Lefèvre kitchen', 'Measure the Garnier staircase']) {
        const submitted = await page.request.post('/api/forms/visit-request/submissions', {
          data: { title },
        })
        expect(submitted.status(), await submitted.text()).toBe(201)
      }

      // CONTROL: both are received on the pinned timeline, after the host's start
      const attention = (await (await page.request.get('/api/admin/attention')).json()) as {
        since: string
        recentSubmissions: number
      }
      const listed = (await (
        await page.request.get('/api/admin/forms/visit-request/submissions')
      ).json()) as { items: ReadonlyArray<{ submittedAt: string }> }
      for (const item of listed.items) {
        expect(Date.parse(item.submittedAt)).toBeGreaterThanOrEqual(Date.parse(attention.since))
      }

      // THEN: the attention report counts them since the host started
      expect(attention.recentSubmissions).toBe(2)

      // AND: the overview lists them and its Submissions figure says so
      await page.goto('/_admin')
      await expect(page.getByText('New submissions', { exact: true })).toBeVisible()
      await expect(page.getByText('2 since your app started', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-010: with SOVRIUM_DEV_CLOCK set, an uploaded file is dated at the pinned instant',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(intakeApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: the operator uploads a site photo
      const uploaded = await page.request.post('/api/buckets/site-photos/files', {
        multipart: {
          file: {
            name: 'lefevre-kitchen.png',
            mimeType: 'image/png',
            buffer: Buffer.from('PNG site photo, Lefèvre kitchen'),
          },
        },
      })
      expect(uploaded.status(), await uploaded.text()).toBe(201)

      // THEN: the console's file browser dates it at the pinned instant
      const files = (await (
        await page.request.get('/api/admin/buckets/site-photos/files')
      ).json()) as { items: ReadonlyArray<{ key: string; createdAt: string }> }
      expect(files.items).toHaveLength(1)
      expect(nearPinned(files.items[0]!.createdAt), files.items[0]!.createdAt).toBe(true)
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-011: with SOVRIUM_DEV_CLOCK set, an API key is created at the pinned instant',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a development server pinned to 24 September 2026, 10:00 in Paris
      await startServerWithSchema(intakeApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      // WHEN: the operator creates a key for the nightly export script
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Nightly export' },
      })
      expect(created.status(), await created.text()).toBe(200)

      // THEN: the key reads created at the pinned instant, in its own answer and in the list
      const createdAt = ((await created.json()) as { createdAt: string }).createdAt
      expect(nearPinned(new Date(createdAt).toISOString()), createdAt).toBe(true)
      const listed = (await (await page.request.get('/api/auth/api-key/list')).json()) as {
        apiKeys: ReadonlyArray<{ name: string; createdAt: string }>
      }
      const key = listed.apiKeys.find((candidate) => candidate.name === 'Nightly export')!
      expect(nearPinned(new Date(key.createdAt).toISOString()), key.createdAt).toBe(true)
    }
  )

  // ── The retry-delay seam, refused like the clock ──────────────────────────

  test(
    'APP-CLI-DEV-CLOCK-014: a SOVRIUM_DEV_RETRY_DELAY other than max is refused at boot, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the task list started by a developer who wants retries to wait
      // "sometimes", a value the seam does not know
      // WHEN: it boots
      const message = await bootMessage(
        startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_RETRY_DELAY: 'sometimes' } })
      )

      // THEN: it refuses rather than silently keeping random waits, naming the
      // variable and the value it was given
      expect(message, 'an unknown retry-delay value must be refused').not.toBe('')
      expect(message).toContain('SOVRIUM_DEV_RETRY_DELAY')
      expect(message).toContain('sometimes')
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-015: a server whose public origin is not loopback refuses to start with SOVRIUM_DEV_RETRY_DELAY set, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the task list deployed behind a public https origin with the
      // retry-delay seam left on, and NODE_ENV unset as the binary leaves it
      // WHEN: it boots
      const message = await bootMessage(
        startServerWithSchema(tasksApp, {
          env: {
            SOVRIUM_DEV_RETRY_DELAY: 'max',
            NODE_ENV: '',
            BASE_URL: 'https://shop.example.com',
          },
        })
      )

      // THEN: it refuses, naming the variable, so a deployed instance always
      // spreads its retries at random
      expect(message, 'a public boot with the retry-delay seam must be refused').not.toBe('')
      expect(message).toContain('SOVRIUM_DEV_RETRY_DELAY')
    }
  )

  test(
    'APP-CLI-DEV-CLOCK-REGRESSION: a template reviewed days after its seed still answers on the seed day',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, page, signIn, ai }) => {
      await test.step('APP-CLI-DEV-CLOCK-003: a production boot with a pinned clock is refused', async () => {
        const message = await bootMessage(
          startServerWithSchema(tasksApp, {
            env: { SOVRIUM_DEV_CLOCK: PINNED, NODE_ENV: 'production' },
          })
        )
        expect(message).toContain('SOVRIUM_DEV_CLOCK')
      })

      await test.step('APP-CLI-DEV-CLOCK-013: a public-origin boot with a pinned clock is refused, even with NODE_ENV unset', async () => {
        const message = await bootMessage(
          startServerWithSchema(tasksApp, {
            env: { SOVRIUM_DEV_CLOCK: PINNED, NODE_ENV: '', BASE_URL: 'https://app.example.com' },
          })
        )
        expect(message).toContain('SOVRIUM_DEV_CLOCK')
        expect(message).toContain('BASE_URL')
      })

      await test.step('APP-CLI-DEV-CLOCK-004: an unreadable clock is refused', async () => {
        const message = await bootMessage(
          startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_CLOCK: 'next wednesday' } })
        )
        expect(message).toContain('ISO 8601')
      })

      await test.step('APP-CLI-DEV-CLOCK-014: a SOVRIUM_DEV_RETRY_DELAY other than max is refused at boot, naming the variable', async () => {
        const message = await bootMessage(
          startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_RETRY_DELAY: 'sometimes' } })
        )
        expect(message).toContain('SOVRIUM_DEV_RETRY_DELAY')
        expect(message).toContain('sometimes')
      })

      await test.step('APP-CLI-DEV-CLOCK-015: a public-origin boot with the retry-delay seam is refused, naming the variable', async () => {
        const message = await bootMessage(
          startServerWithSchema(tasksApp, {
            env: {
              SOVRIUM_DEV_RETRY_DELAY: 'max',
              NODE_ENV: '',
              BASE_URL: 'https://shop.example.com',
            },
          })
        )
        expect(message).toContain('SOVRIUM_DEV_RETRY_DELAY')
      })

      await startServerWithSchema(tasksApp, { env: { SOVRIUM_DEV_CLOCK: PINNED } })
      await createTasks(page)

      await test.step('APP-CLI-DEV-CLOCK-001: the Overdue view answers on the pinned day', async () => {
        expect(await overdueTitles(page)).toEqual(['File the VAT return'])
      })

      await test.step('APP-CLI-DEV-CLOCK-002: the schedule formula answers on the pinned day', async () => {
        const response = await page.request.get('/api/tables/1/records?limit=10')
        const { records } = (await response.json()) as {
          records: readonly { fields: Record<string, unknown> }[]
        }
        expect(records.filter((record) => record.fields['schedule'] === 'Overdue')).toHaveLength(1)
      })

      // One reboot serves both timeline stamps: the runs app signs people in, and
      // its built-in agent answers the chat.
      await startServerWithSchema(runsApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
        freshDatabase: true,
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      await test.step('APP-CLI-DEV-CLOCK-005: automation runs are stamped at the pinned instant, newest first', async () => {
        for (const batch of ['first', 'second']) {
          const run = await page.request.post('/api/automations/nightly-archive/webhook', {
            data: { batch },
          })
          expect(run.status()).toBeLessThan(300)
        }
        let runs: ReadonlyArray<{ readonly startedAt: string }> = []
        await expect
          .poll(async () => {
            const response = await page.request.get('/api/admin/automations/runs')
            runs = ((await response.json()) as { items: typeof runs }).items
            return runs.length
          })
          .toBe(2)
        for (const run of runs) expect(nearPinned(run.startedAt), run.startedAt).toBe(true)
        expect(Date.parse(runs[0]!.startedAt)).toBeGreaterThan(Date.parse(runs[1]!.startedAt))
      })

      await test.step('APP-CLI-DEV-CLOCK-006: conversations and their messages are stamped at the pinned instant, in the order they were held', async () => {
        await ai.seedResponse('VAT', 'The VAT return is due on 22 September.')
        await ai.seedResponse('invoices', 'The invoices are archived on the 24th.')
        for (const [sessionId, message] of [
          ['clock-vat', 'When is the VAT return due?'],
          ['clock-invoices', 'When are the invoices archived?'],
        ] as const) {
          const turn = await page.request.post('/api/ai/chat', { data: { message, sessionId } })
          expect(turn.status()).toBe(200)
        }
        const list = await page.request.get('/api/admin/agents/system/conversations')
        const { items } = (await list.json()) as {
          items: ReadonlyArray<{ id: string; title: string; lastActivityAt: string }>
        }
        expect(items.map((item) => item.title)).toEqual([
          'When are the invoices archived?',
          'When is the VAT return due?',
        ])
        for (const item of items) expect(nearPinned(item.lastActivityAt)).toBe(true)
        const detail = await page.request.get(
          `/api/admin/agents/system/conversations/${items[0]!.id}`
        )
        const { messages } = (await detail.json()) as {
          messages: ReadonlyArray<{ createdAt: string }>
        }
        for (const message of messages) expect(nearPinned(message.createdAt)).toBe(true)
      })

      await test.step('APP-CLI-DEV-CLOCK-008: a pause is stamped at the pinned instant', async () => {
        const paused = await page.request.post('/api/admin/automations/nightly-archive/pause')
        expect(paused.status()).toBe(200)
        const catalogue = (await (await page.request.get('/api/admin/automations')).json()) as {
          items: ReadonlyArray<{ name: string; state: string; pausedAt?: string }>
        }
        const archive = catalogue.items.find((item) => item.name === 'nightly-archive')!
        expect(archive.state).toBe('paused')
        expect(nearPinned(archive.pausedAt ?? ''), archive.pausedAt).toBe(true)
      })

      // Reboot: an app whose automations fail, for the console's run figures
      await startServerWithSchema(failingRunsApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
        freshDatabase: true,
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      await test.step('APP-CLI-DEV-CLOCK-007: the console counts the runs the pinned host made, and its chart ends on the pinned day', async () => {
        await runAndSettle(page, ['nightly-archive', 'invoice-export', 'invoice-export'], 3)
        const body = (await (
          await page.request.get('/api/admin/automations/overview?period=24h')
        ).json()) as {
          totals: { runs_24h: number; failures_24h: number; success_rate: number }
          points: ReadonlyArray<{ timestamp: string; runs: number; failures: number }>
        }
        expect(body.totals.runs_24h).toBe(3)
        expect(body.totals.failures_24h).toBe(2)
        expect(body.totals.success_rate).toBeCloseTo(1 / 3, 5)
        expect(body.points.at(-1)!.timestamp.slice(0, 13)).toBe('2026-09-24T08')
        expect(body.points.at(-1)!.runs).toBe(3)
        const week = (await (
          await page.request.get('/api/admin/automations/overview?period=7d')
        ).json()) as { points: ReadonlyArray<{ timestamp: string; runs: number }> }
        expect(week.points.at(-1)!.timestamp.slice(0, 10)).toBe('2026-09-24')
        const home = (await (await page.request.get('/api/admin/overview')).json()) as {
          runs: { recent: number; successRate: number }
        }
        expect(home.runs.recent).toBe(3)
        const attention = (await (await page.request.get('/api/admin/attention')).json()) as {
          failedRuns: number
        }
        expect(attention.failedRuns).toBe(2)
      })

      // Reboot: the intake app, whose form, bucket and API keys stamp their own rows
      await startServerWithSchema(intakeApp, {
        adminBootstrap: CLOCK_ADMIN,
        env: { SOVRIUM_DEV_CLOCK: PINNED },
        freshDatabase: true,
      })
      await signIn({ email: CLOCK_ADMIN.email, password: CLOCK_ADMIN.password })

      await test.step('APP-CLI-DEV-CLOCK-009: with SOVRIUM_DEV_CLOCK set, a form submission is received at the pinned instant', async () => {
        const submitted = await page.request.post('/api/forms/visit-request/submissions', {
          data: { title: 'Survey the Lefèvre kitchen before the quote' },
        })
        expect(submitted.status(), await submitted.text()).toBe(201)
        const listed = (await (
          await page.request.get('/api/admin/forms/visit-request/submissions')
        ).json()) as { items: ReadonlyArray<{ submittedAt: string }> }
        expect(listed.items).toHaveLength(1)
        expect(nearPinned(listed.items[0]!.submittedAt), listed.items[0]!.submittedAt).toBe(true)
      })

      await test.step('APP-CLI-DEV-CLOCK-012: the console counts the submissions received since the pinned host started', async () => {
        const second = await page.request.post('/api/forms/visit-request/submissions', {
          data: { title: 'Measure the Garnier staircase' },
        })
        expect(second.status(), await second.text()).toBe(201)
        const attention = (await (await page.request.get('/api/admin/attention')).json()) as {
          recentSubmissions: number
        }
        expect(attention.recentSubmissions).toBe(2)
        await page.goto('/_admin')
        await expect(page.getByText('New submissions', { exact: true })).toBeVisible()
        await expect(page.getByText('2 since your app started', { exact: true })).toBeVisible()
      })

      await test.step('APP-CLI-DEV-CLOCK-010: with SOVRIUM_DEV_CLOCK set, an uploaded file is dated at the pinned instant', async () => {
        const uploaded = await page.request.post('/api/buckets/site-photos/files', {
          multipart: {
            file: {
              name: 'lefevre-kitchen.png',
              mimeType: 'image/png',
              buffer: Buffer.from('PNG site photo, Lefèvre kitchen'),
            },
          },
        })
        expect(uploaded.status(), await uploaded.text()).toBe(201)
        const files = (await (
          await page.request.get('/api/admin/buckets/site-photos/files')
        ).json()) as { items: ReadonlyArray<{ key: string; createdAt: string }> }
        expect(files.items).toHaveLength(1)
        expect(nearPinned(files.items[0]!.createdAt), files.items[0]!.createdAt).toBe(true)
      })

      await test.step('APP-CLI-DEV-CLOCK-011: with SOVRIUM_DEV_CLOCK set, an API key is created at the pinned instant', async () => {
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Nightly export' },
        })
        expect(created.status(), await created.text()).toBe(200)
        const createdAt = ((await created.json()) as { createdAt: string }).createdAt
        expect(nearPinned(new Date(createdAt).toISOString()), createdAt).toBe(true)
        const listed = (await (await page.request.get('/api/auth/api-key/list')).json()) as {
          apiKeys: ReadonlyArray<{ name: string; createdAt: string }>
        }
        const key = listed.apiKeys.find((candidate) => candidate.name === 'Nightly export')!
        expect(nearPinned(new Date(key.createdAt).toISOString()), key.createdAt).toBe(true)
      })
    }
  )
})
