/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findSubmissionsByFormName, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { FormField } from '@/domain/models/app/forms'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Time, Duration and Date-Range Questions
 *
 * User Story: US-FORMS-DATE-TIME-QUESTIONS (DEC-1524)
 *
 * A form asks a time of day (`time`, stored `HH:MM`), a duration in hours and
 * minutes (`duration`, stored as whole seconds) and a start and an end date as
 * one question (`date-range`, stored `{ start, end }`), standalone or bound to
 * `time`, `duration` and two `date` columns (`rangeEnd`). Each answer is
 * checked by the server on every road and refused by its label.
 */

test.use({ serverMode: 'inprocess' })

// ── A guest house's stay request ─────────────────────────────────────────────

const staysTable = {
  id: 1,
  name: 'stays',
  fields: [
    { id: 1, name: 'guest_email', type: 'email' as const, required: true },
    { id: 2, name: 'arrival_time', type: 'time' as const },
    { id: 3, name: 'check_in', type: 'date' as const },
    { id: 4, name: 'check_out', type: 'date' as const },
    { id: 5, name: 'cleaning_time', type: 'duration' as const },
    { id: 6, name: 'room', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const stayLanguages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
  translations: {
    en: { 'stay.dates': 'Your stay', 'stay.cleaning': 'Cleaning time', 'stay.holiday': 'Holiday' },
    fr: {
      'stay.dates': 'Votre séjour',
      'stay.cleaning': 'Durée du ménage',
      'stay.holiday': 'Vacances',
    },
  },
}

/** The stay request's questions: one of each new kind, bound and standalone. */
const stayFields: readonly FormField[] = [
  { kind: 'table-field', column: 'guest_email', label: 'Email', required: true },
  { kind: 'table-field', column: 'check_in', rangeEnd: 'check_out', label: '$t:stay.dates' },
  { kind: 'table-field', column: 'arrival_time', label: 'Arrival time' },
  { kind: 'table-field', column: 'cleaning_time', label: '$t:stay.cleaning' },
  { kind: 'standalone', name: 'quiet_from', inputType: 'time', label: 'Quiet hours start' },
  { kind: 'standalone', name: 'break_length', inputType: 'duration', label: 'Break length' },
  { kind: 'standalone', name: 'holiday', inputType: 'date-range', label: '$t:stay.holiday' },
]

/** The guest house app; `form` adds keys to the stay request. */
const guestHouseApp = (
  name: string,
  form: Readonly<Record<string, unknown>> = {},
  fields: readonly FormField[] = stayFields
) => ({
  name,
  tables: [staysTable],
  languages: stayLanguages,
  forms: [
    {
      id: 1,
      name: 'stay-request',
      title: 'Request a stay',
      submitTo: { table: 'stays' },
      fields,
      display: { submitLabel: 'Request my stay' },
      ...form,
    },
  ],
})

// The form's own route: a JSON client's accepted answers are kept in the ledger, as the page's are.
const SUBMISSIONS = '/api/forms/stay-request/submissions'

/** The guest house's "book again" form, filled from the signed-in guest's last stay. */
const bookAgainApp = {
  name: 'guest-house-again',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [staysTable],
  forms: [
    {
      id: 1,
      name: 'book-again',
      title: 'Book your stay again',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'stays' },
      prefetch: {
        record: {
          table: 'stays',
          match: { guest_email: '$user.email' },
          fields: {
            guest_email: 'guest_email',
            check_in: 'check_in',
            check_out: 'check_out',
            arrival_time: 'arrival_time',
            cleaning_time: 'cleaning_time',
          },
        },
      },
      fields: [
        { kind: 'table-field' as const, column: 'guest_email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'check_in',
          rangeEnd: 'check_out',
          label: 'Your stay',
        },
        { kind: 'table-field' as const, column: 'arrival_time', label: 'Arrival time' },
        { kind: 'table-field' as const, column: 'cleaning_time', label: 'Cleaning time' },
      ],
      display: { submitLabel: 'Book again' },
    },
  ],
}

type FieldErrorsBody = {
  readonly error?: string
  readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

/** Fill a duration group by its label, its boxes named Hours and Minutes unless `words` says otherwise. */
async function fillDuration(
  page: Page,
  label: string,
  time: { readonly hours: string; readonly minutes: string },
  words: { readonly hours: string; readonly minutes: string } = {
    hours: 'Hours',
    minutes: 'Minutes',
  }
): Promise<void> {
  const group = page.getByRole('group', { name: label })
  await group.getByRole('spinbutton', { name: words.hours }).fill(time.hours)
  await group.getByRole('spinbutton', { name: words.minutes }).fill(time.minutes)
}

/** Fill a date-range group by its label. */
async function fillRange(page: Page, label: string, start: string, end: string): Promise<void> {
  const group = page.getByRole('group', { name: label })
  await group.getByLabel('Start', { exact: true }).fill(start)
  await group.getByLabel('End', { exact: true }).fill(end)
}

test.describe('US-FORMS-DATE-TIME-QUESTIONS: time, duration and date-range questions', () => {
  test(
    'APP-FORMS-TIME-001: a standalone time question is a time control, 14:30 is stored 14:30, and a client posting 9h is refused by its label with nothing stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the guest house's stay request, asking when quiet hours start
      await startServerWithSchema(guestHouseApp('guest-house-time'))

      // WHEN: a guest opens it
      await page.goto('/forms/stay-request')

      // THEN: the question is a time control named by its label
      const quietFrom = page.getByLabel('Quiet hours start')
      await expect(quietFrom).toHaveAttribute('type', 'time')

      // WHEN: she enters half past two in the afternoon and sends the request
      await page.getByLabel('Email').fill('ines.laurent@example.org')
      await quietFrom.fill('14:30')
      await page.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the answer is stored as 14:30
      await expect
        .poll(async () => {
          const [latest] = await findSubmissionsByFormName(executeQuery, 'stay-request')
          return latest?.data?.['quiet_from']
        })
        .toBe('14:30')

      // WHEN: a script posts a time written 9h
      const refused = await request.post(SUBMISSIONS, {
        data: { guest_email: 'paul.renard@example.org', quiet_from: '9h' },
      })

      // THEN: it is refused by the question's label
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as FieldErrorsBody
      expect(body.fieldErrors).toEqual([
        { name: 'quiet_from', message: 'Quiet hours start must be a time such as 14:30' },
      ])

      // AND: nothing more was stored
      expect(await findSubmissionsByFormName(executeQuery, 'stay-request')).toHaveLength(1)
      const { rows } = await executeQuery('SELECT guest_email FROM stays')
      expect(rows).toEqual([{ guest_email: 'ines.laurent@example.org' }])
    }
  )

  test(
    'APP-FORMS-TIME-002: a table field bound to a time column is a time control, and 08:15 is written into the column, read back 08:15:00',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the stay request asking the guest's arrival time into a time column
      await startServerWithSchema(guestHouseApp('guest-house-arrival'))

      // WHEN: a guest opens it
      await page.goto('/forms/stay-request')

      // THEN: the arrival time is a time control, not a text box
      const arrival = page.getByLabel('Arrival time')
      await expect(arrival).toHaveAttribute('type', 'time')

      // WHEN: she arrives at a quarter past eight and sends the request
      await page.getByLabel('Email').fill('ines.laurent@example.org')
      await arrival.fill('08:15')
      await page.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the column holds the time, read back with its seconds
      await expect
        .poll(
          async () =>
            (await executeQuery('SELECT CAST(arrival_time AS TEXT) AS arrival FROM stays')).rows
        )
        .toEqual([{ arrival: '08:15:00' }])
    }
  )

  test(
    'APP-FORMS-TIME-003: a duration is a group of Hours and Minutes, 1 h 30 min is stored as 5400 in a duration column and in the ledger, seconds not a multiple of 60 or negative are refused, and a French page reads Heures and Minutes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the stay request asking the cleaning time into a duration column
      // and a break length kept in the ledger
      await startServerWithSchema(guestHouseApp('guest-house-duration'))

      // WHEN: a guest opens it
      await page.goto('/forms/stay-request')

      // THEN: the cleaning time is a group named by its label, holding Hours and Minutes
      const cleaning = page.getByRole('group', { name: 'Cleaning time' })
      await expect(cleaning.getByRole('spinbutton', { name: 'Hours' })).toBeVisible()
      await expect(cleaning.getByRole('spinbutton', { name: 'Minutes' })).toBeVisible()

      // WHEN: she asks for an hour and a half of cleaning and a 45-minute break
      await page.getByLabel('Email').fill('ines.laurent@example.org')
      await fillDuration(page, 'Cleaning time', { hours: '1', minutes: '30' })
      await fillDuration(page, 'Break length', { hours: '0', minutes: '45' })
      await page.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the column holds 5400 seconds and the ledger 2700
      await expect
        .poll(async () => (await executeQuery('SELECT cleaning_time FROM stays')).rows)
        .toEqual([{ cleaning_time: 5400 }])
      const [latest] = await findSubmissionsByFormName(executeQuery, 'stay-request')
      expect(latest?.data?.['break_length']).toBe(2700)

      // WHEN: a script posts 90 seconds of cleaning and a negative break
      const refused = await request.post(SUBMISSIONS, {
        data: { guest_email: 'paul.renard@example.org', cleaning_time: 90, break_length: -60 },
      })

      // THEN: both are refused by their labels, and nothing more is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as FieldErrorsBody
      expect(body.fieldErrors).toEqual([
        { name: 'cleaning_time', message: 'Cleaning time must be a duration in hours and minutes' },
        { name: 'break_length', message: 'Break length must be a duration in hours and minutes' },
      ])
      expect((await executeQuery('SELECT cleaning_time FROM stays')).rows).toHaveLength(1)

      // WHEN: a French guest opens the form
      await page.goto('/forms/stay-request?lang=fr')

      // THEN: the group is named by its French label and its boxes read Heures and Minutes
      const menage = page.getByRole('group', { name: 'Durée du ménage' })
      await expect(menage.getByRole('spinbutton', { name: 'Heures' })).toBeVisible()
      await expect(menage.getByRole('spinbutton', { name: 'Minutes' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-TIME-004: a table field with rangeEnd is a group of Start and End writing the two dates into the two columns, and an end before the start is refused on the page and from the server, nothing stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the stay request asking the stay's dates into check_in and check_out
      await startServerWithSchema(guestHouseApp('guest-house-range'))

      // WHEN: a guest opens it
      await page.goto('/forms/stay-request')

      // THEN: the stay is a group named by its label, holding a Start and an End date
      const stay = page.getByRole('group', { name: 'Your stay' })
      await expect(stay.getByLabel('Start', { exact: true })).toHaveAttribute('type', 'date')
      await expect(stay.getByLabel('End', { exact: true })).toHaveAttribute('type', 'date')

      // WHEN: she stays from 12 to 15 March and sends the request
      await page.getByLabel('Email').fill('ines.laurent@example.org')
      await fillRange(page, 'Your stay', '2027-03-12', '2027-03-15')
      await page.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the two dates are written into the two columns of one record
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                'SELECT CAST(check_in AS TEXT) AS check_in, CAST(check_out AS TEXT) AS check_out FROM stays'
              )
            ).rows
        )
        .toEqual([{ check_in: '2027-03-12', check_out: '2027-03-15' }])

      // WHEN: another guest enters an end before the start
      await page.goto('/forms/stay-request')
      await page.getByLabel('Email').fill('paul.renard@example.org')
      await fillRange(page, 'Your stay', '2027-03-15', '2027-03-12')
      await page.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the page refuses it under the question, by its label
      await expect(page.locator('[data-field-error="check_in"]')).toHaveText(
        'Your stay must end on or after its start'
      )

      // WHEN: a script posts the same reversed dates
      const refused = await request.post(SUBMISSIONS, {
        data: {
          guest_email: 'paul.renard@example.org',
          check_in: '2027-03-15',
          check_out: '2027-03-12',
        },
      })

      // THEN: the server refuses it by the question's label
      expect(refused.status()).toBe(400)
      expect(((await refused.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'check_in', message: 'Your stay must end on or after its start' },
      ])

      // AND: only the first stay was stored
      expect((await executeQuery('SELECT guest_email FROM stays')).rows).toEqual([
        { guest_email: 'ines.laurent@example.org' },
      ])
    }
  )

  test(
    'APP-FORMS-TIME-005: a standalone date range stores start and end, a client posting one date alone is refused, and a French page refuses it in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the stay request asking the guest's holiday as a standalone range
      await startServerWithSchema(guestHouseApp('guest-house-holiday'))

      // WHEN: a script posts a holiday from 1 to 14 July
      const accepted = await request.post(SUBMISSIONS, {
        data: {
          guest_email: 'ines.laurent@example.org',
          holiday: { start: '2027-07-01', end: '2027-07-14' },
        },
      })

      // THEN: it is stored as its start and its end
      expect(accepted.status()).toBe(201)
      const [latest] = await findSubmissionsByFormName(executeQuery, 'stay-request')
      expect(latest?.data?.['holiday']).toEqual({ start: '2027-07-01', end: '2027-07-14' })

      // WHEN: a script posts a holiday with a start and no end
      const english = await request.post(`${SUBMISSIONS}?lang=en-GB`, {
        data: { guest_email: 'paul.renard@example.org', holiday: { start: '2027-07-01' } },
      })

      // THEN: it is refused by the question's label
      expect(english.status()).toBe(400)
      expect(((await english.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'holiday', message: 'Holiday must have a start date and an end date' },
      ])

      // WHEN: the same answer is posted to the French form
      const french = await request.post(`${SUBMISSIONS}?lang=fr-FR`, {
        data: { guest_email: 'paul.renard@example.org', holiday: { start: '2027-07-01' } },
      })

      // THEN: it is refused in French, by the French label
      expect(french.status()).toBe(400)
      expect(((await french.json()) as FieldErrorsBody).fieldErrors).toEqual([
        {
          name: 'holiday',
          message: 'Le champ Vacances doit avoir une date de début et une date de fin',
        },
      ])

      // AND: only the first request was stored
      expect(await findSubmissionsByFormName(executeQuery, 'stay-request')).toHaveLength(1)
    }
  )

  test(
    'APP-FORMS-TIME-006: without JavaScript the three questions are posted and stored, a refused post draws each part again as posted, and the review step reads 1 h 30 min and 2027-03-12 to 2027-03-15',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the stay request, and the same questions in two steps with a
      // review before they are sent
      const app = guestHouseApp('guest-house-noscript')
      await startServerWithSchema({
        ...app,
        forms: [
          ...app.forms,
          {
            id: 2,
            name: 'stay-review',
            title: 'Request a stay, step by step',
            submitTo: { table: 'stays' },
            layout: 'multi-step' as const,
            review: { enabled: true },
            steps: [
              { id: 'dates', title: 'Dates', fields: ['guest_email', 'check_in', 'arrival_time'] },
              { id: 'house', title: 'House', fields: ['cleaning_time'] },
            ],
            fields: stayFields.slice(0, 4),
          },
        ],
      })
      await page.goto('/forms/stay-request')

      // WHEN: a guest whose browser runs no script enters reversed dates
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/stay-request')
      await still.getByLabel('Email').fill('ines.laurent@example.org')
      await fillRange(still, 'Your stay', '2027-03-15', '2027-03-12')
      await still.getByLabel('Arrival time').fill('08:15')
      await fillDuration(still, 'Cleaning time', { hours: '1', minutes: '30' })
      await still.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the page is drawn again with the refusal and every part as posted
      await expect(still.getByText('Your stay must end on or after its start')).toBeVisible()
      const stay = still.getByRole('group', { name: 'Your stay' })
      await expect(stay.getByLabel('Start', { exact: true })).toHaveValue('2027-03-15')
      await expect(stay.getByLabel('End', { exact: true })).toHaveValue('2027-03-12')
      await expect(still.getByLabel('Arrival time')).toHaveValue('08:15')
      const cleaning = still.getByRole('group', { name: 'Cleaning time' })
      await expect(cleaning.getByRole('spinbutton', { name: 'Hours' })).toHaveValue('1')
      await expect(cleaning.getByRole('spinbutton', { name: 'Minutes' })).toHaveValue('30')

      // WHEN: she corrects the dates and sends again
      await fillRange(still, 'Your stay', '2027-03-12', '2027-03-15')
      await still.getByRole('button', { name: 'Request my stay' }).click()

      // THEN: the stay is stored with its dates, its time and its duration
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                'SELECT CAST(check_in AS TEXT) AS check_in, CAST(check_out AS TEXT) AS check_out, CAST(arrival_time AS TEXT) AS arrival, cleaning_time FROM stays'
              )
            ).rows
        )
        .toEqual([
          {
            check_in: '2027-03-12',
            check_out: '2027-03-15',
            arrival: '08:15:00',
            cleaning_time: 5400,
          },
        ])
      await noScript.close()

      // WHEN: a guest with JavaScript walks the two steps and asks to review them
      await page.goto('/forms/stay-review')
      await page.getByLabel('Email').fill('paul.renard@example.org')
      await fillRange(page, 'Your stay', '2027-03-12', '2027-03-15')
      await page.getByRole('button', { name: 'Next' }).click()
      await fillDuration(page, 'Cleaning time', { hours: '1', minutes: '30' })
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: the review reads the duration in hours and minutes and the stay as a range
      await expect(page.getByText('1 h 30 min', { exact: true })).toBeVisible()
      await expect(page.getByText('2027-03-12 to 2027-03-15', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-TIME-007: rangeEnd on a column that is not a date, naming a column that is not a date, its own column or one another field asks, and a condition reading a date range are each refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a range started on the room, a text column
      // WHEN / THEN: the config is refused when the server starts
      await expect(
        startServerWithSchema(
          guestHouseApp('guest-house-range-on-text', {}, [
            stayFields[0] as FormField,
            { kind: 'table-field', column: 'room', rangeEnd: 'check_out', label: 'Room' },
          ])
        )
      ).rejects.toThrow(
        "Form 'stay-request': field 'room' sets rangeEnd, but 'room' is not a date column of table 'stays'"
      )

      // GIVEN: a range ending on the arrival time, a time column
      // WHEN / THEN: it is refused
      await expect(
        startServerWithSchema(
          guestHouseApp('guest-house-range-to-time', {}, [
            stayFields[0] as FormField,
            { kind: 'table-field', column: 'check_in', rangeEnd: 'arrival_time', label: 'Stay' },
          ])
        )
      ).rejects.toThrow(
        "Form 'stay-request': field 'check_in' sets rangeEnd 'arrival_time', which is not a date column of table 'stays'"
      )

      // GIVEN: a range ending on its own column
      // WHEN / THEN: it is refused
      await expect(
        startServerWithSchema(
          guestHouseApp('guest-house-range-self', {}, [
            stayFields[0] as FormField,
            { kind: 'table-field', column: 'check_in', rangeEnd: 'check_in', label: 'Stay' },
          ])
        )
      ).rejects.toThrow("Form 'stay-request': field 'check_in' sets rangeEnd to its own column")

      // GIVEN: a range ending on a column another field asks too
      // WHEN / THEN: it is refused
      await expect(
        startServerWithSchema(
          guestHouseApp('guest-house-range-twice', {}, [
            stayFields[0] as FormField,
            { kind: 'table-field', column: 'check_in', rangeEnd: 'check_out', label: 'Stay' },
            { kind: 'table-field', column: 'check_out', label: 'Leaving on' },
          ])
        )
      ).rejects.toThrow(
        "Form 'stay-request': field 'check_in' sets rangeEnd 'check_out', which another field of the form also asks"
      )

      // GIVEN: a question shown only while the holiday range equals a value
      const conditioned = guestHouseApp('guest-house-range-condition', {}, [
        ...stayFields,
        {
          kind: 'standalone',
          name: 'pet',
          inputType: 'short-text',
          label: 'Your pet',
          visibleWhen: { field: 'holiday', operator: 'eq', value: '2027-07-01' },
        },
      ])

      // WHEN: `sovrium validate` reads it
      const configPath = await createTempConfigFile(JSON.stringify(conditioned), 'json')
      const refused = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is refused, naming the question and the range
      expect(refused.exitCode).not.toBe(0)
      expect(refused.stderr + refused.stdout).toContain(
        "Form 'stay-request': field 'pet' reads 'holiday', a date range, which a condition, a calculation or a recall cannot read"
      )

      // GIVEN (control): the stay request as it is declared
      // WHEN / THEN: it starts
      await startServerWithSchema(guestHouseApp('guest-house-control'))
    }
  )

  test(
    'APP-FORMS-TIME-008: a stay filled from the guest record shows 08:15:00 as 08:15, both dates of its range and 90 seconds as 0 h 1 min, and sending it untouched stores 08:15:00, the two dates and 90',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the guest house's "book again" form, filled from the signed-in
      // guest's last stay, and that stay written by the records API with an
      // arrival read back with its seconds and a cleaning time of 90 seconds
      await startServerWithSchema(bookAgainApp, { freshDatabase: true })
      await executeQuery(
        'INSERT INTO stays (guest_email, arrival_time, check_in, check_out, cleaning_time, room) VALUES ($1, $2, $3, $4, $5, $6)',
        ['ines.laurent@example.org', '08:15:00', '2027-03-12', '2027-03-15', 90, 'Garden room']
      )
      await createAuthenticatedUser({ email: 'ines.laurent@example.org', name: 'Inès Laurent' })

      // WHEN: she opens the form
      await page.goto('/forms/book-again')

      // THEN: the arrival time starts from 08:15, the time control's own shape
      await expect(page.getByLabel('Arrival time')).toHaveValue('08:15')

      // AND: both dates of the range are filled
      const stay = page.getByRole('group', { name: 'Your stay' })
      await expect(stay.getByLabel('Start', { exact: true })).toHaveValue('2027-03-12')
      await expect(stay.getByLabel('End', { exact: true })).toHaveValue('2027-03-15')

      // AND: 90 seconds of cleaning are drawn as 0 hours and 1 minute
      const cleaning = page.getByRole('group', { name: 'Cleaning time' })
      await expect(cleaning.getByRole('spinbutton', { name: 'Hours' })).toHaveValue('0')
      await expect(cleaning.getByRole('spinbutton', { name: 'Minutes' })).toHaveValue('1')

      // WHEN: she sends it without touching a box
      await page.getByRole('button', { name: 'Book again' }).click()

      // THEN: the new stay holds exactly what the record held: the arrival
      // with its seconds, the two dates and 90 seconds, not 60
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                'SELECT CAST(arrival_time AS TEXT) AS arrival, CAST(check_in AS TEXT) AS check_in, CAST(check_out AS TEXT) AS check_out, cleaning_time FROM stays ORDER BY id'
              )
            ).rows
        )
        .toEqual([
          {
            arrival: '08:15:00',
            check_in: '2027-03-12',
            check_out: '2027-03-15',
            cleaning_time: 90,
          },
          {
            arrival: '08:15:00',
            check_in: '2027-03-12',
            check_out: '2027-03-15',
            cleaning_time: 90,
          },
        ])
    }
  )

  test(
    'APP-FORMS-TIME-009: a JSON client posting the arrival time as the records API reads it back is accepted into the time column, a standalone time posted 22:00:00 is stored 22:00, and one posted 22:00:30 is refused by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the stay request, a script copying stays from the records API
      await startServerWithSchema(guestHouseApp('guest-house-api-time'), { freshDatabase: true })

      // WHEN: it posts an arrival as the API reads one back, then one written
      // by the API with its seconds
      const onTheMinute = await request.post(SUBMISSIONS, {
        data: { guest_email: 'ines.laurent@example.org', arrival_time: '08:15:00' },
      })
      const withSeconds = await request.post(SUBMISSIONS, {
        data: { guest_email: 'paul.renard@example.org', arrival_time: '08:15:30' },
      })

      // THEN: both are accepted, and the column holds each as posted
      expect(onTheMinute.status()).toBe(201)
      expect(withSeconds.status()).toBe(201)
      expect(
        (await executeQuery('SELECT CAST(arrival_time AS TEXT) AS arrival FROM stays ORDER BY id'))
          .rows
      ).toEqual([{ arrival: '08:15:00' }, { arrival: '08:15:30' }])

      // WHEN: it posts the start of quiet hours written with zero seconds
      const quiet = await request.post(SUBMISSIONS, {
        data: { guest_email: 'lea.martin@example.org', quiet_from: '22:00:00' },
      })

      // THEN: it is accepted and kept to the minute
      expect(quiet.status()).toBe(201)
      const [latest] = await findSubmissionsByFormName(executeQuery, 'stay-request')
      expect(latest?.data?.['quiet_from']).toBe('22:00')

      // WHEN: it posts the start of quiet hours with seconds the question cannot show
      const refused = await request.post(SUBMISSIONS, {
        data: { guest_email: 'marc.dubois@example.org', quiet_from: '22:00:30' },
      })

      // THEN: it is refused by its label, and nothing more is stored
      expect(refused.status()).toBe(400)
      expect(((await refused.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'quiet_from', message: 'Quiet hours start must be a time such as 14:30' },
      ])
      expect((await executeQuery('SELECT id FROM stays')).rows).toHaveLength(3)
    }
  )

  test(
    'APP-FORMS-TIME-010: a standalone date-range that submitTo.mapping writes into one column is refused when the config is read, naming the question and the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a stay request whose holiday range is mapped into the check-in column alone
      const mapped = guestHouseApp(
        'guest-house-range-mapped',
        { submitTo: { table: 'stays', mapping: { holiday: 'check_in' } } },
        [
          stayFields[0] as FormField,
          { kind: 'standalone', name: 'holiday', inputType: 'date-range', label: 'Holiday' },
        ]
      )

      // WHEN / THEN: the server refuses the config, naming the question and the column
      await expect(startServerWithSchema(mapped)).rejects.toThrow(
        "Form 'stay-request': question 'holiday' is a date range, which submitTo.mapping cannot write into the one column 'check_in'; ask it as a table field with rangeEnd"
      )

      // GIVEN (control): the same range kept in the ledger, mapped nowhere
      // WHEN / THEN: it starts
      await startServerWithSchema(
        guestHouseApp('guest-house-range-unmapped', {}, [
          stayFields[0] as FormField,
          { kind: 'standalone', name: 'holiday', inputType: 'date-range', label: 'Holiday' },
        ])
      )
    }
  )

  // @regression — the file's one regression
  test(
    'APP-FORMS-TIME-REGRESSION: a guest books a stay with its dates, arrival time and cleaning time',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      browser,
      request,
      executeQuery,
      createAuthenticatedUser,
    }) => {
      // Boot 1 of 2: the stay request, the same questions in two steps with a review, and a form whose ending reads the arrival time (steps 001 to 006, 009)
      const app = guestHouseApp('guest-house-regression')
      await startServerWithSchema({
        ...app,
        forms: [
          ...app.forms,
          {
            id: 2,
            name: 'stay-review',
            title: 'Request a stay, step by step',
            submitTo: { table: 'stays' },
            layout: 'multi-step' as const,
            review: { enabled: true },
            steps: [
              { id: 'dates', title: 'Dates', fields: ['guest_email', 'check_in', 'arrival_time'] },
              { id: 'house', title: 'House', fields: ['cleaning_time'] },
            ],
            fields: stayFields.slice(0, 4),
          },
          {
            id: 3,
            name: 'stay-arrival',
            title: 'Tell us when you arrive',
            submitTo: { table: 'stays' },
            fields: [stayFields[0]!, stayFields[2]!],
            onSuccess: { type: 'message' as const, message: 'See you soon.' },
            endings: [
              {
                when: { field: 'arrival_time', operator: 'gte' as const, value: '14:00' },
                onSuccess: { type: 'message' as const, message: 'Your room is ready from 14:00.' },
              },
            ],
          },
          {
            id: 4,
            name: 'stay-again',
            title: 'Book this stay again',
            submitTo: { table: 'stays' },
            fields: stayFields.slice(0, 4),
            display: { submitLabel: 'Book it again' },
          },
          {
            id: 5,
            name: 'stay-steps',
            title: 'Book this stay again, step by step',
            submitTo: { table: 'stays' },
            layout: 'multi-step' as const,
            steps: [
              { id: 'stay', title: 'Stay', fields: ['check_in', 'arrival_time', 'cleaning_time'] },
              { id: 'contact', title: 'Contact', fields: ['guest_email'] },
            ],
            fields: stayFields.slice(0, 4),
            display: { submitLabel: 'Book these steps' },
          },
        ],
        pages: [
          {
            name: 'stay',
            path: '/stays/:id',
            access: 'all' as const,
            dataSource: { table: 'stays', mode: 'single' as const, param: 'id' },
            components: [
              {
                type: 'form',
                formRef: 'stay-again',
                inlinePrefill: {
                  prefill: {
                    check_in: '$record.check_in',
                    check_out: '$record.check_out',
                    arrival_time: '$record.arrival_time',
                    cleaning_time: '$record.cleaning_time',
                  },
                  lockPrefill: true,
                },
              } as never,
            ],
          },
          {
            name: 'stay-steps',
            path: '/stay-steps/:id',
            access: 'all' as const,
            dataSource: { table: 'stays', mode: 'single' as const, param: 'id' },
            components: [
              {
                type: 'form',
                formRef: 'stay-steps',
                inlinePrefill: {
                  prefill: {
                    check_in: '$record.check_in',
                    check_out: '$record.check_out',
                    arrival_time: '$record.arrival_time',
                    cleaning_time: '$record.cleaning_time',
                  },
                  lockPrefill: true,
                },
              } as never,
            ],
          },
        ],
      })

      await test.step('APP-FORMS-TIME-001 + APP-FORMS-TIME-002 + APP-FORMS-TIME-003 + APP-FORMS-TIME-004: a guest sends a time, a duration and a range', async () => {
        await page.goto('/forms/stay-request')
        await expect(page.getByLabel('Arrival time')).toHaveAttribute('type', 'time')
        await page.getByLabel('Email').fill('ines.laurent@example.org')
        await fillRange(page, 'Your stay', '2027-03-12', '2027-03-15')
        await page.getByLabel('Arrival time').fill('08:15')
        await page.getByLabel('Quiet hours start').fill('22:00')
        await fillDuration(page, 'Cleaning time', { hours: '1', minutes: '30' })
        await page.getByRole('button', { name: 'Request my stay' }).click()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  'SELECT CAST(check_in AS TEXT) AS check_in, CAST(arrival_time AS TEXT) AS arrival, cleaning_time FROM stays'
                )
              ).rows
          )
          .toEqual([{ check_in: '2027-03-12', arrival: '08:15:00', cleaning_time: 5400 }])
      })

      await test.step('APP-FORMS-TIME-004 + APP-FORMS-TIME-005: reversed and half ranges are refused by their labels', async () => {
        const reversed = await request.post(SUBMISSIONS, {
          data: {
            guest_email: 'paul.renard@example.org',
            check_in: '2027-03-15',
            check_out: '2027-03-12',
            holiday: { start: '2027-07-01' },
          },
        })
        expect(reversed.status()).toBe(400)
        expect(((await reversed.json()) as FieldErrorsBody).fieldErrors).toEqual([
          { name: 'check_in', message: 'Your stay must end on or after its start' },
          { name: 'holiday', message: 'Holiday must have a start date and an end date' },
        ])
      })

      await test.step('APP-FORMS-TIME-009: a JSON client posts the arrival time as the records API reads it back', async () => {
        for (const [guest, arrival] of [
          ['lea.martin@example.org', '08:15:00'],
          ['marc.dubois@example.org', '08:15:30'],
        ] as const) {
          const accepted = await request.post(SUBMISSIONS, {
            data: { guest_email: guest, arrival_time: arrival },
          })
          expect(accepted.status()).toBe(201)
        }
        expect(
          (
            await executeQuery(
              "SELECT CAST(arrival_time AS TEXT) AS arrival FROM stays WHERE guest_email IN ('lea.martin@example.org', 'marc.dubois@example.org') ORDER BY id"
            )
          ).rows
        ).toEqual([{ arrival: '08:15:00' }, { arrival: '08:15:30' }])
        const quiet = await request.post(SUBMISSIONS, {
          data: { guest_email: 'lea.martin@example.org', quiet_from: '22:00:00' },
        })
        expect(quiet.status()).toBe(201)
        const [latest] = await findSubmissionsByFormName(executeQuery, 'stay-request')
        expect(latest?.data?.['quiet_from']).toBe('22:00')
        const refused = await request.post(SUBMISSIONS, {
          data: { guest_email: 'lea.martin@example.org', quiet_from: '22:00:30' },
        })
        expect(((await refused.json()) as FieldErrorsBody).fieldErrors).toEqual([
          { name: 'quiet_from', message: 'Quiet hours start must be a time such as 14:30' },
        ])
      })

      await test.step('APP-FORMS-TIME-001: an ending is chosen by the arrival time, a question over a time column', async () => {
        const endings = await Promise.all(
          ['15:00', '09:30'].map(async (arrival) => {
            const sent = await request.post('/api/forms/stay-arrival/submissions', {
              data: { guest_email: 'ines.laurent@example.org', arrival_time: arrival },
            })
            expect(sent.status()).toBe(201)
            return ((await sent.json()) as { ending?: number }).ending
          })
        )
        expect(endings).toEqual([1, undefined])
      })

      await test.step('APP-FORMS-TIME-008: a stay locked from the page record is saved unchanged, its seconds included', async () => {
        const [stay] = (
          await executeQuery(
            'INSERT INTO stays (guest_email, arrival_time, check_in, check_out, cleaning_time) VALUES ($1, $2, $3, $4, $5) RETURNING id',
            ['paul.renard@example.org', '08:15:30', '2027-05-02', '2027-05-04', 90]
          )
        ).rows as { id: number }[]
        await page.goto(`/stays/${stay!.id}`)
        await page.getByLabel('Email').fill('paul.renard@example.org')
        await page.getByRole('button', { name: 'Book it again' }).click()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT CAST(arrival_time AS TEXT) AS arrival, CAST(check_in AS TEXT) AS check_in, CAST(check_out AS TEXT) AS check_out, cleaning_time FROM stays WHERE guest_email = 'paul.renard@example.org' AND id <> ${stay!.id}`
                )
              ).rows
          )
          .toEqual([
            {
              arrival: '08:15:30',
              check_in: '2027-05-02',
              check_out: '2027-05-04',
              cleaning_time: 90,
            },
          ])
      })

      await test.step('APP-FORMS-TIME-008: the same stay locked on the first of two steps moves on and is saved unchanged', async () => {
        const [stay] = (
          await executeQuery(
            'INSERT INTO stays (guest_email, arrival_time, check_in, check_out, cleaning_time) VALUES ($1, $2, $3, $4, $5) RETURNING id',
            ['lea.martin@example.org', '08:15:30', '2027-06-02', '2027-06-04', 90]
          )
        ).rows as { id: number }[]
        await page.goto(`/stay-steps/${stay!.id}`)
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Email').fill('lea.martin@example.org')
        await page.getByRole('button', { name: 'Book these steps' }).click()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT CAST(arrival_time AS TEXT) AS arrival, CAST(check_in AS TEXT) AS check_in, cleaning_time FROM stays WHERE guest_email = 'lea.martin@example.org' AND id <> ${stay!.id} AND check_in IS NOT NULL`
                )
              ).rows
          )
          .toEqual([{ arrival: '08:15:30', check_in: '2027-06-02', cleaning_time: 90 }])
      })

      await test.step('APP-FORMS-TIME-006: without JavaScript each part is drawn again as posted, and the review reads the duration and the range', async () => {
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/stay-request')
        await still.getByLabel('Email').fill('paul.renard@example.org')
        await fillRange(still, 'Your stay', '2027-04-15', '2027-04-12')
        await fillDuration(still, 'Cleaning time', { hours: '2', minutes: '15' })
        await still.getByRole('button', { name: 'Request my stay' }).click()
        await expect(still.getByText('Your stay must end on or after its start')).toBeVisible()
        const stay = still.getByRole('group', { name: 'Your stay' })
        await expect(stay.getByLabel('Start', { exact: true })).toHaveValue('2027-04-15')
        const cleaning = still.getByRole('group', { name: 'Cleaning time' })
        await expect(cleaning.getByRole('spinbutton', { name: 'Hours' })).toHaveValue('2')
        await noScript.close()

        await page.goto('/forms/stay-review')
        await page.getByLabel('Email').fill('paul.renard@example.org')
        await fillRange(page, 'Your stay', '2027-03-12', '2027-03-15')
        await page.getByRole('button', { name: 'Next' }).click()
        await fillDuration(page, 'Cleaning time', { hours: '1', minutes: '30' })
        await page.getByRole('button', { name: 'Review answers' }).click()
        await expect(page.getByText('1 h 30 min', { exact: true })).toBeVisible()
        await expect(page.getByText('2027-03-12 to 2027-03-15', { exact: true })).toBeVisible()
      })

      // Boot 2 of 2: the "book again" form, filled from the guest's last stay (step 008)
      await test.step('APP-FORMS-TIME-008: a stay filled from the guest record is saved unchanged when untouched', async () => {
        await startServerWithSchema(bookAgainApp, { freshDatabase: true })
        await executeQuery(
          'INSERT INTO stays (guest_email, arrival_time, check_in, check_out, cleaning_time, room) VALUES ($1, $2, $3, $4, $5, $6)',
          ['ines.laurent@example.org', '08:15:00', '2027-03-12', '2027-03-15', 90, 'Garden room']
        )
        await createAuthenticatedUser({ email: 'ines.laurent@example.org', name: 'Inès Laurent' })
        await page.goto('/forms/book-again')
        await expect(page.getByLabel('Arrival time')).toHaveValue('08:15')
        const stay = page.getByRole('group', { name: 'Your stay' })
        await expect(stay.getByLabel('End', { exact: true })).toHaveValue('2027-03-15')
        const cleaning = page.getByRole('group', { name: 'Cleaning time' })
        await expect(cleaning.getByRole('spinbutton', { name: 'Minutes' })).toHaveValue('1')
        await page.getByRole('button', { name: 'Book again' }).click()
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  'SELECT CAST(arrival_time AS TEXT) AS arrival, CAST(check_out AS TEXT) AS check_out, cleaning_time FROM stays ORDER BY id DESC LIMIT 1'
                )
              ).rows
          )
          .toEqual([{ arrival: '08:15:00', check_out: '2027-03-15', cleaning_time: 90 }])
      })

      // Configs refused when they are read, no boot (steps 007, 010)
      await test.step('APP-FORMS-TIME-007: a range on a text column is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            guestHouseApp('guest-house-regression-refused', {}, [
              stayFields[0] as FormField,
              { kind: 'table-field', column: 'room', rangeEnd: 'check_out', label: 'Room' },
            ])
          )
        ).rejects.toThrow(
          "Form 'stay-request': field 'room' sets rangeEnd, but 'room' is not a date column of table 'stays'"
        )
      })

      await test.step('APP-FORMS-TIME-010: a standalone date range mapped into one column is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            guestHouseApp(
              'guest-house-regression-mapped',
              { submitTo: { table: 'stays', mapping: { holiday: 'check_in' } } },
              [
                stayFields[0] as FormField,
                { kind: 'standalone', name: 'holiday', inputType: 'date-range', label: 'Holiday' },
              ]
            )
          )
        ).rejects.toThrow(
          "Form 'stay-request': question 'holiday' is a date range, which submitTo.mapping cannot write into the one column 'check_in'; ask it as a table field with rangeEnd"
        )
      })
    }
  )
})
