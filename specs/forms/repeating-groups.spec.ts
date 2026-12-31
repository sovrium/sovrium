/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { AppEncoded } from '@/domain/models/app'
import type { FormFieldOption } from '@/domain/models/app/forms'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Repeating Groups and Limited Options
 *
 * User Story: US-FORMS-REPEATING-GROUPS
 * Source: docs/user-stories/as-developer/forms/repeating-groups.md
 * Schema: `FormFieldOptionSchema.limit` / `showRemaining`
 *   (src/domain/models/app/forms/fields/standalone.ts); `RepeatFieldSchema`
 *   (src/domain/models/app/forms/fields/repeat.ts)
 * Decision: DEC-1478
 *
 * WHY THE GROUP CONFIGS ARE BOOTED FROM A FILE. They are booted as an author's YAML is
 * (the pattern of `question-references.spec.ts`): it is the road an author's file
 * takes, and a refused group is refused by the same reading. No type is suppressed: the
 * configs are plain data the server judges.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// A team registration: the team's record, and one attendee record per row
// ---------------------------------------------------------------------------

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const registrationTables = (attendeeEmailUnique = false, authored = false) => [
  {
    id: 1,
    name: 'registrations',
    fields: [{ id: 1, name: 'team_name', type: 'single-line-text', required: true }],
    permissions: OPEN,
  },
  {
    id: 2,
    name: 'attendees',
    fields: [
      { id: 1, name: 'full_name', type: 'single-line-text', required: true },
      { id: 2, name: 'email', type: 'email', required: true, unique: attendeeEmailUnique },
      {
        id: 3,
        name: 'registration',
        type: 'relationship',
        relatedTable: 'registrations',
        relationType: 'many-to-one',
      },
      // Who created each attendee, on an app with accounts: what her export and erasure find her records by.
      ...(authored ? [{ id: 4, name: 'created_by', type: 'created-by' }] : []),
    ],
    permissions: OPEN,
  },
]

const attendeesGroup = (extra: Readonly<Record<string, unknown>> = {}) => ({
  kind: 'repeat',
  name: 'attendees',
  label: 'Attendees',
  rowLabel: 'Attendee',
  table: 'attendees',
  link: 'registration',
  required: true,
  maxRows: 3,
  addLabel: 'Add an attendee',
  fields: [
    { kind: 'table-field', column: 'full_name', label: 'Full name' },
    { kind: 'table-field', column: 'email', label: 'Email' },
  ],
  ...extra,
})

const registrationApp = (
  options: {
    readonly group?: Readonly<Record<string, unknown>>
    readonly form?: Readonly<Record<string, unknown>>
    readonly unique?: boolean
    readonly app?: Readonly<Record<string, unknown>>
  } = {}
): unknown => ({
  name: 'team-registration-app',
  tables: registrationTables(options.unique, options.app?.['auth'] !== undefined),
  forms: [
    {
      id: 1,
      name: 'team-registration',
      title: 'Register your team',
      submitTo: { table: 'registrations' },
      fields: [
        { kind: 'table-field', column: 'team_name', label: 'Team name' },
        attendeesGroup(options.group),
      ],
      onSuccess: { type: 'message', message: 'Your team is registered.' },
      ...options.form,
    },
  ],
  ...options.app,
})

interface BootedApp {
  readonly url: string
  readonly stop: () => Promise<void>
}

/** Boot a config from a file, as an author's YAML is booted. */
const bootFromFile = async (app: unknown, env: Record<string, string> = {}): Promise<BootedApp> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  const server = await startCliWithConfigFile(configPath, { port: 0, env })
  return {
    url: server.url,
    stop: async () => {
      await server.cleanup()
      await cleanupTempConfigFile(configPath)
    },
  }
}

/** A team's answers as a JSON client posts them. */
const team = (rows: ReadonlyArray<readonly [string, string]>) => ({
  team_name: 'The Kiln Crew',
  attendees: rows.map(([full_name, email]) => ({ full_name, email })),
})

/** Run `body` against a config booted from a file, the server stopped after. */
const withBooted = async (
  app: unknown,
  body: (url: string) => Promise<void>,
  env: Record<string, string> = {}
): Promise<void> => {
  const booted = await bootFromFile(app, env)
  try {
    await body(booted.url)
  } finally {
    await booted.stop()
  }
}

/** A config the server must refuse at boot: it rejects, naming what it says. */
const expectBootRefused = async (app: unknown, message: RegExp): Promise<void> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    await expect(startCliWithConfigFile(configPath, { port: 0 })).rejects.toThrow(message)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

interface StoredRecord {
  readonly id: number | string
  readonly fields: Readonly<Record<string, unknown>>
}

const recordsOf = async (
  request: APIRequestContext,
  url: string,
  table: string
): Promise<readonly StoredRecord[]> =>
  (
    (await (await request.get(`${url}/api/tables/${table}/records`)).json()) as {
      records: StoredRecord[]
    }
  ).records

const sendTeam = (
  request: APIRequestContext,
  url: string,
  data: Readonly<Record<string, unknown>>
) => request.post(`${url}/api/forms/team-registration/submissions`, { data })

const fillRow = async (page: Page, row: number, name: string, email: string): Promise<void> => {
  const group = page.getByRole('group', { name: `Attendee ${row}` })
  await group.getByRole('textbox', { name: 'Full name' }).fill(name)
  await group.getByRole('textbox', { name: 'Email' }).fill(email)
}

/** REPEAT-001: two rows filled in a browser become the team and two linked attendees. */
async function expectTwoRowsStoredAsLinkedRecords(
  page: Page,
  request: APIRequestContext,
  url: string
): Promise<void> {
  await page.goto(`${url}/forms/team-registration`)
  await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
  await fillRow(page, 1, 'Amara Okafor', 'amara@kiln.example')
  await page.getByRole('button', { name: 'Add an attendee' }).click()
  await fillRow(page, 2, 'Leo Brandt', 'leo@kiln.example')
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('Your team is registered.')).toBeVisible()

  const [team] = await recordsOf(request, url, 'registrations')
  expect(team?.fields['team_name']).toBe('The Kiln Crew')
  const attendees = await recordsOf(request, url, 'attendees')
  expect(
    attendees.map((attendee) => [
      attendee.fields['full_name'],
      attendee.fields['email'],
      String(attendee.fields['registration']),
    ])
  ).toEqual([
    ['Amara Okafor', 'amara@kiln.example', String(team?.id)],
    ['Leo Brandt', 'leo@kiln.example', String(team?.id)],
  ])
}

/** A page that cannot run scripts on the booted app. */
const withoutScript = async (browser: Browser, url: string): Promise<Page> => {
  const context = await browser.newContext({ baseURL: url, javaScriptEnabled: false })
  return context.newPage()
}

