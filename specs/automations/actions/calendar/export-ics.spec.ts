/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for the `calendar/exportIcs` automation action.
 *
 * Source story: docs/user-stories/as-developer/automations/actions/calendar/export-ics.md
 *
 * Validates: US-AUTOMATIONS-ACTIONS-CALENDAR-EXPORT-ICS
 *
 * The story behind it: a member registers for a meetup and receives an email
 * carrying an invite that adds the meetup to their own calendar. The `.ics`
 * is read back from the delivered message in Mailpit, so a spec proves what
 * the member's calendar receives, not what the step reported.
 */

test.use({ serverMode: 'inprocess' })

/** The meetup app: a registration starts the invite email. */
const MEETUPS = {
  name: 'lyon-meetups',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'registrations',
      fields: [
        { id: 1, name: 'email', type: 'email' },
        { id: 2, name: 'event_title', type: 'single-line-text' },
        { id: 3, name: 'starts_at', type: 'datetime' },
        { id: 4, name: 'ends_at', type: 'datetime' },
        { id: 5, name: 'venue', type: 'single-line-text' },
        { id: 6, name: 'notes', type: 'long-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  automations: [
    {
      name: 'send-invite',
      trigger: { type: 'record', table: 'registrations', events: ['create'] },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: {
            title: '{{trigger.record.event_title}}',
            start: '{{trigger.record.starts_at}}',
            end: '{{trigger.record.ends_at}}',
            location: '{{trigger.record.venue}}',
            description: '{{trigger.record.notes}}',
            timezone: 'Europe/Paris',
          },
        },
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.record.email}}',
            subject: 'You are registered: {{trigger.record.event_title}}',
            body: '<p>See you there. The invite is attached.</p>',
            attachments: ['{{steps.invite.file}}'],
          },
        },
      ],
    },
    {
      name: 'send-offsite-invite',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: {
            title: 'Company offsite',
            start: '{{trigger.data.body.first_day}}',
            end: '{{trigger.data.body.last_day}}',
            allDay: true,
            uid: 'offsite-2026@lyon-meetups.example',
          },
        },
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.body.to}}',
            subject: 'Offsite dates',
            body: '<p>Block these days.</p>',
            attachments: ['{{steps.invite.file}}'],
          },
        },
      ],
    },
    {
      name: 'send-call-invite',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: {
            title: 'Onboarding call',
            start: '{{trigger.data.body.start}}',
            timezone: '{{trigger.data.body.zone}}',
            uid: '{{trigger.data.body.uid}}',
          },
        },
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.body.to}}',
            subject: 'Onboarding call',
            body: '<p>Your call.</p>',
            attachments: ['{{steps.invite.file}}'],
          },
        },
      ],
    },
    {
      name: 'send-session-update',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: {
            title: 'Onboarding call',
            start: '{{trigger.data.body.start}}',
            timezone: 'Europe/Paris',
            uid: '{{trigger.data.body.uid}}',
            status: '{{trigger.data.body.status}}',
          },
        },
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.body.to}}',
            subject: 'Onboarding call update',
            body: '<p>Your call has changed.</p>',
            attachments: ['{{steps.invite.file}}'],
          },
        },
      ],
    },
    {
      name: 'send-weekly-invite',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: {
            title: 'Friday office hours',
            start: '2026-12-04T13:00:00Z',
            end: '2026-12-04T14:00:00Z',
            timezone: 'Europe/Paris',
            uid: 'office-hours@lyon-meetups.example',
            recurrence: 'FREQ=WEEKLY;BYDAY=FR',
            exdates: ['{{trigger.data.body.skip}}', '2027-01-01T13:00:00Z'],
            alarms: [{ before: '15m' }, { before: '1d' }],
          },
        },
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.body.to}}',
            subject: 'Friday office hours',
            body: '<p>Every Friday, from 14:00.</p>',
            attachments: ['{{steps.invite.file}}'],
          },
        },
      ],
    },
    {
      name: 'send-unidentified-invite',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'invite',
          type: 'calendar',
          operator: 'exportIcs',
          props: { title: 'Drop-in hours', start: '2026-12-08T09:00:00Z' },
        },
      ],
    },
  ],
} as const

const PASSWORD = 'Traboule-Fourviere-77!'

/** Create a registration as the signed-in admin; answers its id. */
const register = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, string>>
): Promise<string> => {
  const response = await request.post('/api/tables/registrations/records', { data: { fields } })
  expect(response.ok(), await response.text()).toBe(true)
  return String(((await response.json()) as { id: string | number }).id)
}

