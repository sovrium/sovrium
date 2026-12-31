/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { expect, test } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page, Response } from '@playwright/test'

/**
 * E2E Tests for Rich Text, Colour and Password Questions
 *
 * User Story: US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS
 * Source: docs/user-stories/as-developer/forms/rich-text-colour-and-password-questions.md
 * Schema: src/domain/models/app/forms/fields/standalone.ts (`color`, `password`)
 * Decision: DEC-1546 points 10 to 15
 *
 * A colour question is a text box holding `#rrggbb` with the browser's colour
 * picker beside it, so an optional colour left alone stores nothing; it stores
 * `#rrggbb` in lower case, standalone or bound to a `color` column. A password
 * question is
 * hidden as it is typed and NEVER READ BACK: the form's table keeps a one-way
 * hash of it in a write-only column, and every other place an answer goes
 * (the submission ledger, the automation trigger, the run history, the
 * activity log, exports, the console) holds `***`. A rich-text answer is
 * cleaned by the one canonical sanitizer when it is stored and when it is
 * drawn again.
 *
 * THE ORACLE OF "NEVER READ BACK" is a sweep of every row of every table of
 * the database, read as JSON text: the typed password must be in none. Its
 * positive control is the respondent's email, typed in the same submission,
 * which the same sweep must find, so an empty sweep cannot pass for a clean
 * one. The password is drawn fresh for each run and assembled at run time.
 *
 * A rich-text answer is asked with the record form's editor, over a text area that answers
 * without JavaScript, loaded only by a form that asks one, bounded and empty-aware on the
 * server, and written as its text in the CSV export (DEC-1556).
 */

test.use({ serverMode: 'inprocess' })

const membersTable = {
  id: 1,
  name: 'members',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'favourite_colour', type: 'color' as const },
    { id: 3, name: 'accent', type: 'single-line-text' as const },
    { id: 4, name: 'cover_letter', type: 'rich-text' as const },
    { id: 5, name: 'portal_pin', type: 'single-line-text' as const, writeOnly: true },
  ],
}

const auditTable = {
  id: 2,
  name: 'join_audit',
  fields: [
    { id: 1, name: 'email', type: 'single-line-text' as const },
    { id: 2, name: 'pin_seen', type: 'single-line-text' as const },
  ],
}

type FormEncoded = NonNullable<AppEncoded['forms']>[number]

/** The bakery club's membership form. */
const clubApp = (form: Partial<FormEncoded> = {}, app: Partial<AppEncoded> = {}): AppEncoded => ({
  name: 'bakery-club',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [membersTable, auditTable],
  forms: [
    {
      id: 1,
      name: 'join-the-club',
      title: 'Join the bakery club',
      submitTo: { table: 'members' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'favourite_colour', label: 'Favourite colour' },
        {
          kind: 'standalone' as const,
          name: 'accent',
          inputType: 'color' as const,
          label: 'Badge colour',
        },
        { kind: 'table-field' as const, column: 'cover_letter', label: 'Why do you want to join?' },
        {
          kind: 'standalone' as const,
          name: 'portal_pin',
          inputType: 'password' as const,
          label: 'Choose a portal password',
        },
      ],
      onSuccess: { type: 'message' as const, message: 'Welcome to the club.' },
      ...form,
    },
  ],
  ...app,
})

const JOIN = '/api/forms/join-the-club/submissions'

/** The same form in two steps ending on a review: her account, then about her. */
const steppedClubApp = (form: Partial<FormEncoded> = {}): AppEncoded =>
  clubApp({
    layout: 'multi-step' as const,
    review: { enabled: true },
    steps: [
      { id: 'account', title: 'Your account', fields: ['email', 'portal_pin'] },
      { id: 'about', title: 'About you', fields: ['favourite_colour', 'accent', 'cover_letter'] },
    ],
    ...form,
  })

/** A password no other value of the run can contain, drawn at run time. */
const freshPassword = (): string =>
  ['Croissant', randomBytes(6).toString('hex'), 'Beurre'].join('-')

/**
 * Every row of every table of the database, as JSON text, with the table it
 * came from. The oracle of a value at rest: the sweep reads what is stored,
 * whichever road wrote it.
 */
async function everyStoredRow(
  executeQuery: ExecuteQueryFn
): Promise<ReadonlyArray<{ readonly table: string; readonly row: string }>> {
  const tables = (
    await executeQuery(
      `SELECT table_schema AS schema, table_name AS name FROM information_schema.tables
       WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`
    )
  ).rows as ReadonlyArray<{ readonly schema: string; readonly name: string }>
  const rows = await Promise.all(
    tables.map(async ({ schema, name }) => {
      const read = await executeQuery(
        `SELECT row_to_json(t)::text AS row FROM "${schema}"."${name}" t`
      )
      return (read.rows as ReadonlyArray<{ readonly row: string }>).map(({ row }) => ({
        table: `${schema}.${name}`,
        row,
      }))
    })
  )
  return rows.flat()
}

/** The tables of the database holding `value` somewhere in a row. */
const tablesHolding = async (executeQuery: ExecuteQueryFn, value: string): Promise<string[]> => [
  ...new Set(
    (await everyStoredRow(executeQuery))
      .filter(({ row }) => row.includes(value))
      .map(({ table }) => table)
  ),
]

/** The cover letter column as one criterion declares it: a bound, a toolbar of its own. */
type LetterColumn = { readonly maxLength?: number; readonly toolbar?: readonly string[] }

/**
 * The club's membership form asking her email and a cover letter only, the
 * letter column declared as `column` says, `required` on the form's question.
 */
const letterApp = (
  column: LetterColumn = {},
  { required = false }: { readonly required?: boolean } = {}
): AppEncoded =>
  clubApp(
    {
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'cover_letter',
          label: 'Why do you want to join?',
          required,
        },
      ],
    },
    {
      tables: [
        {
          ...membersTable,
          fields: membersTable.fields.map((field) =>
            field.name === 'cover_letter' ? { ...field, ...column } : field
          ),
        },
        auditTable,
      ],
    }
  )

/** The club's newsletter form, asking an email only: a form with no rich-text question. */
const newsletterForm = {
  id: 2,
  name: 'newsletter',
  title: 'The bakery newsletter',
  submitTo: { table: 'members' },
  fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email', required: true }],
}

/** The bake-off's entry form: it writes no table and asks a motivation in rich text. */
const bakeOff = {
  name: 'bake-off',
  title: 'Enter the bake-off',
  submitTo: {},
  fields: [
    {
      kind: 'standalone' as const,
      name: 'motivation',
      inputType: 'rich-text' as const,
      label: 'Your motivation',
    },
  ],
  onSuccess: { type: 'message' as const, message: 'See you at the bake-off.' },
}

/** The two languages of the club's French page. */
const englishAndFrench = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
}

/** The cover letter question once the editor answers to its label. */
const letterEditor = (page: Page) =>
  page.getByRole('textbox', { name: 'Why do you want to join?', exact: true })

/** The editor's toolbar actions, in the order the page draws them. */
const toolbarActions = (page: Page, name = 'Formatting') =>
  page
    .getByRole('toolbar', { name })
    .locator('button[data-rte-action]')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-rte-action')))

/** A rich-text answer whose HTML is exactly `length` characters long: one paragraph. */
const letterOfLength = (length: number): string => `<p>${'a'.repeat(length - 7)}</p>`

/**
 * The script bodies a page downloads while `visit` runs, read once the page has
 * loaded and its idle work has run, so a chunk an island fetches as it mounts
 * is counted.
 */
async function scriptsDownloadedBy(page: Page, visit: () => Promise<void>): Promise<string[]> {
  const scripts: Response[] = []
  const onResponse = (response: Response) => {
    if (response.request().resourceType() === 'script') scripts.push(response)
  }
  page.on('response', onResponse)
  await visit()
  await page.waitForLoadState('load')
  await page.evaluate(() => new Promise<void>((resolve) => requestIdleCallback(() => resolve())))
  page.off('response', onResponse)
  return Promise.all(scripts.map((response) => response.text().catch(() => '')))
}

/** Whether a drawn box lies inside a 375-pixel screen. */
const insidePhone = (box: { readonly x: number; readonly width: number } | null): boolean =>
  box !== null && box.x >= 0 && box.x + box.width <= 375