test.describe('US-FORMS-REPEATING-GROUPS: several rows of answers in one submission', () => {
  test(
    'APP-FORMS-REPEAT-001: a respondent adds a second row, fills both in a browser and sends; the team’s record and two attendee records linked to it are stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: a team registration with a required group of attendees
      const app = await bootFromFile(registrationApp())
      try {
        // WHEN: she fills the first row, adds a second, fills it and sends
        // THEN: one registration and two attendees linked to it are stored
        await expectTwoRowsStoredAsLinkedRecords(page, request, app.url)
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-002: removing a row sends only the rows left, the add button goes at maxRows, and a JSON client sending too many rows or none is refused with the group’s sentence',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the registration, three attendees at most
      const app = await bootFromFile(registrationApp())
      try {
        // WHEN: she adds rows up to three, removes the second, and sends
        await page.goto(`${app.url}/forms/team-registration`)
        await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
        await fillRow(page, 1, 'Amara Okafor', 'amara@kiln.example')
        await page.getByRole('button', { name: 'Add an attendee' }).click()
        await fillRow(page, 2, 'Leo Brandt', 'leo@kiln.example')
        await page.getByRole('button', { name: 'Add an attendee' }).click()
        await fillRow(page, 3, 'Noah Fischer', 'noah@kiln.example')

        // THEN: at three rows the add button is no longer offered
        await expect(page.getByRole('button', { name: 'Add an attendee' })).toHaveCount(0)

        await page.getByRole('button', { name: 'Remove Attendee 2' }).click()
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByText('Your team is registered.')).toBeVisible()

        // AND: only the rows left are stored
        expect(
          (await recordsOf(request, app.url, 'attendees')).map((a) => a.fields['full_name'])
        ).toEqual(['Amara Okafor', 'Noah Fischer'])

        // WHEN: a JSON client sends four rows, then none
        const row = (n: number) => ({ full_name: `Member ${n}`, email: `member${n}@kiln.example` })
        const tooMany = await sendTeam(request, app.url, {
          team_name: 'The Glaze Gang',
          attendees: [row(1), row(2), row(3), row(4)],
        })
        const none = await sendTeam(request, app.url, {
          team_name: 'The Glaze Gang',
          attendees: [],
        })

        // THEN: both are refused with the group's own sentence, and nothing more is stored
        expect(tooMany.status()).toBe(400)
        expect(JSON.stringify(await tooMany.json())).toContain('Attendees accepts at most 3 rows')
        expect(none.status()).toBe(400)
        expect(JSON.stringify(await none.json())).toContain('Attendees needs at least 1 row')
        expect(await recordsOf(request, app.url, 'registrations')).toHaveLength(1)
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-003: a row breaking a column’s rule is refused naming the group, the row and the question, with a field error for a JSON client, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the registration
      const app = await bootFromFile(registrationApp())
      try {
        // WHEN: a JSON client sends a second row whose email is not an address
        const refused = await sendTeam(request, app.url, {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: 'Leo Brandt', email: 'leo at kiln' },
          ],
        })

        // THEN: it is refused with the row named, and no record of any table is stored
        expect(refused.status()).toBe(400)
        const body = (await refused.json()) as {
          readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
        }
        expect(body.fieldErrors).toContainEqual({
          name: 'attendees.1.email',
          message: 'Attendees, row 2: Email must be a valid email address',
        })
        expect(await recordsOf(request, app.url, 'registrations')).toEqual([])
        expect(await recordsOf(request, app.url, 'attendees')).toEqual([])

        // WHEN: the same row is sent from the page
        await page.goto(`${app.url}/forms/team-registration`)
        await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
        await fillRow(page, 1, 'Amara Okafor', 'amara@kiln.example')
        await page.getByRole('button', { name: 'Add an attendee' }).click()
        await fillRow(page, 2, 'Leo Brandt', 'leo at kiln')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: the page says the same sentence on the row
        await expect(
          page
            .getByRole('group', { name: 'Attendee 2' })
            .getByText('Attendees, row 2: Email must be a valid email address')
        ).toBeVisible()
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-004: a row the database refuses leaves no record of the submission, and the page keeps every row typed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: attendee emails unique, and one team already registered with Amara
      const app = await bootFromFile(registrationApp({ unique: true }))
      try {
        const first = await sendTeam(request, app.url, {
          team_name: 'The Kiln Crew',
          attendees: [{ full_name: 'Amara Okafor', email: 'amara@kiln.example' }],
        })
        expect(first.status()).toBe(201)

        // WHEN: a second team lists a new attendee, then Amara's address again
        await page.goto(`${app.url}/forms/team-registration`)
        await page.getByRole('textbox', { name: 'Team name' }).fill('The Glaze Gang')
        await fillRow(page, 1, 'Noah Fischer', 'noah@glaze.example')
        await page.getByRole('button', { name: 'Add an attendee' }).click()
        await fillRow(page, 2, 'Amara Okafor', 'amara@kiln.example')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: no second registration and no new attendee are stored
        await expect(page.getByText('Your team is registered.')).toHaveCount(0)
        expect(await recordsOf(request, app.url, 'registrations')).toHaveLength(1)
        expect(
          (await recordsOf(request, app.url, 'attendees')).map((a) => a.fields['email'])
        ).toEqual(['amara@kiln.example'])

        // AND: both rows keep what she typed
        await expect(
          page.getByRole('group', { name: 'Attendee 1' }).getByRole('textbox', { name: 'Email' })
        ).toHaveValue('noah@glaze.example')
        await expect(
          page.getByRole('group', { name: 'Attendee 2' }).getByRole('textbox', { name: 'Email' })
        ).toHaveValue('amara@kiln.example')
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-005: without JavaScript, the add button posts the page back with the answers kept and one more row, and sending stores every row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, request }) => {
      // GIVEN: the registration, opened in a page that runs no script
      const app = await bootFromFile(registrationApp())
      const page = await withoutScript(browser, app.url)
      try {
        // WHEN: she fills the first row and presses the add button
        await page.goto('/forms/team-registration')
        await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
        await fillRow(page, 1, 'Amara Okafor', 'amara@kiln.example')
        await page.getByRole('button', { name: 'Add an attendee' }).click()

        // THEN: the page comes back with the first row kept and a second, empty one
        await expect(
          page
            .getByRole('group', { name: 'Attendee 1' })
            .getByRole('textbox', { name: 'Full name' })
        ).toHaveValue('Amara Okafor')
        await expect(
          page
            .getByRole('group', { name: 'Attendee 2' })
            .getByRole('textbox', { name: 'Full name' })
        ).toHaveValue('')

        // WHEN: she fills the second row and sends
        await fillRow(page, 2, 'Leo Brandt', 'leo@kiln.example')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: both attendees are stored (a page posted without script is sent
        // back to the form; a `message` success is the script's to print)
        await expect
          .poll(async () =>
            (await recordsOf(request, app.url, 'attendees')).map((a) => a.fields['full_name'])
          )
          .toEqual(['Amara Okafor', 'Leo Brandt'])
      } finally {
        await page.context().close()
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-006: a draft saved with two rows is resumed with both rows filled, and a multi-step form checks the rows on the step holding the group',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, mailpit }) => {
      // GIVEN: the registration, resumable, in two steps: the team, then its attendees
      const app = await bootFromFile(
        registrationApp({
          form: {
            saveAndResume: { enabled: true },
            layout: 'multi-step',
            steps: [
              { id: 'team', title: 'Team', fields: ['team_name'] },
              { id: 'people', title: 'People', fields: ['attendees'] },
            ],
          },
        }),
        // Its mail goes to the test mailbox, where the resume link is read
        mailpit.getSmtpEnv('noreply@sovrium.com', { fromName: 'Sovrium' })
      )
      try {
        // WHEN: a client advances the attendees step with a row lacking its email
        const step = await request.post(
          `${app.url}/api/forms/team-registration/steps/people/advance`,
          { data: { team_name: 'The Kiln Crew', attendees: [{ full_name: 'Amara Okafor' }] } }
        )

        // THEN: the step is refused, naming the row
        expect(step.status()).toBe(400)
        expect(JSON.stringify(await step.json())).toContain('Attendees, row 1: Email')

        // WHEN: she saves a draft holding two rows and opens its resume link
        // (the resume link travels only in the mail sent to the address she gives)
        const address = mailpit.email('amara.kiln-draft')
        const draft = await request.post(`${app.url}/api/forms/team-registration/drafts`, {
          data: {
            email: address,
            data: {
              team_name: 'The Kiln Crew',
              attendees: [
                { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
                { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
              ],
            },
          },
        })
        expect(draft.status()).toBe(201)
        const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
        const href = extractUrlFromEmail(mail.HTML, /\/forms\/team-registration\?resume=/)
        const resume = new URL((href ?? '').replaceAll('&amp;', '&'))
        await page.goto(`${app.url}${resume.pathname}${resume.search}`)
        await page.getByRole('button', { name: 'Next' }).click()

        // THEN: both rows are drawn filled
        await expect(
          page
            .getByRole('group', { name: 'Attendee 2' })
            .getByRole('textbox', { name: 'Full name' })
        ).toHaveValue('Leo Brandt')
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-007: each row is a group named after its place, the focus moves to a new row, the buttons are named in French on a French page and are at least 24 pixels square',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: the registration in English and French, the buttons left to their default words
      const app = await bootFromFile(
        registrationApp({
          group: { addLabel: undefined, rowLabel: undefined },
          app: {
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              translations: { en: {}, fr: {} },
            },
          },
        })
      )
      try {
        // WHEN: she opens the French page and adds a row from the keyboard
        await page.goto(`${app.url}/forms/team-registration?lang=fr`)
        const add = page.getByRole('button', { name: 'Ajouter une ligne' })
        await add.focus()
        await page.keyboard.press('Enter')

        // THEN: the new row is "Ligne 2", the focus is on its first question, and its remove button is named
        const second = page.getByRole('group', { name: 'Ligne 2' })
        await expect(second.getByRole('textbox', { name: 'Full name' })).toBeFocused()
        const remove = second.getByRole('button', { name: 'Retirer : Ligne 2' })
        await expect(remove).toBeVisible()

        // AND: both buttons are at least 24 pixels square
        for (const button of [add, remove]) {
          const box = await button.boundingBox()
          expect(box!.width).toBeGreaterThanOrEqual(24)
          expect(box!.height).toBeGreaterThanOrEqual(24)
        }

        // AND: in English the rows are "Row 1" and "Row 2"
        await page.goto(`${app.url}/forms/team-registration`)
        await page.getByRole('button', { name: 'Add a row' }).click()
        await expect(page.getByRole('group', { name: 'Row 2' })).toBeVisible()
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-008: a row answer holding markup is written as text when the page is drawn again after a refusal, and no element of it is created',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser }) => {
      // GIVEN: the registration, opened without script so a refusal redraws the page from the server
      const app = await bootFromFile(registrationApp())
      const page = await withoutScript(browser, app.url)
      try {
        // WHEN: she names an attendee with markup and leaves the team name empty
        await page.goto('/forms/team-registration')
        await fillRow(page, 1, '<img src=x onerror=alert(1)><b>Amara</b>', 'amara@kiln.example')
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: the redrawn row holds her text as written, and no element of it exists
        await expect(
          page
            .getByRole('group', { name: 'Attendee 1' })
            .getByRole('textbox', { name: 'Full name' })
        ).toHaveValue('<img src=x onerror=alert(1)><b>Amara</b>')
        await expect(page.locator('main img[src="x"], main b')).toHaveCount(0)
      } finally {
        await page.context().close()
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-009: a signed-in respondent’s attendee records name her as their creator, and her data export lists them',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: the registration for signed-in members, on a server of its own
      const app = await bootFromFile(
        registrationApp({
          form: { access: { require: 'authenticated' } },
          app: { auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true } },
        })
      )
      try {
        // The auth fixtures sign in on the in-process server only, so the
        // account is made on this file-booted server through its own API
        const signUp = await page.request.post(`${app.url}/api/auth/sign-up/email`, {
          data: { email: 'amara@kiln.example', password: 'Kiln-Crew-2026!', name: 'Amara Okafor' },
        })
        expect(signUp.ok()).toBe(true)

        // WHEN: she registers her team with two attendees
        const sent = await page.request.post(`${app.url}/api/forms/team-registration/submissions`, {
          data: {
            team_name: 'The Kiln Crew',
            attendees: [
              { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
              { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
            ],
          },
        })
        expect(sent.status()).toBe(201)

        // THEN: her data export lists both attendee records among the records she authored
        const exported = (await (
          await page.request.get(`${app.url}/api/account/export`)
        ).json()) as {
          authoredRecords: ReadonlyArray<{ tableSlug: string; fields: Record<string, unknown> }>
        }
        expect(
          exported.authoredRecords
            .filter((record) => record.tableSlug === 'attendees')
            .map((record) => record.fields['full_name'])
            .toSorted()
        ).toEqual(['Amara Okafor', 'Leo Brandt'])
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-010: a group naming an unknown table, a link that is not a relationship to the form’s table, a column the child table lacks, or a group beside editAfterSubmit, in a results summary or in another field’s visibleWhen is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: the registration, wrong one way at a time
      const refusals: ReadonlyArray<readonly [unknown, RegExp]> = [
        [
          registrationApp({ group: { table: 'guests' } }),
          /team-registration[\s\S]*attendees[\s\S]*guests/,
        ],
        [
          registrationApp({ group: { link: 'full_name' } }),
          /team-registration[\s\S]*attendees[\s\S]*link[\s\S]*full_name/,
        ],
        [
          registrationApp({
            group: { fields: [{ kind: 'table-field', column: 'shoe_size', label: 'Shoe size' }] },
          }),
          /team-registration[\s\S]*attendees[\s\S]*shoe_size/,
        ],
        [
          registrationApp({ form: { editAfterSubmit: { window: '24h' } } }),
          /team-registration[\s\S]*attendees[\s\S]*editAfterSubmit/,
        ],
        [
          registrationApp({
            form: { results: { audience: 'all', questions: [{ name: 'attendees' }] } },
          }),
          /team-registration[\s\S]*attendees/,
        ],
      ]

      // WHEN: each is read
      // THEN: each is refused, naming the form and the group
      for (const [app, message] of refusals) await expectBootRefused(app, message)

      // AND: a question shown only when the group is filled is refused
      await expectBootRefused(
        registrationApp({
          form: {
            fields: [
              { kind: 'table-field', column: 'team_name', label: 'Team name' },
              attendeesGroup(),
              {
                kind: 'standalone',
                name: 'dietary_notes',
                inputType: 'long-text',
                label: 'Dietary notes',
                visibleWhen: { field: 'attendees', operator: 'notEmpty' },
              },
            ],
          },
        }),
        /team-registration[\s\S]*dietary_notes[\s\S]*attendees/
      )
    }
  )
})

// ---------------------------------------------------------------------------
// One write, and rows that leave with her (DEC-1486)
// ---------------------------------------------------------------------------

type GroupApp = AppEncoded & { readonly forms: NonNullable<AppEncoded['forms']> }

/** A relationship from a child table to the team's record. */
const toRegistration = {
  name: 'registration',
  type: 'relationship' as const,
  relatedTable: 'registrations',
  relationType: 'many-to-one' as const,
}

/**
 * A team registration booted in process: the team's record, its attendees and,
 * when asked, the equipment it brings, each child table holding who created it.
 */
const teamApp = (
  options: {
    readonly withKit?: boolean
    readonly webhookUrl?: string
    readonly form?: Partial<NonNullable<AppEncoded['forms']>[number]>
    readonly attendeesAuthored?: boolean
  } = {}
): GroupApp => ({
  name: 'team-registration-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'registrations',
      fields: [
        { id: 1, name: 'team_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: OPEN,
      ...(options.webhookUrl === undefined
        ? {}
        : {
            webhooks: [
              {
                name: 'crm-sync',
                url: options.webhookUrl,
                events: ['create' as const],
                enabled: true,
              },
            ],
          }),
    },
    {
      id: 2,
      name: 'attendees',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 3, ...toRegistration },
        ...(options.attendeesAuthored === false
          ? []
          : [{ id: 4, name: 'created_by', type: 'created-by' as const }]),
      ],
      permissions: OPEN,
    },
    {
      id: 3,
      name: 'equipment',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, ...toRegistration },
        { id: 3, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: OPEN,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'team-registration',
      title: 'Register your team',
      submitTo: { table: 'registrations' },
      fields: [
        { kind: 'table-field' as const, column: 'team_name', label: 'Team name' },
        {
          kind: 'repeat' as const,
          name: 'attendees',
          label: 'Attendees',
          rowLabel: 'Attendee',
          table: 'attendees',
          link: 'registration',
          required: true,
          maxRows: 3,
          fields: [
            { kind: 'table-field' as const, column: 'full_name', label: 'Full name' },
            { kind: 'table-field' as const, column: 'email', label: 'Email' },
          ],
        },
        ...(options.withKit === true
          ? [
              {
                kind: 'repeat' as const,
                name: 'kit',
                label: 'Equipment',
                rowLabel: 'Item',
                table: 'equipment',
                link: 'registration',
                maxRows: 3,
                fields: [{ kind: 'table-field' as const, column: 'item', label: 'Item' }],
              },
            ]
          : []),
      ],
      onSuccess: { type: 'message' as const, message: 'Your team is registered.' },
      ...options.form,
    },
  ],
})

const countOf = async (executeQuery: ExecuteQueryFn, sql: string): Promise<number> =>
  Number((await executeQuery(sql)).rows[0]?.n)

/** A team of one attendee who joins `workshop`, sent to the registration. */
const sendWorkshopTeam = (request: APIRequestContext, team: string, workshop: string) =>
  request.post('/api/forms/team-registration/submissions', {
    data: {
      team_name: team,
      attendees: [{ full_name: 'Amara Okafor', email: 'amara@kiln.example', workshop }],
    },
  })

/**
 * The registration where each attendee picks the workshop she joins: a visitor
 * reads the open workshops only, and the board's private session is not one.
 */
function workshopsApp(): GroupApp {
  const base = teamApp() as unknown as {
    readonly tables: readonly [
      Record<string, unknown>,
      { readonly fields: readonly unknown[] } & Record<string, unknown>,
      Record<string, unknown>,
    ]
    readonly forms: readonly [{ readonly fields: readonly unknown[] } & Record<string, unknown>]
  }
  const [registrations, attendees, equipment] = base.tables
  const [form] = base.forms
  const [teamName, group] = form.fields as readonly [unknown, Record<string, unknown>]
  return {
    ...base,
    tables: [
      registrations,
      {
        ...attendees,
        fields: [
          ...attendees.fields,
          {
            id: 5,
            name: 'workshop',
            type: 'relationship' as const,
            relatedTable: 'workshops',
            relationType: 'many-to-one' as const,
            displayField: 'title',
          },
        ],
      },
      equipment,
      {
        id: 4,
        name: 'workshops',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'status', type: 'single-line-text' as const },
        ],
        permissions: OPEN,
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq' as const, value: 'open' } },
        },
      },
    ],
    forms: [
      {
        ...form,
        fields: [
          teamName,
          {
            ...group,
            fields: [
              ...(group['fields'] as readonly unknown[]),
              { kind: 'table-field' as const, column: 'workshop', label: 'Workshop' },
            ],
          },
        ],
      },
    ],
  } as unknown as GroupApp
}

test.describe('US-FORMS-REPEATING-GROUPS: a group on a later step', () => {
  test(
    'APP-FORMS-REPEAT-016: on the second step of a form, Add adds and announces a row and the step stays where it is, with no step request sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page }) => {
      // GIVEN: the team registration in two steps, the attendees on the second
      const app = await bootFromFile(
        registrationApp({
          form: {
            layout: 'multi-step',
            steps: [
              { id: 'team', title: 'Team', fields: ['team_name'] },
              { id: 'people', title: 'People', fields: ['attendees'] },
            ],
          },
        })
      )
      try {
        await page.goto(`${app.url}/forms/team-registration`)
        await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
        await page.getByRole('button', { name: 'Next' }).click()
        const add = page.getByRole('button', { name: 'Add an attendee' })
        await expect(add).toBeVisible()
        const rows = page.locator('[data-repeat-row]')
        const before = await rows.count()
        const stepRequests: string[] = []
        page.on('request', (sent) => {
          if (sent.url().includes('/steps/')) stepRequests.push(sent.url())
        })

        // WHEN: she presses Add on the second step
        await add.click()

        // THEN: one more row is drawn and announced, on the same step
        await expect(rows).toHaveCount(before + 1)
        await expect(page.locator('[data-repeat-status]')).not.toBeEmpty()
        await expect(page.locator('form')).toHaveAttribute('data-active-step', 'people')
        await expect(add).toBeVisible()

        // AND: nothing was sent to the server
        expect(stepRequests).toEqual([])
      } finally {
        await app.stop()
      }
    }
  )
})

test.describe('US-FORMS-REPEATING-GROUPS: a submission written in one step', () => {
  test(
    'APP-FORMS-REPEAT-011: a second group the database refuses leaves no record, no child, no stored submission and no create delivered, and the cap’s place stays free',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, webhook }) => {
      // GIVEN: a registration taking one team, bringing attendees and equipment, its
      // record creates sent to a webhook, and the kiln already lent to another club
      await startServerWithSchema(
        teamApp({
          withKit: true,
          webhookUrl: webhook.getEndpointUrl(),
          form: { availability: { maxSubmissions: 1 } },
        }),
        { freshDatabase: true }
      )
      await executeQuery(`INSERT INTO equipment (item, created_by) VALUES ('Kiln K-200', 'system')`)

      // WHEN: the Kiln Crew registers two attendees and asks for the same kiln
      const refused = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
          ],
          kit: [{ item: 'Kiln K-200' }],
        },
      })

      // THEN: it is refused, and nothing of it is stored in any table or in the ledger
      expect(refused.ok()).toBe(false)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM registrations')).toBe(0)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(0)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM equipment')).toBe(1)
      expect(
        await countOf(
          executeQuery,
          `SELECT count(*) AS n FROM system.form_submissions WHERE form_name = 'team-registration'`
        )
      ).toBe(0)

      // WHEN: the Glaze Gang registers with equipment nobody holds
      const accepted = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Glaze Gang',
          attendees: [{ full_name: 'Noah Fischer', email: 'noah@glaze.example' }],
          kit: [{ item: 'Pottery wheel' }],
        },
      })

      // THEN: the cap's one place was still free, and the webhook hears of the Glaze Gang only
      expect(accepted.status()).toBe(201)
      const teamsDelivered = async () =>
        (await webhook.getReceivedPayloads()).map(
          (payload) =>
            (payload.body as { data?: { record?: { team_name?: string } } }).data?.record?.team_name
        )
      await expect.poll(teamsDelivered).toContain('The Glaze Gang')
      expect(await teamsDelivered()).not.toContain('The Kiln Crew')
    }
  )

  test(
    'APP-FORMS-REPEAT-012: two rows of one group giving the same address to a unique column are refused naming the second row, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the registration, each attendee's address unique
      await startServerWithSchema(teamApp(), { freshDatabase: true })

      // WHEN: a team lists Amara's address on two rows
      const refused = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: 'Amara O.', email: 'amara@kiln.example' },
          ],
        },
      })

      // THEN: it is refused naming the second row's address, and nothing is stored
      expect(refused.status()).toBe(400)
      const body = (await refused.json()) as {
        readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
      }
      const second = body.fieldErrors?.find((error) => error.name === 'attendees.1.email')
      expect(second?.message).toMatch(/^Attendees, row 2: /)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM registrations')).toBe(0)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(0)
    }
  )

  test(
    'APP-FORMS-REPEAT-013: erasing a respondent removes her attendee records and her registration, and a group whose table records no creator is refused in an app with accounts',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the registration for signed-in members, Amara signed in
      await startServerWithSchema(
        teamApp({ form: { access: { require: 'authenticated' as const } } }),
        { freshDatabase: true }
      )
      const amara = await createAuthenticatedUser({
        email: 'amara@kiln.example',
        password: 'Kiln-Crew-2026!',
        name: 'Amara Okafor',
      })

      // WHEN: she registers her team with two attendees
      const sent = await page.request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
          ],
        },
      })
      expect(sent.status()).toBe(201)

      // WHEN: she asks for her account to be erased, and the grace period has passed
      const scheduled = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${amara.user.id}'`
      )
      const swept = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status()).toBe(200)

      // THEN: neither her attendee records nor her registration remain
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(0)
      expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM registrations')).toBe(0)

      // GIVEN: the same registration, its attendees table recording no creator
      // WHEN: it is read
      // THEN: it is refused, naming the form, the group and the missing creator field
      await expect(startServerWithSchema(teamApp({ attendeesAuthored: false }))).rejects.toThrow(
        /team-registration[\s\S]*attendees[\s\S]*created-by/
      )
    }
  )

  test(
    'APP-FORMS-REPEAT-014: the submissions CSV export gives a group one column, one line per row, and quotes a row value that starts like a formula',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the registration, and the club's admin
      await startServerWithSchema(teamApp(), { freshDatabase: true })
      await createAuthenticatedAdmin({
        email: 'admin@kiln.example',
        password: 'Kiln-Admin-2026!',
        name: 'Club admin',
      })

      // WHEN: a team registers two attendees, the second named like a formula
      const sent = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Kiln Crew',
          attendees: [
            { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
            { full_name: '=SUM(A1:A9)', email: 'leo@kiln.example' },
          ],
        },
      })
      expect(sent.status()).toBe(201)

      // WHEN: the admin exports the submissions as CSV
      const exported = await request.get(
        '/api/admin/forms/team-registration/submissions/export?format=csv'
      )
      expect(exported.status()).toBe(200)
      const csv = await exported.text()

      // THEN: the group has one column, one line per row, the formula-like value quoted
      expect(csv.split(/\r?\n/)[0]).toContain('Attendees')
      expect(csv).toContain('Full name: Amara Okafor; Email: amara@kiln.example')
      expect(csv).toContain("Full name: '=SUM(A1:A9); Email: leo@kiln.example")
      expect(csv).not.toMatch(/(^|[,;:\s])=SUM/m)
    }
  )

  test(
    'APP-FORMS-REPEAT-015: a row naming, in a link column of the child table, a record the respondent may not read is refused exactly as a row naming a record that does not exist, while a record the column offers her is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: each attendee picks the workshop she joins; a visitor reads the
      // open workshops only, and the board's private session is not one of them
      const withWorkshops = workshopsApp()
      await startServerWithSchema(withWorkshops, { freshDatabase: true })
      await executeQuery(
        "INSERT INTO workshops (id, title, status) VALUES (100, 'Raku firing', 'open'), (101, 'Board pottery evening', 'private')"
      )

      // AND (positive control): an attendee naming the open workshop is stored
      const offered = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Kiln Crew',
          attendees: [{ full_name: 'Amara Okafor', email: 'amara@kiln.example', workshop: '100' }],
        },
      })
      expect(offered.status(), await offered.text()).toBe(201)

      // WHEN: a team names a workshop that does not exist (the reference answer)
      const missing = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Glaze Gang',
          attendees: [{ full_name: 'Leo Brandt', email: 'leo@kiln.example', workshop: '987654' }],
        },
      })

      // AND: another names the private session she may not read
      const hidden = await request.post('/api/forms/team-registration/submissions', {
        data: {
          team_name: 'The Slip Casters',
          attendees: [{ full_name: 'Noah Fischer', email: 'noah@kiln.example', workshop: '101' }],
        },
      })

      // THEN: both are refused alike, naming nothing of the session
      expect(missing.status()).toBeGreaterThanOrEqual(400)
      expect(hidden.status()).toBe(missing.status())
      const hiddenBody = await hidden.text()
      expect(JSON.parse(hiddenBody)).toEqual(await missing.json())
      expect(hiddenBody).not.toContain('Board pottery')

      // AND: only the control team and its one attendee are stored
      expect(await countOf(executeQuery, 'SELECT COUNT(*) AS n FROM registrations')).toBe(1)
      expect(await countOf(executeQuery, 'SELECT COUNT(*) AS n FROM attendees')).toBe(1)
    }
  )
})