/**
 * The text of the delivered message's one `.ics` attachment. Mailpit's part
 * endpoint is read through the helper's own address, the only place it lives.
 */
const icsAttachmentOf = async (mailpit: MailpitHelper, email: MailpitEmail): Promise<string> => {
  const full = (await mailpit.getEmailById(email.ID)) as MailpitEmail & {
    readonly Attachments?: readonly {
      readonly PartID: string
      readonly FileName: string
      readonly ContentType: string
    }[]
  }
  const attachments = full.Attachments ?? []
  expect(attachments).toHaveLength(1)
  expect(attachments[0]?.FileName).toMatch(/\.ics$/)
  expect(attachments[0]?.ContentType).toMatch(/^text\/calendar/)
  const { baseUrl } = mailpit as unknown as { readonly baseUrl: string }
  const part = await fetch(`${baseUrl}/api/v1/message/${email.ID}/part/${attachments[0]!.PartID}`)
  expect(part.ok).toBe(true)
  return part.text()
}

/** The unfolded content lines of an iCalendar text (RFC 5545 §3.1). */
const contentLines = (ics: string): readonly string[] =>
  ics
    .replace(/\r\n[ \t]/g, '')
    .split(/\r\n/)
    .filter((line) => line !== '')

/** Runs of an automation, oldest first, once `count` of them have ended. */
const settledRuns = async (executeQuery: ExecuteQueryFn, automation: string, count: number) => {
  await expect
    .poll(async () => {
      const runs = await findAutomationRunsByName(executeQuery, automation)
      return runs.filter((run) => !['queued', 'running'].includes(String(run.status))).length
    })
    .toBeGreaterThanOrEqual(count)
  return (await findAutomationRunsByName(executeQuery, automation)).toReversed()
}

/** The `SEQUENCE` of an invite's lines. */
const sequenceOf = (lines: readonly string[]) =>
  Number(lines.find((line) => line.startsWith('SEQUENCE:'))?.slice('SEQUENCE:'.length))

/** The `DTSTAMP` of an invite's lines, in epoch milliseconds. */
const stampOf = (lines: readonly string[]) => {
  const stamp = lines.find((line) => line.startsWith('DTSTAMP:'))?.slice('DTSTAMP:'.length)
  const [, y, mo, d, h, mi, se] = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(
    stamp ?? ''
  )!
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se))
}

/** One invite step written with extra prop lines, as a YAML app. */
const inviteConfig = (props: readonly string[]) =>
  [
    'name: lyon-meetups',
    'automations:',
    '  - name: invite',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: invite',
    '        type: calendar',
    '        operator: exportIcs',
    '        props:',
    "          title: 'Friday office hours'",
    "          start: '2026-12-04T13:00:00Z'",
    "          uid: 'office-hours@lyon-meetups.example'",
    ...props.map((line) => `          ${line}`),
  ].join('\n')

