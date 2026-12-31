/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

// Stays on the spawned server: it asserts a boot-gate refusal or the startup log, which only the spawned CLI runs.

/**
 * E2E specs for the operator timezone (`SOVRIUM_TIMEZONE`).
 *
 * Source: src/domain/models/app/automations/trigger/cron.ts
 *
 * Feature: US-INFRASTRUCTURE-OPERATOR-TIMEZONE.
 *
 * One IANA zone, set by the operator in the environment, is the default for
 * every timed feature that declares no zone of its own: cron triggers, agent
 * schedules, date actions and the display formatting of records. It is UTC
 * when unset, it is validated at boot, and POSIX `TZ` is deliberately ignored.
 * An explicit `timezone` (on a trigger, a schedule, an action or a request)
 * always wins.
 *
 * HOW THE ASSERTIONS READ A ZONE
 * ------------------------------
 * `nextRunAt` is an ISO 8601 instant, so a schedule's zone is read back by
 * rendering that instant in the zone under test with `Intl.DateTimeFormat` and
 * checking the WALL-CLOCK hour — never by comparing to a fixed UTC hour. Paris
 * is UTC+1 in winter and UTC+2 in summer, so a fixed-hour assertion would be
 * right for half the year. Europe/Paris is never UTC+0, which is what makes a
 * 09:00-Paris reading discriminate from a 09:00-UTC one on any date.
 *
 * The fixed instants used for formatting (15 January, 15 June) sit far from
 * both DST transitions, so their expected strings are exact.
 *
 * The playwright config pins `TZ=UTC` for every spawned server, so a server
 * that formats in its own process zone and a server that formats in UTC are
 * indistinguishable by default. `-008` sets `TZ` explicitly to break that tie.
 */

/** A no-op step, so a cron automation is valid without doing any work. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return {} }' },
} as const

/** Wall-clock hour (0-23) of an ISO instant in the given IANA zone. */
const wallClockHour = (iso: string, timeZone: string): number =>
  Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(
      new Date(iso)
    )
  )

/** Wall-clock minute (0-59) of an ISO instant in the given IANA zone. */
const wallClockMinute = (iso: string, timeZone: string): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone, minute: '2-digit' }).format(new Date(iso)))

interface ListedAutomation {
  readonly name: string
  readonly trigger: { readonly timezone?: string; readonly nextRunAt?: string }
}