// ---------------------------------------------------------------------------
// Options that run out: a workshop booking with places per session
// ---------------------------------------------------------------------------

type FormEncoded = NonNullable<AppEncoded['forms']>[number]

const bookingApp = (
  sessionOptions: readonly FormFieldOption[] = [
    { value: 'saturday-pottery', label: 'Saturday pottery', limit: 2, showRemaining: true },
    { value: 'sunday-weaving', label: 'Sunday weaving' },
  ],
  extra: Partial<FormEncoded> = {}
): AppEncoded => ({
  name: 'workshop-booking-app',
  forms: [
    {
      id: 1,
      name: 'workshop-booking',
      title: 'Book a workshop',
      submitTo: {},
      fields: [
        {
          kind: 'standalone',
          name: 'full_name',
          inputType: 'short-text',
          label: 'Full name',
          required: true,
        },
        {
          kind: 'standalone',
          name: 'session',
          inputType: 'radio',
          label: 'Session',
          required: true,
          options: sessionOptions,
        },
      ],
      onSuccess: { type: 'message', message: 'Your place is booked.' },
      ...extra,
    },
  ],
})

const book = (request: APIRequestContext, name: string, session: string) =>
  request.post('/api/forms/workshop-booking/submissions', {
    data: { full_name: name, session },
  })

