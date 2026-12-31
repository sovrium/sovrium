/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Date Actions
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DATE
 *
 * The instants below are chosen, not arbitrary:
 *
 *  - `2026-03-29` is the Paris spring-forward (02:00 → 03:00 local), so every
 *    `Europe/Paris` case spanning it has a UTC answer that differs. A date test
 *    that only ever runs in UTC cannot tell a zone-aware implementation from one
 *    that ignores the zone entirely.
 *  - `2026-03-15T23:30:00Z` is 16 March in Paris, so the zone moves the DAY and
 *    not merely the hour.
 */

test.describe('US-AUTOMATIONS-ACTIONS-DATE: Date Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-DATE-FORMAT-001: date:format renders an instant in a given timezone and locale, using localised month and weekday names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation formatting a late-evening UTC instant for a French
      // reader in Paris — the zone pushes it onto the NEXT calendar day.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'render-timestamp',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'renderFr',
                type: 'date',
                operator: 'format',
                props: {
                  input: '{{trigger.data.occurredAt}}',
                  pattern: "EEEE dd MMMM yyyy 'à' HH:mm",
                  timezone: 'Europe/Paris',
                  locale: 'fr-FR',
                },
              },
              respondWithStepOutput('{{steps.renderFr}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with 23:30 UTC on 15 March
      const response = await request.post('/api/automations/render-timestamp/webhook', {
        data: { occurredAt: '2026-03-15T23:30:00Z' },
      })

      // THEN: The output is the Paris wall-clock time with French names, and the
      // quoted literal survives tokenisation
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.formatted).toBe('lundi 16 mars 2026 à 00:30')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-FORMAT-002: date:format fails the step on a token outside the closed vocabulary rather than emitting it literally',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation whose pattern uses `QQ` (quarter) — a real LDML
      // token this engine deliberately does not implement.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'render-quarter',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'renderQuarter',
                type: 'date',
                operator: 'format',
                props: { input: '2026-03-15T23:30:00Z', pattern: 'yyyy-QQ' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/render-quarter/webhook', { data: {} })

      // THEN: The RUN is reported as failed and its history names the offending
      // token — silence here would ship `2026-QQ` into a customer-facing
      // document. The webhook's answer carries no step error, so the token is
      // read off the run, along with the failed step and its missing output.
      expect(response.status()).toBe(500)
      const body = await response.json()
      expect(body.status).toBe('failed')
      const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
      expect(run.error).toContain('Unknown date token "Q"')
      const step = run.steps.find((s: { name: string }) => s.name === 'renderQuarter')
      expect(step?.status).toBe('failed')
      expect(step?.output?.formatted).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-PARSE-001: date:parse reports an unreadable input as valid:false data and lets the run continue',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation parsing a day-first string against a year-first
      // pattern, followed by a step that only runs if the branch was not stopped
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'read-due-date',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readDate',
                type: 'date',
                operator: 'parse',
                props: { input: '{{trigger.data.dueDate}}', pattern: 'yyyy-MM-dd' },
              },
              {
                name: 'route',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { reached: true, sawValid: context.inputData.valid, sawInstant: context.inputData.instant || "none" } }',
                  inputData: {
                    valid: '{{steps.readDate.valid}}',
                    instant: '{{steps.readDate.instant}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.route}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A string that does not match the pattern is submitted
      const response = await request.post('/api/automations/read-due-date/webhook', {
        data: { dueDate: '15/03/2026' },
      })

      // THEN: The run SUCCEEDS with a false verdict, and the downstream step ran.
      // Failing the step instead would burn the retry budget on a deterministic
      // answer and stop the branch before anything could route the bad row.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.reached).toBe(true)
      expect(body.output?.sawValid).toBe(false)
      expect(body.output?.sawInstant).toBe('none')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-PARSE-002: date:parse reads a wall-clock string in the given timezone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation reading a Paris wall-clock string. Without the zone
      // the same string is an hour or two off, silently.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'read-paris-time',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readDate',
                type: 'date',
                operator: 'parse',
                props: {
                  input: '{{trigger.data.localTime}}',
                  pattern: 'yyyy-MM-dd HH:mm',
                  timezone: 'Europe/Paris',
                },
              },
              respondWithStepOutput('{{steps.readDate}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: 08:30 local on a CET date is submitted
      const response = await request.post('/api/automations/read-paris-time/webhook', {
        data: { localTime: '2026-03-15 08:30' },
      })

      // THEN: The instant is the UTC equivalent (CET, +01:00), not 08:30Z
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.valid).toBe(true)
      expect(body.output?.instant).toBe('2026-03-15T07:30:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-ADD-001: date:add shifts by calendar days in the given timezone, so a day across a DST boundary is 23 hours and not 24',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Two automations adding ONE DAY to the same instant — one in
      // Europe/Paris, one in the default UTC. 2026-03-29 is the Paris
      // spring-forward, so a zone-aware answer must differ from the UTC one.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'shift-paris',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'nextDay',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-28T12:00:00Z', days: 1, timezone: 'Europe/Paris' },
              },
              respondWithStepOutput('{{steps.nextDay}}'),
            ],
          },
          {
            name: 'shift-utc',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'nextDay',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-28T12:00:00Z', days: 1 },
              },
              respondWithStepOutput('{{steps.nextDay}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations run
      const paris = await request.post('/api/automations/shift-paris/webhook', { data: {} })
      const utc = await request.post('/api/automations/shift-utc/webhook', { data: {} })

      // THEN: Paris lands on the same wall-clock time 23 real hours later, UTC on
      // 24. The wall clock is what "tomorrow" means to the person reading it.
      expect(paris.status()).toBe(200)
      expect((await paris.json()).output?.instant).toBe('2026-03-29T11:00:00.000Z')
      expect(utc.status()).toBe(200)
      expect((await utc.json()).output?.instant).toBe('2026-03-29T12:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-ADD-002: a date:add or date:subtract with no duration component is rejected at config validation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An add action carrying at least one component
      // WHEN/THEN: Config is accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'shift-forward',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'nextWeek',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-28T12:00:00Z', days: 7 },
                },
              ],
            },
          ],
        })
      ).resolves.not.toThrow()

      // GIVEN: An add action with no duration at all — the shape a misspelled
      // unit key decodes to, because the decoder silently drops unknown keys
      // THEN: Config is rejected, rather than running as a silent no-op that
      // only surfaces as wrong data downstream
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'shift-forward',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'nextWeek',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-28T12:00:00Z' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()

      // GIVEN: The same omission on subtract
      // THEN: Also rejected — the two operators must agree
      await expect(
        startServerWithSchema({
          name: 'test-app',
          automations: [
            {
              name: 'shift-back',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'lastWeek',
                  type: 'date',
                  operator: 'subtract',
                  props: { input: '2026-03-28T12:00:00Z' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-ADD-003: date:add treats hour-and-below as FIXED elapsed time, so 24 hours and 1 day part company across a DST boundary',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: `24 hours` and `1 day` added to the SAME instant in the SAME
      // zone, across the Paris spring-forward. The pair is the assertion: a
      // lone `+24 hours → 24 hours` is ALSO what a zone-blind implementation
      // produces, so on its own it proves nothing. Only the two answers landing
      // an hour apart shows the split is real.
      //
      // Also here: all three fixed constructors at once, and the composability
      // property the split exists for — `add { hours: 3 }` measured back by
      // `diff` in `hour` must be 3. That chain starts at 01:30 Paris local with
      // the 02:00→03:00 gap ahead of it, where wall-clock arithmetic answers 2.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'fixed-vs-calendar',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'plus24Hours',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-28T12:00:00Z', hours: 24, timezone: 'Europe/Paris' },
              },
              {
                name: 'plusOneDay',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-28T12:00:00Z', days: 1, timezone: 'Europe/Paris' },
              },
              {
                name: 'plusMixed',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-28T12:00:00Z', hours: 1, minutes: 30, seconds: 15 },
              },
              {
                name: 'shift3h',
                type: 'date',
                operator: 'add',
                props: { input: '2026-03-29T00:30:00Z', hours: 3, timezone: 'Europe/Paris' },
              },
              {
                name: 'measure3h',
                type: 'date',
                operator: 'diff',
                props: {
                  from: '2026-03-29T00:30:00Z',
                  to: '{{steps.shift3h.instant}}',
                  unit: 'hour',
                  timezone: 'Europe/Paris',
                },
              },
              {
                name: 'collect',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                  inputData: {
                    hours24: '{{steps.plus24Hours.instant}}',
                    oneDay: '{{steps.plusOneDay.instant}}',
                    mixed: '{{steps.plusMixed.instant}}',
                    roundTrip: '{{steps.measure3h.value}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.collect}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/fixed-vs-calendar/webhook', {
        data: {},
      })

      // THEN: `24 hours` is 24 REAL hours — the zone does not shorten it — while
      // `1 day` is the 23-hour Paris day. Two different questions, two different
      // answers, from the same instant in the same zone.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.hours24).toBe('2026-03-29T12:00:00.000Z')
      expect(body.output?.oneDay).toBe('2026-03-29T11:00:00.000Z')

      // AND: minutes and seconds are fixed on the same terms as hours
      expect(body.output?.mixed).toBe('2026-03-28T13:30:15.000Z')

      // AND: `add` and `diff` agree on what an hour is. If `add` resolved hours
      // against the wall clock this would be 2, because the three-hour shift
      // crosses the spring-forward gap — and every automation that adds a
      // deadline and then measures it would be silently an hour out.
      expect(body.output?.roundTrip).toBe(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-SUBTRACT-001: date:subtract shifts an instant backward by a positive duration',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation computing a reminder window seven days before a due
      // date, spelled with positive numbers rather than `add: { days: -7 }`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'reminder-window',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'sevenDaysBefore',
                type: 'date',
                operator: 'subtract',
                props: { input: '{{trigger.data.dueAt}}', days: 7 },
              },
              respondWithStepOutput('{{steps.sevenDaysBefore}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A due date is submitted
      const response = await request.post('/api/automations/reminder-window/webhook', {
        data: { dueAt: '2026-03-28T12:00:00Z' },
      })

      // THEN: The instant moved backward by exactly seven days
      expect(response.status()).toBe(200)
      expect((await response.json()).output?.instant).toBe('2026-03-21T12:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-SUBTRACT-002: date:subtract applies the same fixed/calendar split backwards, so it cannot silently drop its hour-and-below components',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The ADD-003 pair run in reverse from the far side of the Paris
      // spring-forward. This is a separate arm because the backward path is
      // where the fixed half is most easily lost: an implementation that builds
      // one elapsed duration and negates it depends on that duration being
      // signed, and a non-negative duration type would clamp the negation to
      // zero — leaving `subtract { hours: 24 }` returning its own input while
      // every calendar-unit test in this file stayed green.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'rewind',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'minus24Hours',
                type: 'date',
                operator: 'subtract',
                props: { input: '2026-03-29T12:00:00Z', hours: 24, timezone: 'Europe/Paris' },
              },
              {
                name: 'minusOneDay',
                type: 'date',
                operator: 'subtract',
                props: { input: '2026-03-29T12:00:00Z', days: 1, timezone: 'Europe/Paris' },
              },
              {
                name: 'collect',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                  inputData: {
                    hours24: '{{steps.minus24Hours.instant}}',
                    oneDay: '{{steps.minusOneDay.instant}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.collect}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/rewind/webhook', { data: {} })

      // THEN: 24 hours back is 24 real hours; one day back lands on the same
      // wall clock, which here is only 23 hours. Neither equals the input, which
      // is what a dropped fixed component would produce.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.hours24).toBe('2026-03-28T12:00:00.000Z')
      expect(body.output?.oneDay).toBe('2026-03-28T13:00:00.000Z')
      expect(body.output?.hours24).not.toBe('2026-03-29T12:00:00.000Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-DIFF-001: date:diff is signed, truncated toward zero, and counts calendar days against the given timezone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Three diffs over the SAME 47-hour interval spanning the Paris
      // spring-forward, plus one with the ends swapped
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'measure',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'daysParis',
                type: 'date',
                operator: 'diff',
                props: {
                  from: '2026-03-28T12:00:00Z',
                  to: '2026-03-30T11:00:00Z',
                  unit: 'day',
                  timezone: 'Europe/Paris',
                },
              },
              {
                name: 'daysUtc',
                type: 'date',
                operator: 'diff',
                props: {
                  from: '2026-03-28T12:00:00Z',
                  to: '2026-03-30T11:00:00Z',
                  unit: 'day',
                },
              },
              {
                name: 'hours',
                type: 'date',
                operator: 'diff',
                props: {
                  from: '2026-03-28T12:00:00Z',
                  to: '2026-03-30T11:00:00Z',
                  unit: 'hour',
                },
              },
              {
                name: 'overdue',
                type: 'date',
                operator: 'diff',
                props: {
                  from: '2026-03-30T11:00:00Z',
                  to: '2026-03-28T12:00:00Z',
                  unit: 'hour',
                },
              },
              {
                name: 'collect',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                  inputData: {
                    daysParis: '{{steps.daysParis.value}}',
                    daysUtc: '{{steps.daysUtc.value}}',
                    hours: '{{steps.hours.value}}',
                    overdue: '{{steps.overdue.value}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.collect}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/measure/webhook', { data: {} })

      // THEN: 47 elapsed hours are TWO whole calendar days in Paris (one of them
      // is 23 hours long) but only ONE in UTC — the zone is not cosmetic. Hours
      // are fixed-length and ignore it, and the reversed interval is negative
      // rather than an absolute distance.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.daysParis).toBe(2)
      expect(body.output?.daysUtc).toBe(1)
      expect(body.output?.hours).toBe(47)
      expect(body.output?.overdue).toBe(-47)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-STARTOF-001: date:startOf and date:endOf bound the LOCAL calendar day inclusively, and weeks run Monday to Sunday',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation bracketing "today in Paris" for a report filter,
      // alongside the same boundary taken in UTC, plus the week around a
      // Wednesday (2026-06-17) — weeks are ISO 8601, Monday to Sunday
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'day-range',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'dayStart',
                type: 'date',
                operator: 'startOf',
                props: {
                  input: '2026-06-15T20:30:00Z',
                  unit: 'day',
                  timezone: 'Europe/Paris',
                },
              },
              {
                name: 'dayEnd',
                type: 'date',
                operator: 'endOf',
                props: {
                  input: '2026-06-15T20:30:00Z',
                  unit: 'day',
                  timezone: 'Europe/Paris',
                },
              },
              {
                name: 'dayStartUtc',
                type: 'date',
                operator: 'startOf',
                props: { input: '2026-06-15T20:30:00Z', unit: 'day' },
              },
              {
                name: 'weekStart',
                type: 'date',
                operator: 'startOf',
                props: { input: '2026-06-17T12:00:00Z', unit: 'week' },
              },
              {
                name: 'weekEnd',
                type: 'date',
                operator: 'endOf',
                props: { input: '2026-06-17T12:00:00Z', unit: 'week' },
              },
              {
                name: 'collect',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                  inputData: {
                    start: '{{steps.dayStart.instant}}',
                    end: '{{steps.dayEnd.instant}}',
                    startUtc: '{{steps.dayStartUtc.instant}}',
                    weekStart: '{{steps.weekStart.instant}}',
                    weekEnd: '{{steps.weekEnd.instant}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.collect}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/day-range/webhook', { data: {} })

      // THEN: The Paris day begins at 22:00Z the PREVIOUS calendar day and ends
      // at 21:59:59.999Z — two hours off the UTC day, which is exactly the gap
      // that puts an hour of "yesterday" into today's report every day.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.start).toBe('2026-06-14T22:00:00.000Z')
      expect(body.output?.end).toBe('2026-06-15T21:59:59.999Z')
      expect(body.output?.startUtc).toBe('2026-06-15T00:00:00.000Z')

      // AND: the week around a Wednesday runs Monday 00:00 to Sunday 23:59:59.999.
      // `Effect.DateTime` defaults to a SUNDAY-start week, so this is the
      // assertion that keeps the ISO convention from silently regressing.
      expect(body.output?.weekStart).toBe('2026-06-15T00:00:00.000Z')
      expect(body.output?.weekEnd).toBe('2026-06-21T23:59:59.999Z')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-NOW-001: date:now returns a UTC instant, and renders it in the given timezone and locale when a pattern is supplied',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation stamping a run with both the raw instant and a
      // French rendering — the one-step form the optional `pattern` exists for
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'stamp-run',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'stamp',
                type: 'date',
                operator: 'now',
                props: {
                  pattern: "yyyy-MM-dd'T'HH:mm",
                  timezone: 'Europe/Paris',
                  locale: 'fr-FR',
                },
              },
              respondWithStepOutput('{{steps.stamp}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const before = Date.now()
      const response = await request.post('/api/automations/stamp-run/webhook', { data: {} })
      const after = Date.now()

      // THEN: `instant` is a real UTC instant captured during the run, and
      // `formatted` is the Paris rendering of that same moment
      expect(response.status()).toBe(200)
      const body = await response.json()
      const instant = String(body.output?.instant)
      expect(instant).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(Date.parse(instant)).toBeGreaterThanOrEqual(before - 1000)
      expect(Date.parse(instant)).toBeLessThanOrEqual(after + 1000)
      expect(body.output?.formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      expect(body.output?.formatted).not.toBe(instant.slice(0, 16))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DATE-CODE-001: date operators are callable as context.actions.date.<operator> from a code action, where the handler re-applies the guards the schema never gets to run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action calling the native invoker directly. This path
      // synthesises raw props and NEVER decodes them against the date schemas,
      // so every guard the schemas express has to exist in the handler too or a
      // typo reaches the calculator.
      //
      // The two failing calls below are chosen because nothing else can catch
      // them: `now` WITHOUT a pattern never reaches the formatter, so the
      // handler's timezone check is the only zone validation on that path; and
      // an empty duration is unreachable from declared config (the schema
      // rejects it at boot), so this is the only place that guard can be
      // observed at all.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'drive-date',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'drive',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute(context: CodeContext) {
                    const settle = (promise) =>
                      promise.then(() => 'NO ERROR RAISED').catch((error) => String(error.message))
                    const good = await context.actions.date.format({
                      input: '2026-03-15T23:30:00Z',
                      pattern: 'yyyy-MM-dd HH:mm',
                      timezone: 'Europe/Paris',
                    })
                    const badZone = await settle(context.actions.date.format({
                      input: '2026-03-15T23:30:00Z',
                      pattern: 'yyyy-MM-dd',
                      timezone: 'Europe/Paaris',
                    }))
                    const badZoneNoPattern = await settle(context.actions.date.now({
                      timezone: 'Europe/Paaris',
                    }))
                    const emptyDuration = await settle(context.actions.date.add({
                      input: '2026-03-15T23:30:00Z',
                    }))
                    return { formatted: good.formatted, badZone, badZoneNoPattern, emptyDuration }
                  }`,
                },
              },
              respondWithStepOutput('{{steps.drive}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/drive-date/webhook', { data: {} })

      // THEN: The valid call returns the Paris rendering as a value, and each
      // misuse surfaces as a readable rejection rather than a wrong answer:
      // a misspelled zone is named, a zone with no pattern is still rejected,
      // and a shift of nothing is refused instead of returning the input
      // unchanged.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.formatted).toBe('2026-03-16 00:30')
      expect(body.output?.badZone).toContain('Europe/Paaris')
      expect(body.output?.badZone).not.toBe('NO ERROR RAISED')
      expect(body.output?.badZoneNoPattern).toContain('Europe/Paaris')
      expect(body.output?.badZoneNoPattern).not.toBe('NO ERROR RAISED')
      expect(body.output?.emptyDuration).toContain('at least one duration component')
      expect(body.output?.emptyDuration).not.toBe('NO ERROR RAISED')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 13 @spec tests - covers: date:format, parse, add, subtract,
  // diff, startOf, endOf, now, and the code-action native invoker
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-DATE-REGRESSION: user can complete full date actions workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      await test.step('Setup: Start server with comprehensive date automations', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'render-timestamp',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'renderFr',
                  type: 'date',
                  operator: 'format',
                  props: {
                    input: '{{trigger.data.occurredAt}}',
                    pattern: "EEEE dd MMMM yyyy 'à' HH:mm",
                    timezone: 'Europe/Paris',
                    locale: 'fr-FR',
                  },
                },
                respondWithStepOutput('{{steps.renderFr}}'),
              ],
            },
            {
              name: 'render-quarter',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'renderQuarter',
                  type: 'date',
                  operator: 'format',
                  props: { input: '2026-03-15T23:30:00Z', pattern: 'yyyy-QQ' },
                },
              ],
            },
            {
              name: 'read-due-date',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readDate',
                  type: 'date',
                  operator: 'parse',
                  props: {
                    input: '{{trigger.data.dueDate}}',
                    pattern: 'yyyy-MM-dd HH:mm',
                    timezone: 'Europe/Paris',
                  },
                },
                {
                  name: 'route',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { reached: true, sawValid: context.inputData.valid, sawInstant: context.inputData.instant || "none" } }',
                    inputData: {
                      valid: '{{steps.readDate.valid}}',
                      instant: '{{steps.readDate.instant}}',
                    },
                  },
                },
                respondWithStepOutput('{{steps.route}}'),
              ],
            },
            {
              name: 'shift-window',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'nextDayParis',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-28T12:00:00Z', days: 1, timezone: 'Europe/Paris' },
                },
                {
                  name: 'nextDayUtc',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-28T12:00:00Z', days: 1 },
                },
                {
                  name: 'sevenDaysBefore',
                  type: 'date',
                  operator: 'subtract',
                  props: { input: '2026-03-28T12:00:00Z', days: 7 },
                },
                {
                  name: 'plus24Hours',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-28T12:00:00Z', hours: 24, timezone: 'Europe/Paris' },
                },
                {
                  name: 'minus24Hours',
                  type: 'date',
                  operator: 'subtract',
                  props: { input: '2026-03-29T12:00:00Z', hours: 24, timezone: 'Europe/Paris' },
                },
                {
                  name: 'shift3h',
                  type: 'date',
                  operator: 'add',
                  props: { input: '2026-03-29T00:30:00Z', hours: 3, timezone: 'Europe/Paris' },
                },
                {
                  name: 'measure3h',
                  type: 'date',
                  operator: 'diff',
                  props: {
                    from: '2026-03-29T00:30:00Z',
                    to: '{{steps.shift3h.instant}}',
                    unit: 'hour',
                    timezone: 'Europe/Paris',
                  },
                },
                {
                  name: 'collect',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                    inputData: {
                      paris: '{{steps.nextDayParis.instant}}',
                      utc: '{{steps.nextDayUtc.instant}}',
                      before: '{{steps.sevenDaysBefore.instant}}',
                      hours24: '{{steps.plus24Hours.instant}}',
                      minus24: '{{steps.minus24Hours.instant}}',
                      roundTrip: '{{steps.measure3h.value}}',
                    },
                  },
                },
                respondWithStepOutput('{{steps.collect}}'),
              ],
            },
            {
              name: 'measure',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'daysParis',
                  type: 'date',
                  operator: 'diff',
                  props: {
                    from: '2026-03-28T12:00:00Z',
                    to: '2026-03-30T11:00:00Z',
                    unit: 'day',
                    timezone: 'Europe/Paris',
                  },
                },
                {
                  name: 'daysUtc',
                  type: 'date',
                  operator: 'diff',
                  props: {
                    from: '2026-03-28T12:00:00Z',
                    to: '2026-03-30T11:00:00Z',
                    unit: 'day',
                  },
                },
                {
                  name: 'overdue',
                  type: 'date',
                  operator: 'diff',
                  props: {
                    from: '2026-03-30T11:00:00Z',
                    to: '2026-03-28T12:00:00Z',
                    unit: 'hour',
                  },
                },
                {
                  name: 'collect',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                    inputData: {
                      daysParis: '{{steps.daysParis.value}}',
                      daysUtc: '{{steps.daysUtc.value}}',
                      overdue: '{{steps.overdue.value}}',
                    },
                  },
                },
                respondWithStepOutput('{{steps.collect}}'),
              ],
            },
            {
              name: 'day-range',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'dayStart',
                  type: 'date',
                  operator: 'startOf',
                  props: {
                    input: '2026-06-15T20:30:00Z',
                    unit: 'day',
                    timezone: 'Europe/Paris',
                  },
                },
                {
                  name: 'dayEnd',
                  type: 'date',
                  operator: 'endOf',
                  props: {
                    input: '2026-06-15T20:30:00Z',
                    unit: 'day',
                    timezone: 'Europe/Paris',
                  },
                },
                {
                  name: 'weekStart',
                  type: 'date',
                  operator: 'startOf',
                  props: { input: '2026-06-17T12:00:00Z', unit: 'week' },
                },
                {
                  name: 'weekEnd',
                  type: 'date',
                  operator: 'endOf',
                  props: { input: '2026-06-17T12:00:00Z', unit: 'week' },
                },
                {
                  name: 'collect',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { ...context.inputData } }',
                    inputData: {
                      start: '{{steps.dayStart.instant}}',
                      end: '{{steps.dayEnd.instant}}',
                      weekStart: '{{steps.weekStart.instant}}',
                      weekEnd: '{{steps.weekEnd.instant}}',
                    },
                  },
                },
                respondWithStepOutput('{{steps.collect}}'),
              ],
            },
            {
              name: 'stamp-run',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'stamp',
                  type: 'date',
                  operator: 'now',
                  props: {
                    pattern: "yyyy-MM-dd'T'HH:mm",
                    timezone: 'Europe/Paris',
                    locale: 'fr-FR',
                  },
                },
                respondWithStepOutput('{{steps.stamp}}'),
              ],
            },
            {
              name: 'drive-date',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'drive',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: `async function execute(context: CodeContext) {
                      const settle = (promise) =>
                        promise.then(() => 'NO ERROR RAISED').catch((error) => String(error.message))
                      const good = await context.actions.date.format({
                        input: '2026-03-15T23:30:00Z',
                        pattern: 'yyyy-MM-dd HH:mm',
                        timezone: 'Europe/Paris',
                      })
                      const badZone = await settle(context.actions.date.format({
                        input: '2026-03-15T23:30:00Z',
                        pattern: 'yyyy-MM-dd',
                        timezone: 'Europe/Paaris',
                      }))
                      const badZoneNoPattern = await settle(context.actions.date.now({
                        timezone: 'Europe/Paaris',
                      }))
                      const emptyDuration = await settle(context.actions.date.add({
                        input: '2026-03-15T23:30:00Z',
                      }))
                      return { formatted: good.formatted, badZone, badZoneNoPattern, emptyDuration }
                    }`,
                  },
                },
                respondWithStepOutput('{{steps.drive}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-FORMAT-001: Renders in a timezone and locale', async () => {
        const response = await request.post('/api/automations/render-timestamp/webhook', {
          data: { occurredAt: '2026-03-15T23:30:00Z' },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).output?.formatted).toBe('lundi 16 mars 2026 à 00:30')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-FORMAT-002: Unknown token fails the step', async () => {
        const response = await request.post('/api/automations/render-quarter/webhook', { data: {} })
        expect(response.status()).toBe(500)
        const body = await response.json()
        expect(body.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
        expect(run.error).toContain('Unknown date token "Q"')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-PARSE-001: Invalid input is data, not a failure', async () => {
        const response = await request.post('/api/automations/read-due-date/webhook', {
          data: { dueDate: '15/03/2026' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.reached).toBe(true)
        expect(body.output?.sawValid).toBe(false)
        expect(body.output?.sawInstant).toBe('none')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-PARSE-002: Wall clock is read in the given zone', async () => {
        const response = await request.post('/api/automations/read-due-date/webhook', {
          data: { dueDate: '2026-03-15 08:30' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.sawValid).toBe(true)
        expect(body.output?.sawInstant).toBe('2026-03-15T07:30:00.000Z')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-ADD-001: Calendar day is DST-correct in a zone', async () => {
        const response = await request.post('/api/automations/shift-window/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.paris).toBe('2026-03-29T11:00:00.000Z')
        expect(body.output?.utc).toBe('2026-03-29T12:00:00.000Z')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-SUBTRACT-001: Shifts backward by a positive duration', async () => {
        const response = await request.post('/api/automations/shift-window/webhook', { data: {} })
        expect(response.status()).toBe(200)
        expect((await response.json()).output?.before).toBe('2026-03-21T12:00:00.000Z')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-ADD-003 + APP-AUTOMATION-ACTION-DATE-SUBTRACT-002: Hour-and-below are fixed elapsed time, both directions', async () => {
        const response = await request.post('/api/automations/shift-window/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        // Same instant, same zone: 24 hours and 1 day are an hour apart
        expect(body.output?.hours24).toBe('2026-03-29T12:00:00.000Z')
        expect(body.output?.paris).toBe('2026-03-29T11:00:00.000Z')
        expect(body.output?.minus24).toBe('2026-03-28T12:00:00.000Z')
        // `add` and `diff` agree on what an hour is, even across the DST gap
        expect(body.output?.roundTrip).toBe(3)
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-DIFF-001: Signed and zone-sensitive for calendar units', async () => {
        const response = await request.post('/api/automations/measure/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.daysParis).toBe(2)
        expect(body.output?.daysUtc).toBe(1)
        expect(body.output?.overdue).toBe(-47)
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-STARTOF-001: Bounds the local day inclusively, weeks Monday to Sunday', async () => {
        const response = await request.post('/api/automations/day-range/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.start).toBe('2026-06-14T22:00:00.000Z')
        expect(body.output?.end).toBe('2026-06-15T21:59:59.999Z')
        expect(body.output?.weekStart).toBe('2026-06-15T00:00:00.000Z')
        expect(body.output?.weekEnd).toBe('2026-06-21T23:59:59.999Z')
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-NOW-001: Captures the current instant, optionally formatted', async () => {
        const response = await request.post('/api/automations/stamp-run/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(String(body.output?.instant)).toMatch(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
        )
        expect(body.output?.formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      })

      await test.step('APP-AUTOMATION-ACTION-DATE-CODE-001: Callable from a code action, handler guards still apply', async () => {
        const response = await request.post('/api/automations/drive-date/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.formatted).toBe('2026-03-16 00:30')
        expect(body.output?.badZone).toContain('Europe/Paaris')
        expect(body.output?.badZoneNoPattern).toContain('Europe/Paaris')
        expect(body.output?.emptyDuration).toContain('at least one duration component')
      })

      // LAST on purpose: this step boots a fresh (rejected) server, so it must
      // not run before the steps that depend on the app started in Setup.
      await test.step('APP-AUTOMATION-ACTION-DATE-ADD-002: An empty duration is rejected at config validation', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            automations: [
              {
                name: 'shift-forward',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'nextWeek',
                    type: 'date',
                    operator: 'add',
                    props: { input: '2026-03-28T12:00:00Z' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })
    }
  )
})