test.describe('US-INFRASTRUCTURE-OPERATOR-TIMEZONE: One operator timezone is the default for every timed feature', () => {
  test(
    'APP-OPERATOR-TIMEZONE-001: with no SOVRIUM_TIMEZONE a cron trigger with no timezone reports its next run in UTC',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An instance that never sets SOVRIUM_TIMEZONE, and a daily 09:00
      // report whose cron trigger names no timezone
      await startServerWithSchema({
        name: 'ops-reports',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'morning-report',
            trigger: { type: 'cron', expression: '0 9 * * *' },
            actions: [NOOP_ACTION],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation listing is read
      const response = await request.get('/api/automations')
      expect(response.status()).toBe(200)
      const automations: readonly ListedAutomation[] = await response.json()
      const report = automations.find((a) => a.name === 'morning-report')

      // THEN: The effective zone is UTC and the next run falls at 09:00 UTC
      expect(report).toBeDefined()
      expect(report?.trigger.timezone).toBe('UTC')
      const nextRunAt = report?.trigger.nextRunAt ?? ''
      expect(wallClockHour(nextRunAt, 'UTC')).toBe(9)
      expect(wallClockMinute(nextRunAt, 'UTC')).toBe(0)
      expect(new Date(nextRunAt).getTime()).toBeGreaterThan(Date.now())
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-002: with SOVRIUM_TIMEZONE=Europe/Paris a cron trigger with no timezone reports its next run at 09:00 Paris time',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An instance operated from Paris, and a daily 09:00 report whose
      // cron trigger names no timezone
      await startServerWithSchema(
        {
          name: 'ops-reports',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'morning-report',
              trigger: { type: 'cron', expression: '0 9 * * *' },
              actions: [NOOP_ACTION],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation listing is read
      const response = await request.get('/api/automations')
      expect(response.status()).toBe(200)
      const automations: readonly ListedAutomation[] = await response.json()
      const report = automations.find((a) => a.name === 'morning-report')

      // THEN: The effective zone is the operator's, and the next run falls at
      // 09:00 on a Paris wall clock (which is never 09:00 UTC)
      expect(report).toBeDefined()
      expect(report?.trigger.timezone).toBe('Europe/Paris')
      const nextRunAt = report?.trigger.nextRunAt ?? ''
      expect(wallClockHour(nextRunAt, 'Europe/Paris')).toBe(9)
      expect(wallClockMinute(nextRunAt, 'Europe/Paris')).toBe(0)
      expect(wallClockHour(nextRunAt, 'UTC')).not.toBe(9)
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-003: the own timezone of a cron trigger wins over SOVRIUM_TIMEZONE',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An instance operated from Paris running two daily 09:00 jobs: one
      // that names Asia/Tokyo for a Japanese subsidiary, one that names no zone
      await startServerWithSchema(
        {
          name: 'ops-reports',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'tokyo-report',
              trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Asia/Tokyo' },
              actions: [NOOP_ACTION],
            },
            {
              name: 'paris-report',
              trigger: { type: 'cron', expression: '0 9 * * *' },
              actions: [NOOP_ACTION],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation listing is read
      const response = await request.get('/api/automations')
      expect(response.status()).toBe(200)
      const automations: readonly ListedAutomation[] = await response.json()
      const tokyo = automations.find((a) => a.name === 'tokyo-report')
      const paris = automations.find((a) => a.name === 'paris-report')

      // THEN: The job that names Tokyo runs at 09:00 Tokyo time, untouched by
      // the operator timezone
      expect(tokyo?.trigger.timezone).toBe('Asia/Tokyo')
      expect(wallClockHour(tokyo?.trigger.nextRunAt ?? '', 'Asia/Tokyo')).toBe(9)

      // AND: The sibling that names no zone does follow the operator timezone.
      // Without this control, "Tokyo wins" also passes on a server that ignores
      // SOVRIUM_TIMEZONE altogether.
      expect(paris?.trigger.timezone).toBe('Europe/Paris')
      expect(wallClockHour(paris?.trigger.nextRunAt ?? '', 'Europe/Paris')).toBe(9)
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-004: an agent schedule with no timezone follows SOVRIUM_TIMEZONE',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: An instance operated from Paris, and a support agent scheduled to
      // triage the inbox every day at 09:00 with no timezone on its schedule
      await startServerWithSchema(
        {
          name: 'support-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [
            {
              name: 'inbox-triage',
              role: 'member',
              systemPrompt: 'You triage the support inbox every morning.',
              schedule: {
                cron: '0 9 * * *',
                taskPrompt: 'Triage the tickets received overnight by priority.',
              },
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedMember({ email: 'agent.reader@example.com' })

      // WHEN: The agent schedule is read back
      const response = await request.get('/api/agents/inbox-triage/schedule')

      // THEN: The schedule reports the operator timezone and its next run falls
      // at 09:00 on a Paris wall clock
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.timezone).toBe('Europe/Paris')
      expect(wallClockHour(body.nextRunAt, 'Europe/Paris')).toBe(9)
      expect(wallClockMinute(body.nextRunAt, 'Europe/Paris')).toBe(0)
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-005: a date action with no timezone formats in the operator timezone',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An instance operated from Paris, and an automation that renders
      // an order's timestamp for a confirmation message, naming no timezone
      await startServerWithSchema(
        {
          name: 'order-desk',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'render-order-time',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'renderPlacedAt',
                  type: 'date',
                  operator: 'format',
                  props: { input: '{{trigger.data.placedAt}}', pattern: 'yyyy-MM-dd HH:mm' },
                },
                respondWithStepOutput('{{steps.renderPlacedAt}}'),
              ],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: An order placed at 08:30 UTC on 15 January is rendered
      const response = await request.post('/api/automations/render-order-time/webhook', {
        data: { placedAt: '2026-01-15T08:30:00Z' },
      })

      // THEN: It renders on the Paris wall clock (UTC+1 in January): 09:30
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.formatted).toBe('2026-01-15 09:30')
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-006: records read with ?format=display render dates and times in the operator timezone',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An instance operated from Paris with a table of meetings whose
      // `starts_at` field names no timezone, and one meeting at 10:00 UTC on
      // 15 June
      await startServerWithSchema(
        {
          name: 'meeting-room',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'meetings',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'starts_at', type: 'datetime' },
              ],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Quarterly review', starts_at: '2025-06-15T10:00:00Z' } },
      })
      expect(created.status()).toBe(201)
      const { id } = await created.json()

      // WHEN: The meeting is read with display formatting, through both routes
      const list = await request.get('/api/tables/1/records?format=display')
      const one = await request.get(`/api/tables/1/records/${id}?format=display`)

      // THEN: It shows on the Paris wall clock (UTC+2 in June): 12:00
      expect(list.status()).toBe(200)
      const listed = (await list.json()).records[0].fields.starts_at
      expect(listed.displayValue).toBe('6/15/2025 12:00')
      expect(listed.displayTimezone).toBe('Europe/Paris')
      expect(one.status()).toBe(200)
      expect((await one.json()).fields.starts_at).toBe('6/15/2025 12:00')

      // AND: A zone named on the request still wins. This also proves the
      // instant was stored as 10:00 UTC, so a wrong answer above can only mean
      // the operator timezone was not applied.
      const utc = await request.get(`/api/tables/1/records/${id}?format=display&timezone=UTC`)
      expect((await utc.json()).fields.starts_at).toBe('6/15/2025 10:00')
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-007: an invalid SOVRIUM_TIMEZONE refuses to boot, naming the variable and the value',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An operator who mistyped the zone
      // WHEN: The server starts
      // THEN: Startup fails, and the error names both SOVRIUM_TIMEZONE and the
      // rejected value, in either order. The rejection IS the readback.
      await expect(
        startServerWithSchema(
          {
            name: 'ops-reports',
            automations: [
              {
                name: 'morning-report',
                trigger: { type: 'cron', expression: '0 9 * * *' },
                actions: [NOOP_ACTION],
              },
            ],
          },
          { env: { SOVRIUM_TIMEZONE: 'Mars/Olympus' } }
        )
      ).rejects.toThrow(/SOVRIUM_TIMEZONE[\s\S]*Mars\/Olympus|Mars\/Olympus[\s\S]*SOVRIUM_TIMEZONE/)
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-008: TZ alone does not change the operator timezone',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server process whose POSIX TZ is Asia/Tokyo (as a container
      // image or hosting platform may set it), with no SOVRIUM_TIMEZONE, a daily
      // 09:00 cron trigger and a meeting at 10:00 UTC on 15 June
      await startServerWithSchema(
        {
          name: 'ops-reports',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'meetings',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'starts_at', type: 'datetime' },
              ],
            },
          ],
          automations: [
            {
              name: 'morning-report',
              trigger: { type: 'cron', expression: '0 9 * * *' },
              actions: [NOOP_ACTION],
            },
          ],
        },
        { env: { TZ: 'Asia/Tokyo' } }
      )
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Quarterly review', starts_at: '2025-06-15T10:00:00Z' } },
      })
      expect(created.status()).toBe(201)

      // WHEN: The schedule and the meeting are read back
      const listing = await request.get('/api/automations')
      const automations: readonly ListedAutomation[] = await listing.json()
      const report = automations.find((a) => a.name === 'morning-report')
      const records = await request.get('/api/tables/1/records?format=display')

      // THEN: The schedule still runs at 09:00 UTC
      expect(report?.trigger.timezone).toBe('UTC')
      expect(wallClockHour(report?.trigger.nextRunAt ?? '', 'UTC')).toBe(9)

      // AND: The meeting still displays in UTC (10:00), not in the process zone
      // (Tokyo would read 19:00). This half is what proves TZ actually reached
      // the process: the schedule half alone would pass on a server that never
      // saw the variable.
      expect((await records.json()).records[0].fields.starts_at.displayValue).toBe(
        '6/15/2025 10:00'
      )
    }
  )

  // DEC-1779 C4: a day is in no time zone. A date field's display answer names
  // none, while a datetime beside it names the zone its time is shown in.
  test(
    'APP-OPERATOR-TIMEZONE-009: records read with ?format=display name the operator timezone for a datetime and no timezone for a date, which is a day',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an instance operated from Paris, with a table of meetings that
      // each fall on a day and start at a time
      await startServerWithSchema(
        {
          name: 'meeting-room-days',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'meetings',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'held_on', type: 'date' },
                { id: 3, name: 'starts_at', type: 'datetime' },
              ],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/1/records', {
        data: {
          fields: {
            title: 'Quarterly review',
            held_on: '2025-06-15',
            starts_at: '2025-06-15T10:00:00Z',
          },
        },
      })
      expect(created.status()).toBe(201)

      // WHEN: the meetings are read with display formatting
      const list = await request.get('/api/tables/1/records?format=display')
      expect(list.status()).toBe(200)
      const { fields } = (await list.json()).records[0]

      // THEN: (control) the start names the zone its time is shown in
      expect(fields.starts_at.displayTimezone).toBe('Europe/Paris')
      // AND: the day shows as that day, naming no zone
      expect(fields.held_on.displayValue).toContain('15')
      expect(fields.held_on).not.toHaveProperty('displayTimezone')
    }
  )

  // DEC-1779 amendment A1, point 4: a date's own `timeZone` decides which day
  // an instant or `today` falls on when it is written; the stored day is in no
  // zone, so its display answer names none, not even the field's.
  test(
    'APP-OPERATOR-TIMEZONE-010: records read with ?format=display show a date declaring its own timeZone as its stored day and name no timezone for it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an instance operated from Paris, with a table of site visits whose
      // day is kept in the Los Angeles office's zone
      await startServerWithSchema(
        {
          name: 'site-visit-days',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'visits',
              fields: [
                { id: 1, name: 'site', type: 'single-line-text' },
                { id: 2, name: 'visited_on', type: 'date', timeZone: 'America/Los_Angeles' },
              ],
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedUser()
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { site: 'Oakland warehouse', visited_on: '2025-06-15' } },
      })
      expect(created.status()).toBe(201)

      // WHEN: the visits are read with display formatting
      const list = await request.get('/api/tables/1/records?format=display')
      expect(list.status()).toBe(200)
      const { fields } = (await list.json()).records[0]

      // THEN: the visit shows its stored day, the 15th
      expect(fields.visited_on.displayValue).toMatch(/\b15\b/)
      // AND: it names no zone, neither the field's nor the operator's
      expect(fields.visited_on).not.toHaveProperty('timezone')
      expect(fields.visited_on).not.toHaveProperty('displayTimezone')
    }
  )

  test(
    'APP-OPERATOR-TIMEZONE-REGRESSION: the operator timezone drives cron triggers, agent schedules, date actions and display formatting, and explicit zones win',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      await test.step('APP-OPERATOR-TIMEZONE-001: with no SOVRIUM_TIMEZONE a cron trigger with no timezone reports its next run in UTC', async () => {
        await startServerWithSchema(
          {
            name: 'ops-reports',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'meetings',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'starts_at', type: 'datetime' },
                ],
              },
            ],
            automations: [
              {
                name: 'morning-report',
                trigger: { type: 'cron', expression: '0 9 * * *' },
                actions: [NOOP_ACTION],
              },
            ],
          },
          { env: { TZ: 'Asia/Tokyo' } }
        )
        await createAuthenticatedAdmin({ email: 'ops.admin@example.com' })
        const automations: readonly ListedAutomation[] = await (
          await request.get('/api/automations')
        ).json()
        const report = automations.find((a) => a.name === 'morning-report')
        expect(report?.trigger.timezone).toBe('UTC')
        expect(wallClockHour(report?.trigger.nextRunAt ?? '', 'UTC')).toBe(9)
      })

      await test.step('APP-OPERATOR-TIMEZONE-008: TZ alone does not change the operator timezone', async () => {
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Quarterly review', starts_at: '2025-06-15T10:00:00Z' } },
        })
        expect(created.status()).toBe(201)
        const records = await request.get('/api/tables/1/records?format=display')
        expect((await records.json()).records[0].fields.starts_at.displayValue).toBe(
          '6/15/2025 10:00'
        )
      })

      await test.step('APP-OPERATOR-TIMEZONE-007: an invalid SOVRIUM_TIMEZONE refuses to boot, naming the variable and the value', async () => {
        await expect(
          startServerWithSchema(
            {
              name: 'ops-reports',
              automations: [
                {
                  name: 'morning-report',
                  trigger: { type: 'cron', expression: '0 9 * * *' },
                  actions: [NOOP_ACTION],
                },
              ],
            },
            { env: { SOVRIUM_TIMEZONE: 'Mars/Olympus' } }
          )
        ).rejects.toThrow(
          /SOVRIUM_TIMEZONE[\s\S]*Mars\/Olympus|Mars\/Olympus[\s\S]*SOVRIUM_TIMEZONE/
        )
      })

      await startServerWithSchema(
        {
          name: 'paris-office',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'meetings',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'starts_at', type: 'datetime' },
                { id: 3, name: 'held_on', type: 'date' },
              ],
            },
          ],
          automations: [
            {
              name: 'paris-report',
              trigger: { type: 'cron', expression: '0 9 * * *' },
              actions: [NOOP_ACTION],
            },
            {
              name: 'tokyo-report',
              trigger: { type: 'cron', expression: '0 9 * * *', timezone: 'Asia/Tokyo' },
              actions: [NOOP_ACTION],
            },
            {
              name: 'render-order-time',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'renderPlacedAt',
                  type: 'date',
                  operator: 'format',
                  props: { input: '{{trigger.data.placedAt}}', pattern: 'yyyy-MM-dd HH:mm' },
                },
                respondWithStepOutput('{{steps.renderPlacedAt}}'),
              ],
            },
          ],
          agents: [
            {
              name: 'inbox-triage',
              role: 'member',
              systemPrompt: 'You triage the support inbox every morning.',
              schedule: {
                cron: '0 9 * * *',
                taskPrompt: 'Triage the tickets received overnight by priority.',
              },
            },
          ],
        },
        { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' } }
      )
      await createAuthenticatedAdmin({ email: 'paris.admin@example.com' })

      await test.step('APP-OPERATOR-TIMEZONE-002: with SOVRIUM_TIMEZONE=Europe/Paris a cron trigger with no timezone reports its next run at 09:00 Paris time', async () => {
        const automations: readonly ListedAutomation[] = await (
          await request.get('/api/automations')
        ).json()
        const paris = automations.find((a) => a.name === 'paris-report')
        expect(paris?.trigger.timezone).toBe('Europe/Paris')
        expect(wallClockHour(paris?.trigger.nextRunAt ?? '', 'Europe/Paris')).toBe(9)
      })

      await test.step('APP-OPERATOR-TIMEZONE-003: the own timezone of a cron trigger wins over SOVRIUM_TIMEZONE', async () => {
        const automations: readonly ListedAutomation[] = await (
          await request.get('/api/automations')
        ).json()
        const tokyo = automations.find((a) => a.name === 'tokyo-report')
        expect(tokyo?.trigger.timezone).toBe('Asia/Tokyo')
        expect(wallClockHour(tokyo?.trigger.nextRunAt ?? '', 'Asia/Tokyo')).toBe(9)
      })

      await test.step('APP-OPERATOR-TIMEZONE-004: an agent schedule with no timezone follows SOVRIUM_TIMEZONE', async () => {
        const response = await request.get('/api/agents/inbox-triage/schedule')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.timezone).toBe('Europe/Paris')
        expect(wallClockHour(body.nextRunAt, 'Europe/Paris')).toBe(9)
      })

      await test.step('APP-OPERATOR-TIMEZONE-005: a date action with no timezone formats in the operator timezone', async () => {
        const response = await request.post('/api/automations/render-order-time/webhook', {
          data: { placedAt: '2026-01-15T08:30:00Z' },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).output?.formatted).toBe('2026-01-15 09:30')
      })

      await test.step('APP-OPERATOR-TIMEZONE-006: records read with ?format=display render dates and times in the operator timezone', async () => {
        await createAuthenticatedUser({ email: 'paris.member@example.com' })
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { title: 'Quarterly review', starts_at: '2025-06-15T10:00:00Z' } },
        })
        expect(created.status()).toBe(201)
        const { id } = await created.json()
        const one = await request.get(`/api/tables/1/records/${id}?format=display`)
        expect((await one.json()).fields.starts_at).toBe('6/15/2025 12:00')
        const utc = await request.get(`/api/tables/1/records/${id}?format=display&timezone=UTC`)
        expect((await utc.json()).fields.starts_at).toBe('6/15/2025 10:00')
      })

      await test.step('APP-OPERATOR-TIMEZONE-009: a date read with ?format=display shows its day and names no timezone, while a datetime names the operator timezone', async () => {
        const created = await request.post('/api/tables/1/records', {
          data: {
            fields: {
              title: 'Board day',
              held_on: '2025-06-15',
              starts_at: '2025-06-15T10:00:00Z',
            },
          },
        })
        expect(created.status()).toBe(201)
        const list = await request.get('/api/tables/1/records?format=display')
        expect(list.status()).toBe(200)
        const { records } = (await list.json()) as {
          records: Array<{ fields: Record<string, Record<string, unknown> | string> }>
        }
        const board = records.find((record) => record.fields['title'] === 'Board day')
        expect(board?.fields['starts_at']).toHaveProperty('displayTimezone', 'Europe/Paris')
        expect(
          String((board?.fields['held_on'] as Record<string, unknown>)['displayValue'])
        ).toContain('15')
        expect(board?.fields['held_on']).not.toHaveProperty('displayTimezone')
      })

      await test.step('APP-OPERATOR-TIMEZONE-010: a date declaring its own timeZone shows its stored day and names no timezone, neither its own nor the operator one', async () => {
        await startServerWithSchema(
          {
            name: 'site-visit-days',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'visits',
                fields: [
                  { id: 1, name: 'site', type: 'single-line-text' },
                  { id: 2, name: 'visited_on', type: 'date', timeZone: 'America/Los_Angeles' },
                ],
              },
            ],
          },
          { env: { SOVRIUM_TIMEZONE: 'Europe/Paris' }, freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'oakland.member@example.com' })
        const created = await request.post('/api/tables/1/records', {
          data: { fields: { site: 'Oakland warehouse', visited_on: '2025-06-15' } },
        })
        expect(created.status()).toBe(201)
        const list = await request.get('/api/tables/1/records?format=display')
        expect(list.status()).toBe(200)
        const { fields } = (await list.json()).records[0]
        expect(fields.visited_on.displayValue).toMatch(/\b15\b/)
        expect(fields.visited_on).not.toHaveProperty('timezone')
        expect(fields.visited_on).not.toHaveProperty('displayTimezone')
      })
    }
  )
})