const pottery = (page: Page) => page.getByRole('radio', { name: /Saturday pottery/ })

/** The booking filed into a bookings table, names unique or the session write-only when asked. */
const bookedIntoTable = (
  extra: Partial<FormEncoded> = {},
  uniqueNames = false,
  sessionWriteOnly = false
): AppEncoded => {
  const booking = bookingApp(undefined, {
    submitTo: { table: 'bookings', mapping: { full_name: 'full_name', session: 'session' } },
    ...extra,
  })
  return {
    ...booking,
    tables: [
      {
        id: 1,
        name: 'bookings',
        fields: [
          {
            id: 1,
            name: 'full_name',
            type: 'single-line-text' as const,
            required: true,
            unique: uniqueNames,
          },
          {
            id: 2,
            name: 'session',
            type: 'single-line-text' as const,
            ...(sessionWriteOnly ? { writeOnly: true } : {}),
          },
        ],
        permissions: OPEN,
      },
    ],
  }
}

/** INVENTORY-001: the count left is shown, then the option is sold out. */
async function expectOptionRunsOut(page: Page, request: APIRequestContext): Promise<void> {
  await page.goto('/forms/workshop-booking')
  await expect(page.getByText('2 left')).toBeVisible()
  await page.getByRole('textbox', { name: 'Full name' }).fill('Amara Okafor')
  await pottery(page).check()
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByText('Your place is booked.')).toBeVisible()
  await page.goto('/forms/workshop-booking')
  await expect(page.getByText('1 left')).toBeVisible()
  expect((await book(request, 'Leo Brandt', 'saturday-pottery')).status()).toBe(201)
  await page.goto('/forms/workshop-booking')
  await expect(pottery(page)).toBeDisabled()
  await expect(page.getByText('Sold out')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Sunday weaving' })).toBeEnabled()
}

const potteryBookings = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  Number(
    (
      await executeQuery(
        `SELECT count(*) AS n FROM system.form_submissions WHERE form_name = 'workshop-booking' AND data->>'session' = 'saturday-pottery'`
      )
    ).rows[0]?.n
  )

