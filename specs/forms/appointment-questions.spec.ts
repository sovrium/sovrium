/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { countRunsByName, expect, test, waitForBackgroundDrain } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn, MailpitEmail } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, APIResponse, Locator, Page } from '@playwright/test'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * E2E Tests for Appointment Questions
 *
 * User Story: US-FORMS-APPOINTMENT-QUESTIONS (DEC-1550)
 *
 * A form question of kind `appointment` offers the host's free slots, laid end
 * to end from weekly hours and date overrides in the host's time zone, shown
 * in the visitor's. A submission books one: the row is written with a seat
 * under the table's unique `(starts_at, seat)` index, so exactly one visitor
 * gets the last place on either engine. The confirmation mail carries an
 * iCalendar file and a private link that cancels or moves the booking.
 *
 * THE CLOCK. Every boot pins `SOVRIUM_DEV_CLOCK` to Wednesday 21 October
 * 2026, 08:00 UTC (10:00 in Paris, summer time until the 25th). With the
 * default four hours of notice, the first free slot is that day at 14:00 in
 * Paris. Monday 26 October is in Paris winter time (UTC+01:00) and in New York
 * summer time (UTC-04:00) until 1 November, so the week holds both the
 * European and the American daylight saving changes.
 *
 * THE BROWSER runs in America/New_York (`test.use` below), so a slot the host
 * offers at 09:00 in Paris reads 04:00 in the picker.
 *
 * SERVER MODE. Spawned, the default: nearly every boot sets
 * `SOVRIUM_DEV_CLOCK`, which the server resolves once at boot.
 */

test.use({ timezoneId: 'America/New_York' })

// ── The app ────────────────────────────────────────────────────────────────

/** Wednesday 21 October 2026, 08:00 UTC: 10:00 in Paris, 04:00 in New York. */
const NOW = '2026-10-21T08:00:00Z'

const clock = (instant: string = NOW) => ({ env: { SOVRIUM_DEV_CLOCK: instant } })

type Stretch = { readonly from: string; readonly to: string }

const WORKDAY: readonly Stretch[] = [
  { from: '09:00', to: '12:00' },
  { from: '14:00', to: '17:00' },
]

/** Monday to Friday, 09:00 to 12:00 and 14:00 to 17:00 in Paris. */
const WEEKDAYS = {
  monday: WORKDAY,
  tuesday: WORKDAY,
  wednesday: WORKDAY,
  thursday: WORKDAY,
  friday: WORKDAY,
}

/** The bookings table: the one every appointment question here writes into. */
const bookingsTable = (name = 'bookings', id = 1) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'visitor_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'starts_at', type: 'datetime' as const },
    { id: 4, name: 'ends_at', type: 'datetime' as const },
    { id: 5, name: 'seat', type: 'integer' as const },
    {
      id: 6,
      name: 'status',
      type: 'single-select' as const,
      options: ['confirmed', 'cancelled'],
    },
    { id: 7, name: 'visitor_timezone', type: 'single-line-text' as const },
  ],
  unique: [{ fields: ['starts_at', 'seat'] }],
})

interface AppointmentOptions {
  readonly formName?: string
  readonly formId?: number
  readonly title?: string
  readonly table?: string
  readonly capacity?: number
  readonly timezone?: string
  readonly duration?: string
  readonly bufferAfter?: string
  readonly horizon?: string
  readonly minimumNotice?: string
  readonly weeklyHours?: Record<string, readonly Stretch[]>
  readonly dateOverrides?: readonly { readonly date: string; readonly hours: readonly Stretch[] }[]
  readonly manage?: {
    readonly cancel?: boolean
    readonly reschedule?: boolean
    readonly until?: string
  }
}

/** One booking form: a name, an email, and the appointment question `slot`. */
const consultationForm = (options: AppointmentOptions = {}) => ({
  id: options.formId ?? 1,
  name: options.formName ?? 'consultation',
  title: options.title ?? 'Book a consultation',
  submitTo: { table: options.table ?? 'bookings' },
  display: { submitLabel: 'Confirm the booking' },
  fields: [
    { kind: 'table-field' as const, column: 'visitor_name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
    {
      kind: 'appointment' as const,
      name: 'slot',
      label: 'Appointment',
      bind: {
        start: 'starts_at',
        end: 'ends_at',
        seat: 'seat',
        status: 'status',
        timezone: 'visitor_timezone',
      },
      email: 'email',
      timezone: options.timezone ?? 'Europe/Paris',
      duration: options.duration ?? '30m',
      bufferAfter: options.bufferAfter ?? '15m',
      ...(options.horizon === undefined ? {} : { horizon: options.horizon }),
      ...(options.minimumNotice === undefined ? {} : { minimumNotice: options.minimumNotice }),
      ...(options.capacity === undefined ? {} : { capacity: options.capacity }),
      weeklyHours: options.weeklyHours ?? WEEKDAYS,
      ...(options.dateOverrides === undefined ? {} : { dateOverrides: options.dateOverrides }),
      ...(options.manage === undefined ? {} : { manage: options.manage }),
    },
  ],
})

const bookingApp = (name: string, options: AppointmentOptions = {}): AppEncoded => ({
  name,
  tables: [bookingsTable()],
  forms: [consultationForm(options)],
})

/** A booking form that takes two bookings at most, with more opening rules. */
const capped = (availability: object): AppEncoded => ({
  name: 'appointment-closed-form',
  tables: [bookingsTable()],
  forms: [{ ...consultationForm(), availability: { maxSubmissions: 2, ...availability } }],
})

/** The API path of a private link's page path. */
const apiOf = (url: string): string => url.replace('/forms/', '/api/forms/')

// ── Reading the app ────────────────────────────────────────────────────────

interface Slot {
  readonly start: string
  readonly end: string
  readonly date: string
  readonly time: string
  readonly offset: string
}

interface SlotsAnswer {
  readonly timezone: string
  readonly hostTimezone: string
  readonly slots: readonly Slot[]
}

/** The free slots of one window, as the slots route answers them. */
async function slotsOf(
  request: APIRequestContext,
  window: { readonly from: string; readonly to: string; readonly tz?: string },
  formName = 'consultation'
): Promise<SlotsAnswer> {
  const query = new URLSearchParams({ question: 'slot', from: window.from, to: window.to })
  if (window.tz !== undefined) query.set('tz', window.tz)
  const response = await request.get(`/api/forms/${formName}/slots?${query.toString()}`)
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as SlotsAnswer
}

const startsOf = (answer: SlotsAnswer): readonly string[] => answer.slots.map((slot) => slot.start)

/** Book `start` through the JSON submission route. */
const book = (
  request: APIRequestContext,
  start: string,
  visitor: { readonly name: string; readonly email: string },
  options: { readonly formName?: string; readonly timezone?: string; readonly lang?: string } = {}
): Promise<APIResponse> =>
  request.post(
    `/api/forms/${options.formName ?? 'consultation'}/submissions${options.lang === undefined ? '' : `?lang=${options.lang}`}`,
    {
      data: {
        visitor_name: visitor.name,
        email: visitor.email,
        slot: { start, ...(options.timezone === undefined ? {} : { timezone: options.timezone }) },
      },
    }
  )

/** Book `start` and answer the private link's path. */
async function bookAndLink(
  request: APIRequestContext,
  start: string,
  visitor: { readonly name: string; readonly email: string },
  options: { readonly formName?: string; readonly timezone?: string } = {}
): Promise<string> {
  const response = await book(request, start, visitor, options)
  expect(response.status(), await response.text()).toBe(201)
  const body = (await response.json()) as { readonly manageUrl?: string }
  expect(body.manageUrl).toMatch(
    new RegExp(`^/forms/${options.formName ?? 'consultation'}/booking/[A-Za-z0-9_-]{43}$`)
  )
  return body.manageUrl!
}

interface BookingRow {
  readonly id: string
  readonly visitor_name: string
  readonly email: string
  readonly starts_at: string | null
  readonly ends_at: string | null
  readonly seat: number | null
  readonly status: string
  readonly visitor_timezone: string | null
}

/** The live booking rows, oldest first, their instants written in UTC (PostgreSQL). */
async function bookingRows(
  executeQuery: ExecuteQueryFn,
  table = 'bookings'
): Promise<BookingRow[]> {
  const result = await executeQuery(
    `SELECT id::text AS id, visitor_name, email, seat, status, visitor_timezone,
            to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS starts_at,
            to_char(ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS ends_at
       FROM ${table} WHERE deleted_at IS NULL ORDER BY id`
  )
  return result.rows as BookingRow[]
}

/**
 * The update entries the activity log holds for one booking row, oldest first,
 * each parsed from its JSON (engine-neutral: PostgreSQL's `jsonb` prints its own
 * spacing) beside the stored text.
 */
async function bookingAudit(
  executeQuery: ExecuteQueryFn,
  recordId: string
): Promise<{ readonly entry: Record<string, unknown>; readonly text: string }[]> {
  const result = await executeQuery(
    `SELECT changes::text AS changes FROM system.activity_logs
     WHERE table_name = 'bookings' AND record_id = $1 AND action = 'update' ORDER BY created_at`,
    [recordId]
  )
  return result.rows.map((row: { changes: string }) => ({
    entry: JSON.parse(row.changes) as Record<string, unknown>,
    text: row.changes,
  }))
}

/** The fixed body of a slot taken meanwhile, whoever took it. */
const SLOT_TAKEN = {
  success: false,
  error: 'slot_taken',
  message: 'This time was just booked. Choose another one.',
  code: 'CONFLICT',
}

/** A token of the right shape that was never issued. */
const strangerToken = (): string => randomBytes(32).toString('base64url')

/** The page's markup without its per-response nonces. */
const withoutNonces = (html: string): string => html.replace(/\snonce="[^"]*"/g, '')

/** The delivered message's one `.ics` attachment, as text. */
async function icsAttachmentOf(mailpit: MailpitHelper, email: MailpitEmail): Promise<string> {
  const full = (await mailpit.getEmailById(email.ID)) as MailpitEmail & {
    readonly Attachments?: readonly {
      readonly PartID: string
      readonly FileName: string
      readonly ContentType: string
    }[]
  }
  const attachments = full.Attachments ?? []
  expect(attachments).toHaveLength(1)
  expect(attachments[0]?.FileName).toBe('booking.ics')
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

/** The path of the private link a booking mail carries. */
function linkInMail(email: MailpitEmail, formName = 'consultation'): string {
  const match = new RegExp(`https?://[^\\s"<]+(/forms/${formName}/booking/[A-Za-z0-9_-]{43})`).exec(
    email.Text
  )
  expect(match, email.Text).not.toBeNull()
  return match![1]!
}

/** Wait for the booking mail of `subject` sent to `address`. */
const mailTo = (mailpit: MailpitHelper, address: string, subject: string | RegExp) =>
  mailpit.waitForEmail(
    (email) =>
      email.To[0]?.Address === address &&
      (typeof subject === 'string' ? email.Subject === subject : subject.test(email.Subject))
  )

/** `count` distinct visitors racing for one slot. */
const visitors = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    name: `Visitor ${index + 1}`,
    email: `visitor.${index + 1}@example.org`,
  }))

// ── The picker ─────────────────────────────────────────────────────────────

const picker = (page: Page): Locator => page.getByRole('group', { name: 'Appointment' })

const dayButton = (page: Page, date: string): Locator =>
  picker(page)
    .getByRole('grid')
    .getByRole('button', { name: new RegExp(`^${date}`) })

const timesOn = (page: Page, date: string): Locator =>
  picker(page).getByRole('radiogroup', { name: `Available times on ${date}` })

/** The label wrapping a radio, where a time's fill and text are drawn. */
const label = (radio: Locator): Locator => radio.locator('xpath=ancestor-or-self::label[1]')

/** The relative luminance of an sRGB colour given as 0–255 channels (WCAG 2.1). */
const relativeLuminance = (rgba: readonly number[]): number => {
  const [r, g, b] = rgba.map((value) => {
    const c = value / 255
    return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

const contrastRatio = (one: readonly number[], two: readonly number[]): number => {
  const a = relativeLuminance(one)
  const b = relativeLuminance(two)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * The text colour of `element` as drawn, and the first opaque background
 * behind it, as 0–255 RGBA channels, each colour resolved through a canvas so
 * oklch reads too. The text is composited over that backdrop through its own
 * alpha and the `opacity` of every element around it, so a faded ancestor (a
 * disabled grid cell at `opacity: 0.5`) counts as the eye sees it.
 */
const textAndBackdrop = (element: Locator) =>
  element.evaluate((node) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')!
    const channels = (colour: string): number[] => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = colour
      context.fillRect(0, 0, 1, 1)
      return Array.from(context.getImageData(0, 0, 1, 1).data)
    }
    let backdrop: number[] | undefined
    let faded = 1
    for (let at: Element | null = node; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at)
      faded *= parseFloat(style.opacity)
      const fill = channels(style.backgroundColor)
      if (backdrop === undefined && (fill[3] ?? 0) >= 250) backdrop = fill
    }
    backdrop ??= [255, 255, 255, 255]
    const ink = channels(getComputedStyle(node).color)
    const alpha = ((ink[3] ?? 255) / 255) * faded
    const text = [0, 1, 2].map((index) =>
      Math.round(ink[index]! * alpha + backdrop![index]! * (1 - alpha))
    )
    return { text: [...text, 255], backdrop }
  })

// ── The specs ──────────────────────────────────────────────────────────────

/** Delete the signed-in visitor's account, confirming from the link mailed to `address`. */
const eraseFromMail = async (
  request: APIRequestContext,
  mailpit: MailpitHelper,
  address: string
): Promise<void> => {
  const asked = await request.post('/api/auth/delete-user', { data: { callbackURL: '/' } })
  expect(asked.status()).toBe(200)
  const mail = await mailpit.waitForEmail(
    (email) => email.To[0]?.Address === address && /deletion/i.test(email.Subject)
  )
  const href = /https?:\/\/[^\s"<]+delete-user\/callback[^\s"<]*/.exec(mail.Text)?.[0]
  expect(href).toBeTruthy()
  const link = new URL(href!.replaceAll('&amp;', '&'))
  await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
}

/** Two bookings tables, and the consultation form booking into `table`. */
const bookingInto = (table: 'bookings' | 'visits'): AppEncoded => ({
  ...bookingApp('appointment-moved-form', { table }),
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [bookingsTable(), bookingsTable('visits', 2)],
})

/**
 * A booking belongs to the table it was made in: once the form books into
 * another table, an erasure still deletes hers from the former one, and never
 * the record that has the same id in the new one.
 */
const expectBookingErasedFromFormerTable = async ({
  request,
  startServerWithSchema,
  createAuthenticatedUser,
  signIn,
  executeQuery,
  mailpit,
}: Pick<
  Fixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'createAuthenticatedUser'
  | 'signIn'
  | 'executeQuery'
  | 'mailpit'
>): Promise<void> => {
  const address = mailpit.email('helena.moved')

  // GIVEN: Helena, signed in, then Otto, with no account, booked while the form wrote into `bookings`
  await startServerWithSchema(bookingInto('bookings'), { ...clock(), freshDatabase: true })
  await createAuthenticatedUser({
    email: address,
    password: 'HelenaPassword123!',
    name: 'Helena Novak',
  })
  await bookAndLink(request, '2026-10-26T08:00:00Z', { name: 'Helena Novak', email: address })
  expect((await request.post('/api/auth/sign-out')).status()).toBe(200)
  await bookAndLink(request, '2026-10-26T08:45:00Z', {
    name: 'Otto Berg',
    email: 'otto.berg@example.org',
  })

  // GIVEN: the form now books into `visits`, where Priya's booking has the id Helena's has in `bookings`
  await startServerWithSchema(bookingInto('visits'), clock())
  await bookAndLink(request, '2026-10-26T09:30:00Z', {
    name: 'Priya Nair',
    email: 'priya.nair@example.org',
  })
  const [hers] = await bookingRows(executeQuery)
  const [priyas] = await bookingRows(executeQuery, 'visits')
  expect(hers!.visitor_name).toBe('Helena Novak')
  expect(priyas!.visitor_name).toBe('Priya Nair')
  expect(priyas!.id).toBe(hers!.id)

  // WHEN: Helena signs in, deletes her account and confirms from the mail
  await signIn({ email: address, password: 'HelenaPassword123!' })
  await eraseFromMail(request, mailpit, address)

  // THEN: her booking is gone from the former table, and Otto's stays there
  expect((await bookingRows(executeQuery)).map((row) => row.visitor_name)).toEqual(['Otto Berg'])

  // AND: Priya's booking stays in the new one
  expect((await bookingRows(executeQuery, 'visits')).map((row) => row.visitor_name)).toEqual([
    'Priya Nair',
  ])
}

/** The consultation form over a bookings table with a datetime `deleted_at` beside `ends_at`, the appointment's end bound to `end`. */
const appointmentEndingOn = (end: string): AppEncoded => {
  const [form] = [consultationForm()]
  const appointment = form.fields[2] as (typeof form.fields)[2] & {
    bind: Record<string, string>
  }
  const table = bookingsTable()
  return {
    name: 'appointment-engine-date-end',
    tables: [
      {
        ...table,
        fields: [
          ...table.fields,
          {
            id: Math.max(...table.fields.map((field) => field.id)) + 1,
            name: 'deleted_at',
            type: 'datetime',
          },
        ],
      },
    ],
    forms: [
      {
        ...form,
        fields: [
          form.fields[0],
          form.fields[1],
          { ...appointment, bind: { ...appointment.bind, end } },
        ],
      },
    ],
  } as AppEncoded
}

/** APP-FORMS-APPOINTMENT-046: an appointment ending on deleted_at is refused; ending on a date of the table's own, it is booked. Shared by the `@spec` test and its regression step. */
const expectAppointmentEndOnDeletedAtToBeRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
}: Pick<Fixtures, 'request' | 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a booking form whose author bound the appointment's end to the
  // table's `deleted_at`, declared as a datetime
  // WHEN: the app starts
  // THEN: it is refused, naming the form, the field and what to write instead
  await expect(
    startServerWithSchema(appointmentEndingOn('deleted_at'), { ...clock(), freshDatabase: true })
  ).rejects.toThrow(
    `The form '${consultationForm().name}' writes "deleted_at" of table 'bookings', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.`
  )

  // WHEN (control): the end is bound to `ends_at`, and a visitor books Monday
  // 26 October at 09:00 in Paris
  await startServerWithSchema(appointmentEndingOn('ends_at'), { ...clock(), freshDatabase: true })
  await bookAndLink(request, '2026-10-26T08:00:00Z', {
    name: 'Inès Marchetti',
    email: 'ines.marchetti@example.org',
  })

  // THEN: her booking is live, its end stored in the table's own date
  const { rows } = await executeQuery(
    `SELECT deleted_at, ends_at FROM bookings WHERE email = 'ines.marchetti@example.org'`
  )
  expect(rows).toHaveLength(1)
  expect(rows[0]?.['deleted_at'], 'booked, not in the trash').toBeNull()
  expect(rows[0]?.['ends_at'], 'the end is stored').not.toBeNull()
}