test.describe('US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS: a colour, a password and rich text', () => {
  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-001: a colour question, standalone or bound to a color column, is a text box named by its label holding #rrggbb with a colour picker beside it named “{label}, colour picker” that fills the box, and the colour picked is stored as #rrggbb in lower case',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form
      await startServerWithSchema(clubApp(), { freshDatabase: true })

      // WHEN: an applicant opens it
      await page.goto('/forms/join-the-club')

      // THEN: each colour question is a text box named by its label, empty,
      // with a colour picker beside it
      const favourite = page.getByLabel('Favourite colour', { exact: true })
      const badge = page.getByLabel('Badge colour', { exact: true })
      await expect(favourite).toHaveAttribute('type', 'text')
      await expect(badge).toHaveAttribute('type', 'text')
      await expect(favourite).toHaveValue('')
      const favouritePicker = page.getByLabel('Favourite colour, colour picker')
      const badgePicker = page.getByLabel('Badge colour, colour picker')
      await expect(favouritePicker).toHaveAttribute('type', 'color')
      await expect(badgePicker).toHaveAttribute('type', 'color')

      // WHEN: she picks a teal on the first picker, and types a plum in the second box
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await favouritePicker.fill('#0f766e')
      await badge.fill('#7e22ce')

      // THEN: the picker filled its box
      await expect(favourite).toHaveValue('#0f766e')

      // WHEN: she sends
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // AND: a client sends the same colours written in capitals
      const sent = await request.post(JOIN, {
        data: { email: 'marc.olivier@example.org', favourite_colour: '#0F766E', accent: '#7E22CE' },
      })
      expect(sent.status()).toBe(201)

      // THEN: both rows hold the colours as #rrggbb in lower case
      expect(
        (await executeQuery('SELECT email, favourite_colour, accent FROM members ORDER BY id')).rows
      ).toEqual([
        { email: 'ines.garnier@example.org', favourite_colour: '#0f766e', accent: '#7e22ce' },
        { email: 'marc.olivier@example.org', favourite_colour: '#0f766e', accent: '#7e22ce' },
      ])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-002: a colour that is not #rrggbb, a name, a short hex, an rgb() call, is refused with 400 naming the question, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form
      await startServerWithSchema(clubApp(), { freshDatabase: true })

      // WHEN: a client sends each colour that is not one
      for (const accent of ['teal', '#0f7', '#0f766', 'rgb(15, 118, 110)', '#0f766eZZ']) {
        const refused = await request.post(JOIN, {
          data: { email: 'marc.olivier@example.org', accent },
        })

        // THEN: it is refused, naming the question
        expect(refused.status(), accent).toBe(400)
        const body = (await refused.json()) as {
          fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
        }
        expect(body.fieldErrors, accent).toContainEqual({
          name: 'accent',
          message: 'Badge colour: choose a colour',
        })
      }

      // AND: nothing was stored
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // WHEN (control): the client sends a colour
      const kept = await request.post(JOIN, {
        data: { email: 'marc.olivier@example.org', accent: '#7e22ce' },
      })

      // THEN: it is stored
      expect(kept.status()).toBe(201)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-003: a password question hides what is typed, asks the browser for a new password, and its write-only column holds a one-way hash of the answer, never the answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form, its portal password written to a write-only column
      await startServerWithSchema(clubApp(), { freshDatabase: true })
      const password = freshPassword()

      // WHEN: an applicant opens it
      await page.goto('/forms/join-the-club')

      // THEN: the password question hides what is typed and asks for a new password
      const pin = page.getByLabel('Choose a portal password')
      await expect(pin).toHaveAttribute('type', 'password')
      await expect(pin).toHaveAttribute('autocomplete', 'new-password')

      // WHEN: she chooses a password and sends
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await pin.fill(password)
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: the column holds an Argon2id hash that verifies against her answer
      const stored = (
        await executeQuery(
          `SELECT portal_pin FROM members WHERE email = 'ines.garnier@example.org'`
        )
      ).rows[0] as { portal_pin: string | null }
      expect(stored.portal_pin).toMatch(/^\$argon2id\$/)
      expect(stored.portal_pin).not.toContain(password)
      expect(await Bun.password.verify(password, stored.portal_pin!)).toBe(true)

      // AND (control): another password does not verify against it
      expect(await Bun.password.verify(`${password}-x`, stored.portal_pin!)).toBe(false)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-004: a password answer is read back by no road: the records API, the console’s revealed submission, the CSV export, an automation started by the form and its run history hold `***` or nothing, and no stored row anywhere holds the answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the club's membership form, and an automation the form starts that
      // copies the answers it is handed into an audit table
      await startServerWithSchema(
        clubApp(
          {},
          {
            automations: [
              {
                name: 'audit-join',
                trigger: { type: 'form' as const, form: 'join-the-club' },
                actions: [
                  {
                    name: 'copy',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'join_audit',
                      data: {
                        email: '{{trigger.data.email}}',
                        pin_seen: '{{trigger.data.portal_pin}}',
                      },
                    },
                  },
                ],
              },
            ],
          }
        ),
        {
          mode: 'spawn',
          freshDatabase: true,
          env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
        }
      )
      const password = freshPassword()

      // WHEN: an applicant sends the form with her password
      const sent = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', portal_pin: password },
      })
      expect(sent.status()).toBe(201)
      const { submissionId } = (await sent.json()) as { submissionId: string }

      // THEN: the automation it started was handed `***`
      await expect
        .poll(async () => (await executeQuery('SELECT email, pin_seen FROM join_audit')).rows)
        .toEqual([{ email: 'ines.garnier@example.org', pin_seen: '***' }])

      // WHEN: an administrator reads the record, the revealed submission and the export
      await createAuthenticatedAdmin()
      const records = await request.get('/api/tables/members/records')
      const revealed = await request.get(
        `/api/admin/forms/join-the-club/submissions/${submissionId}?reveal=true`
      )
      const exported = await request.get(
        '/api/admin/forms/join-the-club/submissions/export?format=csv'
      )

      // THEN: none holds the password, and the revealed submission holds `***` in its place
      for (const [road, answer] of [
        ['records API', records],
        ['revealed submission', revealed],
        ['CSV export', exported],
      ] as const) {
        expect(answer.status(), road).toBe(200)
        const text = await answer.text()
        expect(text, road).not.toContain(password)
        expect(text, road).not.toContain('$argon2id$')
      }
      const body = ((await revealed.json()) as { body?: Record<string, unknown> }).body
      expect(body?.portal_pin).toBe('***')

      // AND (control): the revealed submission holds her email as she typed it
      expect(body?.email).toBe('ines.garnier@example.org')

      // AND: no stored row of any table, the ledger, the run history and the
      // activity log included, holds the password
      expect(await tablesHolding(executeQuery, password)).toEqual([])

      // AND (control): the same sweep finds her email, in the record and the ledger at least
      const holdingEmail = await tablesHolding(executeQuery, 'ines.garnier@example.org')
      expect(holdingEmail).toContain('public.members')
      expect(holdingEmail).toContain('system.form_submissions')
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-005: a password question on a form writing no table, one whose column is not write-only or not a single-line text column, one prefilled, recalled in a message or named by revealWriteOnly is refused when the config is read, naming the form and the question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the password question placed each a wrong way
      const readableMembers = {
        ...membersTable,
        fields: membersTable.fields.map((field) =>
          field.name === 'portal_pin'
            ? { id: 5, name: 'portal_pin', type: 'single-line-text' as const }
            : field
        ),
      }
      const numericPin = {
        ...membersTable,
        fields: membersTable.fields.map((field) =>
          field.name === 'portal_pin'
            ? { id: 5, name: 'portal_pin', type: 'long-text' as const, writeOnly: true }
            : field
        ),
      }
      const wrong: ReadonlyArray<AppEncoded> = [
        clubApp({
          submitTo: { storeSubmission: true },
          fields: [
            {
              kind: 'standalone' as const,
              name: 'email',
              inputType: 'email' as const,
              label: 'Email',
            },
            {
              kind: 'standalone' as const,
              name: 'portal_pin',
              inputType: 'password' as const,
              label: 'Choose a portal password',
            },
          ],
        }),
        clubApp({}, { tables: [readableMembers, auditTable] }),
        clubApp({}, { tables: [numericPin, auditTable] }),
        clubApp({ prefill: { portal_pin: '$query.pin' } }),
        clubApp({
          onSuccess: { type: 'message' as const, message: 'Your password is {{portal_pin}}.' },
        }),
        clubApp(
          {},
          {
            automations: [
              {
                name: 'read-pins',
                trigger: {
                  type: 'manual' as const,
                  requiredRole: 'admin',
                  revealWriteOnly: ['members.portal_pin'],
                },
                actions: [
                  {
                    name: 'list',
                    type: 'record' as const,
                    operator: 'list' as const,
                    props: { table: 'members' },
                  },
                ],
              },
            ],
          }
        ),
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the question
      for (const app of wrong)
        await expect(startServerWithSchema(app)).rejects.toThrow(/join-the-club[\s\S]*portal_pin/)

      // AND (control): the form as the club declared it boots
      await startServerWithSchema(clubApp())
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-006: without JavaScript a password is posted and stored as its hash, and a post refused for another answer draws the form again with every answer kept but the password',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form, and a browser running no script
      const { url } = await startServerWithSchema(clubApp(), { freshDatabase: true })
      const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
      const page = await context.newPage()
      const password = freshPassword()

      // WHEN: an applicant sends it with her password but no email
      await page.goto('/forms/join-the-club')
      await page.getByLabel('Badge colour', { exact: true }).fill('#7e22ce')
      await page.getByLabel('Choose a portal password').fill(password)
      // The browser's own check would stop a missing email before the server reads it.
      await page
        .locator('form[data-form-name="join-the-club"]')
        .evaluate((form) => form.setAttribute('novalidate', ''))
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the form is drawn again, her colour kept and the password box empty
      await expect(page.getByLabel('Badge colour', { exact: true })).toHaveValue('#7e22ce')
      await expect(page.getByLabel('Choose a portal password')).toHaveValue('')
      expect(await page.content()).not.toContain(password)

      // WHEN: she adds her email, types the password again and sends
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await page.getByLabel('Choose a portal password').fill(password)
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: her row holds the hash of her password
      const stored = (await executeQuery('SELECT portal_pin FROM members')).rows[0] as {
        portal_pin: string
      }
      expect(await Bun.password.verify(password, stored.portal_pin)).toBe(true)
      await context.close()
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-007: a rich-text answer is stored cleaned by the one sanitizer, in its record and on the submission ledger alike: its script, its event attributes and its javascript: link are removed, and its bold text and list are kept',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form
      await startServerWithSchema(clubApp(), { freshDatabase: true })

      // WHEN: a client sends a cover letter carrying markup that would run
      const sent = await request.post(JOIN, {
        data: {
          email: 'ines.garnier@example.org',
          cover_letter:
            '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li></ul>' +
            '<script>window.__ran = 1</script>' +
            '<img id="planted" src="/x.png" onerror="window.__ran = 2">' +
            '<a href="javascript:window.__ran = 3">my bakery</a>',
        },
      })
      expect(sent.status()).toBe(201)

      // THEN: the letter stored in her record and on the ledger holds no script,
      // no event attribute and no javascript: link
      const { cover_letter: record } = (await executeQuery('SELECT cover_letter FROM members'))
        .rows[0] as { cover_letter: string }
      const { letter: ledger } = (
        await executeQuery(
          `SELECT data->>'cover_letter' AS letter FROM system.form_submissions WHERE form_name = 'join-the-club'`
        )
      ).rows[0] as { letter: string }
      for (const [store, letter] of [
        ['record', record],
        ['ledger', ledger],
      ] as const) {
        expect(letter, store).not.toContain('<script')
        expect(letter, store).not.toContain('onerror')
        expect(letter, store).not.toContain('javascript:')

        // AND (control): the bold text, the list and the link's words are kept
        expect(letter, store).toContain('<strong>love</strong>')
        expect(letter, store).toContain('<li>Sourdough</li>')
        expect(letter, store).toContain('my bakery')
      }
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-008: a stored rich-text answer is cleaned by the one sanitizer again before it is drawn, so a letter the ledger kept with markup that runs opens in the edit link without that markup and with its bold text',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form, editable for a day, and an applicant's letter
      await startServerWithSchema(clubApp({ editAfterSubmit: { window: '24h' } }), {
        freshDatabase: true,
      })
      const sent = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: '<p>I love rye.</p>' },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { editUrl: string }

      // AND: the ledger's copy of her letter holds markup that would run, written there
      // by the test
      await executeQuery(
        `UPDATE system.form_submissions SET data = jsonb_set(data::jsonb, '{cover_letter}', to_jsonb($1::text)) WHERE form_name = 'join-the-club'`,
        [
          '<p>I <strong>love</strong> rye.</p><img id="planted" src="/x.png" onerror="window.__ran = 2"><script id="smuggled">window.__ran = 1</script>',
        ]
      )

      // WHEN: she opens her edit link
      await page.goto(editUrl)
      const letter = page.getByLabel('Why do you want to join?')
      await expect(letter).toBeVisible()

      // THEN: the letter drawn again holds neither the script nor the event attribute
      const drawn = await letter.evaluate((element) =>
        element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
          ? element.value
          : element.innerHTML
      )
      expect(drawn).not.toContain('onerror')
      expect(drawn).not.toContain('<script')

      // AND (control): its bold text is drawn again
      expect(drawn).toContain('<strong>love</strong>')

      // AND: nothing of it was created in the page, and nothing ran
      await expect(page.locator('#planted')).toHaveCount(0)
      await expect(page.locator('#smuggled')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __ran?: number }).__ran)).toBe(undefined)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-009: an optional colour question left alone stores nothing, bound to a color column or standalone, and a required one left empty stops the form under its field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's membership form, both colours optional
      await startServerWithSchema(clubApp(), { freshDatabase: true })

      // WHEN: an applicant sends it without touching either colour
      await page.goto('/forms/join-the-club')
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: her row holds no colour at all
      expect(
        (await executeQuery('SELECT email, favourite_colour, accent FROM members')).rows
      ).toEqual([{ email: 'ines.garnier@example.org', favourite_colour: null, accent: null }])

      // GIVEN: the same form, its favourite colour required
      await startServerWithSchema(
        clubApp({
          fields: [
            { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
            {
              kind: 'table-field' as const,
              column: 'favourite_colour',
              label: 'Favourite colour',
              required: true,
            },
          ],
        }),
        { freshDatabase: true }
      )

      // WHEN: an applicant sends it without choosing a colour
      await page.goto('/forms/join-the-club')
      await page.getByLabel('Email').fill('marc.olivier@example.org')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the form stops under the colour question, and nothing is stored
      await expect(page.locator('[data-field-error="favourite_colour"]')).toBeVisible()
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // WHEN (control): she chooses a colour and sends again
      await page.getByLabel('Favourite colour, colour picker').fill('#0f766e')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: it is stored
      await expect(page.getByText('Welcome to the club.')).toBeVisible()
      expect((await executeQuery('SELECT favourite_colour FROM members')).rows).toEqual([
        { favourite_colour: '#0f766e' },
      ])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-010: on a multi-step form a password typed on its first step is listed by no row of the review and written nowhere in the page, and still reaches her row as its hash when she sends from the review',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form in two steps ending on a review, the password on the first
      await startServerWithSchema(steppedClubApp(), { freshDatabase: true })
      const password = freshPassword()

      // WHEN: an applicant gives her email and password, moves on, picks a badge colour and reviews
      await page.goto('/forms/join-the-club')
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await page.getByLabel('Choose a portal password').fill(password)
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Badge colour', { exact: true }).fill('#7e22ce')
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: the review lists her email and her colour
      const review = page.getByRole('region', { name: 'Review your answers' })
      await expect(review).toContainText('ines.garnier@example.org')
      await expect(review).toContainText('#7e22ce')

      // AND: no row of it names the password question, and the page holds the password nowhere
      await expect(review).not.toContainText('Choose a portal password')
      await expect(review).not.toContainText(password)
      expect(await page.content()).not.toContain(password)

      // WHEN: she sends from the review
      await review.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: her row holds the hash of the password she typed on the first step
      const stored = (await executeQuery('SELECT portal_pin FROM members')).rows[0] as {
        portal_pin: string | null
      }
      expect(stored.portal_pin).toMatch(/^\$argon2id\$/)
      expect(await Bun.password.verify(password, stored.portal_pin!)).toBe(true)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-011: a multi-step form’s step draft keeps no password: a caller walking the steps without the form’s script, who sends the password on the first step only, files a row holding no hash, while the email of that step still reaches the row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form in two steps, walked by a client that keeps cookies and runs no script
      await startServerWithSchema(steppedClubApp(), { freshDatabase: true })
      const password = freshPassword()

      // WHEN: it sends the first step with an email and a password
      const advanced = await request.post('/api/forms/join-the-club/steps/account/advance', {
        data: { email: 'ines.garnier@example.org', portal_pin: password },
      })
      expect(advanced.status()).toBe(200)

      // AND: it files the form with the second step's answer alone
      const filed = await request.post(JOIN, { data: { accent: '#7e22ce' } })
      expect(filed.status()).toBe(201)

      // THEN: the row holds the email the first step carried (control) and no hash
      expect((await executeQuery('SELECT email, accent, portal_pin FROM members')).rows).toEqual([
        { email: 'ines.garnier@example.org', accent: '#7e22ce', portal_pin: null },
      ])

      // AND: no stored row anywhere holds the password
      expect(await tablesHolding(executeQuery, password)).toEqual([])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-012: a password question recalled with {{name}} in another question’s label, in a help text or in a step’s title is refused when the config is read, naming the form and the question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the stepped club form recalling the password each a different way
      const withLetter = (letter: Record<string, unknown>) =>
        steppedClubApp({
          fields: [
            { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
            {
              kind: 'standalone' as const,
              name: 'portal_pin',
              inputType: 'password' as const,
              label: 'Choose a portal password',
            },
            {
              kind: 'table-field' as const,
              column: 'cover_letter',
              label: 'Why do you want to join?',
              ...letter,
            },
          ],
          steps: [
            { id: 'account', title: 'Your account', fields: ['email', 'portal_pin'] },
            { id: 'about', title: 'About you', fields: ['cover_letter'] },
          ],
        })
      const wrong: ReadonlyArray<AppEncoded> = [
        withLetter({ label: 'Why do you want to join, {{portal_pin}}?' }),
        withLetter({ helpText: 'We noted {{portal_pin}}.' }),
        steppedClubApp({
          steps: [
            { id: 'account', title: 'Your account', fields: ['email', 'portal_pin'] },
            {
              id: 'about',
              title: 'About you, {{ portal_pin }}',
              fields: ['favourite_colour', 'accent', 'cover_letter'],
            },
          ],
        }),
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the question
      for (const app of wrong)
        await expect(startServerWithSchema(app)).rejects.toThrow(/join-the-club[\s\S]*portal_pin/)

      // AND (control): a step title recalling the email boots
      await startServerWithSchema(
        steppedClubApp({
          steps: [
            { id: 'account', title: 'Your account', fields: ['email', 'portal_pin'] },
            {
              id: 'about',
              title: 'About you, {{email}}',
              fields: ['favourite_colour', 'accent', 'cover_letter'],
            },
          ],
        })
      )
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-013: a password question given a default value is refused when the config is read, and an answer longer than 128 characters is refused with 400 naming the question while one of 128 is kept',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the password question given a default read from the page's address
      const defaulted = clubApp({
        fields: [
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
          {
            kind: 'standalone' as const,
            name: 'portal_pin',
            inputType: 'password' as const,
            label: 'Choose a portal password',
            defaultValue: '$query.pin',
          },
        ],
      })

      // WHEN: it is read
      // THEN: it is refused, naming the form and the question
      await expect(startServerWithSchema(defaulted)).rejects.toThrow(
        /join-the-club[\s\S]*portal_pin/
      )

      // GIVEN: the form as the club declared it
      await startServerWithSchema(clubApp(), { freshDatabase: true })
      const long = freshPassword().padEnd(129, 'x')

      // WHEN: a client sends a password of 129 characters
      const refused = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', portal_pin: long },
      })

      // THEN: it is refused, naming the question, and nothing is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as {
        fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      expect(body.fieldErrors).toContainEqual({
        name: 'portal_pin',
        message: 'Choose a portal password must be at most 128 characters long',
      })
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // WHEN (control): it sends one of 128 characters
      const kept = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', portal_pin: long.slice(0, 128) },
      })

      // THEN: it is kept as its hash
      expect(kept.status()).toBe(201)
      const stored = (await executeQuery('SELECT portal_pin FROM members')).rows[0] as {
        portal_pin: string
      }
      expect(await Bun.password.verify(long.slice(0, 128), stored.portal_pin)).toBe(true)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-014: a rich-text answer is cleaned in the form drawn again after a refused post without JavaScript, and in the ledger row of a submission held as spam, which keeps `***` for the password',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form with its honeypot, and a browser running no script
      const { url } = await startServerWithSchema(clubApp({}), {
        freshDatabase: true,
      })
      const letter =
        '<p>I <strong>love</strong> rye.</p><img id="planted" src="/x.png" onerror="window.__ran = 2">'
      const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
      const page = await context.newPage()

      // WHEN: an applicant sends her letter without her email
      await page.goto('/forms/join-the-club')
      await page.getByLabel('Why do you want to join?').fill(letter)
      await page
        .locator('form[data-form-name="join-the-club"]')
        .evaluate((form) => form.setAttribute('novalidate', ''))
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the letter drawn again holds no event attribute, and keeps its bold text
      const drawn = await page
        .getByLabel('Why do you want to join?')
        .evaluate((element) =>
          element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
            ? element.value
            : element.innerHTML
        )
      expect(drawn).not.toContain('onerror')
      expect(drawn).toContain('<strong>love</strong>')
      await context.close()

      // WHEN: a robot fills the honeypot and sends a letter and a password
      const password = freshPassword()
      const spam = await request.post(JOIN, {
        data: {
          email: 'robot@example.org',
          cover_letter: `${letter}<script>window.__ran = 1</script>`,
          portal_pin: password,
          _hp: 'I am a robot',
        },
      })
      expect(spam.status()).toBe(400)

      // THEN: its ledger row holds the letter cleaned and `***` for the password
      const { status, kept, pin } = (
        await executeQuery(
          `SELECT status, data->>'cover_letter' AS kept, data->>'portal_pin' AS pin FROM system.form_submissions WHERE form_name = 'join-the-club'`
        )
      ).rows[0] as { status: string; kept: string; pin: string | null }
      expect(status).toBe('spam')
      expect(kept).not.toContain('onerror')
      expect(kept).not.toContain('<script')
      expect(kept).toContain('<strong>love</strong>')
      expect(pin).toBe('***')
      expect(await tablesHolding(executeQuery, password)).toEqual([])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-015: a rich-text question bound to a column is a multi-line text box named by its label with a toolbar named « Formatting » holding Bold, Italic, Bullet list, Ordered list and Link and no Image, and a word made bold with the toolbar is stored as <strong>',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form asking a cover letter, its column naming no toolbar
      await startServerWithSchema(letterApp(), { freshDatabase: true })

      // WHEN: an applicant opens the form
      await page.goto('/forms/join-the-club')

      // THEN: the letter is a multi-line text box named by its label
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')

      // AND: its toolbar offers the five actions a form gives a respondent, and no image
      expect(await toolbarActions(page)).toEqual(['bold', 'italic', 'list', 'ordered-list', 'link'])
      await expect(page.getByRole('button', { name: 'Image' })).toHaveCount(0)

      // WHEN: she writes her letter, making one word bold with the toolbar, and sends it
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await editor.click()
      await page.keyboard.type('I love ')
      await page.getByRole('button', { name: 'Bold' }).click()
      await page.keyboard.type('rye')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: her record holds the bold word as <strong>, in a paragraph
      const { cover_letter: letter } = (await executeQuery(`SELECT cover_letter FROM members`))
        .rows[0] as { cover_letter: string }
      expect(letter).toContain('<strong>rye</strong>')
      expect(letter).toMatch(/^<p>I love <strong>rye<\/strong><\/p>$/)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-016: a column naming its own toolbar is asked with those actions less image and table, in the engine’s order, and the editor’s slash menu offers no image and no table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the letter column naming a toolbar that holds an image and a table
      await startServerWithSchema(
        letterApp({ toolbar: ['table', 'link', 'image', 'heading', 'bold'] }),
        { freshDatabase: true }
      )

      // WHEN: an applicant opens the form
      await page.goto('/forms/join-the-club')
      await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')

      // THEN: the toolbar holds the column's actions less the image and the table, in the engine's order
      expect(await toolbarActions(page)).toEqual(['bold', 'heading', 'link'])

      // WHEN: she opens the editor's slash menu
      await letterEditor(page).click()
      await page.keyboard.type('/')

      // THEN: it offers a heading (control) and neither an image nor a table
      const menu = page.getByRole('listbox')
      await expect(menu.getByRole('option', { name: 'Heading' })).toBeVisible()
      await expect(menu.getByRole('option', { name: 'Image' })).toHaveCount(0)
      await expect(menu.getByRole('option', { name: 'Table' })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-017: with the keyboard alone a respondent reaches the editor with Tab, makes a word bold with Control+B, sees Bold pressed, leaves the editor with Tab and sends the form, and her bold word is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form asking a cover letter
      await startServerWithSchema(letterApp(), { freshDatabase: true })
      await page.goto('/forms/join-the-club')
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')

      // WHEN: an applicant types her email and presses Tab until the letter has the focus
      await page.getByLabel('Email').fill('marc.olivier@example.org')
      const inEditor = () =>
        page.evaluate(() => document.activeElement?.getAttribute('aria-multiline') === 'true')
      for (let presses = 0; presses < 12 && !(await inEditor()); presses++) {
        await page.keyboard.press('Tab')
      }

      // THEN: the letter has the focus, reached by the keyboard alone
      await expect(editor).toBeFocused()

      // WHEN: she types, turns bold on with Control+B and types the bold word
      await page.keyboard.type('Sourdough is ')
      await page.keyboard.press('ControlOrMeta+b')
      await page.keyboard.type('life')

      // THEN: the toolbar's Bold button says it is pressed
      await expect(page.getByRole('button', { name: 'Bold' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )

      // WHEN: she presses Tab
      await page.keyboard.press('Tab')

      // THEN: the focus has left the editor; the editor keeps no Tab of its own
      await expect(editor).not.toBeFocused()
      expect(await editor.innerText()).not.toContain('\t')

      // WHEN: she moves to the submit button with Tab and presses Enter
      const submit = page.getByRole('button', { name: 'Submit' })
      for (let presses = 0; presses < 12; presses++) {
        if (await submit.evaluate((button) => button === document.activeElement)) break
        await page.keyboard.press('Tab')
      }
      await expect(submit).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByText('Welcome to the club.')).toBeVisible()

      // THEN: her bold word reached her record
      const { cover_letter: letter } = (await executeQuery('SELECT cover_letter FROM members'))
        .rows[0] as { cover_letter: string }
      expect(letter).toContain('<strong>life</strong>')
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-018: without JavaScript a rich-text question is a text area named by its label, and a plain answer of two paragraphs, a line break, an ampersand and a less-than sign is stored as two escaped paragraphs with a line break',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form, opened in a browser running no script
      const { url } = await startServerWithSchema(letterApp(), { freshDatabase: true })
      const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
      const page = await context.newPage()
      await page.goto('/forms/join-the-club')

      // THEN: the letter is a text area, named by its label
      const letter = page.getByLabel('Why do you want to join?', { exact: true })
      expect(await letter.evaluate((element) => element.tagName)).toBe('TEXTAREA')

      // WHEN: she writes two paragraphs, the second on two lines, and posts the form
      await page.getByLabel('Email').fill('lea.martin@example.org')
      await letter.fill('I bake rye & spelt.\n\nOven: 250 °C < 300 °C\nevery morning')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('Welcome to the club.')).toBeVisible()
      await context.close()

      // THEN: her record holds two paragraphs, escaped, the second keeping its line break
      const { cover_letter: stored } = (await executeQuery('SELECT cover_letter FROM members'))
        .rows[0] as { cover_letter: string }
      expect(stored).toMatch(
        /^<p>I bake rye &amp; spelt\.<\/p><p>Oven: 250 °C &lt; 300 °C<br\s*\/?>every morning<\/p>$/
      )
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-019: a form without a rich-text question downloads no script carrying the editor, while a form asking one downloads it once the page is drawn',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the club's membership form asking a cover letter, and its newsletter
      // form asking an email only
      const club = letterApp()
      const { url } = await startServerWithSchema(
        {
          ...club,
          forms: [
            ...(club.forms ?? []),
            {
              id: 2,
              name: 'newsletter',
              title: 'The bakery newsletter',
              submitTo: { table: 'members' },
              fields: [
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: a visitor opens the membership form, touching nothing
      const forLetter = await scriptsDownloadedBy(page, async () => {
        await page.goto('/forms/join-the-club')
        await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')
      })

      // THEN: one of the scripts it downloaded carries the editor
      expect(forLetter.some((body) => body.includes('ProseMirror'))).toBe(true)

      // WHEN: a visitor opens the newsletter form in a fresh page
      const fresh = await page.context().newPage()
      const forNewsletter = await scriptsDownloadedBy(fresh, async () => {
        await fresh.goto(`${url}/forms/newsletter`)
        await expect(fresh.getByLabel('Email')).toBeVisible()
      })

      // THEN: it downloaded scripts (control), and none carries the editor
      expect(forNewsletter.length).toBeGreaterThan(0)
      expect(forNewsletter.filter((body) => body.includes('ProseMirror'))).toEqual([])
      await fresh.close()
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-020: at 375 pixels wide the editor, its toolbar and every one of its buttons stay inside the screen and the page does not scroll sideways',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the letter column offering every action a form allows
      await startServerWithSchema(
        letterApp({
          toolbar: [
            'bold',
            'italic',
            'strike',
            'heading',
            'list',
            'ordered-list',
            'code-block',
            'blockquote',
            'link',
            'horizontal-rule',
          ],
        }),
        { freshDatabase: true }
      )

      // WHEN: an applicant opens the form on a 375-pixel phone
      await page.setViewportSize({ width: 375, height: 800 })
      await page.goto('/forms/join-the-club')
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')

      // THEN: the page does not scroll sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        375
      )

      // AND: the editor and each of the ten buttons lie inside the screen
      expect(insidePhone(await editor.boundingBox())).toBe(true)
      const buttons = page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button')
      await expect(buttons).toHaveCount(10)
      for (const button of await buttons.all()) {
        expect(
          insidePhone(await button.boundingBox()),
          (await button.getAttribute('aria-label')) ?? ''
        ).toBe(true)
      }
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-021: on the French page the toolbar is named « Mise en forme » and its buttons « Gras », « Italique », « Liste à puces », « Liste numérotée » and « Lien »',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the club's form in English and French
      await startServerWithSchema(
        { ...letterApp(), languages: englishAndFrench },
        {
          freshDatabase: true,
        }
      )

      // WHEN: an applicant opens the French page
      await page.goto('/forms/join-the-club?lang=fr')
      await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')

      // THEN: the toolbar and its buttons are named in French
      const toolbar = page.getByRole('toolbar', { name: 'Mise en forme' })
      await expect(toolbar).toBeVisible()
      expect(
        await toolbar
          .getByRole('button')
          .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
      ).toEqual(['Gras', 'Italique', 'Liste à puces', 'Liste numérotée', 'Lien'])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-022: an answer longer than its column’s maxLength, counted on its cleaned HTML, is refused with 400 « Why do you want to join? must be at most 2000 characters long » and nothing is stored, while one of exactly 2000 characters, or longer only by markup the sanitizer removes, is kept',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the letter column bounded at 2,000 characters
      await startServerWithSchema(letterApp({ maxLength: 2000 }), { freshDatabase: true })

      // WHEN: a client sends a letter of 2,001 characters
      const refused = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(2001) },
      })

      // THEN: it is refused, naming the question and the bound, and nothing is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as {
        fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      expect(body.fieldErrors).toContainEqual({
        name: 'cover_letter',
        message: 'Why do you want to join? must be at most 2000 characters long',
      })
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // WHEN (limit): a letter of exactly 2,000 characters
      const exact = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(2000) },
      })

      // THEN: it is kept as sent
      expect(exact.status()).toBe(201)

      // WHEN (limit): a letter of 2,000 characters once a script the sanitizer removes is gone
      const padded = await request.post(JOIN, {
        data: {
          email: 'marc.olivier@example.org',
          cover_letter: `${letterOfLength(2000)}<script>window.__ran = 1</script>`,
        },
      })

      // THEN: it is kept, the script counting for nothing
      expect(padded.status()).toBe(201)
      expect(
        (
          await executeQuery(
            'SELECT length(cover_letter)::int AS length FROM members ORDER BY email'
          )
        ).rows
      ).toEqual([{ length: 2000 }, { length: 2000 }])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-023: a rich-text answer to a column with no maxLength is kept at 100,000 characters and refused with 400 naming the question at 100,001',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form, its letter column declaring no bound
      await startServerWithSchema(letterApp(), { freshDatabase: true })

      // WHEN: a client sends a letter of 100,001 characters
      const refused = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(100_001) },
      })

      // THEN: it is refused, naming the question and the form's ceiling, and nothing is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as {
        fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      expect(body.fieldErrors).toContainEqual({
        name: 'cover_letter',
        message: 'Why do you want to join? must be at most 100000 characters long',
      })
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // WHEN (limit): a letter of exactly 100,000 characters
      const kept = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(100_000) },
      })

      // THEN: it is kept whole
      expect(kept.status()).toBe(201)
      expect(
        (await executeQuery('SELECT length(cover_letter)::int AS length FROM members')).rows
      ).toEqual([{ length: 100_000 }])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-024: an editor left empty stores nothing for an optional question, and for a required one stops the form under its field with « This field is required », the error joined to the editor, the server refusing an empty <p></p> with 400',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form, its letter required
      await startServerWithSchema(letterApp({}, { required: true }), { freshDatabase: true })

      // WHEN: an applicant sends it with her email and an untouched letter
      await page.goto('/forms/join-the-club')
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')
      await page.getByLabel('Email').fill('ines.garnier@example.org')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the form stops under the letter with the form's words, joined to the editor
      const error = page.locator('[data-field-error="cover_letter"]')
      await expect(error).toHaveText('This field is required')
      await expect(error).toHaveAttribute('id', /.+/)
      const errorId = (await error.getAttribute('id')) ?? ''
      await expect(editor).toHaveAttribute(
        'aria-describedby',
        new RegExp(`(^|\\s)${errorId}(\\s|$)`)
      )
      await expect(editor).toHaveAttribute('aria-invalid', 'true')

      // WHEN: a client sends the letter as an empty paragraph, as an untouched editor holds it
      const refused = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: '<p></p>' },
      })

      // THEN: the server refuses it as unanswered, and nothing is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as {
        fieldErrors?: ReadonlyArray<{ readonly name: string }>
      }
      expect(body.fieldErrors?.map((field) => field.name)).toContain('cover_letter')
      expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
        { count: 0 },
      ])

      // GIVEN: the same form, its letter optional
      await startServerWithSchema(letterApp(), { freshDatabase: true })

      // WHEN: a client sends a letter holding an empty line only
      const blank = await request.post(JOIN, {
        data: { email: 'marc.olivier@example.org', cover_letter: '<p><br></p>' },
      })

      // THEN: the row is kept, its letter holding nothing
      expect(blank.status()).toBe(201)
      expect((await executeQuery('SELECT email, cover_letter FROM members')).rows).toEqual([
        { email: 'marc.olivier@example.org', cover_letter: null },
      ])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-025: a standalone rich-text question on a form writing no table is asked with the editor and keeps its answer cleaned on the submission ledger',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a form writing no table that asks a motivation in rich text
      await startServerWithSchema(clubApp(bakeOff), { freshDatabase: true })

      // WHEN: a baker writes her motivation with a bold word and sends it
      await page.goto('/forms/bake-off')
      const editor = page.getByRole('textbox', { name: 'Your motivation', exact: true })
      await expect(editor).toHaveAttribute('aria-multiline', 'true')
      await editor.click()
      await page.keyboard.type('I bake ')
      await page.getByRole('button', { name: 'Bold' }).click()
      await page.keyboard.type('every day')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByText('See you at the bake-off.')).toBeVisible()

      // AND: a client sends a motivation carrying a script
      const sent = await request.post('/api/forms/bake-off/submissions', {
        data: { motivation: '<p><em>Rye</em></p><script>window.__ran = 1</script>' },
      })
      expect(sent.status()).toBe(201)

      // THEN: the ledger keeps both, cleaned, the formatting kept
      const kept = (
        await executeQuery(
          `SELECT data->>'motivation' AS motivation FROM system.form_submissions WHERE form_name = 'bake-off' ORDER BY submitted_at`
        )
      ).rows as ReadonlyArray<{ motivation: string }>
      expect(kept.map(({ motivation }) => motivation)).toEqual([
        '<p>I bake <strong>every day</strong></p>',
        '<p><em>Rye</em></p>',
      ])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-026: a standalone rich-text question whose column is not a rich-text column, or graded by the quiz, is refused when the config is read, naming the form and the question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a rich-text question named after the club's single-line `accent` column
      const wrongColumn = clubApp({
        fields: [
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
          {
            kind: 'standalone' as const,
            name: 'accent',
            inputType: 'rich-text' as const,
            label: 'Describe your badge',
          },
        ],
      })

      // WHEN: it is read
      // THEN: it is refused, naming the form, the question and the column it must be
      await expect(startServerWithSchema(wrongColumn)).rejects.toThrow(
        /join-the-club[\s\S]*accent[\s\S]*must be a rich-text column/
      )

      // GIVEN: a quiz grading a rich-text question (refused by the quiz's own check already)
      const graded = clubApp({
        name: 'bread-quiz',
        submitTo: {},
        fields: [
          {
            kind: 'standalone' as const,
            name: 'method',
            inputType: 'rich-text' as const,
            label: 'Describe your method',
          },
        ],
        quiz: { questions: [{ name: 'method', correct: 'knead' }] },
      })

      // WHEN: it is read
      // THEN: it is refused, naming the form and the question
      await expect(startServerWithSchema(graded)).rejects.toThrow(
        /bread-quiz[\s\S]*method[\s\S]*cannot be graded/
      )

      // WHEN (control): the same question bound to the rich-text column of its name, ungraded
      const named = clubApp({
        fields: [
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
          {
            kind: 'standalone' as const,
            name: 'cover_letter',
            inputType: 'rich-text' as const,
            label: 'Why do you want to join?',
          },
        ],
      })

      // THEN: it boots
      await expect(startServerWithSchema(named, { freshDatabase: true })).resolves.toBeDefined()
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-027: the CSV export writes a rich-text answer as its text, one line per paragraph and list item, with no tag, while the revealed submission keeps the cleaned HTML',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the club's form and an applicant's letter with a paragraph and a list
      await startServerWithSchema(letterApp(), {
        freshDatabase: true,
        env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const sent = await request.post(JOIN, {
        data: {
          email: 'ines.garnier@example.org',
          cover_letter:
            '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li><li>Spelt</li></ul>',
        },
      })
      expect(sent.status()).toBe(201)
      const { submissionId } = (await sent.json()) as { submissionId: string }

      // WHEN: an administrator exports the submissions as CSV and reveals hers
      await createAuthenticatedAdmin()
      const exported = await request.get(
        '/api/admin/forms/join-the-club/submissions/export?format=csv'
      )
      const revealed = await request.get(
        `/api/admin/forms/join-the-club/submissions/${submissionId}?reveal=true`
      )

      // THEN: the CSV cell holds the letter's text, a line per paragraph and item, with no tag
      expect(exported.status()).toBe(200)
      const csv = await exported.text()
      expect(csv).toContain('"I love rye.\nSourdough\nSpelt"')
      expect(csv).not.toContain('<strong>')
      expect(csv).not.toContain('<li>')

      // AND: the revealed submission keeps the cleaned HTML
      const body = ((await revealed.json()) as { body?: Record<string, unknown> }).body
      expect(body?.cover_letter).toBe(
        '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li><li>Spelt</li></ul>'
      )
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-028: a hosted form drops every image from a rich-text answer, whatever its address, in the record, on the ledger and when the answer is drawn again, so an answer loads nothing from another host',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the club's form asking a cover letter, editable for a day
      const club = letterApp()
      await startServerWithSchema(
        { ...club, forms: [{ ...club.forms![0]!, editAfterSubmit: { window: '24h' } }] },
        { freshDatabase: true }
      )

      // WHEN: a stranger sends a letter holding an image on another host and one on the app
      const sent = await request.post(JOIN, {
        data: {
          email: 'ines.garnier@example.org',
          cover_letter:
            '<p>I <strong>love</strong> rye.</p>' +
            '<img src="https://tracker.example/pixel.png" alt="pixel">' +
            '<p><img src="/logo.png" alt="logo"></p>',
        },
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { editUrl: string }

      // THEN: neither her record nor the ledger keeps an image, and the letter's text is kept
      const { cover_letter: record } = (await executeQuery('SELECT cover_letter FROM members'))
        .rows[0] as { cover_letter: string }
      const { letter: ledger } = (
        await executeQuery(
          `SELECT data->>'cover_letter' AS letter FROM system.form_submissions WHERE form_name = 'join-the-club'`
        )
      ).rows[0] as { letter: string }
      for (const [store, letter] of [
        ['record', record],
        ['ledger', ledger],
      ] as const) {
        expect(letter, store).not.toContain('<img')
        expect(letter, store).toContain('<strong>love</strong>')
      }

      // GIVEN: an image on another host planted in her ledger copy, written there by the test
      await executeQuery(
        `UPDATE system.form_submissions SET data = jsonb_set(data::jsonb, '{cover_letter}', to_jsonb($1::text)) WHERE data->>'email' = 'ines.garnier@example.org'`,
        ['<p>Rye</p><img src="https://tracker.example/planted.png" alt="planted">']
      )

      // WHEN: she opens her edit link
      const requested: string[] = []
      page.on('request', (sentRequest) => requested.push(sentRequest.url()))
      await page.goto(editUrl)
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')

      // THEN: the letter is drawn with its text (control) and without the image,
      // and the page asked the other host for nothing
      await expect(editor).toContainText('Rye')
      await expect(page.locator('img[src*="tracker.example"]')).toHaveCount(0)
      expect(requested.filter((address) => address.includes('tracker.example'))).toEqual([])
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-029: without JavaScript a post refused for another answer draws a plain rich-text answer back exactly as she typed it, an ampersand and a less-than sign included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, startServerWithSchema }) => {
      // GIVEN: the club's form, opened in a browser running no script
      const { url } = await startServerWithSchema(letterApp(), { freshDatabase: true })
      const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
      const page = await context.newPage()
      await page.goto('/forms/join-the-club')

      // WHEN: she writes a plain letter, forgets her email and posts the form
      await page
        .getByLabel('Why do you want to join?', { exact: true })
        .fill('I bake rye & spelt at 250 °C < 300 °C.')
      await page
        .locator('form[data-form-name="join-the-club"]')
        .evaluate((form) => form.setAttribute('novalidate', ''))
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: her email is asked for (control) and her letter drawn back as she typed it
      await expect(page.locator('[data-field-error="email"]')).toBeVisible()
      await expect(page.getByLabel('Why do you want to join?', { exact: true })).toHaveValue(
        'I bake rye & spelt at 250 °C < 300 °C.'
      )
      await context.close()
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-030: a standalone rich-text question writing a column bounded at 2,000 characters takes that bound in the editor, not the form ceiling of 100,000: a paragraph of 1,993 characters draws no line under the field, and one of 2,001 characters draws it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the letter asked as a standalone rich-text question writing the
      // cover letter column, bounded at 2,000 characters
      const bounded = letterApp({ maxLength: 2000 })
      const form = bounded.forms![0]!
      await startServerWithSchema(
        {
          ...bounded,
          forms: [
            {
              ...form,
              fields: [
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                {
                  kind: 'standalone' as const,
                  name: 'cover_letter',
                  inputType: 'rich-text' as const,
                  label: 'Why do you want to join?',
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: she types a paragraph of 1,993 characters, 2,000 once written as HTML
      await page.goto('/forms/join-the-club')
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')
      await editor.click()
      await page.keyboard.insertText('a'.repeat(1993))

      // THEN (control): the editor says nothing
      const overLimit = page.locator('[data-form-error="cover_letter"]')
      await expect(overLimit).toHaveCount(0)

      // WHEN: she types eight more, 2,001 characters, far under the form ceiling of 100,000
      // (where the bound is counted exactly is APP-FORMS-RICH-COLOUR-PASSWORD-031's)
      await page.keyboard.insertText('a'.repeat(8))

      // THEN: the editor says, under the field, that the letter passes its column's bound
      await expect(overLimit).toContainText('2000')
      await expect(editor).toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-031: the editor counts the bound as the server does, on the HTML it sends: a paragraph of 1,993 characters, 2,000 once written as HTML, draws no line under a field bounded at 2,000, and one more character draws it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the letter column bounded at 2,000 characters
      await startServerWithSchema(letterApp({ maxLength: 2000 }), { freshDatabase: true })
      await page.goto('/forms/join-the-club')
      const editor = letterEditor(page)
      await expect(editor).toHaveAttribute('aria-multiline', 'true')

      // WHEN: she types a paragraph of 1,993 characters, `<p>…</p>` of 2,000
      await editor.click()
      await page.keyboard.insertText('a'.repeat(1993))

      // THEN (control): the editor says nothing, and the server keeps that letter
      const overLimit = page.locator('[data-form-error="cover_letter"]')
      await expect(overLimit).toHaveCount(0)
      const kept = await request.post(JOIN, {
        data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(2000) },
      })
      expect(kept.status()).toBe(201)

      // WHEN: she types one more character, the letter's HTML reaching 2,001
      await page.keyboard.insertText('a')

      // THEN: the editor says so under the field, as the server would refuse it
      await expect(overLimit).toContainText('2000')
      await expect(editor).toHaveAttribute('aria-invalid', 'true')
      const refused = await request.post(JOIN, {
        data: { email: 'marc.olivier@example.org', cover_letter: letterOfLength(2001) },
      })
      expect(refused.status()).toBe(400)
    }
  )

  // The file's ONE @regression test.
  test(
    'APP-FORMS-RICH-COLOUR-PASSWORD-REGRESSION: the bakery club takes a colour, a cleaned cover letter and a portal password it never reads back',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-005: a password a reader could read back is refused', async () => {
        await expect(
          startServerWithSchema(clubApp({ prefill: { portal_pin: '$query.pin' } }))
        ).rejects.toThrow(/join-the-club[\s\S]*portal_pin/)
      })

      // One boot serves every step: the club's form, editable for a day, in
      // English and French, beside a newsletter form asking an email only and
      // the bake-off's entry form writing no table, behind one declared proxy.
      // A form takes ten answers per address a minute, a refused one included,
      // so from the editor's steps on, a second member writes from her own
      // address.
      const mainClub = clubApp({
        editAfterSubmit: { window: '24h' },
      })
      const { url } = await startServerWithSchema(
        {
          ...mainClub,
          languages: englishAndFrench,
          forms: [
            ...(mainClub.forms ?? []),
            newsletterForm,
            { ...clubApp(bakeOff).forms![0]!, id: 3 },
          ],
        },
        { freshDatabase: true, mode: 'spawn', env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      const password = freshPassword()
      /** The address the second member writes from, as the declared proxy forwards it. */
      const secondMember = { 'X-Forwarded-For': '203.0.113.20' }

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-003: a colour and a password chosen in the browser', async () => {
        await page.goto('/forms/join-the-club')
        await expect(page.getByLabel('Choose a portal password')).toHaveAttribute(
          'type',
          'password'
        )
        await page.getByLabel('Email').fill('ines.garnier@example.org')
        await page.getByLabel('Badge colour', { exact: true }).fill('#7e22ce')
        await page.getByLabel('Choose a portal password').fill(password)
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Welcome to the club.')).toBeVisible()
        const stored = (await executeQuery('SELECT accent, portal_pin FROM members')).rows[0] as {
          accent: string
          portal_pin: string
        }
        expect(stored.accent).toBe('#7e22ce')
        expect(await Bun.password.verify(password, stored.portal_pin)).toBe(true)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-001, APP-FORMS-RICH-COLOUR-PASSWORD-009: a box with a picker beside it, an untouched colour storing nothing', async () => {
        await page.goto('/forms/join-the-club')
        const favourite = page.getByLabel('Favourite colour', { exact: true })
        await expect(favourite).toHaveAttribute('type', 'text')
        await expect(favourite).toHaveValue('')
        await page.getByLabel('Favourite colour, colour picker').fill('#0f766e')
        await expect(favourite).toHaveValue('#0f766e')
        await favourite.fill('')
        await page.getByLabel('Email').fill('zoe.blanc@example.org')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Welcome to the club.')).toBeVisible()
        expect(
          (
            await executeQuery(
              `SELECT favourite_colour, accent FROM members WHERE email = 'zoe.blanc@example.org'`
            )
          ).rows
        ).toEqual([{ favourite_colour: null, accent: null }])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-002: a colour that is not one is refused', async () => {
        const refused = await request.post(JOIN, {
          data: { email: 'marc.olivier@example.org', accent: 'teal' },
        })
        expect(refused.status()).toBe(400)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-004: no stored row holds the password', async () => {
        expect(await tablesHolding(executeQuery, password)).toEqual([])
        expect(await tablesHolding(executeQuery, 'ines.garnier@example.org')).toContain(
          'public.members'
        )
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-007: a rich-text answer is stored cleaned', async () => {
        await request.post(JOIN, {
          data: {
            email: 'marc.olivier@example.org',
            cover_letter:
              '<p><strong>Rye</strong></p><img src="/x.png" onerror="window.__ran = 2">',
          },
        })
        const { cover_letter: letter } = (
          await executeQuery(
            `SELECT cover_letter FROM members WHERE email = 'marc.olivier@example.org'`
          )
        ).rows[0] as { cover_letter: string }
        expect(letter).toContain('<strong>Rye</strong>')
        expect(letter).not.toContain('onerror')
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-008: a letter stored with markup that runs is drawn again without it', async () => {
        const sent = await request.post(JOIN, {
          data: { email: 'lea.martin@example.org', cover_letter: '<p>I love rye.</p>' },
        })
        const { editUrl } = (await sent.json()) as { editUrl: string }
        await executeQuery(
          `UPDATE system.form_submissions SET data = jsonb_set(data::jsonb, '{cover_letter}', to_jsonb($1::text)) WHERE data->>'email' = 'lea.martin@example.org'`,
          ['<p><strong>love</strong></p><img id="planted" src="/x.png" onerror="window.__ran = 2">']
        )
        await page.goto(editUrl)
        const drawn = await page
          .getByLabel('Why do you want to join?')
          .evaluate((element) =>
            element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
              ? element.value
              : element.innerHTML
          )
        expect(drawn).toContain('<strong>love</strong>')
        expect(drawn).not.toContain('onerror')
        await expect(page.locator('#planted')).toHaveCount(0)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-006: without JavaScript a refused post draws every answer again but the password', async () => {
        const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
        const still = await context.newPage()
        const typed = freshPassword()
        await still.goto('/forms/join-the-club')
        await still.getByLabel('Badge colour', { exact: true }).fill('#7e22ce')
        await still.getByLabel('Choose a portal password').fill(typed)
        await still
          .locator('form[data-form-name="join-the-club"]')
          .evaluate((form) => form.setAttribute('novalidate', ''))
        await still.getByRole('button', { name: 'Submit' }).click()
        await expect(still.getByLabel('Badge colour', { exact: true })).toHaveValue('#7e22ce')
        await expect(still.getByLabel('Choose a portal password')).toHaveValue('')
        expect(await still.content()).not.toContain(typed)
        await context.close()
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-014: a refused post and a row held as spam keep the letter cleaned and no password', async () => {
        const letter = '<p><strong>love</strong></p><img src="/x.png" onerror="window.__ran = 2">'
        const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
        const still = await context.newPage()
        await still.goto('/forms/join-the-club')
        await still.getByLabel('Why do you want to join?').fill(letter)
        await still
          .locator('form[data-form-name="join-the-club"]')
          .evaluate((form) => form.setAttribute('novalidate', ''))
        await still.getByRole('button', { name: 'Submit' }).click()
        const drawn = await still
          .getByLabel('Why do you want to join?')
          .evaluate((element) =>
            element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
              ? element.value
              : element.innerHTML
          )
        expect(drawn).not.toContain('onerror')
        await context.close()
        const typed = freshPassword()
        await request.post(JOIN, {
          data: { email: 'robot@example.org', cover_letter: letter, portal_pin: typed, _hp: 'x' },
        })
        const { kept, pin } = (
          await executeQuery(
            `SELECT data->>'cover_letter' AS kept, data->>'portal_pin' AS pin FROM system.form_submissions WHERE status = 'spam'`
          )
        ).rows[0] as { kept: string; pin: string }
        expect(kept).not.toContain('onerror')
        expect(pin).toBe('***')
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-013: a password of 129 characters is refused, one of 128 kept', async () => {
        const long = freshPassword().padEnd(129, 'x')
        const refused = await request.post(JOIN, {
          data: { email: 'omar.chaoui@example.org', portal_pin: long },
        })
        expect(refused.status()).toBe(400)
        const kept = await request.post(JOIN, {
          data: { email: 'omar.chaoui@example.org', portal_pin: long.slice(0, 128) },
        })
        expect(kept.status()).toBe(201)
        const stored = (
          await executeQuery(
            `SELECT portal_pin FROM members WHERE email = 'omar.chaoui@example.org'`
          )
        ).rows[0] as { portal_pin: string }
        expect(await Bun.password.verify(long.slice(0, 128), stored.portal_pin)).toBe(true)
      })

      // From here on, the second member writes, from her own address.
      await page.setExtraHTTPHeaders(secondMember)

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-015: the editor, its toolbar and a bold word stored', async () => {
        await page.goto('/forms/join-the-club')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        expect(await toolbarActions(page)).toEqual([
          'bold',
          'italic',
          'list',
          'ordered-list',
          'link',
        ])
        await expect(page.getByRole('button', { name: 'Image' })).toHaveCount(0)
        await page.getByLabel('Email').fill('paul.durand@example.org')
        await editor.click()
        await page.keyboard.type('I love ')
        await page.getByRole('button', { name: 'Bold' }).click()
        await page.keyboard.type('rye')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Welcome to the club.')).toBeVisible()
        const { cover_letter: letter } = (
          await executeQuery(
            `SELECT cover_letter FROM members WHERE email = 'paul.durand@example.org'`
          )
        ).rows[0] as { cover_letter: string }
        expect(letter).toMatch(/^<p>I love <strong>rye<\/strong><\/p>$/)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-017: the keyboard alone reaches, bolds and leaves the editor', async () => {
        await page.goto('/forms/join-the-club')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await page.getByLabel('Email').fill('chloe.petit@example.org')
        const inEditor = () =>
          page.evaluate(() => document.activeElement?.getAttribute('aria-multiline') === 'true')
        for (let presses = 0; presses < 12 && !(await inEditor()); presses++) {
          await page.keyboard.press('Tab')
        }
        await expect(editor).toBeFocused()
        await page.keyboard.type('Sourdough is ')
        await page.keyboard.press('ControlOrMeta+b')
        await page.keyboard.type('life')
        await expect(page.getByRole('button', { name: 'Bold' })).toHaveAttribute(
          'aria-pressed',
          'true'
        )
        await page.keyboard.press('Tab')
        await expect(editor).not.toBeFocused()
        expect(await editor.innerText()).not.toContain('\t')
        const submit = page.getByRole('button', { name: 'Submit' })
        for (let presses = 0; presses < 12; presses++) {
          if (await submit.evaluate((button) => button === document.activeElement)) break
          await page.keyboard.press('Tab')
        }
        await expect(submit).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.getByText('Welcome to the club.')).toBeVisible()
        const { cover_letter: letter } = (
          await executeQuery(
            `SELECT cover_letter FROM members WHERE email = 'chloe.petit@example.org'`
          )
        ).rows[0] as { cover_letter: string }
        expect(letter).toContain('<strong>life</strong>')
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-018: without JavaScript a plain letter is stored as escaped paragraphs', async () => {
        const context = await browser.newContext({
          baseURL: url,
          javaScriptEnabled: false,
          extraHTTPHeaders: secondMember,
        })
        const still = await context.newPage()
        await still.goto('/forms/join-the-club')
        const letter = still.getByLabel('Why do you want to join?', { exact: true })
        expect(await letter.evaluate((element) => element.tagName)).toBe('TEXTAREA')
        await still.getByLabel('Email').fill('hugo.moreau@example.org')
        await letter.fill('I bake rye & spelt.\n\nOven: 250 °C < 300 °C\nevery morning')
        await still.getByRole('button', { name: 'Submit' }).click()
        await expect(still.getByText('Welcome to the club.')).toBeVisible()
        await context.close()
        const { cover_letter: stored } = (
          await executeQuery(
            `SELECT cover_letter FROM members WHERE email = 'hugo.moreau@example.org'`
          )
        ).rows[0] as { cover_letter: string }
        expect(stored).toMatch(
          /^<p>I bake rye &amp; spelt\.<\/p><p>Oven: 250 °C &lt; 300 °C<br\s*\/?>every morning<\/p>$/
        )
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-029: without JavaScript a refused post draws a plain letter back as typed', async () => {
        const context = await browser.newContext({
          baseURL: url,
          javaScriptEnabled: false,
          extraHTTPHeaders: secondMember,
        })
        const still = await context.newPage()
        await still.goto('/forms/join-the-club')
        await still
          .getByLabel('Why do you want to join?', { exact: true })
          .fill('I bake rye & spelt at 250 °C < 300 °C.')
        await still
          .locator('form[data-form-name="join-the-club"]')
          .evaluate((form) => form.setAttribute('novalidate', ''))
        await still.getByRole('button', { name: 'Submit' }).click()
        await expect(still.locator('[data-field-error="email"]')).toBeVisible()
        await expect(still.getByLabel('Why do you want to join?', { exact: true })).toHaveValue(
          'I bake rye & spelt at 250 °C < 300 °C.'
        )
        await context.close()
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-023: with no maxLength, 100,000 characters kept and 100,001 refused', async () => {
        const refused = await request.post(JOIN, {
          headers: secondMember,
          data: { email: 'nina.roux@example.org', cover_letter: letterOfLength(100_001) },
        })
        expect(refused.status()).toBe(400)
        const body = (await refused.json()) as {
          fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
        }
        expect(body.fieldErrors).toContainEqual({
          name: 'cover_letter',
          message: 'Why do you want to join? must be at most 100000 characters long',
        })
        const kept = await request.post(JOIN, {
          headers: secondMember,
          data: { email: 'nina.roux@example.org', cover_letter: letterOfLength(100_000) },
        })
        expect(kept.status()).toBe(201)
        expect(
          (
            await executeQuery(
              `SELECT length(cover_letter)::int AS length FROM members WHERE email = 'nina.roux@example.org'`
            )
          ).rows
        ).toEqual([{ length: 100_000 }])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-024: an optional letter holding an empty line stores nothing', async () => {
        const blank = await request.post(JOIN, {
          headers: secondMember,
          data: { email: 'theo.lambert@example.org', cover_letter: '<p><br></p>' },
        })
        expect(blank.status()).toBe(201)
        expect(
          (
            await executeQuery(
              `SELECT cover_letter FROM members WHERE email = 'theo.lambert@example.org'`
            )
          ).rows
        ).toEqual([{ cover_letter: null }])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-021: on the French page the toolbar and its buttons are named in French', async () => {
        await page.goto('/forms/join-the-club?lang=fr')
        await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')
        const toolbar = page.getByRole('toolbar', { name: 'Mise en forme' })
        await expect(toolbar).toBeVisible()
        expect(
          await toolbar
            .getByRole('button')
            .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
        ).toEqual(['Gras', 'Italique', 'Liste à puces', 'Liste numérotée', 'Lien'])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-019: only the form asking rich text downloads the editor', async () => {
        const forLetter = await scriptsDownloadedBy(page, async () => {
          await page.goto('/forms/join-the-club')
          await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')
        })
        expect(forLetter.some((body) => body.includes('ProseMirror'))).toBe(true)
        const fresh = await page.context().newPage()
        const forNewsletter = await scriptsDownloadedBy(fresh, async () => {
          await fresh.goto(new URL('/forms/newsletter', page.url()).href)
          await expect(fresh.getByLabel('Email')).toBeVisible()
        })
        expect(forNewsletter.length).toBeGreaterThan(0)
        expect(forNewsletter.filter((body) => body.includes('ProseMirror'))).toEqual([])
        await fresh.close()
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-025: a standalone rich-text answer kept cleaned on the ledger', async () => {
        await page.goto('/forms/bake-off')
        const editor = page.getByRole('textbox', { name: 'Your motivation', exact: true })
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await editor.click()
        await page.keyboard.type('I bake ')
        await page.getByRole('button', { name: 'Bold' }).click()
        await page.keyboard.type('every day')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('See you at the bake-off.')).toBeVisible()
        const sent = await request.post('/api/forms/bake-off/submissions', {
          data: { motivation: '<p><em>Rye</em></p><script>window.__ran = 1</script>' },
        })
        expect(sent.status()).toBe(201)
        const kept = (
          await executeQuery(
            `SELECT data->>'motivation' AS motivation FROM system.form_submissions WHERE form_name = 'bake-off' ORDER BY submitted_at`
          )
        ).rows as ReadonlyArray<{ motivation: string }>
        expect(kept.map(({ motivation }) => motivation)).toEqual([
          '<p>I bake <strong>every day</strong></p>',
          '<p><em>Rye</em></p>',
        ])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-028: a form keeps no image in a letter, stored or drawn again', async () => {
        const sent = await request.post(JOIN, {
          headers: secondMember,
          data: {
            email: 'amelie.dupont@example.org',
            cover_letter:
              '<p>I <strong>love</strong> rye.</p>' +
              '<img src="https://tracker.example/pixel.png" alt="pixel">' +
              '<p><img src="/logo.png" alt="logo"></p>',
          },
        })
        expect(sent.status()).toBe(201)
        const { editUrl } = (await sent.json()) as { editUrl: string }
        const { cover_letter: record } = (
          await executeQuery(
            `SELECT cover_letter FROM members WHERE email = 'amelie.dupont@example.org'`
          )
        ).rows[0] as { cover_letter: string }
        const { letter: ledger } = (
          await executeQuery(
            `SELECT data->>'cover_letter' AS letter FROM system.form_submissions WHERE data->>'email' = 'amelie.dupont@example.org'`
          )
        ).rows[0] as { letter: string }
        for (const [store, letter] of [
          ['record', record],
          ['ledger', ledger],
        ] as const) {
          expect(letter, store).not.toContain('<img')
          expect(letter, store).toContain('<strong>love</strong>')
        }
        await executeQuery(
          `UPDATE system.form_submissions SET data = jsonb_set(data::jsonb, '{cover_letter}', to_jsonb($1::text)) WHERE data->>'email' = 'amelie.dupont@example.org'`,
          ['<p>Rye</p><img src="https://tracker.example/planted.png" alt="planted">']
        )
        const requested: string[] = []
        const onRequest = (sentRequest: { url: () => string }) => requested.push(sentRequest.url())
        page.on('request', onRequest)
        await page.goto(editUrl)
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await expect(editor).toContainText('Rye')
        await expect(page.locator('img[src*="tracker.example"]')).toHaveCount(0)
        page.off('request', onRequest)
        expect(requested.filter((address) => address.includes('tracker.example'))).toEqual([])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-012: a password recalled in a step title is refused', async () => {
        await expect(
          startServerWithSchema(
            steppedClubApp({
              steps: [
                { id: 'account', title: 'Your account', fields: ['email', 'portal_pin'] },
                {
                  id: 'about',
                  title: 'About you, {{ portal_pin }}',
                  fields: ['favourite_colour', 'accent', 'cover_letter'],
                },
              ],
            })
          )
        ).rejects.toThrow(/join-the-club[\s\S]*portal_pin/)
      })

      // One more boot: the club's form in two steps ending on a review.
      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-010, APP-FORMS-RICH-COLOUR-PASSWORD-011: in steps, the review lists no password and the draft keeps none', async () => {
        await startServerWithSchema(steppedClubApp(), { freshDatabase: true })
        const typed = freshPassword()
        await page.goto('/forms/join-the-club')
        await page.getByLabel('Email').fill('lea.martin@example.org')
        await page.getByLabel('Choose a portal password').fill(typed)
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Badge colour', { exact: true }).fill('#7e22ce')
        await page.getByRole('button', { name: 'Review answers' }).click()
        const review = page.getByRole('region', { name: 'Review your answers' })
        await expect(review).toContainText('lea.martin@example.org')
        await expect(review).not.toContainText('Choose a portal password')
        expect(await page.content()).not.toContain(typed)
        await review.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Welcome to the club.')).toBeVisible()
        const stored = (
          await executeQuery(
            `SELECT portal_pin FROM members WHERE email = 'lea.martin@example.org'`
          )
        ).rows[0] as { portal_pin: string }
        expect(await Bun.password.verify(typed, stored.portal_pin)).toBe(true)
        const walked = freshPassword()
        await request.post('/api/forms/join-the-club/steps/account/advance', {
          data: { email: 'noah.fischer@example.org', portal_pin: walked },
        })
        expect((await request.post(JOIN, { data: { accent: '#7e22ce' } })).status()).toBe(201)
        expect(
          (
            await executeQuery(
              `SELECT portal_pin FROM members WHERE email = 'noah.fischer@example.org'`
            )
          ).rows
        ).toEqual([{ portal_pin: null }])
        expect(await tablesHolding(executeQuery, walked)).toEqual([])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-026: a rich-text question writing another column, or graded, is refused', async () => {
        await expect(
          startServerWithSchema(
            clubApp({
              fields: [
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                {
                  kind: 'standalone' as const,
                  name: 'accent',
                  inputType: 'rich-text' as const,
                  label: 'Describe your badge',
                },
              ],
            })
          )
        ).rejects.toThrow(/join-the-club[\s\S]*accent[\s\S]*must be a rich-text column/)
        await expect(
          startServerWithSchema(
            clubApp({
              name: 'bread-quiz',
              submitTo: {},
              fields: [
                {
                  kind: 'standalone' as const,
                  name: 'method',
                  inputType: 'rich-text' as const,
                  label: 'Describe your method',
                },
              ],
              quiz: { questions: [{ name: 'method', correct: 'knead' }] },
            })
          )
        ).rejects.toThrow(/bread-quiz[\s\S]*method[\s\S]*cannot be graded/)
        await expect(
          startServerWithSchema(
            clubApp({
              fields: [
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                {
                  kind: 'standalone' as const,
                  name: 'cover_letter',
                  inputType: 'rich-text' as const,
                  label: 'Why do you want to join?',
                },
              ],
            }),
            { freshDatabase: true }
          )
        ).resolves.toBeDefined()
      })

      // One more boot: the letter column offering every action a form allows.
      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-020: at 375 pixels the editor and its ten buttons stay inside the screen', async () => {
        await startServerWithSchema(
          letterApp({
            toolbar: [
              'bold',
              'italic',
              'strike',
              'heading',
              'list',
              'ordered-list',
              'code-block',
              'blockquote',
              'link',
              'horizontal-rule',
            ],
          }),
          { freshDatabase: true }
        )
        await page.setViewportSize({ width: 375, height: 800 })
        await page.goto('/forms/join-the-club')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          375
        )
        expect(insidePhone(await editor.boundingBox())).toBe(true)
        const buttons = page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button')
        await expect(buttons).toHaveCount(10)
        for (const button of await buttons.all()) {
          expect(
            insidePhone(await button.boundingBox()),
            (await button.getAttribute('aria-label')) ?? ''
          ).toBe(true)
        }
        await page.setViewportSize({ width: 1280, height: 720 })
      })

      // One more boot: the letter required, bounded at 2,000 characters, its
      // column naming a toolbar with an image and a table, beside a second form
      // asking the letter as a standalone question over the same column.
      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-016: a column toolbar loses image and table, in the engine order', async () => {
        const bounded = letterApp(
          { maxLength: 2000, toolbar: ['table', 'link', 'image', 'heading', 'bold'] },
          { required: true }
        )
        const joinForm = bounded.forms![0]!
        await startServerWithSchema(
          {
            ...bounded,
            forms: [
              joinForm,
              {
                ...joinForm,
                id: 4,
                name: 'letter-again',
                fields: [
                  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                  {
                    kind: 'standalone' as const,
                    name: 'cover_letter',
                    inputType: 'rich-text' as const,
                    label: 'Why do you want to join?',
                  },
                ],
              },
            ],
          },
          { freshDatabase: true, env: { ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' } }
        )
        await page.goto('/forms/join-the-club')
        await expect(letterEditor(page)).toHaveAttribute('aria-multiline', 'true')
        expect(await toolbarActions(page)).toEqual(['bold', 'heading', 'link'])
        await letterEditor(page).click()
        await page.keyboard.type('/')
        const menu = page.getByRole('listbox')
        await expect(menu.getByRole('option', { name: 'Heading' })).toBeVisible()
        await expect(menu.getByRole('option', { name: 'Image' })).toHaveCount(0)
        await expect(menu.getByRole('option', { name: 'Table' })).toHaveCount(0)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-030: a standalone question over the bounded column takes its bound in the editor', async () => {
        await page.goto('/forms/letter-again')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await editor.click()
        await page.keyboard.insertText('a'.repeat(1993))
        const overLimit = page.locator('[data-form-error="cover_letter"]')
        await expect(overLimit).toHaveCount(0)
        await page.keyboard.insertText('a'.repeat(8))
        await expect(overLimit).toContainText('2000')
        await expect(editor).toHaveAttribute('aria-invalid', 'true')
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-024, APP-FORMS-RICH-COLOUR-PASSWORD-022: an empty required letter stops the form, and the bound is counted on the cleaned HTML', async () => {
        await page.goto('/forms/join-the-club')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await page.getByLabel('Email').fill('ines.garnier@example.org')
        await page.getByRole('button', { name: 'Submit' }).click()
        const error = page.locator('[data-field-error="cover_letter"]')
        await expect(error).toHaveText('This field is required')
        const errorId = (await error.getAttribute('id')) ?? ''
        await expect(editor).toHaveAttribute(
          'aria-describedby',
          new RegExp(`(^|\\s)${errorId}(\\s|$)`)
        )
        await expect(editor).toHaveAttribute('aria-invalid', 'true')
        const empty = await request.post(JOIN, {
          data: { email: 'ines.garnier@example.org', cover_letter: '<p></p>' },
        })
        expect(empty.status()).toBe(400)
        const tooLong = await request.post(JOIN, {
          data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(2001) },
        })
        expect(tooLong.status()).toBe(400)
        const body = (await tooLong.json()) as {
          fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
        }
        expect(body.fieldErrors).toContainEqual({
          name: 'cover_letter',
          message: 'Why do you want to join? must be at most 2000 characters long',
        })
        expect((await executeQuery('SELECT COUNT(*)::int AS count FROM members')).rows).toEqual([
          { count: 0 },
        ])
        const exact = await request.post(JOIN, {
          data: { email: 'ines.garnier@example.org', cover_letter: letterOfLength(2000) },
        })
        expect(exact.status()).toBe(201)
        const padded = await request.post(JOIN, {
          data: {
            email: 'marc.olivier@example.org',
            cover_letter: `${letterOfLength(2000)}<script>window.__ran = 1</script>`,
          },
        })
        expect(padded.status()).toBe(201)
        expect(
          (
            await executeQuery(
              'SELECT length(cover_letter)::int AS length FROM members ORDER BY email'
            )
          ).rows
        ).toEqual([{ length: 2000 }, { length: 2000 }])
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-031: the editor counts the bound on the HTML it sends, as the server does', async () => {
        await page.goto('/forms/join-the-club')
        const editor = letterEditor(page)
        await expect(editor).toHaveAttribute('aria-multiline', 'true')
        await editor.click()
        await page.keyboard.insertText('a'.repeat(1993))
        const overLimit = page.locator('[data-form-error="cover_letter"]')
        await expect(overLimit).toHaveCount(0)
        const kept = await request.post(JOIN, {
          data: { email: 'paul.durand@example.org', cover_letter: letterOfLength(2000) },
        })
        expect(kept.status()).toBe(201)
        await page.keyboard.insertText('a')
        await expect(overLimit).toContainText('2000')
        await expect(editor).toHaveAttribute('aria-invalid', 'true')
        const refused = await request.post(JOIN, {
          data: { email: 'nina.roux@example.org', cover_letter: letterOfLength(2001) },
        })
        expect(refused.status()).toBe(400)
      })

      await test.step('APP-FORMS-RICH-COLOUR-PASSWORD-027: the CSV holds the letter as text, the revealed submission its HTML', async () => {
        const sent = await request.post(JOIN, {
          data: {
            email: 'lea.martin@example.org',
            cover_letter:
              '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li><li>Spelt</li></ul>',
          },
        })
        expect(sent.status()).toBe(201)
        const { submissionId } = (await sent.json()) as { submissionId: string }
        await createAuthenticatedAdmin()
        const csv = await (
          await request.get('/api/admin/forms/join-the-club/submissions/export?format=csv')
        ).text()
        expect(csv).toContain('"I love rye.\nSourdough\nSpelt"')
        expect(csv).not.toContain('<strong>')
        expect(csv).not.toContain('<li>')
        const revealed = await request.get(
          `/api/admin/forms/join-the-club/submissions/${submissionId}?reveal=true`
        )
        const body = ((await revealed.json()) as { body?: Record<string, unknown> }).body
        expect(body?.cover_letter).toBe(
          '<p>I <strong>love</strong> rye.</p><ul><li>Sourdough</li><li>Spelt</li></ul>'
        )
      })
    }
  )
})