test.describe('US-FORMS-REPEATING-GROUPS: options that run out', () => {
  test(
    'APP-FORMS-INVENTORY-001: an option with a limit of 2 says 2 left, then 1 left, then is drawn disabled as sold out',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: a workshop booking whose pottery session has two places
      await startServerWithSchema(bookingApp(), { freshDatabase: true })

      // WHEN: one place is booked in a browser, then the other by a client
      // THEN: the page says 2 left, then 1 left, then draws the session sold out
      await expectOptionRunsOut(page, request)
    }
  )

  test(
    'APP-FORMS-INVENTORY-002: a submission naming a sold-out option is refused with the same sentence and status as an option never offered',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking, the pottery session's two places taken
      await startServerWithSchema(bookingApp(), { freshDatabase: true })
      await book(request, 'Amara Okafor', 'saturday-pottery')
      await book(request, 'Leo Brandt', 'saturday-pottery')

      // WHEN: a third booking names pottery, and another names a session never offered
      const soldOut = await book(request, 'Noah Fischer', 'saturday-pottery')
      const unknown = await book(request, 'Noah Fischer', 'monday-glassblowing')

      // THEN: both are refused alike, and pottery still holds two bookings
      expect(soldOut.status()).toBe(unknown.status())
      expect(soldOut.status()).toBe(400)
      expect(await soldOut.json()).toEqual(await unknown.json())
      expect(await potteryBookings(executeQuery)).toBe(2)
    }
  )

  test(
    'APP-FORMS-INVENTORY-003: five submissions sent at once for the last place store exactly one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking, one pottery place left
      await startServerWithSchema(bookingApp(), { freshDatabase: true })
      await book(request, 'Amara Okafor', 'saturday-pottery')

      // WHEN: five people send for the last place at once
      const racers = ['Leo', 'Noah', 'Ines', 'Sam', 'Mia']
      const answers = await Promise.all(
        racers.map((name) => book(request, `${name} Racer`, 'saturday-pottery'))
      )

      // THEN: one is stored, four are refused, and pottery holds two bookings
      expect(answers.map((answer) => answer.status()).toSorted()).toEqual([201, 400, 400, 400, 400])
      expect(await potteryBookings(executeQuery)).toBe(2)
    }
  )

  test(
    'APP-FORMS-INVENTORY-004: deleting an accepted submission gives its place back, and an edit that changes the choice frees the old option’s place',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking, editable for a day, both pottery places taken
      await startServerWithSchema(bookingApp(undefined, { editAfterSubmit: { window: '24h' } }), {
        freshDatabase: true,
      })
      const amara = await book(request, 'Amara Okafor', 'saturday-pottery')
      const { editUrl } = (await amara.json()) as { editUrl: string }
      await book(request, 'Leo Brandt', 'saturday-pottery')
      await page.goto('/forms/workshop-booking')
      await expect(pottery(page)).toBeDisabled()

      // WHEN: Amara moves to the weaving session through her edit link
      const token = editUrl.split('/').pop()
      const moved = await request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
        data: { full_name: 'Amara Okafor', session: 'sunday-weaving' },
      })
      expect(moved.ok()).toBe(true)

      // THEN: one pottery place is free again
      await page.goto('/forms/workshop-booking')
      await expect(pottery(page)).toBeEnabled()
      await expect(page.getByText('1 left')).toBeVisible()

      // WHEN: Leo's booking is deleted
      await executeQuery(
        `DELETE FROM system.form_submissions WHERE form_name = 'workshop-booking' AND data->>'full_name' = 'Leo Brandt'`
      )

      // THEN: both pottery places are free at the next request
      await page.goto('/forms/workshop-booking')
      await expect(page.getByText('2 left')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-INVENTORY-005: a limit on a ranking option or on a question whose choices come from a table, or showRemaining without a limit, is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the booking, its limits placed where they cannot work one at a time
      // WHEN: each is read
      // THEN: each is refused, naming the form and the option
      await expect(
        startServerWithSchema(
          bookingApp([
            { value: 'saturday-pottery', label: 'Saturday pottery', showRemaining: true },
            { value: 'sunday-weaving', label: 'Sunday weaving' },
          ])
        )
      ).rejects.toThrow(/workshop-booking[\s\S]*saturday-pottery[\s\S]*showRemaining/)
      await expect(
        startServerWithSchema({
          ...bookingApp(),
          forms: [
            {
              ...bookingApp().forms![0]!,
              fields: [
                {
                  kind: 'standalone',
                  name: 'session',
                  inputType: 'ranking',
                  label: 'Rank the sessions',
                  options: [
                    { value: 'saturday-pottery', label: 'Saturday pottery', limit: 4 },
                    { value: 'sunday-weaving', label: 'Sunday weaving' },
                  ],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/workshop-booking[\s\S]*saturday-pottery[\s\S]*limit/)
    }
  )

  test(
    'APP-FORMS-INVENTORY-006: an edit that moves a booking to another limited option writes the new option into the record, and the stored submission names that record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking filed into a bookings table, editable for a day
      await startServerWithSchema(bookedIntoTable({ editAfterSubmit: { window: '24h' } }), {
        freshDatabase: true,
      })
      const amara = await book(request, 'Amara Okafor', 'saturday-pottery')
      expect(amara.status()).toBe(201)
      const { editUrl } = (await amara.json()) as { editUrl: string }

      // WHEN: Amara moves to the weaving session through her edit link
      const token = editUrl.split('/').pop()
      const moved = await request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
        data: { full_name: 'Amara Okafor', session: 'sunday-weaving' },
      })
      expect(moved.status()).toBe(200)

      // THEN: her booking record holds the weaving session
      expect((await executeQuery('SELECT full_name, session FROM bookings')).rows).toEqual([
        { full_name: 'Amara Okafor', session: 'sunday-weaving' },
      ])

      // AND: the stored submission names her booking record
      expect(
        (
          await executeQuery(
            `SELECT s.linked_record_id = CAST(b.id AS TEXT) AS linked FROM system.form_submissions s, bookings b WHERE s.form_name = 'workshop-booking'`
          )
        ).rows
      ).toEqual([{ linked: true }])
    }
  )

  test(
    'APP-FORMS-INVENTORY-007: a submission choosing a limited option that the table refuses takes no place and leaves nothing stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the booking filed into a table taking each name once, Amara booked on pottery
      await startServerWithSchema(bookedIntoTable({}, true), { freshDatabase: true })
      expect((await book(request, 'Amara Okafor', 'saturday-pottery')).status()).toBe(201)

      // WHEN: a second booking under the same name chooses pottery
      const refused = await book(request, 'Amara Okafor', 'saturday-pottery')

      // THEN: it is refused, and pottery still counts one booking with one place left
      expect(refused.ok()).toBe(false)
      expect(await potteryBookings(executeQuery)).toBe(1)
      await page.goto('/forms/workshop-booking')
      await expect(page.getByText('1 left')).toBeVisible()
      await expect(pottery(page)).toBeEnabled()
    }
  )

  test(
    'APP-FORMS-INVENTORY-008: several edits sent at once moving bookings to the last place store exactly one move',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: five pottery bookings, editable for a day, and one weaving place
      await startServerWithSchema(
        bookingApp(
          [
            { value: 'saturday-pottery', label: 'Saturday pottery', limit: 10 },
            { value: 'sunday-weaving', label: 'Sunday weaving', limit: 1 },
          ],
          { editAfterSubmit: { window: '24h' } }
        ),
        { freshDatabase: true }
      )
      const names = ['Amara', 'Leo', 'Noah', 'Ines', 'Sam']
      const tokens: string[] = []
      for (const name of names) {
        const booked = await book(request, `${name} Potter`, 'saturday-pottery')
        tokens.push(((await booked.json()) as { editUrl: string }).editUrl.split('/').pop()!)
      }

      // WHEN: all five move to weaving at once
      const moves = await Promise.all(
        tokens.map((token, index) =>
          request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
            data: { full_name: `${names[index]} Potter`, session: 'sunday-weaving' },
          })
        )
      )

      // THEN: one move is stored, four are refused, and weaving holds one booking
      expect(moves.map((move) => move.status()).toSorted()).toEqual([200, 400, 400, 400, 400])
      expect(
        await countOf(
          executeQuery,
          `SELECT count(*) AS n FROM system.form_submissions WHERE form_name = 'workshop-booking' AND data->>'session' = 'sunday-weaving'`
        )
      ).toBe(1)
    }
  )

  test(
    'APP-FORMS-INVENTORY-009: a limit on an option of a question written to a write-only column is refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the booking filed into a table whose session column is write-only
      // WHEN: it is read
      // THEN: it is refused, naming the form and the option
      await expect(startServerWithSchema(bookedIntoTable({}, false, true))).rejects.toThrow(
        /workshop-booking[\s\S]*saturday-pottery[\s\S]*write-only/
      )
    }
  )

  test(
    'APP-FORMS-REPEATING-GROUPS-REGRESSION: a team registers three attendees for a limited workshop, and the workshop sells out',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      request,
      mailpit,
      startServerWithSchema,
      executeQuery,
      webhook,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      await test.step('APP-FORMS-REPEAT-001: two rows become the team and two linked attendees', async () => {
        await withBooted(registrationApp(), async (url) => {
          await expectTwoRowsStoredAsLinkedRecords(page, request, url)
        })
      })

      await test.step('APP-FORMS-REPEAT-002: a removed row is not sent, and the count is bounded', async () => {
        await withBooted(registrationApp(), async (url) => {
          await page.goto(`${url}/forms/team-registration`)
          await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
          await fillRow(page, 1, 'Amara Okafor', 'amara@kiln.example')
          await page.getByRole('button', { name: 'Add an attendee' }).click()
          await fillRow(page, 2, 'Leo Brandt', 'leo@kiln.example')
          await page.getByRole('button', { name: 'Remove Attendee 2' }).click()
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect(page.getByText('Your team is registered.')).toBeVisible()
          expect(
            (await recordsOf(request, url, 'attendees')).map((a) => a.fields['full_name'])
          ).toEqual(['Amara Okafor'])
          const four = Array.from({ length: 4 }, (_, n) => [`M${n}`, `m${n}@kiln.example`] as const)
          const tooMany = await sendTeam(request, url, team(four))
          expect(JSON.stringify(await tooMany.json())).toContain('Attendees accepts at most 3 rows')
          const none = await sendTeam(request, url, team([]))
          expect(JSON.stringify(await none.json())).toContain('Attendees needs at least 1 row')
        })
      })

      await test.step('APP-FORMS-REPEAT-003: a refused row names the group and the row, and nothing is stored', async () => {
        await withBooted(registrationApp(), async (url) => {
          const refused = await sendTeam(
            request,
            url,
            team([
              ['Amara Okafor', 'amara@kiln.example'],
              ['Leo Brandt', 'leo at kiln'],
            ])
          )
          expect(refused.status()).toBe(400)
          expect((await refused.json()).fieldErrors).toContainEqual({
            name: 'attendees.1.email',
            message: 'Attendees, row 2: Email must be a valid email address',
          })
          expect(await recordsOf(request, url, 'registrations')).toEqual([])
        })
      })

      await test.step('APP-FORMS-REPEAT-004: a row the database refuses leaves nothing of the submission', async () => {
        await withBooted(registrationApp({ unique: true }), async (url) => {
          const first = team([['Amara Okafor', 'amara@kiln.example']])
          expect((await sendTeam(request, url, first)).status()).toBe(201)
          const again = await sendTeam(request, url, {
            ...team([
              ['Noah Fischer', 'noah@glaze.example'],
              ['Amara Okafor', 'amara@kiln.example'],
            ]),
            team_name: 'The Glaze Gang',
          })
          expect(again.ok()).toBe(false)
          expect(await recordsOf(request, url, 'registrations')).toHaveLength(1)
          expect(await recordsOf(request, url, 'attendees')).toHaveLength(1)
        })
      })

      await test.step('APP-FORMS-REPEAT-005 + APP-FORMS-REPEAT-008: without script, rows are added, kept as text, and stored', async () => {
        await withBooted(registrationApp(), async (url) => {
          const plain = await withoutScript(browser, url)
          try {
            await plain.goto('/forms/team-registration')
            await fillRow(plain, 1, '<b>Amara</b>', 'amara@kiln.example')
            await plain.getByRole('button', { name: 'Submit' }).click()
            await expect(
              plain
                .getByRole('group', { name: 'Attendee 1' })
                .getByRole('textbox', { name: 'Full name' })
            ).toHaveValue('<b>Amara</b>')
            await expect(plain.locator('main b')).toHaveCount(0)
            await plain.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
            await plain.getByRole('button', { name: 'Add an attendee' }).click()
            await fillRow(plain, 2, 'Leo Brandt', 'leo@kiln.example')
            await plain.getByRole('button', { name: 'Submit' }).click()
            await expect
              .poll(async () =>
                (await recordsOf(request, url, 'attendees')).map((a) => a.fields['full_name'])
              )
              .toEqual(['<b>Amara</b>', 'Leo Brandt'])
          } finally {
            await plain.context().close()
          }
        })
      })

      await test.step('APP-FORMS-REPEAT-006: a step checks its rows, and a draft keeps them', async () => {
        const steps = registrationApp({
          form: {
            saveAndResume: { enabled: true },
            layout: 'multi-step',
            steps: [
              { id: 'team', title: 'Team', fields: ['team_name'] },
              { id: 'people', title: 'People', fields: ['attendees'] },
            ],
          },
        })
        const smtp = mailpit.getSmtpEnv('noreply@sovrium.com', { fromName: 'Sovrium' })
        await withBooted(
          steps,
          async (url) => {
            const step = await request.post(
              `${url}/api/forms/team-registration/steps/people/advance`,
              {
                data: { team_name: 'The Kiln Crew', attendees: [{ full_name: 'Amara Okafor' }] },
              }
            )
            expect(JSON.stringify(await step.json())).toContain('Attendees, row 1: Email')
            const address = mailpit.email('amara.kiln-regression')
            const draft = await request.post(`${url}/api/forms/team-registration/drafts`, {
              data: {
                email: address,
                data: team([
                  ['Amara Okafor', 'amara@kiln.example'],
                  ['Leo Brandt', 'leo@kiln.example'],
                ]),
              },
            })
            expect(draft.status()).toBe(201)
            const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
            const href = extractUrlFromEmail(mail.HTML, /\/forms\/team-registration\?resume=/)
            const resume = new URL((href ?? '').replaceAll('&amp;', '&'))
            await page.goto(`${url}${resume.pathname}${resume.search}`)
            await page.getByRole('button', { name: 'Next' }).click()
            await expect(
              page
                .getByRole('group', { name: 'Attendee 2' })
                .getByRole('textbox', { name: 'Full name' })
            ).toHaveValue('Leo Brandt')
          },
          smtp
        )
      })

      await test.step('APP-FORMS-REPEAT-016: on the second step, Add adds and announces a row, on the same step, with no step request', async () => {
        const twoSteps = registrationApp({
          form: {
            layout: 'multi-step',
            steps: [
              { id: 'team', title: 'Team', fields: ['team_name'] },
              { id: 'people', title: 'People', fields: ['attendees'] },
            ],
          },
        })
        await withBooted(twoSteps, async (url) => {
          await page.goto(`${url}/forms/team-registration`)
          await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
          await page.getByRole('button', { name: 'Next' }).click()
          const add = page.getByRole('button', { name: 'Add an attendee' })
          await expect(add).toBeVisible()
          const rows = page.locator('[data-repeat-row]')
          const before = await rows.count()
          const stepRequests: string[] = []
          const watch = (sent: { url: () => string }): void => {
            if (sent.url().includes('/steps/')) stepRequests.push(sent.url())
          }
          page.on('request', watch)
          await add.click()
          await expect(rows).toHaveCount(before + 1)
          await expect(page.locator('[data-repeat-status]')).not.toBeEmpty()
          await expect(page.locator('form')).toHaveAttribute('data-active-step', 'people')
          await expect(add).toBeVisible()
          page.off('request', watch)
          expect(stepRequests).toEqual([])
        })
      })

      await test.step('APP-FORMS-REPEAT-007: rows are named groups, named in French, with the focus on a new row', async () => {
        const french = registrationApp({
          group: { addLabel: undefined, rowLabel: undefined },
          app: {
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
              ],
              translations: { en: {}, fr: {} },
            },
          },
        })
        await withBooted(french, async (url) => {
          await page.goto(`${url}/forms/team-registration?lang=fr`)
          await page.getByRole('button', { name: 'Ajouter une ligne' }).click()
          const second = page.getByRole('group', { name: 'Ligne 2' })
          await expect(second.getByRole('textbox', { name: 'Full name' })).toBeFocused()
          const remove = second.getByRole('button', { name: 'Retirer : Ligne 2' })
          expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(24)
        })
      })

      await test.step('APP-FORMS-REPEAT-009: her attendee records are in her data export', async () => {
        const members = registrationApp({
          form: { access: { require: 'authenticated' } },
          app: { auth: { strategies: [{ type: 'emailAndPassword' }], allowSignUp: true } },
        })
        await withBooted(members, async (url) => {
          const signUp = await page.request.post(`${url}/api/auth/sign-up/email`, {
            data: {
              email: 'amara@kiln.example',
              password: 'Kiln-Crew-2026!',
              name: 'Amara Okafor',
            },
          })
          expect(signUp.ok()).toBe(true)
          const sent = await page.request.post(`${url}/api/forms/team-registration/submissions`, {
            data: team([['Leo Brandt', 'leo@kiln.example']]),
          })
          expect(sent.status()).toBe(201)
          const exported = (await (await page.request.get(`${url}/api/account/export`)).json()) as {
            authoredRecords: ReadonlyArray<{ tableSlug: string; fields: Record<string, unknown> }>
          }
          expect(
            exported.authoredRecords
              .filter((record) => record.tableSlug === 'attendees')
              .map((record) => record.fields['full_name'])
          ).toEqual(['Leo Brandt'])
        })
      })

      await test.step('APP-FORMS-REPEAT-010: a misplaced group is refused when the config is read', async () => {
        await expectBootRefused(
          registrationApp({ group: { table: 'guests' } }),
          /team-registration[\s\S]*attendees[\s\S]*guests/
        )
        await expectBootRefused(
          registrationApp({ form: { editAfterSubmit: { window: '24h' } } }),
          /team-registration[\s\S]*attendees[\s\S]*editAfterSubmit/
        )
      })

      await test.step('APP-FORMS-REPEAT-011: a second group the database refuses stores nothing, delivers nothing and keeps the cap free', async () => {
        await startServerWithSchema(
          teamApp({
            withKit: true,
            webhookUrl: webhook.getEndpointUrl(),
            form: { availability: { maxSubmissions: 1 } },
          }),
          { freshDatabase: true }
        )
        await executeQuery(
          `INSERT INTO equipment (item, created_by) VALUES ('Kiln K-200', 'system')`
        )
        const refused = await request.post('/api/forms/team-registration/submissions', {
          data: {
            team_name: 'The Kiln Crew',
            attendees: [{ full_name: 'Amara Okafor', email: 'amara@kiln.example' }],
            kit: [{ item: 'Kiln K-200' }],
          },
        })
        expect(refused.ok()).toBe(false)
        expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM registrations')).toBe(0)
        expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(0)
        const accepted = await request.post('/api/forms/team-registration/submissions', {
          data: {
            team_name: 'The Glaze Gang',
            attendees: [
              { full_name: 'Noah Fischer', email: 'noah@glaze.example' },
              { full_name: '=SUM(A1:A9)', email: 'sum@glaze.example' },
            ],
            kit: [{ item: 'Pottery wheel' }],
          },
        })
        expect(accepted.status()).toBe(201)
        const teamsDelivered = async () =>
          (await webhook.getReceivedPayloads()).map(
            (payload) =>
              (payload.body as { data?: { record?: { team_name?: string } } }).data?.record
                ?.team_name
          )
        await expect.poll(teamsDelivered).toContain('The Glaze Gang')
        expect(await teamsDelivered()).not.toContain('The Kiln Crew')
      })

      await test.step('APP-FORMS-REPEAT-012: two rows giving one address are refused naming the second row', async () => {
        const refused = await request.post('/api/forms/team-registration/submissions', {
          data: {
            team_name: 'The Kiln Crew',
            attendees: [
              { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
              { full_name: 'Amara O.', email: 'amara@kiln.example' },
            ],
          },
        })
        expect(refused.status()).toBe(400)
        const body = (await refused.json()) as {
          readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
        }
        const second = body.fieldErrors?.find((error) => error.name === 'attendees.1.email')
        expect(second?.message).toMatch(/^Attendees, row 2: /)
        expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(2)
      })

      await test.step('APP-FORMS-REPEAT-014: the CSV export gives a group one column, a line per row, a formula quoted', async () => {
        await createAuthenticatedAdmin({
          email: 'admin@kiln.example',
          password: 'Kiln-Admin-2026!',
          name: 'Club admin',
        })
        const exported = await request.get(
          '/api/admin/forms/team-registration/submissions/export?format=csv'
        )
        expect(exported.status()).toBe(200)
        const csv = await exported.text()
        expect(csv.split(/\r?\n/)[0]).toContain('Attendees')
        expect(csv).toContain('Full name: Noah Fischer; Email: noah@glaze.example')
        expect(csv).toContain("Full name: '=SUM(A1:A9); Email: sum@glaze.example")
        expect(csv).not.toMatch(/(^|[,;:\s])=SUM/m)
      })

      await test.step('APP-FORMS-REPEAT-013: erasing a respondent removes her attendees and her registration, and an unauthored group is refused', async () => {
        await startServerWithSchema(
          teamApp({ form: { access: { require: 'authenticated' as const } } }),
          { freshDatabase: true }
        )
        const amara = await createAuthenticatedUser({
          email: 'amara@kiln.example',
          password: 'Kiln-Crew-2026!',
          name: 'Amara Okafor',
        })
        const sent = await page.request.post('/api/forms/team-registration/submissions', {
          data: {
            team_name: 'The Kiln Crew',
            attendees: [
              { full_name: 'Amara Okafor', email: 'amara@kiln.example' },
              { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
            ],
          },
        })
        expect(sent.status()).toBe(201)
        const scheduled = await page.request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${amara.user.id}'`
        )
        const swept = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.status()).toBe(200)
        expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM attendees')).toBe(0)
        expect(await countOf(executeQuery, 'SELECT count(*) AS n FROM registrations')).toBe(0)
        await expect(
          startServerWithSchema(teamApp({ attendeesAuthored: false }), { freshDatabase: true })
        ).rejects.toThrow(/team-registration[\s\S]*attendees[\s\S]*created-by/)
      })

      await test.step('APP-FORMS-REPEAT-015: a row naming a workshop she may not read is refused as a missing one', async () => {
        await startServerWithSchema(workshopsApp(), { freshDatabase: true })
        await executeQuery(
          "INSERT INTO workshops (id, title, status) VALUES (100, 'Raku firing', 'open'), (101, 'Board pottery evening', 'private')"
        )
        expect((await sendWorkshopTeam(request, 'The Kiln Crew', '100')).status()).toBe(201)
        const missing = await sendWorkshopTeam(request, 'The Glaze Gang', '987654')
        const hidden = await sendWorkshopTeam(request, 'The Slip Casters', '101')
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
        expect(await countOf(executeQuery, 'SELECT COUNT(*) AS n FROM attendees')).toBe(1)
      })

      await startServerWithSchema(bookingApp(), { freshDatabase: true })

      await test.step('APP-FORMS-INVENTORY-001: the pottery session runs out', async () => {
        await expectOptionRunsOut(page, request)
      })

      await test.step('APP-FORMS-INVENTORY-002: a sold-out choice is refused like an unknown one', async () => {
        const soldOut = await book(request, 'Noah Fischer', 'saturday-pottery')
        const unknown = await book(request, 'Noah Fischer', 'monday-glassblowing')
        expect(await soldOut.json()).toEqual(await unknown.json())
        expect(await potteryBookings(executeQuery)).toBe(2)
      })

      await test.step('APP-FORMS-INVENTORY-003: racers for the last place store exactly one', async () => {
        await startServerWithSchema(bookingApp(), { freshDatabase: true })
        await book(request, 'Amara Okafor', 'saturday-pottery')
        const answers = await Promise.all(
          ['Leo', 'Noah', 'Ines'].map((name) => book(request, `${name} Racer`, 'saturday-pottery'))
        )
        expect(answers.map((answer) => answer.status()).toSorted()).toEqual([201, 400, 400])
        expect(await potteryBookings(executeQuery)).toBe(2)
      })

      await test.step('APP-FORMS-INVENTORY-004: an edit and a deletion give places back', async () => {
        await startServerWithSchema(bookingApp(undefined, { editAfterSubmit: { window: '24h' } }), {
          freshDatabase: true,
        })
        const amara = await book(request, 'Amara Okafor', 'saturday-pottery')
        const { editUrl } = (await amara.json()) as { editUrl: string }
        await book(request, 'Leo Brandt', 'saturday-pottery')
        const token = editUrl.split('/').pop()
        const moved = await request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
          data: { full_name: 'Amara Okafor', session: 'sunday-weaving' },
        })
        expect(moved.ok()).toBe(true)
        await page.goto('/forms/workshop-booking')
        await expect(page.getByText('1 left')).toBeVisible()
        await executeQuery(
          `DELETE FROM system.form_submissions WHERE form_name = 'workshop-booking' AND data->>'full_name' = 'Leo Brandt'`
        )
        await page.goto('/forms/workshop-booking')
        await expect(page.getByText('2 left')).toBeVisible()
      })

      await test.step('APP-FORMS-INVENTORY-006 + APP-FORMS-INVENTORY-007: an edit moves the record to another option, and a refused booking takes no place', async () => {
        await startServerWithSchema(bookedIntoTable({ editAfterSubmit: { window: '24h' } }, true), {
          freshDatabase: true,
        })
        const amara = await book(request, 'Amara Okafor', 'saturday-pottery')
        const token = ((await amara.json()) as { editUrl: string }).editUrl.split('/').pop()
        const moved = await request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
          data: { full_name: 'Amara Okafor', session: 'sunday-weaving' },
        })
        expect(moved.status()).toBe(200)
        expect((await executeQuery('SELECT full_name, session FROM bookings')).rows).toEqual([
          { full_name: 'Amara Okafor', session: 'sunday-weaving' },
        ])
        const linked = await executeQuery(
          `SELECT s.linked_record_id = CAST(b.id AS TEXT) AS linked FROM system.form_submissions s, bookings b WHERE s.form_name = 'workshop-booking'`
        )
        expect(linked.rows).toEqual([{ linked: true }])
        expect((await book(request, 'Leo Brandt', 'saturday-pottery')).status()).toBe(201)
        expect((await book(request, 'Leo Brandt', 'saturday-pottery')).ok()).toBe(false)
        expect(await potteryBookings(executeQuery)).toBe(1)
        await page.goto('/forms/workshop-booking')
        await expect(page.getByText('1 left')).toBeVisible()
        await expect(pottery(page)).toBeEnabled()
      })

      await test.step('APP-FORMS-INVENTORY-008: edits racing for the last place store exactly one move', async () => {
        await startServerWithSchema(
          bookingApp(
            [
              { value: 'saturday-pottery', label: 'Saturday pottery', limit: 10 },
              { value: 'sunday-weaving', label: 'Sunday weaving', limit: 1 },
            ],
            { editAfterSubmit: { window: '24h' } }
          ),
          { freshDatabase: true }
        )
        const names = ['Amara', 'Leo', 'Noah']
        const tokens = await Promise.all(
          names.map(async (name) => {
            const booked = await book(request, `${name} Potter`, 'saturday-pottery')
            return ((await booked.json()) as { editUrl: string }).editUrl.split('/').pop()
          })
        )
        const moves = await Promise.all(
          tokens.map((token, index) =>
            request.put(`/api/forms/workshop-booking/submissions/edit/${token}`, {
              data: { full_name: `${names[index]} Potter`, session: 'sunday-weaving' },
            })
          )
        )
        expect(moves.map((move) => move.status()).toSorted()).toEqual([200, 400, 400])
        expect(
          await countOf(
            executeQuery,
            `SELECT count(*) AS n FROM system.form_submissions WHERE form_name = 'workshop-booking' AND data->>'session' = 'sunday-weaving'`
          )
        ).toBe(1)
      })

      await test.step('APP-FORMS-INVENTORY-005 + APP-FORMS-INVENTORY-009: a limit that cannot count is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            bookingApp([
              { value: 'saturday-pottery', label: 'Saturday pottery', showRemaining: true },
              { value: 'sunday-weaving', label: 'Sunday weaving' },
            ])
          )
        ).rejects.toThrow(/workshop-booking[\s\S]*saturday-pottery[\s\S]*showRemaining/)
        await expect(startServerWithSchema(bookedIntoTable({}, false, true))).rejects.toThrow(
          /workshop-booking[\s\S]*saturday-pottery[\s\S]*write-only/
        )
      })

      await test.step('APP-FORMS-REPEAT-017: after a keystroke in a row, before a step shown on a condition, Add and Remove stay in the group and the form sends', async () => {
        await withBooted(
          ruledRegistration({
            notes: { visibleWhen: { field: 'team_name', operator: 'notEmpty' } },
          }),
          (url) => expectAddAndRemoveStayInTheGroup(page, request, url)
        )
      })

      await test.step('APP-FORMS-REPEAT-018: the same on a step that branches to another step on a condition', async () => {
        await withBooted(
          ruledRegistration({
            people: {
              goToWhen: [{ when: { field: 'team_name', operator: 'notEmpty' }, goTo: 'notes' }],
            },
          }),
          (url) => expectAddAndRemoveStayInTheGroup(page, request, url)
        )
      })

      await test.step("APP-FORMS-REPEAT-019: a review after the group's step offers the form's own send button, never Add or Remove", async () => {
        await withBooted(reviewedRegistration(), (url) =>
          expectReviewOffersTheFormsOwnSend(page, request, url)
        )
      })

      await test.step('APP-FORMS-REPEAT-020: a timed form sending at zero marks its own send button as pending, never Add or Remove', async () => {
        await withBooted(timedRegistration(), (url) =>
          expectTimeUpMarksTheFormsOwnSend(page, request, url)
        )
      })
    }
  )
})