test.describe('US-AUTOMATIONS-ACTIONS-CALENDAR-EXPORT-ICS: Build an Invite for One Event', () => {
  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-001: a registration email carries an .ics invite holding the event, written in its time zone, with a UID derived from the record that started the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app, whose registrations send an invite email
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })
      const to = mailpit.email('noah')

      // WHEN: Noah registers for the December meetup (17:30 UTC is 18:30 in
      // Paris, on winter time)
      const id = await register(request, {
        email: to,
        event_title: 'Sovrium meetup Lyon',
        starts_at: '2026-12-04T17:30:00Z',
        ends_at: '2026-12-04T19:30:00Z',
        venue: 'La Grange aux Girafes, 4 rue du Hibou Pressé',
      })

      // THEN: his email carries one .ics attachment…
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      expect(email.Subject).toBe('You are registered: Sovrium meetup Lyon')
      const lines = contentLines(await icsAttachmentOf(mailpit, email))

      // …holding exactly one event, with its title, place and Paris hours
      expect(lines[0]).toBe('BEGIN:VCALENDAR')
      expect(lines).toContain('VERSION:2.0')
      expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1)
      expect(lines).toContain('SUMMARY:Sovrium meetup Lyon')
      expect(lines).toContain('LOCATION:La Grange aux Girafes\\, 4 rue du Hibou Pressé')
      expect(lines).toContain('DTSTART;TZID=Europe/Paris:20261204T183000')
      expect(lines).toContain('DTEND;TZID=Europe/Paris:20261204T203000')

      // AND: the zone is defined in the file, so a calendar can read it
      expect(lines).toContain('BEGIN:VTIMEZONE')
      expect(lines).toContain('TZID:Europe/Paris')

      // AND: the UID names the record, so a second invite updates the event
      const uid = lines.find((line) => line.startsWith('UID:'))
      expect(uid).toMatch(new RegExp(`^UID:registrations-${id}@[^@\\s]+$`))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-002: an event across a daylight-saving change keeps its wall-clock hour, an event without an end lasts one hour, and an all-day event is written as dates with the day after its last day as its end',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })

      // WHEN: Léa registers for the spring meetup, after Paris moved to summer
      // time (16:30 UTC is 18:30 in Paris on 2027-04-02)
      const lea = mailpit.email('lea')
      await register(request, {
        email: lea,
        event_title: 'Sovrium meetup Lyon, spring edition',
        starts_at: '2027-04-02T16:30:00Z',
        ends_at: '2027-04-02T18:30:00Z',
        venue: 'La Grange aux Girafes',
      })

      // THEN: the invite reads 18:30, the same wall-clock hour as in December
      const spring = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === lea))
      )
      expect(spring).toContain('DTSTART;TZID=Europe/Paris:20270402T183000')
      expect(spring).toContain('DTEND;TZID=Europe/Paris:20270402T203000')

      // WHEN: an onboarding call is sent with a start and no end
      const tom = mailpit.email('tom')
      await request.post('/api/automations/send-call-invite/webhook', {
        data: {
          to: tom,
          start: '2026-12-07T08:00:00Z',
          zone: 'Europe/Paris',
          uid: 'call-1207@lyon-meetups.example',
        },
      })

      // THEN: it lasts one hour
      const call = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === tom))
      )
      expect(call).toContain('DTSTART;TZID=Europe/Paris:20261207T090000')
      expect(call).toContain('DTEND;TZID=Europe/Paris:20261207T100000')

      // WHEN: the offsite invite goes out for 3 to 4 December, all day
      const team = mailpit.email('team')
      await request.post('/api/automations/send-offsite-invite/webhook', {
        data: { to: team, first_day: '2026-12-03', last_day: '2026-12-04' },
      })

      // THEN: it is written as dates, ending the day after its last day, with
      // the UID the step set
      const offsite = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === team))
      )
      expect(offsite).toContain('DTSTART;VALUE=DATE:20261203')
      expect(offsite).toContain('DTEND;VALUE=DATE:20261205')
      expect(offsite).toContain('UID:offsite-2026@lyon-meetups.example')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-003: a value holding commas, semicolons or line breaks is escaped as iCalendar text and can never add a property to the event',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })
      const to = mailpit.email('ines')

      // WHEN: a registration's notes try to smuggle an attendee and an alarm
      // into the invite through line breaks
      await register(request, {
        email: to,
        event_title: 'Workshop; config, data and pages',
        starts_at: '2026-12-10T13:00:00Z',
        ends_at: '2026-12-10T15:00:00Z',
        venue: 'Room 2',
        notes: 'Bring a laptop.\r\nATTENDEE:mailto:intruder@evil.example\nBEGIN:VALARM',
      })

      // THEN: the text is escaped where it stands…
      const lines = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
      )
      expect(lines).toContain('SUMMARY:Workshop\\; config\\, data and pages')
      const description = lines.find((line) => line.startsWith('DESCRIPTION:'))
      expect(description).toContain('Bring a laptop.\\n')
      expect(description).toContain('ATTENDEE:mailto:intruder@evil.example')

      // …and no line of the file is the smuggled property or block
      expect(lines.some((line) => line.startsWith('ATTENDEE'))).toBe(false)
      expect(lines).not.toContain('BEGIN:VALARM')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-004: an end before the start, a time zone the engine does not know, or a run with no record and no uid fails the step, and no email is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      // GIVEN: the meetup app
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })

      // WHEN: a registration ends before it starts…
      const backwards = mailpit.email('backwards')
      await register(request, {
        email: backwards,
        event_title: 'Sovrium meetup Lyon',
        starts_at: '2026-12-04T19:30:00Z',
        ends_at: '2026-12-04T17:30:00Z',
        venue: 'La Grange aux Girafes',
      })
      // …a call is sent in a zone that does not exist…
      const lost = mailpit.email('lost')
      await request.post('/api/automations/send-call-invite/webhook', {
        data: { to: lost, start: '2026-12-07T08:00:00Z', zone: 'Europe/Lyon', uid: 'call-x@lyon' },
      })
      // …and drop-in hours are built by a run no record started, with no uid
      await request.post('/api/automations/send-unidentified-invite/webhook', { data: {} })

      // THEN: each run failed at the invite step, naming what is wrong
      const [registration] = await settledRuns(executeQuery, 'send-invite', 1)
      expect(registration?.status).toBe('failed')
      expect(String(registration?.error)).toMatch(/\bend\b/i)
      const [call] = await settledRuns(executeQuery, 'send-call-invite', 1)
      expect(call?.status).toBe('failed')
      expect(String(call?.error)).toContain('Europe/Lyon')
      const [unidentified] = await settledRuns(executeQuery, 'send-unidentified-invite', 1)
      expect(unidentified?.status).toBe('failed')
      expect(String(unidentified?.error)).toMatch(/\buid\b/i)

      // AND: neither recipient received anything
      const delivered = await mailpit.getEmails()
      expect(delivered.filter((e) => [backwards, lost].includes(e.To[0]?.Address ?? ''))).toEqual(
        []
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-005: a cancelled event is sent as a cancellation, a tentative one is marked tentative, and each file carries a sequence that grows with the time it is written so a later file for the same event supersedes an earlier one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app, which mails an onboarding call and its updates
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })
      const uid = 'call-1209@lyon-meetups.example'
      const send = async (status: string) => {
        const to = mailpit.email(`maya-${status}`)
        await request.post('/api/automations/send-session-update/webhook', {
          data: { to, uid, start: '2026-12-09T08:00:00Z', status },
        })
        return contentLines(
          await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
        )
      }
      // WHEN: Maya first receives the call as confirmed
      const confirmed = await send('confirmed')

      // THEN: it is published, marked confirmed
      expect(confirmed).toContain('METHOD:PUBLISH')
      expect(confirmed).toContain('STATUS:CONFIRMED')

      // WHEN: the call becomes tentative
      const tentative = await send('tentative')

      // THEN: the event is marked tentative
      expect(tentative).toContain('METHOD:PUBLISH')
      expect(tentative).toContain('STATUS:TENTATIVE')

      // WHEN: the call is cancelled
      const cancelled = await send('cancelled')

      // THEN: the file cancels the event her calendar holds, under the same UID
      expect(cancelled).toContain('METHOD:CANCEL')
      expect(cancelled).toContain('STATUS:CANCELLED')
      expect(cancelled).toContain(`UID:${uid}`)

      // AND: each file's sequence counts the seconds from 2000-01-01 to the
      // moment it was written, so a later file never carries a lower one
      const epoch = Date.UTC(2000, 0, 1)
      for (const lines of [confirmed, tentative, cancelled]) {
        expect(sequenceOf(lines)).toBe((stampOf(lines) - epoch) / 1000)
      }
      expect(sequenceOf(cancelled)).toBeGreaterThanOrEqual(sequenceOf(confirmed))

      // AND: an invite that states no status carries no STATUS line
      const plain = mailpit.email('tom-plain')
      await request.post('/api/automations/send-call-invite/webhook', {
        data: {
          to: plain,
          start: '2026-12-07T08:00:00Z',
          zone: 'Europe/Paris',
          uid: 'call-p@lyon',
        },
      })
      const plainLines = contentLines(
        await icsAttachmentOf(
          mailpit,
          await mailpit.waitForEmail((e) => e.To[0]?.Address === plain)
        )
      )
      expect(plainLines).toContain('METHOD:PUBLISH')
      expect(plainLines.some((line) => line.startsWith('STATUS:'))).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-006: a recurring event carries its rule and its excluded dates in its time zone, and the time zone it declares covers the changes of the following year',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app, which mails the standing invite to Friday office hours
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })
      const to = mailpit.email('jules')

      // WHEN: Jules subscribes, the office being closed on Christmas day
      await request.post('/api/automations/send-weekly-invite/webhook', {
        data: { to, skip: '2026-12-25T13:00:00Z' },
      })

      // THEN: the one event repeats every Friday from 14:00 in Paris…
      const lines = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
      )
      expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1)
      expect(lines).toContain('DTSTART;TZID=Europe/Paris:20261204T140000')
      expect(lines).toContain('RRULE:FREQ=WEEKLY;BYDAY=FR')

      // …except on the two Fridays the office is closed, read on the Paris clock
      expect(lines).toContain('EXDATE;TZID=Europe/Paris:20261225T140000')
      expect(lines).toContain('EXDATE;TZID=Europe/Paris:20270101T140000')

      // AND: the Paris zone declares the spring and autumn changes of 2027,
      // when the series is still running
      expect(lines).toContain('DTSTART:20270328T020000')
      expect(lines).toContain('DTSTART:20271031T030000')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-007: each reminder becomes an alarm that shows the event its given time before it starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: the meetup app, whose office-hours invite asks for two reminders
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })
      const to = mailpit.email('rose')

      // WHEN: Rose receives the invite
      await request.post('/api/automations/send-weekly-invite/webhook', {
        data: { to, skip: '2026-12-25T13:00:00Z' },
      })
      const lines = contentLines(
        await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
      )

      // THEN: the event holds two alarms, one a quarter of an hour before and
      // one a day before, each showing the event's title
      const alarms: string[][] = []
      for (const line of lines) {
        if (line === 'BEGIN:VALARM') alarms.push([])
        else if (line === 'END:VALARM') continue
        else alarms.at(-1)?.push(line)
      }
      expect(alarms).toHaveLength(2)
      expect(alarms[0]).toEqual(
        expect.arrayContaining([
          'ACTION:DISPLAY',
          'TRIGGER:-PT15M',
          'DESCRIPTION:Friday office hours',
        ])
      )
      expect(alarms[1]).toEqual(
        expect.arrayContaining([
          'ACTION:DISPLAY',
          'TRIGGER:-P1D',
          'DESCRIPTION:Friday office hours',
        ])
      )

      // AND: the alarms sit inside the event
      const begin = lines.indexOf('BEGIN:VEVENT')
      const end = lines.indexOf('END:VEVENT')
      const alarmLines = lines.flatMap((line, index) => (line === 'BEGIN:VALARM' ? [index] : []))
      for (const index of alarmLines) {
        expect(index).toBeGreaterThan(begin)
        expect(index).toBeLessThan(end)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-008: validate names the prop of an unreadable status, recurrence rule or reminder, and a run whose status or excluded date resolves to something unreadable fails the step and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      // GIVEN: three invites each written with one unreadable prop, and a correct one
      const files = {
        status: await createTempConfigFile(inviteConfig(['status: postponed']), 'yaml'),
        recurrence: await createTempConfigFile(
          inviteConfig(["recurrence: 'FREQ=FORTNIGHTLY'"]),
          'yaml'
        ),
        alarms: await createTempConfigFile(
          inviteConfig(["alarms: [{ before: 'a quarter' }]"]),
          'yaml'
        ),
        correct: await createTempConfigFile(
          inviteConfig([
            'status: tentative',
            "recurrence: 'FREQ=WEEKLY;BYDAY=FR'",
            "alarms: [{ before: '15m' }]",
          ]),
          'yaml'
        ),
      }

      try {
        // WHEN: each is validated
        const verdicts = Object.fromEntries(
          await Promise.all(
            Object.entries(files).map(async ([name, file]) => {
              const result = await captureCliCommand('validate', [file])
              return [
                name,
                { exitCode: result.exitCode, text: `${result.stdout}\n${result.stderr}` },
              ]
            })
          )
        ) as Record<keyof typeof files, { exitCode: number; text: string }>

        // THEN: each unreadable prop is refused, naming it
        for (const prop of ['status', 'recurrence', 'alarms'] as const) {
          expect(verdicts[prop].exitCode, verdicts[prop].text).not.toBe(0)
          expect(verdicts[prop].text).toContain(prop)
        }

        // AND: the correct invite validates (the control)
        expect(verdicts.correct.exitCode, verdicts.correct.text).toBe(0)
      } finally {
        for (const file of Object.values(files)) await cleanupTempConfigFile(file)
      }

      // GIVEN: the meetup app running
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })

      // WHEN: an update arrives with a status the engine does not know, and
      // office hours are sent with an excluded date that is not a date
      const odd = mailpit.email('odd-status')
      await request.post('/api/automations/send-session-update/webhook', {
        data: { to: odd, uid: 'call-odd@lyon', start: '2026-12-09T08:00:00Z', status: 'postponed' },
      })
      const skipped = mailpit.email('odd-skip')
      await request.post('/api/automations/send-weekly-invite/webhook', {
        data: { to: skipped, skip: 'Christmas' },
      })

      // THEN: both runs fail at the invite step, naming the prop…
      const [update] = await settledRuns(executeQuery, 'send-session-update', 1)
      expect(update?.status).toBe('failed')
      expect(String(update?.error)).toContain('status')
      const [weekly] = await settledRuns(executeQuery, 'send-weekly-invite', 1)
      expect(weekly?.status).toBe('failed')
      expect(String(weekly?.error)).toContain('Christmas')

      // …and neither recipient received anything
      const delivered = await mailpit.getEmails()
      expect(delivered.filter((e) => [odd, skipped].includes(e.To[0]?.Address ?? ''))).toEqual([])
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot of MEETUPS serves every step.
  // ============================================================================

  test(
    'APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-REGRESSION: a member registers and their email carries an invite their calendar opens at the right hour',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, executeQuery }) => {
      await startServerWithSchema(MEETUPS)
      await createAuthenticatedAdmin({ email: 'camille@lyon-meetups.example', password: PASSWORD })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-001: the registration email carries the invite', async () => {
        const to = mailpit.email('noah')
        const id = await register(request, {
          email: to,
          event_title: 'Sovrium meetup Lyon',
          starts_at: '2026-12-04T17:30:00Z',
          ends_at: '2026-12-04T19:30:00Z',
          venue: 'La Grange aux Girafes',
        })
        const lines = contentLines(
          await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
        )
        expect(lines).toContain('SUMMARY:Sovrium meetup Lyon')
        expect(lines).toContain('DTSTART;TZID=Europe/Paris:20261204T183000')
        expect(lines.find((line) => line.startsWith('UID:'))).toMatch(
          new RegExp(`^UID:registrations-${id}@`)
        )
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-002: an event across a daylight-saving change keeps its wall-clock hour, an event without an end lasts one hour, and an all-day event is written as dates with the day after its last day as its end', async () => {
        const lea = mailpit.email('lea')
        await register(request, {
          email: lea,
          event_title: 'Sovrium meetup Lyon, spring edition',
          starts_at: '2027-04-02T16:30:00Z',
          ends_at: '2027-04-02T18:30:00Z',
          venue: 'La Grange aux Girafes',
        })
        const spring = contentLines(
          await icsAttachmentOf(
            mailpit,
            await mailpit.waitForEmail((e) => e.To[0]?.Address === lea)
          )
        )
        expect(spring).toContain('DTSTART;TZID=Europe/Paris:20270402T183000')
        const tom = mailpit.email('tom')
        await request.post('/api/automations/send-call-invite/webhook', {
          data: {
            to: tom,
            start: '2026-12-07T08:00:00Z',
            zone: 'Europe/Paris',
            uid: 'call-1207@lyon-meetups.example',
          },
        })
        const call = contentLines(
          await icsAttachmentOf(
            mailpit,
            await mailpit.waitForEmail((e) => e.To[0]?.Address === tom)
          )
        )
        expect(call).toContain('DTEND;TZID=Europe/Paris:20261207T100000')
        const team = mailpit.email('team')
        await request.post('/api/automations/send-offsite-invite/webhook', {
          data: { to: team, first_day: '2026-12-03', last_day: '2026-12-04' },
        })
        const offsite = contentLines(
          await icsAttachmentOf(
            mailpit,
            await mailpit.waitForEmail((e) => e.To[0]?.Address === team)
          )
        )
        expect(offsite).toContain('DTSTART;VALUE=DATE:20261203')
        expect(offsite).toContain('DTEND;VALUE=DATE:20261205')
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-003: a value holding commas, semicolons or line breaks is escaped as iCalendar text and can never add a property to the event', async () => {
        const to = mailpit.email('ines')
        await register(request, {
          email: to,
          event_title: 'Workshop; config, data and pages',
          starts_at: '2026-12-10T13:00:00Z',
          ends_at: '2026-12-10T15:00:00Z',
          venue: 'Room 2',
          notes: 'Bring a laptop.\r\nATTENDEE:mailto:intruder@evil.example\nBEGIN:VALARM',
        })
        const lines = contentLines(
          await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
        )
        expect(lines).toContain(String.raw`SUMMARY:Workshop\; config\, data and pages`)
        expect(lines.some((line) => line.startsWith('ATTENDEE'))).toBe(false)
        expect(lines).not.toContain('BEGIN:VALARM')
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-004: an end before the start, a time zone the engine does not know, or a run with no record and no uid fails the step, and no email is sent', async () => {
        const backwards = mailpit.email('backwards')
        await register(request, {
          email: backwards,
          event_title: 'Sovrium meetup Lyon',
          starts_at: '2026-12-04T19:30:00Z',
          ends_at: '2026-12-04T17:30:00Z',
          venue: 'La Grange aux Girafes',
        })
        const lost = mailpit.email('lost')
        await request.post('/api/automations/send-call-invite/webhook', {
          data: {
            to: lost,
            start: '2026-12-07T08:00:00Z',
            zone: 'Europe/Lyon',
            uid: 'call-x@lyon',
          },
        })
        await request.post('/api/automations/send-unidentified-invite/webhook', { data: {} })
        const registration = (await settledRuns(executeQuery, 'send-invite', 4)).at(-1)
        expect(registration?.status).toBe('failed')
        expect(String(registration?.error)).toMatch(/\bend\b/i)
        const call = (await settledRuns(executeQuery, 'send-call-invite', 2)).at(-1)
        expect(String(call?.error)).toContain('Europe/Lyon')
        const [unidentified] = await settledRuns(executeQuery, 'send-unidentified-invite', 1)
        expect(String(unidentified?.error)).toMatch(/\buid\b/i)
        const delivered = await mailpit.getEmails()
        expect(delivered.filter((e) => [backwards, lost].includes(e.To[0]?.Address ?? ''))).toEqual(
          []
        )
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-005: a cancelled event is sent as a cancellation, a tentative one is marked tentative, and each file carries a sequence that grows with the time it is written so a later file for the same event supersedes an earlier one', async () => {
        // GIVEN: the meetup app, which mails an onboarding call and its updates
        const uid = 'call-1209@lyon-meetups.example'
        const send = async (status: string) => {
          const to = mailpit.email(`maya-${status}`)
          await request.post('/api/automations/send-session-update/webhook', {
            data: { to, uid, start: '2026-12-09T08:00:00Z', status },
          })
          return contentLines(
            await icsAttachmentOf(
              mailpit,
              await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
            )
          )
        }
        // WHEN: Maya first receives the call as confirmed
        const confirmed = await send('confirmed')

        // THEN: it is published, marked confirmed
        expect(confirmed).toContain('METHOD:PUBLISH')
        expect(confirmed).toContain('STATUS:CONFIRMED')

        // WHEN: the call becomes tentative
        const tentative = await send('tentative')

        // THEN: the event is marked tentative
        expect(tentative).toContain('METHOD:PUBLISH')
        expect(tentative).toContain('STATUS:TENTATIVE')

        // WHEN: the call is cancelled
        const cancelled = await send('cancelled')

        // THEN: the file cancels the event her calendar holds, under the same UID
        expect(cancelled).toContain('METHOD:CANCEL')
        expect(cancelled).toContain('STATUS:CANCELLED')
        expect(cancelled).toContain(`UID:${uid}`)

        // AND: each file's sequence counts the seconds from 2000-01-01 to the
        // moment it was written, so a later file never carries a lower one
        const epoch = Date.UTC(2000, 0, 1)
        for (const lines of [confirmed, tentative, cancelled]) {
          expect(sequenceOf(lines)).toBe((stampOf(lines) - epoch) / 1000)
        }
        expect(sequenceOf(cancelled)).toBeGreaterThanOrEqual(sequenceOf(confirmed))

        // AND: an invite that states no status carries no STATUS line
        const plain = mailpit.email('tom-plain')
        await request.post('/api/automations/send-call-invite/webhook', {
          data: {
            to: plain,
            start: '2026-12-07T08:00:00Z',
            zone: 'Europe/Paris',
            uid: 'call-p@lyon',
          },
        })
        const plainLines = contentLines(
          await icsAttachmentOf(
            mailpit,
            await mailpit.waitForEmail((e) => e.To[0]?.Address === plain)
          )
        )
        expect(plainLines).toContain('METHOD:PUBLISH')
        expect(plainLines.some((line) => line.startsWith('STATUS:'))).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-006: a recurring event carries its rule and its excluded dates in its time zone, and the time zone it declares covers the changes of the following year', async () => {
        // GIVEN: the meetup app, which mails the standing invite to Friday office hours
        const to = mailpit.email('jules')

        // WHEN: Jules subscribes, the office being closed on Christmas day
        await request.post('/api/automations/send-weekly-invite/webhook', {
          data: { to, skip: '2026-12-25T13:00:00Z' },
        })

        // THEN: the one event repeats every Friday from 14:00 in Paris…
        const lines = contentLines(
          await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
        )
        expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1)
        expect(lines).toContain('DTSTART;TZID=Europe/Paris:20261204T140000')
        expect(lines).toContain('RRULE:FREQ=WEEKLY;BYDAY=FR')

        // …except on the two Fridays the office is closed, read on the Paris clock
        expect(lines).toContain('EXDATE;TZID=Europe/Paris:20261225T140000')
        expect(lines).toContain('EXDATE;TZID=Europe/Paris:20270101T140000')

        // AND: the Paris zone declares the spring and autumn changes of 2027,
        // when the series is still running
        expect(lines).toContain('DTSTART:20270328T020000')
        expect(lines).toContain('DTSTART:20271031T030000')
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-007: each reminder becomes an alarm that shows the event its given time before it starts', async () => {
        // GIVEN: the meetup app, whose office-hours invite asks for two reminders
        const to = mailpit.email('rose')

        // WHEN: Rose receives the invite
        await request.post('/api/automations/send-weekly-invite/webhook', {
          data: { to, skip: '2026-12-25T13:00:00Z' },
        })
        const lines = contentLines(
          await icsAttachmentOf(mailpit, await mailpit.waitForEmail((e) => e.To[0]?.Address === to))
        )

        // THEN: the event holds two alarms, one a quarter of an hour before and
        // one a day before, each showing the event's title
        const alarms: string[][] = []
        for (const line of lines) {
          if (line === 'BEGIN:VALARM') alarms.push([])
          else if (line === 'END:VALARM') continue
          else alarms.at(-1)?.push(line)
        }
        expect(alarms).toHaveLength(2)
        expect(alarms[0]).toEqual(
          expect.arrayContaining([
            'ACTION:DISPLAY',
            'TRIGGER:-PT15M',
            'DESCRIPTION:Friday office hours',
          ])
        )
        expect(alarms[1]).toEqual(
          expect.arrayContaining([
            'ACTION:DISPLAY',
            'TRIGGER:-P1D',
            'DESCRIPTION:Friday office hours',
          ])
        )

        // AND: the alarms sit inside the event
        const begin = lines.indexOf('BEGIN:VEVENT')
        const end = lines.indexOf('END:VEVENT')
        const alarmLines = lines.flatMap((line, index) => (line === 'BEGIN:VALARM' ? [index] : []))
        for (const index of alarmLines) {
          expect(index).toBeGreaterThan(begin)
          expect(index).toBeLessThan(end)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-008: validate names the prop of an unreadable status, recurrence rule or reminder, and a run whose status or excluded date resolves to something unreadable fails the step and sends nothing', async () => {
        // GIVEN: three invites each written with one unreadable prop, and a correct one
        const files = {
          status: await createTempConfigFile(inviteConfig(['status: postponed']), 'yaml'),
          recurrence: await createTempConfigFile(
            inviteConfig(["recurrence: 'FREQ=FORTNIGHTLY'"]),
            'yaml'
          ),
          alarms: await createTempConfigFile(
            inviteConfig(["alarms: [{ before: 'a quarter' }]"]),
            'yaml'
          ),
          correct: await createTempConfigFile(
            inviteConfig([
              'status: tentative',
              "recurrence: 'FREQ=WEEKLY;BYDAY=FR'",
              "alarms: [{ before: '15m' }]",
            ]),
            'yaml'
          ),
        }

        try {
          // WHEN: each is validated
          const verdicts = Object.fromEntries(
            await Promise.all(
              Object.entries(files).map(async ([name, file]) => {
                const result = await captureCliCommand('validate', [file])
                return [
                  name,
                  { exitCode: result.exitCode, text: `${result.stdout}\n${result.stderr}` },
                ]
              })
            )
          ) as Record<keyof typeof files, { exitCode: number; text: string }>

          // THEN: each unreadable prop is refused, naming it
          for (const prop of ['status', 'recurrence', 'alarms'] as const) {
            expect(verdicts[prop].exitCode, verdicts[prop].text).not.toBe(0)
            expect(verdicts[prop].text).toContain(prop)
          }

          // AND: the correct invite validates (the control)
          expect(verdicts.correct.exitCode, verdicts.correct.text).toBe(0)
        } finally {
          for (const file of Object.values(files)) await cleanupTempConfigFile(file)
        }

        // WHEN: an update arrives with a status the engine does not know, and
        // office hours are sent with an excluded date that is not a date
        const odd = mailpit.email('odd-status')
        await request.post('/api/automations/send-session-update/webhook', {
          data: {
            to: odd,
            uid: 'call-odd@lyon',
            start: '2026-12-09T08:00:00Z',
            status: 'postponed',
          },
        })
        const skipped = mailpit.email('odd-skip')
        await request.post('/api/automations/send-weekly-invite/webhook', {
          data: { to: skipped, skip: 'Christmas' },
        })

        // THEN: both runs fail at the invite step, naming the prop…
        const update = (await settledRuns(executeQuery, 'send-session-update', 4)).at(-1)
        expect(update?.status).toBe('failed')
        expect(String(update?.error)).toContain('status')
        const weekly = (await settledRuns(executeQuery, 'send-weekly-invite', 3)).at(-1)
        expect(weekly?.status).toBe('failed')
        expect(String(weekly?.error)).toContain('Christmas')

        // …and neither recipient received anything
        const delivered = await mailpit.getEmails()
        expect(delivered.filter((e) => [odd, skipped].includes(e.To[0]?.Address ?? ''))).toEqual([])
      })
    }
  )
})