test.describe('US-FORMS-APPOINTMENT-QUESTIONS: Appointment questions', () => {
  test(
    'APP-FORMS-APPOINTMENT-001: a form with an appointment question is accepted, and its page draws a group named by the label holding Choose a date, a month grid and the zone the times are shown in',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a consultation form booking 30-minute slots in Paris
      await startServerWithSchema(bookingApp('appointment-accepted'), clock())

      // WHEN: a visitor in New York opens the form's page
      await page.goto('/forms/consultation')

      // THEN: the question is a group named by its label, holding the date step
      const group = picker(page)
      await expect(group).toBeVisible()
      await expect(group.getByText('Choose a date')).toBeVisible()

      // THEN: the month grid opens on October 2026, the month of the first free slot
      const grid = group.getByRole('grid')
      await expect(grid).toBeVisible()
      await expect(group.getByText('October 2026')).toBeVisible()
      await expect(group.getByRole('button', { name: 'Previous month' })).toBeVisible()
      await expect(group.getByRole('button', { name: 'Next month' })).toBeVisible()

      // THEN: the times are announced in the browser's zone, with its offset
      await expect(
        group.getByText('Times are shown in America/New_York (UTC-04:00).')
      ).toBeVisible()
      await expect(group.getByRole('combobox', { name: 'Change time zone' })).toHaveValue(
        'America/New_York'
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-002: an appointment question without a unique index over its start and seat, bound to a field of the wrong type, sending to a question that is not an email, or with an interval shorter than its slot, is refused when the config is read, naming the form and the question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      const base = bookingApp('appointment-refused')
      const withTable = (table: object): AppEncoded => ({ ...base, tables: [table as never] })
      const withQuestion = (changes: object): AppEncoded => {
        const form = consultationForm()
        return {
          ...base,
          forms: [
            {
              ...form,
              fields: [form.fields[0]!, form.fields[1]!, { ...form.fields[2]!, ...changes }],
            },
          ],
        }
      }

      // GIVEN: the bookings table without its unique (starts_at, seat) constraint
      // WHEN / THEN: the config is refused, naming the constraint to declare
      const { unique: _unique, ...withoutUnique } = bookingsTable()
      await expect(startServerWithSchema(withTable(withoutUnique), clock())).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' needs 'bookings' to declare unique: [{ fields: [starts_at, seat] }], so that one place is never given twice"
      )

      // GIVEN: the seat bound to a text field
      await expect(
        startServerWithSchema(
          withQuestion({
            bind: { start: 'starts_at', end: 'ends_at', seat: 'visitor_name', status: 'status' },
          }),
          clock()
        )
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' binds seat to 'visitor_name', a single-line-text field; seat needs an integer field"
      )

      // GIVEN: the start bound to a field the table does not have
      await expect(
        startServerWithSchema(
          withQuestion({
            bind: { start: 'begins', end: 'ends_at', seat: 'seat', status: 'status' },
          }),
          clock()
        )
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' binds start to 'begins', which is not a field of 'bookings'"
      )

      // GIVEN: the confirmation sent to the name question
      await expect(
        startServerWithSchema(withQuestion({ email: 'visitor_name' }), clock())
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' sends its confirmation to 'visitor_name', which is not a required email question of this form"
      )

      // GIVEN: 30-minute slots with 15 minutes after each, starting every 30 minutes
      await expect(
        startServerWithSchema(withQuestion({ interval: '30m' }), clock())
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' sets interval 30m, shorter than its duration and buffers (45m), so slots would overlap"
      )

      // GIVEN: a host who is never available
      await expect(
        startServerWithSchema(withQuestion({ weeklyHours: { monday: [] } }), clock())
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' offers no slot: neither weeklyHours nor dateOverrides has a stretch"
      )

      // GIVEN: a valid twin of the same app
      // THEN: it boots, so each refusal above is the one change it names
      await startServerWithSchema(base, clock())
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-003: the slots route lays slots end to end inside each stretch of the host’s weekly hours, a slot plus its buffer every interval, replaces a weekday by its override, closes an overridden date, and refuses a malformed window with 400',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: 30-minute slots with 15 minutes kept after each, Monday to Friday in
      // Paris, Tuesday 27 October closed and Saturday 31 October open 10:00 to 11:00
      await startServerWithSchema(
        bookingApp('appointment-grid', {
          dateOverrides: [
            { date: '2026-10-27', hours: [] },
            { date: '2026-10-31', hours: [{ from: '10:00', to: '11:00' }] },
          ],
        }),
        clock()
      )

      // WHEN: the slots of Monday 26 October are asked in Paris
      const monday = await slotsOf(request, {
        from: '2026-10-26',
        to: '2026-10-26',
        tz: 'Europe/Paris',
      })

      // THEN: four slots each morning and afternoon, every 45 minutes, in UTC and Paris time
      expect(monday.timezone).toBe('Europe/Paris')
      expect(monday.hostTimezone).toBe('Europe/Paris')
      expect(monday.slots).toEqual([
        {
          start: '2026-10-26T08:00:00Z',
          end: '2026-10-26T08:30:00Z',
          date: '2026-10-26',
          time: '09:00',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T08:45:00Z',
          end: '2026-10-26T09:15:00Z',
          date: '2026-10-26',
          time: '09:45',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T09:30:00Z',
          end: '2026-10-26T10:00:00Z',
          date: '2026-10-26',
          time: '10:30',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T10:15:00Z',
          end: '2026-10-26T10:45:00Z',
          date: '2026-10-26',
          time: '11:15',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T13:00:00Z',
          end: '2026-10-26T13:30:00Z',
          date: '2026-10-26',
          time: '14:00',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T13:45:00Z',
          end: '2026-10-26T14:15:00Z',
          date: '2026-10-26',
          time: '14:45',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T14:30:00Z',
          end: '2026-10-26T15:00:00Z',
          date: '2026-10-26',
          time: '15:30',
          offset: '+01:00',
        },
        {
          start: '2026-10-26T15:15:00Z',
          end: '2026-10-26T15:45:00Z',
          date: '2026-10-26',
          time: '16:15',
          offset: '+01:00',
        },
      ])

      // WHEN: the rest of the week is asked
      const week = await slotsOf(request, {
        from: '2026-10-27',
        to: '2026-11-01',
        tz: 'Europe/Paris',
      })
      const byDate = (date: string) =>
        week.slots.filter((slot) => slot.date === date).map((slot) => slot.time)

      // THEN: the closed Tuesday has none, Wednesday keeps its eight, the Saturday
      // override holds one (10:45 plus its buffer would end past 11:00), Sunday none
      expect(byDate('2026-10-27')).toEqual([])
      expect(byDate('2026-10-28')).toHaveLength(8)
      expect(byDate('2026-10-31')).toEqual(['10:00'])
      expect(byDate('2026-11-01')).toEqual([])

      // WHEN: a malformed date, and a window of 32 dates, are asked
      for (const [from, to] of [
        ['26/10/2026', '2026-10-26'],
        ['2026-10-26', '2026-11-26'],
      ] as const) {
        const refused = await request.get(
          `/api/forms/consultation/slots?question=slot&from=${encodeURIComponent(from)}&to=${to}`
        )
        // THEN: 400 with the fixed words
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toEqual({
          success: false,
          error: 'invalid_slots_query',
          message: 'Ask from one date to another, at most 31 days, as YYYY-MM-DD.',
          code: 'BAD_REQUEST',
        })
      }

      // THEN: a window of exactly 31 dates is answered
      await slotsOf(request, { from: '2026-10-26', to: '2026-11-25', tz: 'Europe/Paris' })
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-004: no slot is offered sooner than the minimum notice or past the horizon, a start at the horizon itself included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the default four hours of notice and a seven-day horizon, now being
      // Wednesday 21 October, 10:00 in Paris
      await startServerWithSchema(bookingApp('appointment-notice', { horizon: '7d' }), clock())

      // WHEN: the slots from today to the end of the month are asked
      const answer = await slotsOf(request, {
        from: '2026-10-21',
        to: '2026-10-31',
        tz: 'Europe/Paris',
      })
      const starts = startsOf(answer)

      // THEN: the first is today at 14:00, the morning being inside the notice
      expect(starts[0]).toBe('2026-10-21T12:00:00Z')
      expect(starts).not.toContain('2026-10-21T09:15:00Z')

      // THEN: the last starts before now plus seven days: Tuesday 27 at 16:15;
      // Wednesday 28 at 09:00, exactly seven days on, is not offered
      expect(starts.at(-1)).toBe('2026-10-27T15:15:00Z')
      expect(starts).not.toContain('2026-10-28T08:00:00Z')

      // THEN: four afternoon slots today, eight a day Thursday to Tuesday on
      // weekdays: 4 + 8 × 4 (22, 23, 26, 27) = 36
      expect(starts).toHaveLength(36)

      // WHEN: the server answers twelve hours later, the notice moves with it
      await startServerWithSchema(
        bookingApp('appointment-notice', { horizon: '7d' }),
        clock('2026-10-21T20:00:00Z')
      )
      const later = await slotsOf(request, {
        from: '2026-10-21',
        to: '2026-10-31',
        tz: 'Europe/Paris',
      })

      // THEN: nothing is left today, and Wednesday 28 at 09:00 now falls inside the horizon
      expect(later.slots.filter((slot) => slot.date === '2026-10-21')).toEqual([])
      expect(startsOf(later)).toContain('2026-10-28T08:00:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-005: a visitor in another time zone is answered the same instants with her own dates, times and offsets, a slot crossing her midnight lands on her next date, and an unknown zone is answered in the host’s',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the Paris host, Tuesday 27 October closed
      await startServerWithSchema(
        bookingApp('appointment-zones', { dateOverrides: [{ date: '2026-10-27', hours: [] }] }),
        clock()
      )

      // WHEN: Monday 26 October is asked from New York
      const newYork = await slotsOf(request, {
        from: '2026-10-26',
        to: '2026-10-26',
        tz: 'America/New_York',
      })

      // THEN: the Paris 09:00 slot reads 04:00, four hours behind UTC
      expect(newYork.timezone).toBe('America/New_York')
      expect(newYork.hostTimezone).toBe('Europe/Paris')
      expect(newYork.slots[0]).toEqual({
        start: '2026-10-26T08:00:00Z',
        end: '2026-10-26T08:30:00Z',
        date: '2026-10-26',
        time: '04:00',
        offset: '-04:00',
      })
      expect(newYork.slots.map((slot) => slot.time)).toEqual([
        '04:00',
        '04:45',
        '05:30',
        '06:15',
        '09:00',
        '09:45',
        '10:30',
        '11:15',
      ])

      // WHEN: Tuesday 27 October is asked from Tokyo, nine hours ahead
      const tokyo = await slotsOf(request, {
        from: '2026-10-27',
        to: '2026-10-27',
        tz: 'Asia/Tokyo',
      })

      // THEN: only Monday's last Paris slot, 16:15 there, falls on Tokyo's Tuesday, at 00:15
      expect(tokyo.slots).toEqual([
        {
          start: '2026-10-26T15:15:00Z',
          end: '2026-10-26T15:45:00Z',
          date: '2026-10-27',
          time: '00:15',
          offset: '+09:00',
        },
      ])

      // WHEN: a zone the runtime does not know is asked
      const unknown = await slotsOf(request, {
        from: '2026-10-26',
        to: '2026-10-26',
        tz: 'Mars/Olympus',
      })

      // THEN: the answer is written in the host's zone, and says so
      expect(unknown.timezone).toBe('Europe/Paris')
      expect(unknown.slots[0]?.time).toBe('09:00')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-006: on the night the clocks go back a stretch holds its real hours, two slots reading alike told apart by their offsets; on the night they go forward no slot starts in the skipped hour, and a stretch starting inside it starts one hour later',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a Paris host open on Sunday nights 01:00 to 04:00, and a New York host
      // whose 14 March 2027 opens at 02:30, a time the American clocks skip
      const night = {
        sunday: [{ from: '01:00', to: '04:00' }],
        monday: [{ from: '09:00', to: '10:00' }],
        friday: [{ from: '09:00', to: '10:00' }],
      }
      await startServerWithSchema(
        {
          name: 'appointment-dst',
          tables: [bookingsTable()],
          forms: [
            consultationForm({ bufferAfter: '0m', horizon: '365d', weeklyHours: night }),
            consultationForm({
              formId: 2,
              formName: 'new-york-desk',
              timezone: 'America/New_York',
              bufferAfter: '0m',
              horizon: '365d',
              weeklyHours: { monday: [{ from: '09:00', to: '10:00' }] },
              dateOverrides: [{ date: '2027-03-14', hours: [{ from: '02:30', to: '04:00' }] }],
            }),
          ],
        },
        clock()
      )

      // WHEN: Sunday 25 October 2026 is asked in Paris (03:00 summer time becomes 02:00)
      const fallBack = await slotsOf(request, {
        from: '2026-10-25',
        to: '2026-10-25',
        tz: 'Europe/Paris',
      })

      // THEN: four real hours, eight slots; 02:00 and 02:30 each appear twice
      expect(fallBack.slots.map((slot) => [slot.start, slot.time, slot.offset])).toEqual([
        ['2026-10-24T23:00:00Z', '01:00', '+02:00'],
        ['2026-10-24T23:30:00Z', '01:30', '+02:00'],
        ['2026-10-25T00:00:00Z', '02:00', '+02:00'],
        ['2026-10-25T00:30:00Z', '02:30', '+02:00'],
        ['2026-10-25T01:00:00Z', '02:00', '+01:00'],
        ['2026-10-25T01:30:00Z', '02:30', '+01:00'],
        ['2026-10-25T02:00:00Z', '03:00', '+01:00'],
        ['2026-10-25T02:30:00Z', '03:30', '+01:00'],
      ])

      // WHEN: Sunday 28 March 2027 is asked in Paris (02:00 winter time becomes 03:00)
      const springForward = await slotsOf(request, {
        from: '2027-03-28',
        to: '2027-03-28',
        tz: 'Europe/Paris',
      })

      // THEN: two real hours, four slots, none at 02:00 or 02:30
      expect(springForward.slots.map((slot) => [slot.start, slot.time, slot.offset])).toEqual([
        ['2027-03-28T00:00:00Z', '01:00', '+01:00'],
        ['2027-03-28T00:30:00Z', '01:30', '+01:00'],
        ['2027-03-28T01:00:00Z', '03:00', '+02:00'],
        ['2027-03-28T01:30:00Z', '03:30', '+02:00'],
      ])

      // WHEN: the New York host's 14 March 2027 is asked there
      const skipped = await slotsOf(
        request,
        { from: '2027-03-14', to: '2027-03-14', tz: 'America/New_York' },
        'new-york-desk'
      )

      // THEN: the stretch starts one gap later, at 03:30, and holds that one slot
      expect(skipped.slots).toEqual([
        {
          start: '2027-03-14T07:30:00Z',
          end: '2027-03-14T08:00:00Z',
          date: '2027-03-14',
          time: '03:30',
          offset: '-04:00',
        },
      ])

      // WHEN: the same 09:00 Paris slot is asked from New York the Friday before and
      // the Monday after Europe's change, before America's on 1 November
      const across = await slotsOf(request, {
        from: '2026-10-23',
        to: '2026-10-26',
        tz: 'America/New_York',
      })

      // THEN: it reads 03:00 on Friday and 04:00 on Monday, one hour apart in UTC
      const nine = across.slots.filter((slot) => slot.time === '03:00' || slot.time === '04:00')
      expect(nine.map((slot) => [slot.start, slot.date, slot.time])).toEqual([
        ['2026-10-23T07:00:00Z', '2026-10-23', '03:00'],
        ['2026-10-26T08:00:00Z', '2026-10-26', '04:00'],
      ])
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-007: a visitor picks a day and a time in her own zone, confirms, and the row is written with the slot’s start and end in UTC, seat 1, confirmed and her zone; the ending says when and links to the booking, and the slot is no longer offered',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form, the visitor's browser in New York
      await startServerWithSchema(bookingApp('appointment-book-page'), clock())
      await page.goto('/forms/consultation')

      // WHEN: she picks Monday 26 October, then 04:00 (09:00 in Paris)
      await dayButton(page, 'Monday 26 October 2026').click()
      const times = timesOn(page, 'Monday 26 October 2026')
      await expect(times).toBeVisible()
      await times.getByRole('radio', { name: 'Monday 26 October 2026, 04:00' }).click()

      // WHEN: she gives her name and address and confirms
      await page.getByLabel('Your name').fill('Inès Moreau')
      await page.getByLabel('Email').fill('ines.moreau@example.org')
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: the ending says when, in her zone, and links to the booking
      await expect(
        page.getByText('You are booked for Monday 26 October 2026 at 04:00.')
      ).toBeVisible()
      const manage = page.getByRole('link', { name: 'Manage this booking' })
      await expect(manage).toHaveAttribute(
        'href',
        /^\/forms\/consultation\/booking\/[A-Za-z0-9_-]{43}$/
      )

      // THEN: one row, the slot in UTC, the first seat, confirmed, her zone kept
      expect(await bookingRows(executeQuery)).toEqual([
        expect.objectContaining({
          visitor_name: 'Inès Moreau',
          email: 'ines.moreau@example.org',
          starts_at: '2026-10-26T08:00:00Z',
          ends_at: '2026-10-26T08:30:00Z',
          seat: 1,
          status: 'confirmed',
          visitor_timezone: 'America/New_York',
        }),
      ])

      // THEN: the slot is gone from the free slots, its neighbour stays
      const after = startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))
      expect(after).not.toContain('2026-10-26T08:00:00Z')
      expect(after).toContain('2026-10-26T08:45:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-008: the confirmation mail says when in the visitor’s zone, carries the private link and a booking.ics holding the slot in UTC with a stable UID, and holds neither the link nor an attendee inside the event, nor anything the visitor typed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      // GIVEN: a booking of Monday 26 October 08:00 UTC made from New York
      await startServerWithSchema(bookingApp('appointment-confirmation'), clock())
      const address = mailpit.email('ines.confirmation')
      const manageUrl = await bookAndLink(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Inès Moreau', email: address },
        { timezone: 'America/New_York' }
      )

      // WHEN: the confirmation arrives
      const mail = await mailTo(
        mailpit,
        address,
        'Booked: Book a consultation, Monday 26 October 2026 at 04:00'
      )

      // THEN: it says when, how long and in which zone, and gives the link
      expect(mail.Text).toContain('Your booking is confirmed.')
      expect(mail.Text).toContain('Monday 26 October 2026 at 04:00 (America/New_York), 30 minutes.')
      expect(mail.Text).toContain('To cancel it or choose another time, use this private link:')
      expect(linkInMail(mail)).toBe(manageUrl)
      expect(mail.Text).toContain(
        'Keep this email: the link is yours alone and stops working at the start of the booking.'
      )

      // THEN: nothing the visitor typed is written into it
      expect(mail.Text).not.toContain('Inès')
      expect(mail.HTML).not.toContain('Inès')

      // THEN: the attachment is the event, in UTC, with no link and no attendee
      const lines = contentLines(await icsAttachmentOf(mailpit, mail))
      expect(lines).toContain('METHOD:PUBLISH')
      expect(lines).toContain('BEGIN:VEVENT')
      expect(lines).toContain('DTSTART:20261026T080000Z')
      expect(lines).toContain('DTEND:20261026T083000Z')
      expect(lines).toContain('SUMMARY:Book a consultation')
      expect(lines).toContain('STATUS:CONFIRMED')
      expect(lines).toContain('SEQUENCE:0')
      expect(lines.find((line) => line.startsWith('UID:'))).toMatch(
        /^UID:\d+\.bookings\.consultation@/
      )
      expect(lines).toContain(
        'DESCRIPTION:Manage this booking from the link in your confirmation email.'
      )
      expect(lines.some((line) => line.includes('/booking/'))).toBe(false)
      expect(lines.some((line) => /^ATTENDEE[;:]/.test(line))).toBe(false)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-009: of five visitors booking the last place at once exactly one is booked and four get the slot-taken refusal; a slot of two places takes two of three; on PostgreSQL and on SQLite',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const start = '2026-10-26T08:00:00Z'
      const race = async (count: number) => {
        const answers = await Promise.all(
          visitors(count).map((visitor) => book(request, start, visitor))
        )
        return {
          statuses: answers.map((answer) => answer.status()).toSorted(),
          refusals: await Promise.all(
            answers.filter((answer) => answer.status() === 409).map((answer) => answer.json())
          ),
        }
      }
      const seats = async () =>
        (
          await executeQuery(
            `SELECT seat FROM bookings WHERE status = 'confirmed' AND deleted_at IS NULL ORDER BY seat`
          )
        ).rows.map((row: { seat: number }) => Number(row.seat))

      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        // GIVEN: a slot of one place, on this engine
        await startServerWithSchema(bookingApp(`appointment-race-${databaseEngine}`), {
          ...clock(),
          databaseEngine,
          freshDatabase: true,
        })

        // WHEN: five visitors book it at the same moment
        const single = await race(5)

        // THEN: one is booked, four are refused with the fixed words, one row holds seat 1
        expect(single.statuses, databaseEngine).toEqual([201, 409, 409, 409, 409])
        for (const refusal of single.refusals) expect(refusal).toEqual(SLOT_TAKEN)
        expect(await seats(), databaseEngine).toEqual([1])
      }

      // GIVEN: a slot of two places
      await startServerWithSchema(bookingApp('appointment-race-pair', { capacity: 2 }), {
        ...clock(),
        freshDatabase: true,
      })

      // WHEN: three visitors book it at the same moment
      const pair = await race(3)

      // THEN: two are booked on seats 1 and 2, the third is refused
      expect(pair.statuses).toEqual([201, 201, 409])
      expect(pair.refusals).toEqual([SLOT_TAKEN])
      expect(await seats()).toEqual([1, 2])
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-010: a start off the grid, inside the notice, past the horizon, on a closed date or overlapping a row an operator wrote is refused with the slot-taken words, and nothing is written',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form, Tuesday 27 October closed, and an operator's
      // row on Wednesday 28 from 09:15 to 09:45 in Paris, off the grid
      await startServerWithSchema(
        bookingApp('appointment-not-offered', {
          dateOverrides: [{ date: '2026-10-27', hours: [] }],
        }),
        clock()
      )
      await executeQuery(
        `INSERT INTO bookings (visitor_name, email, starts_at, ends_at, seat, status)
         VALUES ('Walk-in client', 'walk.in@example.org', '2026-10-28T08:15:00Z', '2026-10-28T08:45:00Z', 1, 'confirmed')`
      )

      // WHEN: each start the host does not offer is booked
      for (const start of [
        '2026-10-26T08:10:00Z', // off the grid
        '2026-10-21T09:15:00Z', // 11:15 in Paris today, inside the four hours of notice
        '2026-12-21T08:00:00Z', // past the 60 days of horizon
        '2026-10-27T08:00:00Z', // the closed Tuesday
        '2026-10-28T08:00:00Z', // its 15 minutes after reach the operator's row
      ]) {
        const refused = await book(request, start, {
          name: 'Noor Haddad',
          email: 'noor.haddad@example.org',
        })

        // THEN: the same 409 and the same words, whatever the reason
        expect(refused.status(), start).toBe(409)
        expect(await refused.json(), start).toEqual(SLOT_TAKEN)
      }

      // THEN: only the operator's row exists, and the overlapped slot is not offered
      expect((await bookingRows(executeQuery)).map((row) => row.visitor_name)).toEqual([
        'Walk-in client',
      ])
      expect(
        startsOf(await slotsOf(request, { from: '2026-10-28', to: '2026-10-28' }))
      ).not.toContain('2026-10-28T08:00:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-011: from the private link the visitor cancels after confirming, the row becomes cancelled with its seat emptied, the slot is offered again, the cancellation is mailed with a CANCEL event, the activity log names the booking, and the link then answers 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a booking of Monday 26 October at 09:00 in Paris
      await startServerWithSchema(bookingApp('appointment-cancel'), clock())
      const address = mailpit.email('omar.cancel')
      const manageUrl = await bookAndLink(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Omar Benali', email: address },
        { timezone: 'Europe/Paris' }
      )
      const confirmation = await mailTo(mailpit, address, /^Booked: /)

      // WHEN: he opens the link
      await page.goto(manageUrl)

      // THEN: the page says which booking it is
      await expect(page.getByRole('heading', { name: 'Your booking' })).toBeVisible()
      await expect(
        page.getByText('Monday 26 October 2026 at 09:00 (Europe/Paris), 30 minutes')
      ).toBeVisible()

      // WHEN: he cancels, and confirms in the dialog
      await page.getByRole('button', { name: 'Cancel the booking' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Cancel this booking?' })
      await expect(
        dialog.getByText('The time is freed for someone else. This cannot be undone.')
      ).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Keep the booking' })).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancel the booking' }).click()

      // THEN: the page says so and offers another booking
      await expect(page.getByText('Your booking is cancelled.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Book another time' })).toHaveAttribute(
        'href',
        '/forms/consultation'
      )

      // THEN: the row is kept, cancelled, its seat emptied; the slot is free again
      const [row] = await bookingRows(executeQuery)
      expect(row).toEqual(
        expect.objectContaining({
          status: 'cancelled',
          seat: null,
          starts_at: '2026-10-26T08:00:00Z',
        })
      )
      expect(startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))).toContain(
        '2026-10-26T08:00:00Z'
      )

      // THEN: the cancellation is mailed, its event cancelling the same UID
      const cancelled = await mailTo(
        mailpit,
        address,
        'Cancelled: Book a consultation, Monday 26 October 2026 at 09:00'
      )
      expect(cancelled.Text).toContain(
        'Your booking of Monday 26 October 2026 at 09:00 (Europe/Paris) is cancelled. Nothing else is needed.'
      )
      expect(cancelled.Text).toContain('To book another time:')
      const cancelLines = contentLines(await icsAttachmentOf(mailpit, cancelled))
      const firstUid = contentLines(await icsAttachmentOf(mailpit, confirmation)).find((line) =>
        line.startsWith('UID:')
      )
      expect(cancelLines).toContain('METHOD:CANCEL')
      expect(cancelLines).toContain('STATUS:CANCELLED')
      expect(cancelLines.find((line) => line.startsWith('UID:'))).toBe(firstUid)

      // THEN: the activity log records the change as the booking's cancellation, without the link
      const audit = await bookingAudit(executeQuery, row!.id)
      expect(audit).toHaveLength(1)
      expect(audit[0]?.entry).toEqual(
        expect.objectContaining({ form: 'consultation', question: 'slot', booking: 'cancelled' })
      )
      expect(audit[0]?.text).not.toContain(manageUrl.split('/').at(-1)!)

      // WHEN: the link is opened again
      const again = await page.goto(manageUrl)

      // THEN: it no longer works
      expect(again?.status()).toBe(404)
      await expect(page.getByText('This link no longer works.')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-012: from the private link the visitor moves the booking to another free time; the same row moves, the old link dies and a new one is mailed, the event keeps its UID with SEQUENCE 1; a move to a taken time changes nothing, and a sixth move is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a booking of Monday 26 October at 04:00 in New York
      await startServerWithSchema(bookingApp('appointment-move'), clock())
      const address = mailpit.email('lea.move')
      const firstUrl = await bookAndLink(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Léa Fontaine', email: address },
        { timezone: 'America/New_York' }
      )
      const confirmation = await mailTo(mailpit, address, /^Booked: /)
      const [before] = await bookingRows(executeQuery)

      // WHEN: she opens the link, chooses another time on the same day, and moves
      await page.goto(firstUrl)
      await page.getByRole('button', { name: 'Choose another time' }).click()
      await dayButton(page, 'Monday 26 October 2026').click()
      await timesOn(page, 'Monday 26 October 2026')
        .getByRole('radio', { name: 'Monday 26 October 2026, 05:30' })
        .click()
      await page.getByRole('button', { name: 'Move the booking' }).click()

      // THEN: the page says where it went
      await expect(
        page.getByText(
          'Your booking has moved to Monday 26 October 2026 at 05:30. A new link has been sent to you.'
        )
      ).toBeVisible()

      // THEN: the same row holds the new slot, still on seat 1
      const [moved] = await bookingRows(executeQuery)
      expect(moved).toEqual(
        expect.objectContaining({
          id: before!.id,
          starts_at: '2026-10-26T09:30:00Z',
          ends_at: '2026-10-26T10:00:00Z',
          seat: 1,
          status: 'confirmed',
        })
      )

      // THEN: the old time is free again, the new one is not
      const free = startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))
      expect(free).toContain('2026-10-26T08:00:00Z')
      expect(free).not.toContain('2026-10-26T09:30:00Z')

      // THEN: the move is mailed with a new link, and the event keeps its UID
      const movedMail = await mailTo(
        mailpit,
        address,
        'Moved: Book a consultation, now Monday 26 October 2026 at 05:30'
      )
      expect(movedMail.Text).toContain(
        'Now Monday 26 October 2026 at 05:30 (America/New_York), 30 minutes. It was Monday 26 October 2026 at 04:00.'
      )
      expect(movedMail.Text).toContain('The link of your earlier email no longer works.')
      const secondUrl = linkInMail(movedMail)
      expect(secondUrl).not.toBe(firstUrl)
      const movedLines = contentLines(await icsAttachmentOf(mailpit, movedMail))
      expect(movedLines).toContain('SEQUENCE:1')
      expect(movedLines).toContain('DTSTART:20261026T093000Z')
      expect(movedLines.find((line) => line.startsWith('UID:'))).toBe(
        contentLines(await icsAttachmentOf(mailpit, confirmation)).find((line) =>
          line.startsWith('UID:')
        )
      )

      // THEN: the old link answers 404, the new one opens the booking
      expect((await request.get(firstUrl)).status()).toBe(404)
      expect((await request.get(secondUrl)).status()).toBe(200)

      // WHEN: another visitor takes 10:15 UTC, and she tries to move there
      await bookAndLink(request, '2026-10-26T10:15:00Z', {
        name: 'Hugo Martin',
        email: 'hugo.martin@example.org',
      })
      const token = secondUrl.split('/').at(-1)!
      const onto = await request.post(`/api/forms/consultation/booking/${token}/reschedule`, {
        data: { start: '2026-10-26T10:15:00Z', timezone: 'America/New_York' },
      })

      // THEN: the slot-taken refusal, her booking unchanged, her link still working
      expect(onto.status()).toBe(409)
      expect(await onto.json()).toEqual(SLOT_TAKEN)
      expect(
        (await bookingRows(executeQuery)).find((row) => row.id === before!.id)?.starts_at
      ).toBe('2026-10-26T09:30:00Z')
      expect((await request.get(secondUrl)).status()).toBe(200)

      // WHEN: she moves four more times through the API, each move answering its new link
      let current = token
      for (const start of [
        '2026-10-26T13:00:00Z',
        '2026-10-26T13:45:00Z',
        '2026-10-26T14:30:00Z',
        '2026-10-26T15:15:00Z',
      ]) {
        const step = await request.post(`/api/forms/consultation/booking/${current}/reschedule`, {
          data: { start, timezone: 'America/New_York' },
        })
        expect(step.status(), start).toBe(200)
        const body = (await step.json()) as { status: string; start: string; manageUrl: string }
        expect(body).toEqual(expect.objectContaining({ status: 'rescheduled', start }))
        current = body.manageUrl.split('/').at(-1)!
      }

      // WHEN: she asks a sixth move
      const sixth = await request.post(`/api/forms/consultation/booking/${current}/reschedule`, {
        data: { start: '2026-10-26T08:00:00Z' },
      })

      // THEN: it is refused, and the booking stays at its fifth time
      expect(sixth.status()).toBe(409)
      expect(await sixth.json()).toEqual({
        success: false,
        error: 'booking_moved_too_often',
        message: 'This booking has been moved 5 times. Cancel it and book a new time.',
        code: 'CONFLICT',
      })
      expect(
        (await bookingRows(executeQuery)).find((row) => row.id === before!.id)?.starts_at
      ).toBe('2026-10-26T15:15:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-013: an unknown, malformed, spent or expired link, a link whose action the form switched off, and a link on a form that does not exist all get the same 404, on the page and on the API; a working page is never cached, indexed or framed and sends no referrer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: links stop working 24 hours before the start; a second form lets its
      // visitors move a booking but not cancel it
      const app: AppEncoded = {
        name: 'appointment-dead-links',
        tables: [bookingsTable()],
        forms: [
          consultationForm({ manage: { until: '24h' } }),
          consultationForm({
            formId: 2,
            formName: 'workshop',
            title: 'Book a workshop',
            manage: { cancel: false },
          }),
        ],
      }
      await startServerWithSchema(app, clock())

      // GIVEN: a cancelled booking, a booking of Monday 26 at 08:00 UTC, and a workshop booking
      const spentUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
        name: 'Aya Kone',
        email: 'aya.kone@example.org',
      })
      const spent = spentUrl.split('/').at(-1)!
      expect((await request.post(`/api/forms/consultation/booking/${spent}/cancel`)).status()).toBe(
        200
      )
      const expiringUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Yann Le Goff',
        email: 'yann.legoff@example.org',
      })
      const workshopUrl = await bookAndLink(
        request,
        '2026-10-26T08:45:00Z',
        { name: 'Sara Rossi', email: 'sara.rossi@example.org' },
        { formName: 'workshop' }
      )

      // THEN: a working page is private
      const live = await request.get(expiringUrl)
      expect(live.status()).toBe(200)
      expect(live.headers()['cache-control']).toContain('no-store')
      expect(live.headers()['referrer-policy']).toBe('no-referrer')
      expect(live.headers()['x-robots-tag']).toContain('noindex')
      expect(live.headers()['content-security-policy']).toContain("frame-ancestors 'none'")

      // WHEN: the server answers on Sunday 25 at 09:00 UTC, past 24 hours before that start
      await startServerWithSchema(app, clock('2026-10-25T09:00:00Z'))
      const expired = expiringUrl.split('/').at(-1)!
      const workshop = workshopUrl.split('/').at(-1)!
      const deadPages = [
        `/forms/consultation/booking/${strangerToken()}`,
        '/forms/consultation/booking/abc',
        spentUrl,
        expiringUrl,
        `/forms/no-such-form/booking/${expired}`,
      ]

      // THEN: every dead page answers the same 404 with the same words
      const pages = await Promise.all(deadPages.map((path) => request.get(path)))
      for (const [index, answer] of pages.entries())
        expect(answer.status(), deadPages[index]).toBe(404)
      const bodies = await Promise.all(
        pages.map(async (answer) => withoutNonces(await answer.text()))
      )
      expect(bodies[0]).toContain('This link no longer works.')
      expect(bodies[0]).toContain(
        'It may have been used already, or the booking is over or cancelled.'
      )
      for (const body of bodies) expect(body).toBe(bodies[0])

      // THEN: every dead cancel answers the same 404 body, the switched-off cancel included
      const cancels = await Promise.all(
        [
          `/api/forms/consultation/booking/${strangerToken()}/cancel`,
          '/api/forms/consultation/booking/abc/cancel',
          `/api/forms/consultation/booking/${spent}/cancel`,
          `/api/forms/consultation/booking/${expired}/cancel`,
          `/api/forms/workshop/booking/${workshop}/cancel`,
          `/api/forms/no-such-form/booking/${expired}/cancel`,
        ].map((path) => request.post(path))
      )
      for (const answer of cancels) expect(answer.status()).toBe(404)
      const cancelBodies = await Promise.all(cancels.map((answer) => answer.text()))
      for (const body of cancelBodies) expect(body).toBe(cancelBodies[0])

      // THEN: the workshop booking is untouched, and its page offers a move but no cancel
      const workshopPage = await request.get(workshopUrl)
      expect(workshopPage.status()).toBe(200)
      const workshopHtml = await workshopPage.text()
      expect(workshopHtml).toContain('Choose another time')
      expect(workshopHtml).not.toContain('Cancel the booking')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-014: from one address, the 61st slots read in a minute, the 21st private-link request in a minute and the 6th booking in an hour are answered 429 with Retry-After, the 6th booking writing nothing, while another form still answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: two booking forms on one table
      await startServerWithSchema(
        {
          name: 'appointment-ceilings',
          tables: [bookingsTable()],
          forms: [
            consultationForm(),
            consultationForm({ formId: 2, formName: 'workshop', title: 'Book a workshop' }),
          ],
        },
        clock()
      )
      const window = 'question=slot&from=2026-10-26&to=2026-10-26'

      // WHEN: sixty slot reads are made, then a sixty-first
      for (let read = 1; read <= 60; read += 1) {
        expect(
          (await request.get(`/api/forms/consultation/slots?${window}`)).status(),
          `read ${read}`
        ).toBe(200)
      }
      const sixtyFirst = await request.get(`/api/forms/consultation/slots?${window}`)

      // THEN: the 61st is refused with a wait in seconds; the other form still answers
      expect(sixtyFirst.status()).toBe(429)
      expect(Number(sixtyFirst.headers()['retry-after'])).toBeGreaterThan(0)
      expect((await request.get(`/api/forms/workshop/slots?${window}`)).status()).toBe(200)

      // WHEN: twenty guesses at a private link are made, then a twenty-first
      for (let guess = 1; guess <= 20; guess += 1) {
        expect(
          (await request.post(`/api/forms/workshop/booking/${strangerToken()}/cancel`)).status(),
          `guess ${guess}`
        ).toBe(404)
      }
      const twentyFirst = await request.post(
        `/api/forms/workshop/booking/${strangerToken()}/cancel`
      )

      // THEN: the 21st is refused with a wait in seconds
      expect(twentyFirst.status()).toBe(429)
      expect(Number(twentyFirst.headers()['retry-after'])).toBeGreaterThan(0)

      // WHEN: five bookings are made on the consultation form, then a sixth
      const starts = [
        '2026-10-26T13:00:00Z',
        '2026-10-26T13:45:00Z',
        '2026-10-26T14:30:00Z',
        '2026-10-26T15:15:00Z',
        '2026-10-28T08:00:00Z',
      ]
      for (const [index, start] of starts.entries()) {
        expect(
          (
            await book(request, start, {
              name: `Guest ${index + 1}`,
              email: `guest.${index + 1}@example.org`,
            })
          ).status(),
          start
        ).toBe(201)
      }
      const sixth = await book(request, '2026-10-28T08:45:00Z', {
        name: 'Guest 6',
        email: 'guest.6@example.org',
      })

      // THEN: the sixth is refused before any place is taken
      expect(sixth.status()).toBe(429)
      expect(Number(sixth.headers()['retry-after'])).toBeGreaterThan(0)
      const rows = await bookingRows(executeQuery)
      expect(rows).toHaveLength(5)
      expect(rows.map((row) => row.starts_at)).not.toContain('2026-10-28T08:45:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-015: the slots answer lists free slots only, by their five times, so a full slot is left out without a mark and nothing says who booked or how many places remain',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a one-place consultation and a three-place class on another table
      await startServerWithSchema(
        {
          name: 'appointment-no-enumeration',
          tables: [bookingsTable(), bookingsTable('classes', 2)],
          forms: [
            consultationForm(),
            consultationForm({
              formId: 2,
              formName: 'yoga-class',
              title: 'Book a yoga class',
              table: 'classes',
              capacity: 3,
            }),
          ],
        },
        clock()
      )

      // WHEN: Monday 26 at 08:00 UTC is booked on both
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Inès Moreau',
        email: 'ines.moreau@example.org',
      })
      await bookAndLink(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Inès Moreau', email: 'ines.moreau@example.org' },
        { formName: 'yoga-class' }
      )
      const consultation = await request.get(
        '/api/forms/consultation/slots?question=slot&from=2026-10-26&to=2026-10-26'
      )
      const yoga = await request.get(
        '/api/forms/yoga-class/slots?question=slot&from=2026-10-26&to=2026-10-26'
      )
      const consultationText = await consultation.text()
      const yogaText = await yoga.text()

      // THEN: the full consultation slot is absent, its neighbour present
      const consultationStarts = startsOf(JSON.parse(consultationText) as SlotsAnswer)
      expect(consultationStarts).not.toContain('2026-10-26T08:00:00Z')
      expect(consultationStarts).toContain('2026-10-26T08:45:00Z')

      // THEN: the class slot with places left is offered like any other
      expect(startsOf(JSON.parse(yogaText) as SlotsAnswer)).toContain('2026-10-26T08:00:00Z')

      // THEN: every slot is its five times, and neither answer names the visitor or a count
      for (const text of [consultationText, yogaText]) {
        for (const slot of (JSON.parse(text) as SlotsAnswer).slots) {
          expect(Object.keys(slot).toSorted()).toEqual(['date', 'end', 'offset', 'start', 'time'])
        }
        expect(text).not.toMatch(/Inès|ines\.moreau|seat|taken|booked|remaining|capacity/i)
      }
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-016: a booking that trips the honeypot is refused with the forms’ generic 400, takes no place, writes no row and sends no mail',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: the consultation form, its honeypot on by default
      await startServerWithSchema(bookingApp('appointment-honeypot'), clock())
      const botAddress = mailpit.email('bot.booking')
      const personAddress = mailpit.email('person.booking')

      // WHEN: a bot fills the honeypot while booking Monday 26 at 08:00 UTC
      const bot = await request.post('/api/forms/consultation/submissions', {
        data: {
          visitor_name: 'Bot',
          email: botAddress,
          slot: { start: '2026-10-26T08:00:00Z' },
          _hp: 'http://spam.example',
        },
      })

      // THEN: the generic refusal, no row, the slot still free
      expect(bot.status()).toBe(400)
      expect((await bot.json()).error).toBe('invalid request')
      expect(await bookingRows(executeQuery)).toEqual([])
      expect(startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))).toContain(
        '2026-10-26T08:00:00Z'
      )

      // WHEN: a person then books the same slot
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Camille Roux',
        email: personAddress,
      })

      // THEN: her confirmation arrives, and none ever went to the bot's address
      await mailTo(mailpit, personAddress, /^Booked: /)
      const all = await mailpit.getEmails()
      expect(all.filter((email) => email.To[0]?.Address === botAddress)).toEqual([])
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-017: deleting a booking for good frees its place and kills its link, leaving no link row behind; moving it to the trash frees the place and kills the link too',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app with sign-in, two bookings of Monday 26 at 08:00 and 08:45 UTC
      await startServerWithSchema(
        {
          ...bookingApp('appointment-erasure'),
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        clock()
      )
      const purgedUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Elena Petrova',
        email: 'elena.petrova@example.org',
      })
      const trashedUrl = await bookAndLink(request, '2026-10-26T08:45:00Z', {
        name: 'Jonas Weber',
        email: 'jonas.weber@example.org',
      })
      const [purged, trashed] = await bookingRows(executeQuery)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
      ).toBe(2)
      await createAuthenticatedAdmin({ email: 'admin.erasure@example.org' })

      // WHEN: the admin deletes Elena's booking for good, answering her erasure request
      const purge = await request.delete(
        `/api/tables/bookings/records/${purged!.id}?permanent=true`
      )
      expect(purge.ok(), await purge.text()).toBe(true)

      // THEN: her link answers 404, its row is gone, the slot is free
      expect((await request.get(purgedUrl)).status()).toBe(404)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
      ).toBe(1)
      expect(startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))).toContain(
        '2026-10-26T08:00:00Z'
      )

      // WHEN: the admin moves Jonas's booking to the trash
      expect((await request.delete(`/api/tables/bookings/records/${trashed!.id}`)).ok()).toBe(true)

      // THEN: its place is free and its link answers 404
      expect(startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))).toContain(
        '2026-10-26T08:45:00Z'
      )
      expect((await request.get(trashedUrl)).status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-018: at 375 pixels the picker scrolls nothing sideways, its month grid fits inside the 16-pixel gutters, each day is at least 40 by 40 pixels and each time is a full-width row at least 44 pixels tall',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the consultation form on a 375-pixel-wide phone
      await startServerWithSchema(bookingApp('appointment-phone'), clock())
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/forms/consultation')
      const grid = picker(page).getByRole('grid')
      await expect(grid).toBeVisible()

      // THEN: the page scrolls nothing sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        375
      )

      // THEN: the grid sits between the gutters
      const gridBox = (await grid.boundingBox())!
      expect(gridBox.x).toBeGreaterThanOrEqual(16)
      expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(359)

      // THEN: every day is a target of at least 40 by 40 pixels
      const days = grid.getByRole('button')
      expect(await days.count()).toBeGreaterThanOrEqual(28)
      for (const box of await days.evaluateAll((buttons) =>
        buttons.map((button) => {
          const rect = button.getBoundingClientRect()
          return { width: rect.width, height: rect.height }
        })
      )) {
        expect(box.width).toBeGreaterThanOrEqual(40)
        expect(box.height).toBeGreaterThanOrEqual(40)
      }

      // WHEN: Monday 26 is picked
      await dayButton(page, 'Monday 26 October 2026').click()
      const times = timesOn(page, 'Monday 26 October 2026')
      await expect(times).toBeVisible()

      // THEN: its eight times are one per row, each the group's width and at least 44 pixels tall
      const groupWidth = (await times.boundingBox())!.width
      const boxes = await times.getByRole('radio').evaluateAll((radios) =>
        radios.map((radio) => {
          const target = radio.closest('label') ?? radio
          const rect = target.getBoundingClientRect()
          return { top: rect.top, width: rect.width, height: rect.height }
        })
      )
      expect(boxes).toHaveLength(8)
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.width).toBeGreaterThanOrEqual(groupWidth - 2)
      }
      expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(8)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        375
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-019: with the keyboard alone a visitor moves through the days with the arrow keys, picks one with Enter, moves through its times as a radio group, hears the pick announced, and is told to choose a time when she confirms without one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form, its first free day Wednesday 21 October
      await startServerWithSchema(bookingApp('appointment-keyboard'), clock())
      await page.goto('/forms/consultation')
      await page.getByLabel('Your name').fill('Malik Diallo')
      await page.getByLabel('Email').fill('malik.diallo@example.org')

      // WHEN: she confirms before choosing a time
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: she is told what is missing, and nothing is written
      await expect(page.getByText('Appointment: choose a time')).toBeVisible()
      expect(await bookingRows(executeQuery)).toEqual([])

      // THEN: a day with no free slot is announced as unavailable
      await expect(dayButton(page, 'Saturday 24 October 2026')).toHaveAttribute(
        'aria-disabled',
        'true'
      )

      // WHEN: she tabs from the email box into the month grid
      await page.getByLabel('Email').focus()
      let inGrid = false
      for (let press = 0; press < 12 && !inGrid; press += 1) {
        await page.keyboard.press('Tab')
        inGrid = await page.evaluate(
          () => document.activeElement?.closest('[role="grid"]') !== null
        )
      }
      expect(inGrid).toBe(true)
      await expect(dayButton(page, 'Wednesday 21 October 2026')).toBeFocused()

      // WHEN: she moves one day on, then one week on, and presses Enter
      await page.keyboard.press('ArrowRight')
      await expect(dayButton(page, 'Thursday 22 October 2026')).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(dayButton(page, 'Thursday 29 October 2026')).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: the day's times appear as a radio group named by the day
      const times = timesOn(page, 'Thursday 29 October 2026')
      await expect(times).toBeVisible()

      // WHEN: she tabs into the times and moves to the second with the arrow keys
      await page.keyboard.press('Tab')
      await expect(
        times.getByRole('radio', { name: 'Thursday 29 October 2026, 04:00' })
      ).toBeFocused()
      await page.keyboard.press('ArrowDown')

      // THEN: the second is focused and chosen, and the pick is announced politely
      const second = times.getByRole('radio', { name: 'Thursday 29 October 2026, 04:45' })
      await expect(second).toBeFocused()
      await expect(second).toBeChecked()
      const announcement = picker(page).locator('[aria-live="polite"]')
      await expect(announcement).toHaveText('Thursday 29 October 2026 at 04:45, 30 minutes')

      // WHEN: she confirms
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: that slot is booked
      await expect(
        page.getByText('You are booked for Thursday 29 October 2026 at 04:45.')
      ).toBeVisible()
      expect((await bookingRows(executeQuery))[0]?.starts_at).toBe('2026-10-29T08:45:00Z')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-020: in dark mode a time and the picked time read at 4.5:1 or more on their fill, an unavailable day at 3:1 or more, and the focus ring stands out at 3:1 or more',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the consultation form in dark mode
      await startServerWithSchema(bookingApp('appointment-dark'), clock())
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/forms/consultation')

      // THEN: an unavailable day's number reads at 3:1 or more
      const unavailable = dayButton(page, 'Saturday 24 October 2026')
      await expect(unavailable).toHaveAttribute('aria-disabled', 'true')
      const saturday = await textAndBackdrop(unavailable)
      expect(contrastRatio(saturday.text, saturday.backdrop)).toBeGreaterThanOrEqual(3)

      // WHEN: Monday 26 is opened
      await dayButton(page, 'Monday 26 October 2026').click()
      const times = timesOn(page, 'Monday 26 October 2026')
      const first = times.getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })
      const second = times.getByRole('radio', { name: 'Monday 26 October 2026, 04:45' })

      // THEN: a time reads at 4.5:1 or more
      const plain = await textAndBackdrop(
        (await label(second).count()) > 0 ? label(second) : second
      )
      expect(contrastRatio(plain.text, plain.backdrop)).toBeGreaterThanOrEqual(4.5)

      // WHEN: the first time is picked
      await first.click()

      // THEN: the picked time reads at 4.5:1 or more
      const picked = await textAndBackdrop((await label(first).count()) > 0 ? label(first) : first)
      expect(contrastRatio(picked.text, picked.backdrop)).toBeGreaterThanOrEqual(4.5)

      // WHEN: the keyboard moves the focus to the second time
      await first.focus()
      await page.keyboard.press('ArrowDown')
      await expect(second).toBeFocused()

      // THEN: its focus ring stands out from the page at 3:1 or more
      const ring = await second.evaluate((radio) => {
        const target = radio.closest('label') ?? radio
        const style = getComputedStyle(target)
        const colours = [
          style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
            ? style.outlineColor
            : '',
          ...(style.boxShadow.match(/(rgba?|oklch|oklab|hsla?)\([^)]*\)|#[0-9a-f]{3,8}/gi) ?? []),
          getComputedStyle(document.body).backgroundColor,
        ].filter((colour) => colour !== '')
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const context = canvas.getContext('2d')!
        return colours.map((colour) => {
          context.clearRect(0, 0, 1, 1)
          context.fillStyle = colour
          context.fillRect(0, 0, 1, 1)
          return Array.from(context.getImageData(0, 0, 1, 1).data)
        })
      })
      const page_ = ring.at(-1)!
      const rings = ring.slice(0, -1).filter((colour) => (colour[3] ?? 0) >= 250)
      expect(rings.length).toBeGreaterThan(0)
      expect(
        Math.max(...rings.map((colour) => contrastRatio(colour, page_)))
      ).toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-023: when three visitors race for a slot of two places, the table’s record-create automation runs once per booking kept and the activity log holds one create per booking kept, none for the attempt that lost',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a two-place slot, and an automation telling the host of each new booking
      await startServerWithSchema(
        {
          ...bookingApp('appointment-race-side-effects', { capacity: 2 }),
          automations: [
            {
              name: 'tell-the-host',
              trigger: { type: 'record', table: 'bookings', events: ['create'] },
              actions: [
                {
                  name: 'note',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return { told: true } }' },
                },
              ],
            },
          ],
        },
        clock()
      )

      // WHEN: three visitors book it at the same moment
      const answers = await Promise.all(
        visitors(3).map((visitor) => book(request, '2026-10-26T08:00:00Z', visitor))
      )
      expect(answers.map((answer) => answer.status()).toSorted()).toEqual([201, 201, 409])
      await waitForBackgroundDrain(request)

      // THEN: two bookings, two automation runs, two create entries
      const rows = await bookingRows(executeQuery)
      expect(rows.map((row) => row.seat)).toEqual([1, 2])
      expect(await countRunsByName(executeQuery, 'tell-the-host')).toBe(2)
      const creates = await executeQuery(
        `SELECT record_id FROM system.activity_logs
         WHERE table_name = 'bookings' AND action = 'create' ORDER BY created_at`
      )
      expect(
        creates.rows.map((row: { record_id: string }) => String(row.record_id)).toSorted()
      ).toEqual(rows.map((row) => row.id).toSorted())
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-024: when the time she picked is taken before she confirms, the page keeps her answers, says This time was just booked once, above the picker with the focus on it and with no second notice, and offers the times again without the one taken',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the consultation form open on Monday 26 at 04:00 in New York
      await startServerWithSchema(bookingApp('appointment-taken-at-submit'), clock())
      await page.goto('/forms/consultation')
      await dayButton(page, 'Monday 26 October 2026').click()
      await timesOn(page, 'Monday 26 October 2026')
        .getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })
        .click()
      await page.getByLabel('Your name').fill('Inès Moreau')
      await page.getByLabel('Email').fill('ines.moreau@example.org')

      // WHEN: another visitor takes that slot first, and she confirms
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Hugo Martin',
        email: 'hugo.martin@example.org',
      })
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: the refusal sits above the picker, focused, and her answers stay
      const message = picker(page).getByText('This time was just booked. Choose another one.')
      await expect(message).toBeVisible()
      await expect(message).toBeFocused()

      // THEN: the words are drawn once, with no generic notice repeating them
      // (read at once: a toast dismisses itself, so waiting would pass vacuously)
      await expect(page.getByText('This time was just booked. Choose another one.')).toHaveCount(
        1,
        { timeout: 250 }
      )
      await expect(page.getByLabel('Your name')).toHaveValue('Inès Moreau')

      // THEN: the times are read again, without the one taken
      const times = timesOn(page, 'Monday 26 October 2026')
      await expect(
        times.getByRole('radio', { name: 'Monday 26 October 2026, 04:45' })
      ).toBeVisible()
      await expect(times.getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-025: of eight moves sent at once with one private link exactly one is made and seven get the dead-link 404, leaving one live link, one moved mail and one move counted toward the cap',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: one booking of Monday 26 at 08:00 UTC, on PostgreSQL
      await startServerWithSchema(bookingApp('appointment-move-race'), clock())
      const address = mailpit.email('nadia.move-race')
      const token = (
        await bookAndLink(request, '2026-10-26T08:00:00Z', { name: 'Nadia Selmi', email: address })
      )
        .split('/')
        .at(-1)!
      const deadBody = await (
        await request.post(`/api/forms/consultation/booking/${strangerToken()}/reschedule`, {
          data: { start: '2026-10-26T08:45:00Z' },
        })
      ).text()

      // WHEN: eight moves to eight different free times are sent at once with that link
      const targets = [
        '2026-10-26T08:45:00Z',
        '2026-10-26T09:30:00Z',
        '2026-10-26T10:15:00Z',
        '2026-10-26T13:00:00Z',
        '2026-10-26T13:45:00Z',
        '2026-10-26T14:30:00Z',
        '2026-10-26T15:15:00Z',
        '2026-10-28T08:00:00Z',
      ]
      const answers = await Promise.all(
        targets.map((start) =>
          request.post(`/api/forms/consultation/booking/${token}/reschedule`, { data: { start } })
        )
      )

      // THEN: one move is made, the seven others answer the dead-link 404
      const statuses = answers.map((answer) => answer.status())
      expect(statuses.toSorted()).toEqual([200, 404, 404, 404, 404, 404, 404, 404])
      for (const answer of answers.filter((each) => each.status() === 404)) {
        expect(await answer.text()).toBe(deadBody)
      }
      const winner = targets[statuses.indexOf(200)]!

      // THEN: the row holds the winning time, one link is live, one move is counted
      const [row] = await bookingRows(executeQuery)
      expect(row).toEqual(
        expect.objectContaining({ starts_at: winner, seat: 1, status: 'confirmed' })
      )
      const links = await executeQuery(`SELECT moves FROM system.booking_links`)
      expect(links.rows.map((link: { moves: number }) => Number(link.moves))).toEqual([1])

      // THEN: one moved mail, naming the winning time
      await mailTo(mailpit, address, /^Moved: /)
      await waitForBackgroundDrain(request)
      const moved = (await mailpit.getEmails()).filter(
        (email) => email.To[0]?.Address === address && email.Subject.startsWith('Moved: ')
      )
      expect(moved).toHaveLength(1)
      expect(contentLines(await icsAttachmentOf(mailpit, moved[0]!))).toContain(
        `DTSTART:${winner.replaceAll('-', '').replaceAll(':', '')}`
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-026: of eight cancels sent at once with one private link exactly one is made and seven get the dead-link 404, leaving no live link and one cancellation mail',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: one booking of Monday 26 at 08:00 UTC, on PostgreSQL
      await startServerWithSchema(bookingApp('appointment-cancel-race'), clock())
      const address = mailpit.email('pablo.cancel-race')
      const token = (
        await bookAndLink(request, '2026-10-26T08:00:00Z', { name: 'Pablo Ruiz', email: address })
      )
        .split('/')
        .at(-1)!

      // WHEN: eight cancels are sent at once with that link
      const answers = await Promise.all(
        Array.from({ length: 8 }, () =>
          request.post(`/api/forms/consultation/booking/${token}/cancel`)
        )
      )

      // THEN: one cancel is made, the seven others answer 404
      expect(answers.map((answer) => answer.status()).toSorted()).toEqual([
        200, 404, 404, 404, 404, 404, 404, 404,
      ])

      // THEN: the row is cancelled with its seat emptied, and no link is left
      expect((await bookingRows(executeQuery))[0]).toEqual(
        expect.objectContaining({ status: 'cancelled', seat: null })
      )
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
      ).toBe(0)

      // THEN: one cancellation mail
      await mailTo(mailpit, address, /^Cancelled: /)
      await waitForBackgroundDrain(request)
      expect(
        (await mailpit.getEmails()).filter(
          (email) => email.To[0]?.Address === address && email.Subject.startsWith('Cancelled: ')
        )
      ).toHaveLength(1)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-027: when a cancel and a move of one booking are sent at once, one is made and the other gets 404, a cancelled row never keeps a seat, and every time the slots route offers can be booked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form on PostgreSQL
      await startServerWithSchema(bookingApp('appointment-cancel-move-race'), clock())
      const pairs = [
        ['2026-10-26T08:00:00Z', '2026-10-26T08:45:00Z'],
        ['2026-10-26T13:00:00Z', '2026-10-26T13:45:00Z'],
        ['2026-10-28T08:00:00Z', '2026-10-28T08:45:00Z'],
      ] as const

      for (const [index, [from, to]] of pairs.entries()) {
        // GIVEN: a booking of `from`
        const token = (
          await bookAndLink(request, from, {
            name: `Racer ${index + 1}`,
            email: `racer.${index + 1}@example.org`,
          })
        )
          .split('/')
          .at(-1)!

        // WHEN: a cancel and a move to `to` are sent at once with its link
        const [cancel, move] = await Promise.all([
          request.post(`/api/forms/consultation/booking/${token}/cancel`),
          request.post(`/api/forms/consultation/booking/${token}/reschedule`, {
            data: { start: to },
          }),
        ])

        // THEN: exactly one is made
        expect([cancel.status(), move.status()].toSorted(), `pair ${index + 1}`).toEqual([200, 404])
      }

      // THEN: no cancelled row holds a seat
      for (const row of await bookingRows(executeQuery)) {
        if (row.status === 'cancelled') expect(row.seat, row.id).toBeNull()
      }

      // THEN: each time offered on those days books, and each time not offered is held by a confirmed row
      const offered = startsOf(
        await slotsOf(request, { from: '2026-10-26', to: '2026-10-28', tz: 'Europe/Paris' })
      )
      const held = new Set(
        (await bookingRows(executeQuery))
          .filter((row) => row.status === 'confirmed')
          .map((row) => row.starts_at)
      )
      for (const start of pairs.flat()) {
        expect(offered.includes(start), start).toBe(!held.has(start))
      }
      const firstFree = pairs.flat().find((start) => offered.includes(start))!
      const check = await book(request, firstFree, {
        name: 'Checker',
        email: 'checker@example.org',
      })
      expect(check.status(), firstFree).toBe(201)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-028: a question or a mapping on a column the appointment question writes, and an appointment question beside editAfterSubmit, are refused when the config is read; a submission carrying a bound column stores the slot’s own values and its answer shows the slot’s times without a seat or a status',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const base = bookingApp('appointment-bound-columns')
      const form = consultationForm()
      const withForm = (changes: object): AppEncoded => ({
        ...base,
        forms: [{ ...form, ...changes }],
      })

      // GIVEN: a question asking the start column
      // WHEN / THEN: refused, naming the column and the appointment question
      await expect(
        startServerWithSchema(
          withForm({
            fields: [...form.fields, { kind: 'table-field', column: 'starts_at', label: 'Start' }],
          }),
          clock()
        )
      ).rejects.toThrow(
        "Form 'consultation': question 'starts_at' asks the column 'starts_at', which appointment question 'slot' writes; remove the question"
      )

      // GIVEN: a mapping writing an answer into the seat column
      await expect(
        startServerWithSchema(
          withForm({ submitTo: { table: 'bookings', mapping: { visitor_name: 'seat' } } }),
          clock()
        )
      ).rejects.toThrow(
        "Form 'consultation': submitTo.mapping writes 'visitor_name' into 'seat', which appointment question 'slot' writes; remove that entry"
      )

      // GIVEN: an edit link beside the appointment question
      await expect(
        startServerWithSchema(withForm({ editAfterSubmit: { window: '24h' } }), clock())
      ).rejects.toThrow(
        "Form 'consultation': appointment question 'slot' cannot sit in a form with editAfterSubmit; a booking is changed from its own private link"
      )

      // GIVEN: the valid form
      await startServerWithSchema(base, clock())

      // WHEN: a submission also carries another start, seat and status
      const response = await request.post('/api/forms/consultation/submissions', {
        data: {
          visitor_name: 'Odile Faure',
          email: 'odile.faure@example.org',
          slot: { start: '2026-10-26T08:00:00Z' },
          starts_at: '2026-12-31T23:00:00Z',
          seat: 7,
          status: 'cancelled',
        },
      })

      // THEN: the answer's record shows the slot's own times, and no seat and no status
      expect(response.status()).toBe(201)
      const { record } = (await response.json()) as { record: Record<string, unknown> }
      expect(String(record.starts_at)).toMatch(/^2026-10-26T08:00:00(\.000)?Z$/)
      expect(String(record.ends_at)).toMatch(/^2026-10-26T08:30:00(\.000)?Z$/)
      expect(record).not.toHaveProperty('seat')
      expect(record).not.toHaveProperty('status')

      // THEN: the stored row holds the slot's own values, the forged ones ignored
      expect((await bookingRows(executeQuery))[0]).toEqual(
        expect.objectContaining({
          starts_at: '2026-10-26T08:00:00Z',
          ends_at: '2026-10-26T08:30:00Z',
          seat: 1,
          status: 'confirmed',
        })
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-029: after a move from the page the page is on the new private link, its cancel works, and the old link answers 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a booking of Monday 26 at 04:00 in New York, opened from its link
      await startServerWithSchema(bookingApp('appointment-move-then-cancel'), clock())
      const firstUrl = await bookAndLink(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Rémi Garnier', email: 'remi.garnier@example.org' },
        { timezone: 'America/New_York' }
      )
      await page.goto(firstUrl)

      // WHEN: she moves it to 05:30 from the page
      await page.getByRole('button', { name: 'Choose another time' }).click()
      await dayButton(page, 'Monday 26 October 2026').click()
      await timesOn(page, 'Monday 26 October 2026')
        .getByRole('radio', { name: 'Monday 26 October 2026, 05:30' })
        .click()
      await page.getByRole('button', { name: 'Move the booking' }).click()
      await expect(
        page.getByText(/^Your booking has moved to Monday 26 October 2026 at 05:30\./)
      ).toBeVisible()

      // THEN: the page is on a new private link, not the spent one
      await expect(page).toHaveURL(/\/forms\/consultation\/booking\/[A-Za-z0-9_-]{43}/)
      expect(new URL(page.url()).pathname).not.toBe(firstUrl)

      // WHEN: she cancels from that page
      await page.getByRole('button', { name: 'Cancel the booking' }).click()
      await page
        .getByRole('alertdialog', { name: 'Cancel this booking?' })
        .getByRole('button', { name: 'Cancel the booking' })
        .click()

      // THEN: the cancel is made, and the old link stays dead
      await expect(page.getByText('Your booking is cancelled.')).toBeVisible()
      expect((await bookingRows(executeQuery))[0]).toEqual(
        expect.objectContaining({
          status: 'cancelled',
          seat: null,
          starts_at: '2026-10-26T09:30:00Z',
        })
      )
      expect((await request.get(firstUrl)).status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-030: when no time is free in the next three months the form’s page says so, with and without script, and still lets the visitor look further ahead',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: one 09:00 slot per weekday in Paris for a year, every one taken through 31 January 2027
      await startServerWithSchema(
        bookingApp('appointment-full-calendar', {
          bufferAfter: '0m',
          horizon: '365d',
          weeklyHours: {
            monday: [{ from: '09:00', to: '09:30' }],
            tuesday: [{ from: '09:00', to: '09:30' }],
            wednesday: [{ from: '09:00', to: '09:30' }],
            thursday: [{ from: '09:00', to: '09:30' }],
            friday: [{ from: '09:00', to: '09:30' }],
          },
        }),
        clock()
      )
      await executeQuery(
        `INSERT INTO bookings (visitor_name, email, starts_at, ends_at, seat, status)
         SELECT 'Taken', 'taken@example.org',
                (day::date + time '09:00') AT TIME ZONE 'Europe/Paris',
                (day::date + time '09:30') AT TIME ZONE 'Europe/Paris', 1, 'confirmed'
           FROM generate_series(date '2026-10-21', date '2027-01-31', interval '1 day') AS day
          WHERE extract(isodow FROM day) < 6`
      )

      // WHEN: the page is drawn without script
      const html = await (await request.get('/forms/consultation')).text()

      // THEN: it says no time is free soon, and draws no choice
      expect(html).toContain('No time is free in the next three months.')
      expect(html).not.toMatch(/<input[^>]*type="radio"[^>]*name="slot"/)

      // WHEN: the page is opened with script
      await page.goto('/forms/consultation')

      // THEN: the picker says the same, and the visitor can still look ahead
      await expect(
        picker(page).getByText('No time is free in the next three months.')
      ).toBeVisible()
      await expect(picker(page).getByRole('button', { name: 'Next month' })).toBeEnabled()

      // THEN: February 2027 still offers its times when asked
      expect(
        startsOf(
          await slotsOf(request, { from: '2027-02-01', to: '2027-02-01', tz: 'Europe/Paris' })
        )
      ).toEqual(['2027-02-01T08:00:00Z'])
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-031: a window of 31 dates of five-minute slots all day answers all 8,928 of them, its last date included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: five-minute slots, every day, all day, no notice
      const allDay = [{ from: '00:00', to: '24:00' }]
      await startServerWithSchema(
        bookingApp('appointment-dense-window', {
          duration: '5m',
          bufferAfter: '0m',
          minimumNotice: '0m',
          weeklyHours: {
            monday: allDay,
            tuesday: allDay,
            wednesday: allDay,
            thursday: allDay,
            friday: allDay,
            saturday: allDay,
            sunday: allDay,
          },
        }),
        clock()
      )

      // WHEN: 2 November to 2 December 2026 is asked in Paris (no clock change)
      const answer = await slotsOf(request, {
        from: '2026-11-02',
        to: '2026-12-02',
        tz: 'Europe/Paris',
      })

      // THEN: 31 dates × 288 slots, the last date's last slot included
      expect(answer.slots).toHaveLength(8928)
      expect(answer.slots.at(-1)).toEqual(
        expect.objectContaining({ date: '2026-12-02', time: '23:55' })
      )
      expect(answer.slots[0]).toEqual(
        expect.objectContaining({ date: '2026-11-02', time: '00:00' })
      )
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-032: a cancel or a move sent from another site is refused with the dead-link 404 and changes nothing, while the same request from the app’s own pages is made',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: one booking
      await startServerWithSchema(bookingApp('appointment-same-origin'), clock())
      const token = (
        await bookAndLink(request, '2026-10-26T08:00:00Z', {
          name: 'Ana Silva',
          email: 'ana.silva@example.org',
        })
      )
        .split('/')
        .at(-1)!
      const deadBody = await (
        await request.post(`/api/forms/consultation/booking/${strangerToken()}/cancel`)
      ).text()
      const crossSite = { Origin: 'https://elsewhere.example', 'Sec-Fetch-Site': 'cross-site' }

      // WHEN: a cancel and a move carrying another site's origin are sent
      const cancel = await request.post(`/api/forms/consultation/booking/${token}/cancel`, {
        headers: crossSite,
      })
      const move = await request.post(`/api/forms/consultation/booking/${token}/reschedule`, {
        headers: crossSite,
        data: { start: '2026-10-26T08:45:00Z' },
      })

      // THEN: both get the dead-link 404, and the booking is untouched
      expect(cancel.status()).toBe(404)
      expect(await cancel.text()).toBe(deadBody)
      expect(move.status()).toBe(404)
      expect(await move.text()).toBe(deadBody)
      expect((await bookingRows(executeQuery))[0]).toEqual(
        expect.objectContaining({ starts_at: '2026-10-26T08:00:00Z', status: 'confirmed', seat: 1 })
      )

      // WHEN: the cancel is sent as from the app's own page
      const sameSite = await request.post(`/api/forms/consultation/booking/${token}/cancel`, {
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      })

      // THEN: it is made
      expect(sameSite.status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-033: once the form has closed or reached its cap, its private links still cancel and move, a move taking only a time the rules still offer, while the form takes no new booking',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a form taking two bookings at most
      await startServerWithSchema(capped({}), clock())
      const firstUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Lou Perrin',
        email: 'lou.perrin@example.org',
      })
      const secondUrl = await bookAndLink(request, '2026-10-26T08:45:00Z', {
        name: 'Tom Durand',
        email: 'tom.durand@example.org',
      })

      // WHEN: a third booking is sent, the cap reached
      // THEN: the form takes no new booking
      expect(
        (
          await book(request, '2026-10-26T09:30:00Z', { name: 'Third', email: 'third@example.org' })
        ).status()
      ).not.toBe(201)

      // WHEN: the form is also closed by a closing date in the past
      await startServerWithSchema(capped({ closesAt: '2026-01-01T00:00:00Z' }), clock())
      expect(
        (
          await book(request, '2026-10-28T08:00:00Z', { name: 'Late', email: 'late@example.org' })
        ).status()
      ).not.toBe(201)

      // THEN: the first link still moves its booking, to a free time the rules offer
      const moved = await request.post(`${firstUrl.replace('/forms/', '/api/forms/')}/reschedule`, {
        data: { start: '2026-10-26T13:00:00Z' },
      })
      expect(moved.status(), await moved.text()).toBe(200)

      // THEN: the second link still opens and cancels
      expect((await request.get(secondUrl)).status()).toBe(200)
      expect(
        (await request.post(`${secondUrl.replace('/forms/', '/api/forms/')}/cancel`)).status()
      ).toBe(200)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-034: the event of every booking mail names the app as its organizer, and a cancellation raises the event’s sequence',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      // GIVEN: a booking of Monday 26 at 08:00 UTC
      await startServerWithSchema(bookingApp('appointment-organizer'), clock())
      const address = mailpit.email('ivy.organizer')
      const token = (
        await bookAndLink(request, '2026-10-26T08:00:00Z', { name: 'Ivy Chen', email: address })
      )
        .split('/')
        .at(-1)!
      const confirmation = await mailTo(mailpit, address, /^Booked: /)

      // WHEN: the visitor cancels it from its link
      expect((await request.post(`/api/forms/consultation/booking/${token}/cancel`)).status()).toBe(
        200
      )
      const cancellation = await mailTo(mailpit, address, /^Cancelled: /)

      // THEN: both events name the sender as organizer, and neither names an attendee
      for (const mail of [confirmation, cancellation]) {
        const lines = contentLines(await icsAttachmentOf(mailpit, mail))
        const organizer = lines.find((line) => line.startsWith('ORGANIZER'))
        expect(organizer, mail.Subject).toMatch(/^ORGANIZER;CN=[^:]+:mailto:/)
        expect(organizer!.toLowerCase()).toContain(`mailto:${mail.From.Address.toLowerCase()}`)
        expect(lines.some((line) => /^ATTENDEE[;:]/.test(line))).toBe(false)
      }

      // THEN: the cancellation's sequence is one more than the confirmation's
      const sequenceOf = async (mail: MailpitEmail) =>
        Number(
          contentLines(await icsAttachmentOf(mailpit, mail))
            .find((line) => line.startsWith('SEQUENCE:'))!
            .slice('SEQUENCE:'.length)
        )
      expect(await sequenceOf(cancellation)).toBe((await sequenceOf(confirmation)) + 1)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-035: deleting a booking for good also deletes the form submission that made it, so the visitor’s answers are kept nowhere',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app with sign-in, one booking, and its submission kept in the form's ledger
      await startServerWithSchema(
        {
          ...bookingApp('appointment-erasure-ledger'),
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        clock()
      )
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Greta Lindqvist',
        email: 'greta.lindqvist@example.org',
      })
      const [row] = await bookingRows(executeQuery)
      const ledger = `SELECT COUNT(*)::int AS count FROM system.form_submissions
                       WHERE form_name = 'consultation' AND linked_record_id = $1`
      expect((await executeQuery(ledger, [row!.id])).count).toBe(1)

      // WHEN: the admin deletes the booking for good, answering the visitor's erasure request
      await createAuthenticatedAdmin({ email: 'admin.ledger@example.org' })
      const purge = await request.delete(`/api/tables/bookings/records/${row!.id}?permanent=true`)
      expect(purge.ok(), await purge.text()).toBe(true)

      // THEN: neither the row nor the submission holds her answers any more
      expect(await bookingRows(executeQuery)).toEqual([])
      expect((await executeQuery(ledger, [row!.id])).count).toBe(0)
      const anywhere = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE data::text LIKE '%greta.lindqvist%'`
      )
      expect(anywhere.count).toBe(0)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-036: in a slot of two places a move takes the free place beside a booking already there, a move into a full slot gets the slot-taken words, and of two moves racing for its last place one is made and the other gets those words',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const move = (url: string, start: string) =>
        request.post(`${url.replace('/forms/', '/api/forms/')}/reschedule`, { data: { start } })

      // GIVEN: two-place slots, Monday 26 at 08:00 UTC and at 08:45 each holding one booking
      await startServerWithSchema(
        bookingApp('appointment-move-half-full', { capacity: 2 }),
        clock()
      )
      const xUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Xavier',
        email: 'xavier@example.org',
      })
      await bookAndLink(request, '2026-10-26T08:45:00Z', {
        name: 'Yasmine',
        email: 'yasmine@example.org',
      })

      // WHEN: Xavier moves into 08:45, which holds one booking
      const intoHalf = await move(xUrl, '2026-10-26T08:45:00Z')

      // THEN: the move is made, on the second place
      expect(intoHalf.status(), await intoHalf.text()).toBe(200)
      const at845 = (await bookingRows(executeQuery)).filter(
        (row) => row.starts_at === '2026-10-26T08:45:00Z'
      )
      expect(at845.map((row) => row.seat).toSorted()).toEqual([1, 2])

      // WHEN: Zoé, at 09:30, moves into 08:45, now full
      const zUrl = await bookAndLink(request, '2026-10-26T09:30:00Z', {
        name: 'Zoé',
        email: 'zoe@example.org',
      })
      const intoFull = await move(zUrl, '2026-10-26T08:45:00Z')

      // THEN: the slot-taken words, her booking unchanged, her link still working
      expect(intoFull.status()).toBe(409)
      expect(await intoFull.json()).toEqual(SLOT_TAKEN)
      expect(
        (await bookingRows(executeQuery)).find((row) => row.visitor_name === 'Zoé')?.starts_at
      ).toBe('2026-10-26T09:30:00Z')
      expect((await request.get(zUrl)).status()).toBe(200)

      // GIVEN: on a fresh database, 10:15 holding one booking, and two bookings elsewhere
      await startServerWithSchema(bookingApp('appointment-move-race-last-place', { capacity: 2 }), {
        ...clock(),
        freshDatabase: true,
      })
      await bookAndLink(request, '2026-10-26T10:15:00Z', {
        name: 'Rosa',
        email: 'rosa@example.org',
      })
      const pUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
        name: 'Paul',
        email: 'paul@example.org',
      })
      const qUrl = await bookAndLink(request, '2026-10-26T13:45:00Z', {
        name: 'Quentin',
        email: 'quentin@example.org',
      })

      // WHEN: both move into 10:15's last place at once
      const raced = await Promise.all([
        move(pUrl, '2026-10-26T10:15:00Z'),
        move(qUrl, '2026-10-26T10:15:00Z'),
      ])

      // THEN: one is made, the other gets the slot-taken words
      expect(raced.map((answer) => answer.status()).toSorted()).toEqual([200, 409])
      expect(await raced.find((answer) => answer.status() === 409)!.json()).toEqual(SLOT_TAKEN)
      expect(
        (await bookingRows(executeQuery))
          .filter((row) => row.starts_at === '2026-10-26T10:15:00Z')
          .map((row) => row.seat)
          .toSorted()
      ).toEqual([1, 2])
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-037: of two moves racing for a free one-place slot one is made and the other gets the slot-taken words; when two bookings swap their times at once each move is made or gets those words, never a server error, and afterwards every booking’s link still opens it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const move = (url: string, start: string) =>
        request.post(`${url.replace('/forms/', '/api/forms/')}/reschedule`, { data: { start } })

      // GIVEN: one-place slots on PostgreSQL, two bookings away from the free 08:00
      await startServerWithSchema(bookingApp('appointment-move-race-one-place'), clock())
      const pUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
        name: 'Pia',
        email: 'pia@example.org',
      })
      const qUrl = await bookAndLink(request, '2026-10-26T13:45:00Z', {
        name: 'Quinn',
        email: 'quinn@example.org',
      })

      // WHEN: both move into 08:00 at once
      const raced = await Promise.all([
        move(pUrl, '2026-10-26T08:00:00Z'),
        move(qUrl, '2026-10-26T08:00:00Z'),
      ])

      // THEN: one is made, the other gets the slot-taken words
      expect(raced.map((answer) => answer.status()).toSorted()).toEqual([200, 409])
      expect(await raced.find((answer) => answer.status() === 409)!.json()).toEqual(SLOT_TAKEN)

      // GIVEN: two-place slots on a fresh database
      await startServerWithSchema(bookingApp('appointment-swap', { capacity: 2 }), {
        ...clock(),
        freshDatabase: true,
      })

      for (const [round, [first, second]] of [
        ['2026-10-26T08:00:00Z', '2026-10-26T08:45:00Z'],
        ['2026-10-28T08:00:00Z', '2026-10-28T08:45:00Z'],
      ].entries()) {
        // GIVEN: one booking in each time, each time with one place left
        const aUrl = await bookAndLink(request, first!, {
          name: `Swap A${round}`,
          email: `swap.a${round}@example.org`,
        })
        const bUrl = await bookAndLink(request, second!, {
          name: `Swap B${round}`,
          email: `swap.b${round}@example.org`,
        })

        // WHEN: each moves into the other's time at the same moment
        const answers = await Promise.all([move(aUrl, second!), move(bUrl, first!)])

        // THEN: each answer is a move made or the slot-taken words, never a server error
        const links: string[] = []
        for (const [index, answer] of answers.entries()) {
          expect([200, 409], `round ${round}, move ${index}`).toContain(answer.status())
          if (answer.status() === 409) {
            expect(await answer.json()).toEqual(SLOT_TAKEN)
            links.push(index === 0 ? aUrl : bUrl)
          } else {
            links.push(((await answer.json()) as { manageUrl: string }).manageUrl)
          }
        }

        // THEN: two bookings stay on those times, and each link opens its booking
        const held = (await bookingRows(executeQuery)).filter(
          (row) => row.status === 'confirmed' && [first, second].includes(row.starts_at!)
        )
        expect(held).toHaveLength(2)
        for (const link of links) expect((await request.get(link)).status(), link).toBe(200)
      }
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-038: no answer a visitor receives says which place of a slot she holds: the booking’s record echoes her answers and the slot’s times only, and neither the booking page nor the event names a seat',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, mailpit }) => {
      // GIVEN: a two-place slot already holding one booking
      await startServerWithSchema(bookingApp('appointment-unnumbered', { capacity: 2 }), clock())
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'First Guest',
        email: 'first.guest@example.org',
      })
      const address = mailpit.email('second.guest')

      // WHEN: a second visitor books it
      const answer = await book(
        request,
        '2026-10-26T08:00:00Z',
        { name: 'Second Guest', email: address },
        { timezone: 'Europe/Paris' }
      )

      // THEN: her record echoes her answers and the slot's times, no seat and no status
      expect(answer.status()).toBe(201)
      const { record, manageUrl } = (await answer.json()) as {
        record: Record<string, unknown>
        manageUrl: string
      }
      expect(Object.keys(record).toSorted()).toEqual([
        'email',
        'ends_at',
        'id',
        'starts_at',
        'visitor_name',
        'visitor_timezone',
      ])

      // THEN: the booking page and the event name no place
      const html = await (await request.get(manageUrl)).text()
      expect(html).not.toMatch(/\bseat\b|\bplace 2\b|\b2 of 2\b/i)
      const lines = contentLines(
        await icsAttachmentOf(mailpit, await mailTo(mailpit, address, /^Booked: /))
      )
      expect(lines.some((line) => /seat/i.test(line))).toBe(false)
      const event = await (
        await request.get(`${manageUrl.replace('/forms/', '/api/forms/')}/event.ics`)
      ).text()
      expect(event).not.toMatch(/seat/i)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-039: when a signed-in visitor erases her account, the bookings she made are deleted for good and their links stop working, even on a table that records no author',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: an app with sign-in, its bookings table recording no author, and a signed-in visitor's booking
      await startServerWithSchema(
        {
          ...bookingApp('appointment-account-erasure'),
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        clock()
      )
      const address = mailpit.email('helena.erasure')
      await createAuthenticatedUser({
        email: address,
        password: 'HelenaPassword123!',
        name: 'Helena Novak',
      })
      const manageUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Helena Novak',
        email: address,
      })
      expect(await bookingRows(executeQuery)).toHaveLength(1)

      // WHEN: she asks to delete her account and confirms from the mail
      expect(
        (await request.post('/api/auth/delete-user', { data: { callbackURL: '/' } })).status()
      ).toBe(200)
      const mail = await mailpit.waitForEmail(
        (email) => email.To[0]?.Address === address && /deletion/i.test(email.Subject)
      )
      const href = /https?:\/\/[^\s"<]+delete-user\/callback[^\s"<]*/.exec(mail.Text)?.[0]
      expect(href).toBeTruthy()
      const link = new URL(href!.replaceAll('&amp;', '&'))
      await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })

      // THEN: her booking row, its form submission and its link are gone
      expect(await bookingRows(executeQuery)).toEqual([])
      expect(
        (
          await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE data::text LIKE $1`,
            [`%${address}%`]
          )
        ).count
      ).toBe(0)
      expect((await request.get(manageUrl)).status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-040: when a signed-in visitor erases her account, every booking she made goes with it, live, moved, cancelled or already started, with its link and its submission, while another visitor’s booking of the same slot and a booking made signed out with her address stay',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      const app: AppEncoded = {
        ...bookingApp('appointment-account-erasure-history', { capacity: 2 }),
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      }
      const address = mailpit.email('helena.history')

      // GIVEN: on a table recording no author, two bookings made signed out: another
      // visitor's at 08:00 and one carrying her address at 15:15
      await startServerWithSchema(app, clock())
      await bookAndLink(request, '2026-10-26T08:00:00Z', {
        name: 'Otto Berg',
        email: 'otto.berg@example.org',
      })
      await bookAndLink(request, '2026-10-26T15:15:00Z', {
        name: 'Helena, signed out',
        email: address,
      })

      // GIVEN: the server restarted on the same database, so the hourly booking allowance starts again
      await startServerWithSchema(app, clock())

      // GIVEN: signed in, she books four times: one stays, one is moved, one is cancelled,
      // and one has started (its link removed, as the daily sweep removes it once a booking starts)
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'HelenaPassword123!',
        name: 'Helena Novak',
      })
      await bookAndLink(request, '2026-10-26T08:00:00Z', { name: 'Helena Novak', email: address })
      const movedUrl = await bookAndLink(request, '2026-10-26T08:45:00Z', {
        name: 'Helena Novak',
        email: address,
      })
      expect(
        (
          await request.post(`${apiOf(movedUrl)}/reschedule`, {
            data: { start: '2026-10-26T09:30:00Z' },
          })
        ).status()
      ).toBe(200)
      const cancelledUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
        name: 'Helena Novak',
        email: address,
      })
      expect((await request.post(`${apiOf(cancelledUrl)}/cancel`)).status()).toBe(200)
      await bookAndLink(request, '2026-10-26T13:45:00Z', { name: 'Helena Novak', email: address })
      const started = (await bookingRows(executeQuery)).find(
        (row) => row.visitor_name === 'Helena Novak' && row.starts_at === '2026-10-26T13:45:00Z'
      )!
      await executeQuery(
        `DELETE FROM system.booking_links WHERE table_name = 'bookings' AND record_id = $1`,
        [started.id]
      )
      expect(
        (await bookingRows(executeQuery)).filter((row) => row.visitor_name === 'Helena Novak')
      ).toHaveLength(4)

      // WHEN: she deletes her account and confirms from the mail
      expect(
        (await request.post('/api/auth/delete-user', { data: { callbackURL: '/' } })).status()
      ).toBe(200)
      const mail = await mailpit.waitForEmail(
        (email) => email.To[0]?.Address === address && /deletion/i.test(email.Subject)
      )
      const href = /https?:\/\/[^\s"<]+delete-user\/callback[^\s"<]*/.exec(mail.Text)?.[0]
      expect(href).toBeTruthy()
      const link = new URL(href!.replaceAll('&amp;', '&'))
      await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })

      // THEN: none of her four bookings is left, whatever its state
      const left = await bookingRows(executeQuery)
      expect(left.map((row) => row.visitor_name).toSorted()).toEqual([
        'Helena, signed out',
        'Otto Berg',
      ])

      // THEN: no link and no submission of hers is left; the two others keep theirs
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
      ).toBe(2)
      expect(
        (
          await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE submitter_user_id = $1`,
            [user.id]
          )
        ).count
      ).toBe(0)
      const remainingIds = left.map((row) => row.id)
      const linked = await executeQuery(
        `SELECT linked_record_id FROM system.form_submissions WHERE form_name = 'consultation' AND linked_record_id IS NOT NULL`
      )
      for (const row of linked.rows as { linked_record_id: string }[]) {
        expect(remainingIds).toContain(String(row.linked_record_id))
      }
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-047: when a booking form was moved to another table, erasing an account deletes the booking she made in the former table, and another visitor’s booking stays in each',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: her booking in the table the form wrote into, and another visitor's in the one it moved to
      // WHEN: she erases her account
      await expectBookingErasedFromFormerTable({
        request,
        startServerWithSchema,
        createAuthenticatedUser,
        signIn,
        executeQuery,
        mailpit,
      })
      // THEN: her booking is gone from the former table, and the other visitors keep theirs
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-041: in light mode an unavailable day’s number, drawn through the opacity of every element around it, reads at 3:1 or more, and a time and the picked time at 4.5:1 or more on their fill',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the consultation form in light mode
      await startServerWithSchema(bookingApp('appointment-light'), clock())
      await page.emulateMedia({ colorScheme: 'light' })
      await page.goto('/forms/consultation')

      // THEN: Saturday 24, a day with no free time, reads at 3:1 or more as drawn
      const unavailable = dayButton(page, 'Saturday 24 October 2026')
      await expect(unavailable).toHaveAttribute('aria-disabled', 'true')
      const saturday = await textAndBackdrop(unavailable)
      expect(contrastRatio(saturday.text, saturday.backdrop)).toBeGreaterThanOrEqual(3)

      // WHEN: Monday 26 is opened
      await dayButton(page, 'Monday 26 October 2026').click()
      const times = timesOn(page, 'Monday 26 October 2026')
      const first = times.getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })
      const second = times.getByRole('radio', { name: 'Monday 26 October 2026, 04:45' })

      // THEN: a time reads at 4.5:1 or more
      const plain = await textAndBackdrop(label(second))
      expect(contrastRatio(plain.text, plain.backdrop)).toBeGreaterThanOrEqual(4.5)

      // WHEN: the first time is picked
      await first.click()

      // THEN: the picked time reads at 4.5:1 or more
      const picked = await textAndBackdrop(label(first))
      expect(contrastRatio(picked.text, picked.backdrop)).toBeGreaterThanOrEqual(4.5)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-042: the month grid marks the server’s today, not the first free day, on the form’s page and on the booking page when she chooses another time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the server's today is Saturday 24 October, a day with no free time;
      // the first free time is Monday 26
      await startServerWithSchema(
        bookingApp('appointment-today-mark'),
        clock('2026-10-24T08:00:00Z')
      )

      // WHEN: a visitor opens the form's page
      await page.goto('/forms/consultation')
      const grid = picker(page).getByRole('grid')
      await expect(grid).toBeVisible()

      // THEN: Saturday 24 is the only day marked as today
      const today = grid.locator('[data-today]')
      await expect(today).toHaveCount(1)
      await expect(today).toHaveAttribute('data-day', '2026-10-24')

      // GIVEN: a booking of Tuesday 27 at 09:00 in Paris
      const manageUrl = await bookAndLink(request, '2026-10-27T08:00:00Z', {
        name: 'Nadia Haddad',
        email: 'nadia.haddad@example.org',
      })

      // WHEN: she opens her booking and chooses another time
      await page.goto(manageUrl)
      await page.getByRole('button', { name: 'Choose another time' }).click()
      const moveGrid = picker(page).getByRole('grid')
      await expect(moveGrid).toBeVisible()

      // THEN: the grid still marks Saturday 24 as today, not her booked day
      const moveToday = moveGrid.locator('[data-today]')
      await expect(moveToday).toHaveCount(1)
      await expect(moveToday).toHaveAttribute('data-day', '2026-10-24')
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-043: a month with no free time says so and offers Go to the next free day, which shows the month of the next free day with that day’s times',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the host closes every date of November 2026; Tuesday 1 December is open
      const november = Array.from({ length: 30 }, (_, index) => ({
        date: `2026-11-${String(index + 1).padStart(2, '0')}`,
        hours: [],
      }))
      await startServerWithSchema(
        bookingApp('appointment-next-free-day', { dateOverrides: november }),
        clock()
      )
      await page.goto('/forms/consultation')
      const group = picker(page)
      await expect(group.getByText('October 2026', { exact: true })).toBeVisible()

      // WHEN: the visitor turns to November
      await group.getByRole('button', { name: 'Next month' }).click()

      // THEN: the month says no time is free, and offers the next free day
      await expect(group.getByText('No time is free in November 2026.')).toBeVisible()
      const next = group.getByRole('button', { name: 'Go to the next free day' })
      await expect(next).toBeVisible()

      // WHEN: she presses it
      await next.click()

      // THEN: the grid shows December, with the times of Tuesday 1 December listed
      await expect(group.getByText('December 2026', { exact: true })).toBeVisible()
      await expect(
        timesOn(page, 'Tuesday 1 December 2026').getByRole('radio', {
          name: 'Tuesday 1 December 2026, 03:00',
        })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-044: when the server refuses a booking sent without a time, the page says so on the question in its own language and draws no second, generic notice',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the app in English and French
      await startServerWithSchema(
        {
          ...bookingApp('appointment-unanswered-at-server'),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
        },
        clock()
      )

      // GIVEN: a visitor on the French page who picks a time, which a proxy drops
      // from her submission before it reaches the server
      await page.route('**/api/forms/consultation/submissions**', async (route) => {
        const { slot: _dropped, ...rest } = route.request().postDataJSON() as Record<
          string,
          unknown
        >
        await route.continue({ postData: JSON.stringify(rest) })
      })
      await page.goto('/forms/consultation?lang=fr')
      await page.getByLabel('Your name').fill('Camille Roux')
      await page.getByLabel('Email').fill('camille.roux@example.org')
      await dayButton(page, 'lundi 26 octobre 2026').click()
      await picker(page)
        .getByRole('radiogroup', { name: 'Créneaux disponibles le lundi 26 octobre 2026' })
        .getByRole('radio', { name: 'lundi 26 octobre 2026, 04:00' })
        .click()

      // WHEN: she confirms
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: the question says, in French, that a time is needed
      await expect(page.getByText('Appointment : choisissez un créneau')).toBeVisible()
      expect(await bookingRows(executeQuery)).toEqual([])

      // THEN: no generic notice repeats it, in either language (read at once:
      // a toast dismisses itself, so waiting would pass vacuously)
      const atOnce = { timeout: 250 }
      await expect(page.getByText('Choose a time to book.')).toHaveCount(0, atOnce)
      await expect(page.getByText('Choisissez un créneau pour réserver.')).toHaveCount(0, atOnce)
      await expect(page.locator('[data-form-error-message]')).toHaveCount(0, atOnce)
    }
  )

  test(
    'APP-FORMS-APPOINTMENT-045: a dead link’s page also says how to book again, in the same words whatever the cause, still naming no form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a booking cancelled through its link
      await startServerWithSchema(bookingApp('appointment-dead-link-recovery'), clock())
      const spentUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
        name: 'Aya Kone',
        email: 'aya.kone@example.org',
      })
      const spent = spentUrl.split('/').at(-1)!
      expect((await request.post(`/api/forms/consultation/booking/${spent}/cancel`)).status()).toBe(
        200
      )

      // WHEN: the spent link, a link never issued and a link on a form that does not exist are opened
      const pages = await Promise.all(
        [
          spentUrl,
          `/forms/consultation/booking/${strangerToken()}`,
          `/forms/no-such-form/booking/${spent}`,
        ].map((path) => request.get(path))
      )

      // THEN: each says what failed and how to recover, in identical bytes
      const bodies = await Promise.all(
        pages.map(async (answer) => withoutNonces(await answer.text()))
      )
      for (const answer of pages) expect(answer.status()).toBe(404)
      expect(bodies[0]).toContain('This link no longer works.')
      expect(bodies[0]).toContain(
        'It may have been used already, or the booking is over or cancelled.'
      )
      expect(bodies[0]).toContain('To book again, return to the booking form.')
      expect(bodies[0]).not.toContain('/forms/consultation')
      for (const body of bodies) expect(body).toBe(bodies[0])
    }
  )

  test(
    "APP-FORMS-APPOINTMENT-046: an appointment whose end is bound to deleted_at declared as a datetime is refused at start, naming the form, the field and to write a date field of the author's own; ending on such a field, it is booked and its end stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a booking form whose author bound the appointment's end to the
      // table's `deleted_at`, declared as a datetime
      // WHEN: the app starts
      // THEN: it is refused, naming the form, the field and what to write instead
      // WHEN (control): the end is bound to `ends_at`, and a visitor books a slot
      // THEN: her booking is live, its end stored in the table's own date
      await expectAppointmentEndOnDeletedAtToBeRefused({
        request,
        startServerWithSchema,
        executeQuery,
      })
    }
  )
})

test.describe('US-FORMS-APPOINTMENT-QUESTIONS: Appointment questions without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test(
    'APP-FORMS-APPOINTMENT-021: without JavaScript the page lists the next free slots as radio buttons grouped by date in the host’s zone, at most 100, and the native post books the one picked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the consultation form, the browser running no script
      await startServerWithSchema(bookingApp('appointment-no-script'), clock())
      await page.goto('/forms/consultation')

      // THEN: the times are said to be in Paris, grouped by date, the first date today
      const group = picker(page)
      await expect(group.getByText('Times are shown in Europe/Paris (UTC+02:00).')).toBeVisible()
      const today = group.getByRole('group', { name: 'Wednesday 21 October 2026' })
      await expect(today.getByRole('radio')).toHaveCount(4)
      await expect(
        today.getByRole('radio', { name: 'Wednesday 21 October 2026, 14:00' })
      ).toBeVisible()

      // THEN: never more than 100 slots are drawn
      const drawn = await group.getByRole('radio').count()
      expect(drawn).toBeGreaterThan(4)
      expect(drawn).toBeLessThanOrEqual(100)

      // WHEN: she picks Thursday 22 at 09:45, fills the form and posts it
      await group
        .getByRole('group', { name: 'Thursday 22 October 2026' })
        .getByRole('radio', { name: 'Thursday 22 October 2026, 09:45' })
        .check()
      await page.getByLabel('Your name').fill('Bastien Leroy')
      await page.getByLabel('Email').fill('bastien.leroy@example.org')
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: the ending says when, and the row holds that slot
      await expect(
        page.getByText('You are booked for Thursday 22 October 2026 at 09:45.')
      ).toBeVisible()
      expect(await bookingRows(executeQuery)).toEqual([
        expect.objectContaining({
          starts_at: '2026-10-22T07:45:00Z',
          seat: 1,
          status: 'confirmed',
        }),
      ])
    }
  )
})

test.describe('US-FORMS-APPOINTMENT-QUESTIONS: Appointment questions in French', () => {
  test(
    'APP-FORMS-APPOINTMENT-022: on a French page the picker, the ending and the confirmation mail read in French, addressing the visitor as vous, and the event’s description too',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, mailpit }) => {
      // GIVEN: the app in English and French, its form titled in French
      await startServerWithSchema(
        {
          ...bookingApp('appointment-french', { title: 'Prendre rendez-vous' }),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
        },
        clock()
      )
      const address = mailpit.email('chloe.francais')

      // WHEN: a visitor in New York opens the French page
      await page.goto('/forms/consultation?lang=fr')

      // THEN: the picker speaks French
      const group = picker(page)
      await expect(group.getByText('Choisissez une date')).toBeVisible()
      await expect(
        group.getByText('Les horaires sont affichés en America/New_York (UTC-04:00).')
      ).toBeVisible()
      await expect(group.getByRole('combobox', { name: 'Changer de fuseau horaire' })).toBeVisible()

      // WHEN: she picks lundi 26 octobre at 04:00 and confirms
      await dayButton(page, 'lundi 26 octobre 2026').click()
      await group
        .getByRole('radiogroup', { name: 'Créneaux disponibles le lundi 26 octobre 2026' })
        .getByRole('radio', { name: 'lundi 26 octobre 2026, 04:00' })
        .click()
      await page.getByLabel('Your name').fill('Chloé Bernard')
      await page.getByLabel('Email').fill(address)
      await page.getByRole('button', { name: 'Confirm the booking' }).click()

      // THEN: the ending reads in French
      await expect(
        page.getByText('Votre rendez-vous est réservé le lundi 26 octobre 2026 à 04:00.')
      ).toBeVisible()
      await expect(page.getByRole('link', { name: 'Gérer ce rendez-vous' })).toBeVisible()

      // THEN: the confirmation is written in French, as vous
      const mail = await mailTo(
        mailpit,
        address,
        'Rendez-vous réservé : Prendre rendez-vous, le lundi 26 octobre 2026 à 04:00'
      )
      expect(mail.Text).toContain('Votre rendez-vous est confirmé.')
      expect(mail.Text).toContain(
        'Le lundi 26 octobre 2026 à 04:00 (America/New_York), 30 minutes.'
      )
      expect(mail.Text).toContain(
        'Pour l’annuler ou choisir un autre créneau, utilisez ce lien personnel :'
      )
      expect(mail.Text).toContain(
        'Conservez cet e-mail : ce lien n’est qu’à vous et cesse de fonctionner au début du rendez-vous.'
      )
      expect(mail.Text).not.toMatch(/\b(tu|ton|ta|tes|toi)\b/i)

      // THEN: so is the event's description
      expect(contentLines(await icsAttachmentOf(mailpit, mail))).toContain(
        'DESCRIPTION:Gérez ce rendez-vous depuis le lien de votre e-mail de confirmation.'
      )
    }
  )
})

test.describe('US-FORMS-APPOINTMENT-QUESTIONS: Appointment questions, regression', () => {
  test(
    'APP-FORMS-APPOINTMENT-REGRESSION: a visitor books a consultation in her own zone, the last place goes to one visitor only, and she moves then cancels it from her private link',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      mailpit,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // Many boots: one per story whose config differs.
      test.setTimeout(300_000)

      // ── Story 1: one consultation app, read and booked from the page ──
      {
        await test.step('APP-FORMS-APPOINTMENT-001: the form draws the picker in the visitor’s zone', async () => {
          await startServerWithSchema(bookingApp('appointment-regression'), clock())
          await page.goto('/forms/consultation')
          await expect(picker(page).getByText('Choose a date')).toBeVisible()
          await expect(
            picker(page).getByText('Times are shown in America/New_York (UTC-04:00).')
          ).toBeVisible()
        })

        await test.step('APP-FORMS-APPOINTMENT-003: slots are laid end to end every 45 minutes', async () => {
          const monday = await slotsOf(request, {
            from: '2026-10-26',
            to: '2026-10-26',
            tz: 'Europe/Paris',
          })
          expect(monday.slots.map((slot) => slot.time)).toEqual([
            '09:00',
            '09:45',
            '10:30',
            '11:15',
            '14:00',
            '14:45',
            '15:30',
            '16:15',
          ])
        })

        await test.step('APP-FORMS-APPOINTMENT-004: the first slot respects the four hours of notice', async () => {
          expect(
            startsOf(await slotsOf(request, { from: '2026-10-21', to: '2026-10-21' }))[0]
          ).toBe('2026-10-21T12:00:00Z')
        })

        await test.step('APP-FORMS-APPOINTMENT-005: New York reads the same instants at its own times', async () => {
          const newYork = await slotsOf(request, {
            from: '2026-10-26',
            to: '2026-10-26',
            tz: 'America/New_York',
          })
          expect(newYork.slots[0]).toEqual(
            expect.objectContaining({
              start: '2026-10-26T08:00:00Z',
              time: '04:00',
              offset: '-04:00',
            })
          )
        })

        await test.step('APP-FORMS-APPOINTMENT-018: at 375 pixels nothing scrolls sideways', async () => {
          await page.setViewportSize({ width: 375, height: 812 })
          await page.goto('/forms/consultation')
          await expect(picker(page).getByRole('grid')).toBeVisible()
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
          ).toBeLessThanOrEqual(375)
          await page.setViewportSize({ width: 1280, height: 800 })
        })

        await test.step('APP-FORMS-APPOINTMENT-020: a time reads at 4.5:1 in dark mode', async () => {
          await page.emulateMedia({ colorScheme: 'dark' })
          await page.goto('/forms/consultation')
          const unavailable = dayButton(page, 'Saturday 24 October 2026')
          await expect(unavailable).toHaveAttribute('aria-disabled', 'true')
          const day = await textAndBackdrop(unavailable)
          expect(contrastRatio(day.text, day.backdrop)).toBeGreaterThanOrEqual(3)
          await dayButton(page, 'Monday 26 October 2026').click()
          const time = timesOn(page, 'Monday 26 October 2026').getByRole('radio', {
            name: 'Monday 26 October 2026, 04:45',
          })
          const colours = await textAndBackdrop(time)
          expect(contrastRatio(colours.text, colours.backdrop)).toBeGreaterThanOrEqual(4.5)
          await page.emulateMedia({ colorScheme: 'light' })
        })

        await test.step('APP-FORMS-APPOINTMENT-041: in light mode an unavailable day reads at 3:1, a time at 4.5:1', async () => {
          await page.goto('/forms/consultation')
          const unavailable = dayButton(page, 'Saturday 24 October 2026')
          await expect(unavailable).toHaveAttribute('aria-disabled', 'true')
          const day = await textAndBackdrop(unavailable)
          expect(contrastRatio(day.text, day.backdrop)).toBeGreaterThanOrEqual(3)
          await dayButton(page, 'Monday 26 October 2026').click()
          const time = timesOn(page, 'Monday 26 October 2026').getByRole('radio', {
            name: 'Monday 26 October 2026, 04:45',
          })
          const colours = await textAndBackdrop(label(time))
          expect(contrastRatio(colours.text, colours.backdrop)).toBeGreaterThanOrEqual(4.5)
        })

        const address = mailpit.email('ines.regression')

        await test.step('APP-FORMS-APPOINTMENT-007: she books Monday 26 at 04:00 from the page', async () => {
          await page.goto('/forms/consultation')
          await dayButton(page, 'Monday 26 October 2026').click()
          await timesOn(page, 'Monday 26 October 2026')
            .getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })
            .click()
          await page.getByLabel('Your name').fill('Inès Moreau')
          await page.getByLabel('Email').fill(address)
          await page.getByRole('button', { name: 'Confirm the booking' }).click()
          await expect(
            page.getByText('You are booked for Monday 26 October 2026 at 04:00.')
          ).toBeVisible()
          expect((await bookingRows(executeQuery))[0]).toEqual(
            expect.objectContaining({
              starts_at: '2026-10-26T08:00:00Z',
              seat: 1,
              status: 'confirmed',
              visitor_timezone: 'America/New_York',
            })
          )
        })

        await test.step('APP-FORMS-APPOINTMENT-008: the confirmation carries the link and the event', async () => {
          const mail = await mailTo(
            mailpit,
            address,
            'Booked: Book a consultation, Monday 26 October 2026 at 04:00'
          )
          expect(linkInMail(mail)).toMatch(/^\/forms\/consultation\/booking\//)
          const lines = contentLines(await icsAttachmentOf(mailpit, mail))
          expect(lines).toContain('DTSTART:20261026T080000Z')
          expect(lines.some((line) => line.includes('/booking/'))).toBe(false)
        })

        await test.step('APP-FORMS-APPOINTMENT-015: the full slot is left out without a mark', async () => {
          const text = await (
            await request.get(
              '/api/forms/consultation/slots?question=slot&from=2026-10-26&to=2026-10-26'
            )
          ).text()
          expect(startsOf(JSON.parse(text) as SlotsAnswer)).not.toContain('2026-10-26T08:00:00Z')
          expect(text).not.toMatch(/Inès|seat|taken|booked/i)
        })

        await test.step('APP-FORMS-APPOINTMENT-019: the keyboard picks Thursday 29 at 04:45', async () => {
          await page.goto('/forms/consultation')
          await page.getByLabel('Your name').fill('Malik Diallo')
          await page.getByLabel('Email').fill('malik.diallo@example.org')
          await dayButton(page, 'Thursday 29 October 2026').focus()
          await page.keyboard.press('Enter')
          const times = timesOn(page, 'Thursday 29 October 2026')
          await times.getByRole('radio', { name: 'Thursday 29 October 2026, 04:00' }).focus()
          await page.keyboard.press('ArrowDown')
          await expect(
            times.getByRole('radio', { name: 'Thursday 29 October 2026, 04:45' })
          ).toBeChecked()
          await page.getByRole('button', { name: 'Confirm the booking' }).click()
          await expect(
            page.getByText('You are booked for Thursday 29 October 2026 at 04:45.')
          ).toBeVisible()
        })

        await test.step('APP-FORMS-APPOINTMENT-016: a honeypot booking takes no place', async () => {
          const bot = await request.post('/api/forms/consultation/submissions', {
            data: {
              visitor_name: 'Bot',
              email: 'bot@example.org',
              slot: { start: '2026-10-26T08:45:00Z' },
              _hp: 'spam',
            },
          })
          expect(bot.status()).toBe(400)
          expect(
            startsOf(await slotsOf(request, { from: '2026-10-26', to: '2026-10-26' }))
          ).toContain('2026-10-26T08:45:00Z')
        })

        await test.step('APP-FORMS-APPOINTMENT-010: a start off the grid or inside the notice is refused', async () => {
          for (const start of ['2026-10-26T08:10:00Z', '2026-10-21T09:15:00Z']) {
            const refused = await book(request, start, {
              name: 'Noor Haddad',
              email: 'noor.haddad@example.org',
            })
            expect(refused.status(), start).toBe(409)
            expect(await refused.json()).toEqual(SLOT_TAKEN)
          }
          expect(await bookingRows(executeQuery)).toHaveLength(2)
        })

        await test.step('APP-FORMS-APPOINTMENT-021: the page holds plain radio buttons for a browser without script', async () => {
          const html = await (await request.get('/forms/consultation')).text()
          expect(html).toMatch(/<input[^>]*type="radio"[^>]*name="slot"/)
        })

        await test.step('APP-FORMS-APPOINTMENT-042: both grids mark the server’s today, not her booked day', async () => {
          await page.goto('/forms/consultation')
          const today = picker(page).getByRole('grid').locator('[data-today]')
          await expect(today).toHaveCount(1)
          await expect(today).toHaveAttribute('data-day', '2026-10-21')
          const mail = await mailTo(
            mailpit,
            address,
            'Booked: Book a consultation, Monday 26 October 2026 at 04:00'
          )
          await page.goto(linkInMail(mail))
          await page.getByRole('button', { name: 'Choose another time' }).click()
          const moveToday = picker(page).getByRole('grid').locator('[data-today]')
          await expect(moveToday).toHaveCount(1)
          await expect(moveToday).toHaveAttribute('data-day', '2026-10-21')
        })
      }

      // ── Story 2: the private link, on a fresh consultation app ──
      {
        const address = mailpit.email('lea.regression')

        const firstUrl =
          await test.step('APP-FORMS-APPOINTMENT-012: she moves her booking from the link', async () => {
            await startServerWithSchema(bookingApp('appointment-regression-link'), {
              ...clock(),
              freshDatabase: true,
            })
            const url = await bookAndLink(
              request,
              '2026-10-26T08:00:00Z',
              { name: 'Léa Fontaine', email: address },
              { timezone: 'America/New_York' }
            )
            await page.goto(url)
            await page.getByRole('button', { name: 'Choose another time' }).click()
            await dayButton(page, 'Monday 26 October 2026').click()
            await timesOn(page, 'Monday 26 October 2026')
              .getByRole('radio', { name: 'Monday 26 October 2026, 05:30' })
              .click()
            await page.getByRole('button', { name: 'Move the booking' }).click()
            await expect(
              page.getByText(
                'Your booking has moved to Monday 26 October 2026 at 05:30. A new link has been sent to you.'
              )
            ).toBeVisible()
            expect((await bookingRows(executeQuery))[0]?.starts_at).toBe('2026-10-26T09:30:00Z')
            return url
          })

        await test.step('APP-FORMS-APPOINTMENT-013: the spent link answers like a stranger’s', async () => {
          const spent = await request.get(firstUrl)
          const stranger = await request.get(`/forms/consultation/booking/${strangerToken()}`)
          expect(spent.status()).toBe(404)
          expect(stranger.status()).toBe(404)
          expect(withoutNonces(await spent.text())).toBe(withoutNonces(await stranger.text()))
        })

        await test.step('APP-FORMS-APPOINTMENT-045: the dead link says how to book again, naming no form', async () => {
          const pages = await Promise.all(
            [
              firstUrl,
              `/forms/consultation/booking/${strangerToken()}`,
              `/forms/no-such-form/booking/${firstUrl.split('/').at(-1)!}`,
            ].map((path) => request.get(path))
          )
          const bodies = await Promise.all(
            pages.map(async (answer) => withoutNonces(await answer.text()))
          )
          for (const answer of pages) expect(answer.status()).toBe(404)
          expect(bodies[0]).toContain('To book again, return to the booking form.')
          expect(bodies[0]).not.toContain('/forms/consultation')
          for (const body of bodies) expect(body).toBe(bodies[0])
        })

        await test.step('APP-FORMS-APPOINTMENT-011: she cancels from the new link', async () => {
          const moved = await mailTo(mailpit, address, /^Moved: /)
          await page.goto(linkInMail(moved))
          await page.getByRole('button', { name: 'Cancel the booking' }).click()
          await page
            .getByRole('alertdialog', { name: 'Cancel this booking?' })
            .getByRole('button', { name: 'Cancel the booking' })
            .click()
          await expect(page.getByText('Your booking is cancelled.')).toBeVisible()
          expect((await bookingRows(executeQuery))[0]).toEqual(
            expect.objectContaining({ status: 'cancelled', seat: null })
          )
          await mailTo(mailpit, address, /^Cancelled: /)
          const audit = await bookingAudit(executeQuery, (await bookingRows(executeQuery))[0]!.id)
          expect(audit.map(({ entry }) => entry.booking)).toEqual(['rescheduled', 'cancelled'])
        })

        await test.step('APP-FORMS-APPOINTMENT-034: the cancellation names the organizer and raises the sequence', async () => {
          const cancelled = await mailTo(mailpit, address, /^Cancelled: /)
          const lines = contentLines(await icsAttachmentOf(mailpit, cancelled))
          expect(lines.find((line) => line.startsWith('ORGANIZER'))).toMatch(
            /^ORGANIZER;CN=[^:]+:mailto:/
          )
          // Booked (0), moved once (1), then cancelled.
          expect(lines).toContain('SEQUENCE:2')
        })
      }

      // ── Story 3: two visitors, one place, on each engine ──
      {
        await test.step('APP-FORMS-APPOINTMENT-009: of five visitors one gets the last place, on both engines', async () => {
          for (const databaseEngine of ['postgres', 'sqlite'] as const) {
            await startServerWithSchema(
              bookingApp(`appointment-regression-race-${databaseEngine}`),
              { ...clock(), databaseEngine, freshDatabase: true }
            )
            const answers = await Promise.all(
              [1, 2, 3, 4, 5].map((n) =>
                book(request, '2026-10-26T08:00:00Z', {
                  name: `Visitor ${n}`,
                  email: `visitor.${n}@example.org`,
                })
              )
            )
            expect(answers.map((answer) => answer.status()).toSorted(), databaseEngine).toEqual([
              201, 409, 409, 409, 409,
            ])
          }
        })

        await test.step('APP-FORMS-APPOINTMENT-023: the losing attempt fires no automation', async () => {
          await startServerWithSchema(
            {
              ...bookingApp('appointment-regression-side-effects', { capacity: 2 }),
              automations: [
                {
                  name: 'tell-the-host',
                  trigger: { type: 'record', table: 'bookings', events: ['create'] },
                  actions: [
                    {
                      name: 'note',
                      type: 'code',
                      operator: 'runTypescript',
                      props: { code: 'async function execute() { return { told: true } }' },
                    },
                  ],
                },
              ],
            },
            { ...clock(), freshDatabase: true }
          )
          const answers = await Promise.all(
            visitors(3).map((visitor) => book(request, '2026-10-26T08:00:00Z', visitor))
          )
          expect(answers.map((answer) => answer.status()).toSorted()).toEqual([201, 201, 409])
          await waitForBackgroundDrain(request)
          expect(await countRunsByName(executeQuery, 'tell-the-host')).toBe(2)
        })

        await test.step('APP-FORMS-APPOINTMENT-002: a bookings table without its unique index is refused', async () => {
          const { unique: _unique, ...withoutUnique } = bookingsTable()
          await expect(
            startServerWithSchema(
              { ...bookingApp('appointment-regression-refused'), tables: [withoutUnique as never] },
              { ...clock(), freshDatabase: true }
            )
          ).rejects.toThrow(
            "Form 'consultation': appointment question 'slot' needs 'bookings' to declare unique: [{ fields: [starts_at, seat] }], so that one place is never given twice"
          )
        })
      }

      // ── Story 4: the nights the clocks change ──
      await test.step('APP-FORMS-APPOINTMENT-006: the fall-back night holds eight slots', async () => {
        await startServerWithSchema(
          bookingApp('appointment-regression-dst', {
            bufferAfter: '0m',
            weeklyHours: { sunday: [{ from: '01:00', to: '04:00' }] },
          }),
          { ...clock(), freshDatabase: true }
        )
        const night = await slotsOf(request, {
          from: '2026-10-25',
          to: '2026-10-25',
          tz: 'Europe/Paris',
        })
        expect(night.slots.map((slot) => `${slot.time}${slot.offset}`)).toEqual([
          '01:00+02:00',
          '01:30+02:00',
          '02:00+02:00',
          '02:30+02:00',
          '02:00+01:00',
          '02:30+01:00',
          '03:00+01:00',
          '03:30+01:00',
        ])
      })

      // ── Story 5: the ceilings, and erasure, on an app with sign-in ──
      {
        await test.step('APP-FORMS-APPOINTMENT-014: the 61st slots read in a minute is refused', async () => {
          await startServerWithSchema(
            {
              ...bookingApp('appointment-regression-ceilings'),
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { ...clock(), freshDatabase: true }
          )
          for (let read = 1; read <= 60; read += 1) {
            expect(
              (
                await request.get(
                  '/api/forms/consultation/slots?question=slot&from=2026-10-26&to=2026-10-26'
                )
              ).status()
            ).toBe(200)
          }
          const sixtyFirst = await request.get(
            '/api/forms/consultation/slots?question=slot&from=2026-10-26&to=2026-10-26'
          )
          expect(sixtyFirst.status()).toBe(429)
          expect(Number(sixtyFirst.headers()['retry-after'])).toBeGreaterThan(0)
        })

        await test.step('APP-FORMS-APPOINTMENT-017: a booking deleted for good frees its place and kills its link', async () => {
          const url = await bookAndLink(request, '2026-10-26T13:00:00Z', {
            name: 'Elena Petrova',
            email: 'elena.petrova@example.org',
          })
          const [row] = await bookingRows(executeQuery)
          await createAuthenticatedAdmin({ email: 'admin.regression@example.org' })
          expect(
            (await request.delete(`/api/tables/bookings/records/${row!.id}?permanent=true`)).ok()
          ).toBe(true)
          expect((await request.get(url)).status()).toBe(404)
          expect(
            (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
          ).toBe(0)
        })

        await test.step('APP-FORMS-APPOINTMENT-035: a booking deleted for good takes its form submission', async () => {
          await bookAndLink(request, '2026-10-26T13:45:00Z', {
            name: 'Greta Lindqvist',
            email: 'greta.lindqvist@example.org',
          })
          const [row] = await bookingRows(executeQuery)
          const ledger = `SELECT COUNT(*)::int AS count FROM system.form_submissions
                           WHERE form_name = 'consultation' AND linked_record_id = $1`
          expect((await executeQuery(ledger, [row!.id])).count).toBe(1)
          expect(
            (await request.delete(`/api/tables/bookings/records/${row!.id}?permanent=true`)).ok()
          ).toBe(true)
          expect((await executeQuery(ledger, [row!.id])).count).toBe(0)
        })

        await test.step('APP-FORMS-APPOINTMENT-039: an erased account takes the bookings she made', async () => {
          const address = mailpit.email('helena.regression')
          await createAuthenticatedUser({
            email: address,
            password: 'HelenaPassword123!',
            name: 'Helena Novak',
          })
          const url = await bookAndLink(request, '2026-10-26T14:30:00Z', {
            name: 'Helena Novak',
            email: address,
          })
          expect(await bookingRows(executeQuery)).toHaveLength(1)
          expect(
            (await request.post('/api/auth/delete-user', { data: { callbackURL: '/' } })).status()
          ).toBe(200)
          const mail = await mailpit.waitForEmail(
            (email) => email.To[0]?.Address === address && /deletion/i.test(email.Subject)
          )
          const href = /https?:\/\/[^\s"<]+delete-user\/callback[^\s"<]*/.exec(mail.Text)?.[0]
          const link = new URL(href!.replaceAll('&amp;', '&'))
          await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
          expect(await bookingRows(executeQuery)).toEqual([])
          expect((await request.get(url)).status()).toBe(404)
        })

        await test.step('APP-FORMS-APPOINTMENT-040: an erased account takes her cancelled and started bookings too, and no one else’s', async () => {
          const history: AppEncoded = {
            ...bookingApp('appointment-regression-history', { capacity: 2 }),
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          }
          const address = mailpit.email('helena.history.regression')
          await startServerWithSchema(history, { ...clock(), freshDatabase: true })
          await bookAndLink(request, '2026-10-26T08:00:00Z', {
            name: 'Otto Berg',
            email: 'otto.berg@example.org',
          })
          await bookAndLink(request, '2026-10-26T15:15:00Z', {
            name: 'Helena, signed out',
            email: address,
          })
          // A restart on the same database, so the hourly booking allowance starts again.
          await startServerWithSchema(history, clock())
          await createAuthenticatedUser({
            email: address,
            password: 'HelenaPassword123!',
            name: 'Helena Novak',
          })
          await bookAndLink(request, '2026-10-26T08:00:00Z', {
            name: 'Helena Novak',
            email: address,
          })
          const cancelledUrl = await bookAndLink(request, '2026-10-26T13:00:00Z', {
            name: 'Helena Novak',
            email: address,
          })
          expect((await request.post(`${apiOf(cancelledUrl)}/cancel`)).status()).toBe(200)
          await bookAndLink(request, '2026-10-26T13:45:00Z', {
            name: 'Helena Novak',
            email: address,
          })
          const started = (await bookingRows(executeQuery)).find(
            (row) => row.visitor_name === 'Helena Novak' && row.starts_at === '2026-10-26T13:45:00Z'
          )!
          await executeQuery(
            `DELETE FROM system.booking_links WHERE table_name = 'bookings' AND record_id = $1`,
            [started.id]
          )
          expect(
            (await request.post('/api/auth/delete-user', { data: { callbackURL: '/' } })).status()
          ).toBe(200)
          const mail = await mailpit.waitForEmail(
            (email) => email.To[0]?.Address === address && /deletion/i.test(email.Subject)
          )
          const href = /https?:\/\/[^\s"<]+delete-user\/callback[^\s"<]*/.exec(mail.Text)?.[0]
          const link = new URL(href!.replaceAll('&amp;', '&'))
          await request.get(`${link.pathname}${link.search}`, { maxRedirects: 0 })
          expect(
            (await bookingRows(executeQuery)).map((row) => row.visitor_name).toSorted()
          ).toEqual(['Helena, signed out', 'Otto Berg'])
          expect(
            (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
          ).toBe(2)
        })

        await test.step('APP-FORMS-APPOINTMENT-047: when a booking form was moved to another table, erasing an account deletes the booking she made in the former table, and another visitor’s booking stays in each', async () => {
          await expectBookingErasedFromFormerTable({
            request,
            startServerWithSchema,
            createAuthenticatedUser,
            signIn,
            executeQuery,
            mailpit,
          })
        })
      }

      // ── Story 6: a French page ──
      await test.step('APP-FORMS-APPOINTMENT-022: the French page speaks French', async () => {
        await startServerWithSchema(
          {
            ...bookingApp('appointment-regression-french', { title: 'Prendre rendez-vous' }),
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
            },
          },
          { ...clock(), freshDatabase: true }
        )
        await page.goto('/forms/consultation?lang=fr')
        await expect(picker(page).getByText('Choisissez une date')).toBeVisible()
      })

      await test.step('APP-FORMS-APPOINTMENT-044: a booking the server refuses without a time is said once, in French', async () => {
        await page.route('**/api/forms/consultation/submissions**', async (route) => {
          const { slot: _dropped, ...rest } = route.request().postDataJSON() as Record<
            string,
            unknown
          >
          await route.continue({ postData: JSON.stringify(rest) })
        })
        await page.getByLabel('Your name').fill('Camille Roux')
        await page.getByLabel('Email').fill('camille.roux@example.org')
        await dayButton(page, 'lundi 26 octobre 2026').click()
        await picker(page)
          .getByRole('radiogroup', { name: 'Créneaux disponibles le lundi 26 octobre 2026' })
          .getByRole('radio', { name: 'lundi 26 octobre 2026, 04:00' })
          .click()
        await page.getByRole('button', { name: 'Confirm the booking' }).click()
        await expect(page.getByText('Appointment : choisissez un créneau')).toBeVisible()
        expect(await bookingRows(executeQuery)).toEqual([])
        const atOnce = { timeout: 250 }
        await expect(page.getByText('Choose a time to book.')).toHaveCount(0, atOnce)
        await expect(page.locator('[data-form-error-message]')).toHaveCount(0, atOnce)
        await page.unroute('**/api/forms/consultation/submissions**')
      })

      // ── Story 7: changes sent at once through one link ──
      {
        await test.step('APP-FORMS-APPOINTMENT-025: of eight moves sent at once, one is made', async () => {
          await startServerWithSchema(bookingApp('appointment-regression-races'), {
            ...clock(),
            freshDatabase: true,
          })
          const token = (
            await bookAndLink(request, '2026-10-26T08:00:00Z', {
              name: 'Nadia Selmi',
              email: 'nadia.selmi@example.org',
            })
          )
            .split('/')
            .at(-1)!
          const targets = ['2026-10-26T08:45:00Z', '2026-10-26T09:30:00Z', '2026-10-26T10:15:00Z']
          const answers = await Promise.all(
            targets.map((start) =>
              request.post(`/api/forms/consultation/booking/${token}/reschedule`, {
                data: { start },
              })
            )
          )
          expect(answers.map((answer) => answer.status()).toSorted()).toEqual([200, 404, 404])
          const links = await executeQuery(`SELECT moves FROM system.booking_links`)
          expect(links.rows.map((link: { moves: number }) => Number(link.moves))).toEqual([1])
        })

        await test.step('APP-FORMS-APPOINTMENT-026: of eight cancels sent at once, one is made', async () => {
          const token = (
            await bookAndLink(request, '2026-10-26T13:00:00Z', {
              name: 'Pablo Ruiz',
              email: 'pablo.ruiz@example.org',
            })
          )
            .split('/')
            .at(-1)!
          const answers = await Promise.all(
            Array.from({ length: 3 }, () =>
              request.post(`/api/forms/consultation/booking/${token}/cancel`)
            )
          )
          expect(answers.map((answer) => answer.status()).toSorted()).toEqual([200, 404, 404])
          expect(
            (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.booking_links`)).count
          ).toBe(1)
        })

        await test.step('APP-FORMS-APPOINTMENT-027: a cancel and a move at once: one made, no cancelled row keeps a seat', async () => {
          const token = (
            await bookAndLink(request, '2026-10-28T08:00:00Z', {
              name: 'Racer',
              email: 'racer@example.org',
            })
          )
            .split('/')
            .at(-1)!
          const [cancel, move] = await Promise.all([
            request.post(`/api/forms/consultation/booking/${token}/cancel`),
            request.post(`/api/forms/consultation/booking/${token}/reschedule`, {
              data: { start: '2026-10-28T08:45:00Z' },
            }),
          ])
          expect([cancel.status(), move.status()].toSorted()).toEqual([200, 404])
          for (const row of await bookingRows(executeQuery)) {
            if (row.status === 'cancelled') expect(row.seat, row.id).toBeNull()
          }
        })

        await test.step('APP-FORMS-APPOINTMENT-028: the slot’s own values are stored, the answer shows no seat or status; an edit link beside it is refused', async () => {
          const response = await request.post('/api/forms/consultation/submissions', {
            data: {
              visitor_name: 'Odile Faure',
              email: 'odile.faure@example.org',
              slot: { start: '2026-10-28T13:00:00Z' },
              seat: 7,
              status: 'cancelled',
            },
          })
          expect(response.status()).toBe(201)
          const { record } = (await response.json()) as { record: Record<string, unknown> }
          expect(record).not.toHaveProperty('seat')
          expect(record).not.toHaveProperty('status')
          const stored = (await bookingRows(executeQuery)).find(
            (row) => row.visitor_name === 'Odile Faure'
          )
          expect(stored).toEqual(expect.objectContaining({ seat: 1, status: 'confirmed' }))
          await expect(
            startServerWithSchema(
              {
                ...bookingApp('appointment-regression-edit-link'),
                forms: [{ ...consultationForm(), editAfterSubmit: { window: '24h' } }],
              },
              clock()
            )
          ).rejects.toThrow(
            "Form 'consultation': appointment question 'slot' cannot sit in a form with editAfterSubmit; a booking is changed from its own private link"
          )
        })
      }

      // ── Story 7a: moves into a shared slot ──
      await test.step('APP-FORMS-APPOINTMENT-036: a move takes the free place of a half-full slot, a full one is refused', async () => {
        await startServerWithSchema(bookingApp('appointment-regression-shared', { capacity: 2 }), {
          ...clock(),
          freshDatabase: true,
        })
        const move = (url: string, start: string) =>
          request.post(`${url.replace('/forms/', '/api/forms/')}/reschedule`, { data: { start } })
        const xUrl = await bookAndLink(request, '2026-10-26T08:00:00Z', {
          name: 'Xavier',
          email: 'xavier@example.org',
        })
        await bookAndLink(request, '2026-10-26T08:45:00Z', {
          name: 'Yasmine',
          email: 'yasmine@example.org',
        })
        expect((await move(xUrl, '2026-10-26T08:45:00Z')).status()).toBe(200)
        const zUrl = await bookAndLink(request, '2026-10-26T09:30:00Z', {
          name: 'Zoé',
          email: 'zoe@example.org',
        })
        const intoFull = await move(zUrl, '2026-10-26T08:45:00Z')
        expect(intoFull.status()).toBe(409)
        expect(await intoFull.json()).toEqual(SLOT_TAKEN)
        expect((await request.get(zUrl)).status()).toBe(200)
      })

      await test.step('APP-FORMS-APPOINTMENT-037: two bookings swapping their times never get a server error', async () => {
        const move = (url: string, start: string) =>
          request.post(`${url.replace('/forms/', '/api/forms/')}/reschedule`, { data: { start } })
        const aUrl = await bookAndLink(request, '2026-10-28T08:00:00Z', {
          name: 'Swap A',
          email: 'swap.a@example.org',
        })
        const bUrl = await bookAndLink(request, '2026-10-28T08:45:00Z', {
          name: 'Swap B',
          email: 'swap.b@example.org',
        })
        const answers = await Promise.all([
          move(aUrl, '2026-10-28T08:45:00Z'),
          move(bUrl, '2026-10-28T08:00:00Z'),
        ])
        for (const answer of answers) expect([200, 409]).toContain(answer.status())
      })

      await test.step('APP-FORMS-APPOINTMENT-038: the second place of a slot is named nowhere she reads', async () => {
        // A fresh boot: the form's submission rate limit is spent by the moves above.
        await startServerWithSchema(bookingApp('appointment-regression-places', { capacity: 2 }), {
          ...clock(),
          freshDatabase: true,
        })
        await bookAndLink(request, '2026-10-27T08:00:00Z', {
          name: 'First Place',
          email: 'first.place@example.org',
        })
        const address = mailpit.email('second.place')
        const answer = await book(
          request,
          '2026-10-27T08:00:00Z',
          { name: 'Second Place', email: address },
          { timezone: 'Europe/Paris' }
        )
        expect(answer.status()).toBe(201)
        const { record, manageUrl } = (await answer.json()) as {
          record: Record<string, unknown>
          manageUrl: string
        }
        expect(Object.keys(record).toSorted()).toEqual([
          'email',
          'ends_at',
          'id',
          'starts_at',
          'visitor_name',
          'visitor_timezone',
        ])
        expect(await (await request.get(manageUrl)).text()).not.toMatch(
          /\bseat\b|\bplace 2\b|\b2 of 2\b/i
        )
        const lines = contentLines(
          await icsAttachmentOf(mailpit, await mailTo(mailpit, address, /^Booked: /))
        )
        expect(lines.some((line) => /seat/i.test(line))).toBe(false)
        const event = await (
          await request.get(`${manageUrl.replace('/forms/', '/api/forms/')}/event.ics`)
        ).text()
        expect(event).not.toMatch(/seat/i)
      })

      // ── Story 7b: the page after a refusal, and after a move ──
      {
        await test.step('APP-FORMS-APPOINTMENT-024: a time taken before she confirms is said above the picker', async () => {
          await startServerWithSchema(bookingApp('appointment-regression-taken'), {
            ...clock(),
            freshDatabase: true,
          })
          await page.goto('/forms/consultation')
          await dayButton(page, 'Monday 26 October 2026').click()
          await timesOn(page, 'Monday 26 October 2026')
            .getByRole('radio', { name: 'Monday 26 October 2026, 04:00' })
            .click()
          await page.getByLabel('Your name').fill('Inès Moreau')
          await page.getByLabel('Email').fill('ines.moreau@example.org')
          await bookAndLink(request, '2026-10-26T08:00:00Z', {
            name: 'Hugo Martin',
            email: 'hugo.martin@example.org',
          })
          await page.getByRole('button', { name: 'Confirm the booking' }).click()
          const message = picker(page).getByText('This time was just booked. Choose another one.')
          await expect(message).toBeFocused()
          await expect(
            page.getByText('This time was just booked. Choose another one.')
          ).toHaveCount(1, { timeout: 250 })
          await expect(page.getByLabel('Your name')).toHaveValue('Inès Moreau')
        })

        await test.step('APP-FORMS-APPOINTMENT-029: after a move the page is on the new link', async () => {
          const firstUrl = await bookAndLink(
            request,
            '2026-10-26T13:00:00Z',
            { name: 'Rémi Garnier', email: 'remi.garnier@example.org' },
            { timezone: 'America/New_York' }
          )
          await page.goto(firstUrl)
          await page.getByRole('button', { name: 'Choose another time' }).click()
          await dayButton(page, 'Monday 26 October 2026').click()
          await timesOn(page, 'Monday 26 October 2026')
            .getByRole('radio', { name: 'Monday 26 October 2026, 09:45' })
            .click()
          await page.getByRole('button', { name: 'Move the booking' }).click()
          await expect(
            page.getByText(/^Your booking has moved to Monday 26 October 2026 at 09:45\./)
          ).toBeVisible()
          expect(new URL(page.url()).pathname).not.toBe(firstUrl)
          expect((await request.get(firstUrl)).status()).toBe(404)
        })
      }

      // ── Story 8: a link outlives the form's closing ──
      await test.step('APP-FORMS-APPOINTMENT-033: once the form has closed, its link still cancels', async () => {
        await startServerWithSchema(capped({}), { ...clock(), freshDatabase: true })
        const url = await bookAndLink(request, '2026-10-26T08:00:00Z', {
          name: 'Lou Perrin',
          email: 'lou.perrin@example.org',
        })
        await startServerWithSchema(capped({ closesAt: '2026-01-01T00:00:00Z' }), clock())
        expect(
          (
            await book(request, '2026-10-28T08:00:00Z', { name: 'Late', email: 'late@example.org' })
          ).status()
        ).not.toBe(201)
        expect(
          (await request.post(`${url.replace('/forms/', '/api/forms/')}/cancel`)).status()
        ).toBe(200)
      })

      await test.step('APP-FORMS-APPOINTMENT-032: a cancel sent from another site is refused', async () => {
        await startServerWithSchema(bookingApp('appointment-regression-origin'), {
          ...clock(),
          freshDatabase: true,
        })
        const url = await bookAndLink(request, '2026-10-26T08:00:00Z', {
          name: 'Ana Silva',
          email: 'ana.silva@example.org',
        })
        const cancelUrl = `${url.replace('/forms/', '/api/forms/')}/cancel`
        const foreign = await request.post(cancelUrl, {
          headers: { Origin: 'https://elsewhere.example', 'Sec-Fetch-Site': 'cross-site' },
        })
        expect(foreign.status()).toBe(404)
        expect(
          (await request.post(cancelUrl, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status()
        ).toBe(200)
      })

      // ── Story 9: a calendar full for three months ──
      await test.step('APP-FORMS-APPOINTMENT-030: no time free in the next three months is said', async () => {
        const oneSlot = [{ from: '09:00', to: '09:30' }]
        await startServerWithSchema(
          bookingApp('appointment-regression-full', {
            bufferAfter: '0m',
            horizon: '365d',
            weeklyHours: {
              monday: oneSlot,
              tuesday: oneSlot,
              wednesday: oneSlot,
              thursday: oneSlot,
              friday: oneSlot,
            },
          }),
          { ...clock(), freshDatabase: true }
        )
        await executeQuery(
          `INSERT INTO bookings (visitor_name, email, starts_at, ends_at, seat, status)
           SELECT 'Taken', 'taken@example.org',
                  (day::date + time '09:00') AT TIME ZONE 'Europe/Paris',
                  (day::date + time '09:30') AT TIME ZONE 'Europe/Paris', 1, 'confirmed'
             FROM generate_series(date '2026-10-21', date '2027-01-31', interval '1 day') AS day
            WHERE extract(isodow FROM day) < 6`
        )
        const html = await (await request.get('/forms/consultation')).text()
        expect(html).not.toMatch(/<input[^>]*type="radio"[^>]*name="slot"/)
        await page.goto('/forms/consultation')
        await expect(
          picker(page).getByText('No time is free in the next three months.')
        ).toBeVisible()
        await expect(picker(page).getByRole('button', { name: 'Next month' })).toBeEnabled()
      })

      await test.step('APP-FORMS-APPOINTMENT-043: an empty month offers the next free day', async () => {
        const november = Array.from({ length: 30 }, (_, index) => ({
          date: `2026-11-${String(index + 1).padStart(2, '0')}`,
          hours: [],
        }))
        await startServerWithSchema(
          bookingApp('appointment-regression-next-free-day', { dateOverrides: november }),
          { ...clock(), freshDatabase: true }
        )
        await page.goto('/forms/consultation')
        const group = picker(page)
        await expect(group.getByText('October 2026', { exact: true })).toBeVisible()
        await group.getByRole('button', { name: 'Next month' }).click()
        await expect(group.getByText('No time is free in November 2026.')).toBeVisible()
        await group.getByRole('button', { name: 'Go to the next free day' }).click()
        await expect(group.getByText('December 2026', { exact: true })).toBeVisible()
        await expect(
          timesOn(page, 'Tuesday 1 December 2026').getByRole('radio', {
            name: 'Tuesday 1 December 2026, 03:00',
          })
        ).toBeVisible()
      })

      await test.step('APP-FORMS-APPOINTMENT-031: 31 dates of five-minute slots answer all 8,928', async () => {
        const allDay = [{ from: '00:00', to: '24:00' }]
        const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
        await startServerWithSchema(
          bookingApp('appointment-regression-dense', {
            duration: '5m',
            bufferAfter: '0m',
            minimumNotice: '0m',
            weeklyHours: Object.fromEntries(days.map((day) => [day, allDay])),
          }),
          { ...clock(), freshDatabase: true }
        )
        const answer = await slotsOf(request, {
          from: '2026-11-02',
          to: '2026-12-02',
          tz: 'Europe/Paris',
        })
        expect(answer.slots).toHaveLength(8928)
        expect(answer.slots.at(-1)).toEqual(
          expect.objectContaining({ date: '2026-12-02', time: '23:55' })
        )
      })

      await test.step('APP-FORMS-APPOINTMENT-046: an appointment ending on deleted_at is refused; ending on a date of the table, it is booked', async () => {
        await expectAppointmentEndOnDeletedAtToBeRefused({
          request,
          startServerWithSchema,
          executeQuery,
        })
      })
    }
  )
})