// ---------------------------------------------------------------------------
// The form's own send button, on a form whose steps carry rules
// ---------------------------------------------------------------------------
//
// A group's Add and each row's Remove are submit buttons, so the group works
// without scripts, and they come before the form's send button in the page.
// Whatever moves, labels, shows or marks the send button must find the form's
// own, never the first submit button of the form.

/** The team registration in three steps, the group on the second, step rules as given. */
const ruledRegistration = (
  rules: {
    readonly people?: Readonly<Record<string, unknown>>
    readonly notes?: Readonly<Record<string, unknown>>
  },
  form: Readonly<Record<string, unknown>> = {}
): unknown => {
  const app = registrationApp({
    group: { addLabel: 'Add a row' },
    form: {
      layout: 'multi-step',
      display: { submitLabel: 'Register the team' },
      steps: [
        { id: 'team', title: 'Team', fields: ['team_name'] },
        { id: 'people', title: 'People', fields: ['attendees'], ...rules.people },
        { id: 'notes', title: 'Notes', fields: ['notes'], ...rules.notes },
      ],
      ...form,
    },
  }) as { readonly forms: ReadonlyArray<Record<string, unknown>> }
  const [registration] = app.forms
  return {
    ...app,
    forms: [
      {
        ...registration,
        fields: [
          ...(registration?.['fields'] as readonly unknown[]),
          { kind: 'standalone', name: 'notes', inputType: 'long-text', label: 'Notes' },
        ],
      },
    ],
  }
}

/**
 * REPEAT-017/018: typed into, the group keeps Add and Remove in their places,
 * Add adds a row with the focus in it, Remove removes one, and the form sends.
 */
async function expectAddAndRemoveStayInTheGroup(
  page: Page,
  request: APIRequestContext,
  url: string
): Promise<void> {
  await page.goto(`${url}/forms/team-registration`)
  await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
  await page.getByRole('button', { name: 'Next' }).click()
  const group = page.getByRole('group', { name: 'Attendees' })
  await expect(group.getByRole('button', { name: 'Add a row' })).toBeVisible()

  // Typed key by key, as a person types: each keystroke re-judges the step's end
  const first = page.getByRole('group', { name: 'Attendee 1' })
  await first.getByRole('textbox', { name: 'Full name' }).pressSequentially('Amara Okafor')
  await first.getByRole('textbox', { name: 'Email' }).pressSequentially('amara@kiln.example')

  // Add is still offered in its group, and adds a row with the focus in it
  const add = group.getByRole('button', { name: 'Add a row' })
  await expect(add).toBeVisible()
  await add.click()
  const second = page.getByRole('group', { name: 'Attendee 2' })
  await expect(second).toBeVisible()
  await expect(second.getByRole('textbox', { name: 'Full name' })).toBeFocused()

  // Each row offers its own Remove, and Remove on the second row removes it
  await expect(first.getByRole('button', { name: 'Remove Attendee 1' })).toBeVisible()
  await second.getByRole('button', { name: 'Remove Attendee 2' }).click()
  await expect(page.getByRole('group', { name: 'Attendee 2' })).toHaveCount(0)
  await expect(first.getByRole('textbox', { name: 'Full name' })).toHaveValue('Amara Okafor')

  // The step still moves on; the next step carries the form's own send button
  await expect(page.getByRole('button', { name: 'Register the team' })).toBeHidden()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).fill('Two wheels, please.')
  await page.getByRole('button', { name: 'Register the team' }).click()
  await expect(page.getByText('Your team is registered.')).toBeVisible()

  // The team and its one attendee are filed
  const teams = await recordsOf(request, url, 'registrations')
  expect(teams.map((record) => record.fields['team_name'])).toEqual(['The Kiln Crew'])
  const people = await recordsOf(request, url, 'attendees')
  expect(people.map((record) => record.fields['full_name'])).toEqual(['Amara Okafor'])
}

/** The team registration in two steps, the attendees last, ending on a review. */
const reviewedRegistration = (): unknown =>
  registrationApp({
    group: { addLabel: 'Add a row' },
    form: {
      layout: 'multi-step',
      review: { enabled: true },
      display: { submitLabel: 'Register the team' },
      steps: [
        { id: 'team', title: 'Team', fields: ['team_name'] },
        { id: 'people', title: 'People', fields: ['attendees'] },
      ],
    },
  })

/** The team registration timed at one minute, a step rule on the attendees' step, which is last. */
const timedRegistration = (): unknown =>
  registrationApp({
    group: { addLabel: 'Add a row' },
    form: {
      layout: 'multi-step',
      availability: { timeLimit: '1m' },
      display: { submitLabel: 'Register the team' },
      steps: [
        { id: 'team', title: 'Team', fields: ['team_name'] },
        {
          id: 'people',
          title: 'People',
          fields: ['attendees'],
          visibleWhen: { field: 'team_name', operator: 'notEmpty' },
        },
      ],
    },
  })

/** A group button, Add or Remove: what posts a row change rather than the form. */
const GROUP_BUTTON = '[data-repeat-add], [data-repeat-remove]'

/** The form's own send button, found as what it is: a submit button that is no group button. */
const formsOwnSend = (page: Page): Locator =>
  page.locator('form button[type="submit"]:not([data-repeat-add]):not([data-repeat-remove])')

/** Names the team, moves on to the attendees and types the first one key by key. */
const reachAttendeesTyping = async (page: Page, url: string): Promise<Locator> => {
  await page.goto(`${url}/forms/team-registration`)
  await page.getByRole('textbox', { name: 'Team name' }).fill('The Kiln Crew')
  await page.getByRole('button', { name: 'Next' }).click()
  const first = page.getByRole('group', { name: 'Attendee 1' })
  await first.getByRole('textbox', { name: 'Full name' }).pressSequentially('Amara Okafor')
  await first.getByRole('textbox', { name: 'Email' }).pressSequentially('amara@kiln.example')
  return first
}

/**
 * REPEAT-019: on the group's step, which ends on a review, each row keeps its
 * own Remove, the button that opens the review and the review's send are the
 * form's own, and sending files the answers.
 */
async function expectReviewOffersTheFormsOwnSend(
  page: Page,
  request: APIRequestContext,
  url: string
): Promise<void> {
  const first = await reachAttendeesTyping(page, url)
  const group = page.getByRole('group', { name: 'Attendees' })
  await group.getByRole('button', { name: 'Add a row' }).click()
  const second = page.getByRole('group', { name: 'Attendee 2' })
  await expect(second.getByRole('textbox', { name: 'Full name' })).toBeFocused()

  // Each row offers its own Remove, in its row
  await expect(first.getByRole('button', { name: 'Remove Attendee 1' })).toBeVisible()
  await second.getByRole('button', { name: 'Remove Attendee 2' }).click()
  await expect(page.getByRole('group', { name: 'Attendee 2' })).toHaveCount(0)

  // The button that opens the review is the form's own, no group button
  const toReview = page.getByRole('button', { name: 'Review answers' })
  await expect(toReview).toBeVisible()
  await expect(toReview).not.toHaveAttribute('data-repeat-remove')
  await expect(toReview).not.toHaveAttribute('data-repeat-add')
  await toReview.click()

  // The review lists her answer and offers the form's own send button, and no group button
  const review = page.getByRole('region', { name: 'Review your answers' })
  await expect(review).toContainText('Amara Okafor')
  const send = review.getByRole('button', { name: 'Register the team' })
  await expect(send).toBeVisible()
  await expect(send).not.toHaveAttribute('data-repeat-remove')
  await expect(send).not.toHaveAttribute('data-repeat-add')
  await expect(review.locator(GROUP_BUTTON)).toHaveCount(0)

  // Sending from the review files the team and its attendee
  await send.click()
  await expect(page.getByText('Your team is registered.')).toBeVisible()
  const people = await recordsOf(request, url, 'attendees')
  expect(people.map((record) => record.fields['full_name'])).toEqual(['Amara Okafor'])
}

/**
 * REPEAT-020: at zero, with no button pressed, the form's own send button is the
 * one marked pending, never a group button, and the answers are filed.
 */
async function expectTimeUpMarksTheFormsOwnSend(
  page: Page,
  request: APIRequestContext,
  url: string
): Promise<void> {
  await page.clock.install()
  await reachAttendeesTyping(page, url)

  // The send is held at the server's door until the pending state has been read
  const held = Promise.withResolvers<void>()
  await page.route('**/api/forms/team-registration/submissions', async (route) => {
    await held.promise
    await route.continue()
  })
  const sent = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().includes('/submissions')
  )

  // The time runs out, with no button pressed
  await page.clock.fastForward('01:01')
  await sent

  // No group button is marked pending; the form's own send button is
  await expect(page.locator(`:is(${GROUP_BUTTON})[aria-busy="true"]`)).toHaveCount(0)
  await expect(formsOwnSend(page)).toHaveCount(1)
  await expect(formsOwnSend(page)).toHaveAttribute('aria-busy', 'true')

  // The server answers, and the team and its attendee are filed
  held.resolve()
  await expect
    .poll(async () =>
      (await recordsOf(request, url, 'attendees')).map((record) => record.fields['full_name'])
    )
    .toEqual(['Amara Okafor'])
  await page.unroute('**/api/forms/team-registration/submissions')
}

test.describe("US-FORMS-REPEATING-GROUPS: the form's own send button beside a group", () => {
  test(
    'APP-FORMS-REPEAT-017: after a keystroke in a row, on a step followed by a step shown on a condition, Add stays in its group and adds a row with the focus in it, Remove still removes a row, and the form then sends',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the team registration in three steps, the third shown once a team is named
      const app = await bootFromFile(
        ruledRegistration({
          notes: { visibleWhen: { field: 'team_name', operator: 'notEmpty' } },
        })
      )
      try {
        // WHEN: she names her team, moves on and types an attendee key by key
        // THEN: Add and Remove stay in the group and work, and the form sends
        await expectAddAndRemoveStayInTheGroup(page, request, app.url)
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-018: the same holds on a step that branches to another step on a condition',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the team registration whose people step goes on to the notes once a team is named
      const app = await bootFromFile(
        ruledRegistration({
          people: {
            goToWhen: [{ when: { field: 'team_name', operator: 'notEmpty' }, goTo: 'notes' }],
          },
        })
      )
      try {
        // WHEN: she names her team, moves on and types an attendee key by key
        // THEN: Add and Remove stay in the group and work, and the form sends
        await expectAddAndRemoveStayInTheGroup(page, request, app.url)
      } finally {
        await app.stop()
      }
    }
  )

  test(
    "APP-FORMS-REPEAT-019: on a form ending on a review, with the group on its last step, the review offers the form's own send button under its label, never Add or Remove, and files the answers",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the team registration in two steps, the attendees last, ending on a review
      const app = await bootFromFile(reviewedRegistration())
      try {
        // WHEN: she fills two rows, removes the second, and asks for the review
        // THEN: each row keeps its Remove, the review's send is the form's own, and it files the answers
        await expectReviewOffersTheFormsOwnSend(page, request, app.url)
      } finally {
        await app.stop()
      }
    }
  )

  test(
    'APP-FORMS-REPEAT-020: a timed form sending at zero marks its own send button as pending, never Add or Remove, and files the answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request }) => {
      // GIVEN: the team registration, timed at one minute, with a step rule, the attendees last
      const app = await bootFromFile(timedRegistration())
      try {
        // WHEN: the time runs out on the group's step, with no button pressed
        // THEN: the form's own send button is marked pending, Add and Remove are not, and it files
        await expectTimeUpMarksTheFormsOwnSend(page, request, app.url)
      } finally {
        await app.stop()
      }
    }
  )
})
