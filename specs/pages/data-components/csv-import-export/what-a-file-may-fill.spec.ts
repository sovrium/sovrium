/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AuthResult, ServerFixtures, SignUpData } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for what a cell of an imported file may put in a record: a tick
 * box, nothing at all, and the fields the app fills by itself.
 *
 * Source story: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 *   → US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-006
 * Decision: DEC-2155
 *
 * The wizard itself is `import-workflow.spec.ts`'s. Each body is hoisted, so
 * that its @spec and its step in the regression are the same assertions.
 */

interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
  readonly createAuthenticatedUser: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly executeQuery: ServerFixtures['executeQuery']
}

/** The address book, booted: what every scene below starts from. */
interface ContactsScene {
  readonly page: Page
  readonly executeQuery: ServerFixtures['executeQuery']
}

const importDialog = (page: Page) => page.getByRole('dialog')

/** The field a CSV column fills, by the column's header. */
const fieldOf = (page: Page, column: string) =>
  importDialog(page).locator(`[data-column="${column}"]`).getByRole('combobox')

/** The value of a column that fills no field. */
const SKIPPED = ''

const goNext = (page: Page): Promise<void> =>
  importDialog(page).getByRole('button', { name: 'Next', exact: true }).click()

/** Import from the Check step. */
const importChecked = (page: Page): Promise<void> =>
  importDialog(page).getByRole('button', { name: 'Import', exact: true }).click()

/** One outcome of the check or of the result, by the name its line carries. */
const outcomeOf = (page: Page, outcome: 'added' | 'failed') =>
  importDialog(page).locator(`[data-import-outcome="${outcome}"]`)

const expectCount = (page: Page, outcome: 'added' | 'failed', count: number): Promise<void> =>
  expect(outcomeOf(page, outcome)).toHaveText(new RegExp(`^${count}\\s`))

const reportLink = (page: Page) =>
  importDialog(page).getByRole('link', { name: /download.*report/i })

/**
 * A choir's address book: a box people tick, an address nobody shares, and four
 * fields nobody can fill: a name the app works out, the day a contact was
 * added, a button, and the calls that point back at the contact.
 */
const addressBookApp = {
  name: 'choir-address-book-import',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contacts',
      label: 'Contact',
      labelPlural: 'Contacts',
      fields: [
        {
          id: 1,
          name: 'first_name',
          type: 'single-line-text' as const,
          label: 'First name',
          required: true,
        },
        { id: 2, name: 'last_name', type: 'single-line-text' as const, label: 'Last name' },
        {
          id: 3,
          name: 'full_name',
          type: 'formula' as const,
          label: 'Full name',
          formula: "TRIM(COALESCE(first_name, '') || ' ' || COALESCE(last_name, ''))",
          resultType: 'string' as const,
        },
        { id: 4, name: 'email', type: 'email' as const, label: 'Email', unique: true },
        { id: 5, name: 'phone', type: 'phone-number' as const, label: 'Phone' },
        { id: 6, name: 'do_not_write', type: 'checkbox' as const, label: 'Do not write' },
        { id: 7, name: 'added_on', type: 'created-at' as const, label: 'Added on' },
        {
          id: 8,
          name: 'pause_letters',
          type: 'button' as const,
          label: 'Pause',
          action: 'url' as const,
          url: 'https://choir.example/pause',
        },
        {
          id: 9,
          name: 'calls',
          type: 'relationship' as const,
          label: 'Calls',
          relatedTable: 'calls',
          relationType: 'one-to-many' as const,
          reciprocalField: 'contact',
        },
      ],
    },
    {
      id: 2,
      name: 'calls',
      label: 'Call',
      labelPlural: 'Calls',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, label: 'Subject' },
        {
          id: 2,
          name: 'contact',
          type: 'relationship' as const,
          label: 'Contact',
          relatedTable: 'contacts',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'contacts',
      path: '/contacts',
      meta: { lang: 'en-GB', title: 'Contacts', description: 'The choir and its friends' },
      components: [
        {
          type: 'button' as const,
          content: 'Import',
          action: { action: 'openImport' as const, table: 'contacts' },
        },
        { type: 'table' as const, dataSource: { table: 'contacts', mode: 'list' as const } },
      ],
    },
  ],
}

/** The address book, booted on one of the two databases, with nobody in it. */
const startAddressBook = async (
  { page, startServerWithSchema, createAuthenticatedUser, executeQuery }: SpecContext,
  databaseEngine: 'postgres' | 'sqlite' = 'postgres'
): Promise<ContactsScene> => {
  await startServerWithSchema(addressBookApp, {
    freshDatabase: true,
    databaseEngine,
    ...(databaseEngine === 'sqlite' && { mode: 'spawn' as const }),
  })
  await createAuthenticatedUser({ email: 'camille@choir.example', password: 'Pass1234!' })
  return { page, executeQuery }
}

/**
 * Open the address book's import on a file, at the Columns step. The server says
 * which field each column is, and Next stays on the preview until it has: a second
 * press before its answer would ask again, not go on. So this returns once the
 * columns are there, each with the field it fills.
 */
async function mapAddressBook(page: Page, csv: string): Promise<void> {
  await page.goto('/contacts')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await importDialog(page)
    .locator('input[type="file"]')
    .setInputFiles({ name: 'contacts.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await goNext(page)
  await expect(importDialog(page).locator('[data-column]').first()).toBeVisible()
}

/** The first names a query over the address book finds, in order. */
async function peopleWhere({ executeQuery }: ContactsScene, condition: string) {
  const { rows } = await executeQuery(
    `SELECT first_name FROM contacts WHERE ${condition} ORDER BY first_name`
  )
  return rows.map((row: Record<string, unknown>) => String(row['first_name']))
}

/** What a script sends to the import, or to its check, without the dialog. */
const sendRows = (
  page: Page,
  road: 'import' | 'import/check',
  rows: readonly Record<string, unknown>[],
  how: { readonly strategy: 'create' | 'match' | 'overwrite'; readonly mergeOn?: string }
) =>
  page.request.post(`/api/tables/contacts/records/${road}`, {
    data: { ...how, records: rows.map((fields) => ({ fields })) },
  })

/** The contact of one line of a list: Contact A, Contact B… */
const markedContact = (index: number): string => `Contact ${String.fromCharCode(65 + index)}`

const markedContacts = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => markedContact(index))

const expectBoxesReadAsTheirAuthorTicksThem = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  const saysYes = ['yes', 'Oui', 'x', 'TRUE', 'vrai', '1']
  const saysNo = ['no', 'Non', 'false', 'FAUX', '0', '']

  // GIVEN: a list where the people not to write to are marked in every way a
  // spreadsheet marks them, and one line where the box holds a remark
  await mapAddressBook(
    page,
    [
      'First name,Do not write',
      ...[...saysYes, ...saysNo, 'ask her first'].map(
        (word, index) => `${markedContact(index)},${word}`
      ),
    ].join('\n')
  )

  // WHEN: Camille reaches the check step
  await goNext(page)

  // THEN: twelve are to be added, and the remark is refused, never read as a no
  await expectCount(page, 'added', 12)
  await expectCount(page, 'failed', 1)
  await expect(outcomeOf(page, 'failed')).toContainText('ask her first')
  const announced = await outcomeOf(page, 'failed').textContent()

  // WHEN: she imports
  await importChecked(page)
  await expect(reportLink(page)).toBeVisible()

  // THEN: the result says the same
  await expectCount(page, 'added', 12)
  await expect(outcomeOf(page, 'failed')).toHaveText(announced!)

  // AND: everybody marked with a yes is ticked, and nobody else is
  expect(await peopleWhere(scene, 'do_not_write = true')).toEqual(markedContacts(saysYes.length))
  expect(await peopleWhere(scene, '1 = 1')).toEqual(markedContacts(saysYes.length + saysNo.length))

  // WHEN: a script sends the same words without a check
  const remark = await sendRows(
    page,
    'import',
    [
      { first_name: 'Script A', do_not_write: 'oui' },
      { first_name: 'Script B', do_not_write: 'ask her first' },
    ],
    { strategy: 'create' }
  )
  const words = await sendRows(
    page,
    'import',
    [
      { first_name: 'Script C', do_not_write: 'oui' },
      { first_name: 'Script D', do_not_write: 'non' },
    ],
    { strategy: 'create' }
  )

  // THEN: the call holding the remark is refused naming the field, and the other is read alike
  expect(remark.status(), await remark.text()).toBe(400)
  expect(await remark.text()).toContain('do_not_write')
  expect(words.status(), await words.text()).toBe(200)
  expect(await peopleWhere(scene, "first_name LIKE 'Script%'")).toEqual(['Script C', 'Script D'])
  expect(await peopleWhere(scene, "first_name LIKE 'Script%' AND do_not_write = true")).toEqual([
    'Script C',
  ])
}

const expectEmptyCellsGiveNoValue = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: a list of six people, four of whom have no address, in an address
  // book where no two people share one
  await mapAddressBook(
    page,
    'First name,Email,Phone\n' +
      'Agnes,agnes@choir.example,+33 1 99 00 67 01\n' +
      'Bruno,,+33 1 99 00 67 02\n' +
      'Clara,,+33 1 99 00 67 03\n' +
      'Diego,diego@choir.example,\n' +
      'Edith, ,\n' +
      'Farid,,'
  )

  // WHEN: Camille reaches the check step
  await goNext(page)

  // THEN: all six are to be added
  await expectCount(page, 'added', 6)
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)

  // WHEN: she imports
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible()

  // THEN: all six are in, the four without an address as people who have none
  await expectCount(page, 'added', 6)
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)
  expect(await peopleWhere(scene, 'email IS NOT NULL')).toEqual(['Agnes', 'Diego'])
  expect(await peopleWhere(scene, 'email IS NULL')).toEqual(['Bruno', 'Clara', 'Edith', 'Farid'])

  // WHEN: a script adds people without an address, whatever it asks for the ones already there
  for (const how of [
    { strategy: 'create' },
    { strategy: 'match' },
    { strategy: 'overwrite', mergeOn: 'email' },
  ] as const) {
    const answer = await sendRows(
      page,
      'import',
      [
        { first_name: `Guest A of ${how.strategy}`, email: '' },
        { first_name: `Guest B of ${how.strategy}`, email: '' },
      ],
      how
    )
    // THEN: each is a person of their own, and nobody is written over
    expect(answer.status(), `${how.strategy}: ${await answer.text()}`).toBe(200)
    expect(await answer.json(), how.strategy).toMatchObject({ created: 2, updated: 0 })
  }

  // WHEN: a file replaces what the app has, with an empty cell where it had an address
  const emptied = await sendRows(
    page,
    'import',
    [
      { first_name: 'Agnes', email: '' },
      { first_name: 'Diego', email: '' },
    ],
    { strategy: 'overwrite', mergeOn: 'first_name' }
  )

  // THEN: both fields are emptied, as the dialog says of that choice
  expect(emptied.status(), await emptied.text()).toBe(200)
  expect(await emptied.json()).toMatchObject({ created: 0, updated: 2 })
  expect(await peopleWhere(scene, 'email IS NOT NULL')).toEqual([])
}

/** The fields of the address book a file can fill. */
const FILLABLE = ['do_not_write', 'email', 'first_name', 'last_name', 'phone']

const expectOnlyFillableFieldsOffered = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  // GIVEN: a list saved from another tool, with a column for each field the app
  // fills by itself, one of them sharing only a word with the name of a button
  await mapAddressBook(
    page,
    'First name,Last name,Full name,Email,Added on,Letters kept,Calls\n' +
      'Agnes,Moreau,Agnes Moreau,agnes@choir.example,2026-03-14,yes,2'
  )

  // THEN: the columns a person fills go to their field
  await expect(fieldOf(page, 'First name')).toHaveValue('first_name')
  await expect(fieldOf(page, 'Last name')).toHaveValue('last_name')
  await expect(fieldOf(page, 'Email')).toHaveValue('email')

  // AND: the others stay on Skip, none of them guessed into a field that shares a word
  for (const column of ['Full name', 'Added on', 'Letters kept', 'Calls']) {
    await expect(fieldOf(page, column), column).toHaveValue(SKIPPED)
  }

  // AND: no list offers a field nobody can fill
  const offered = await fieldOf(page, 'Letters kept')
    .locator('option')
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
  expect(offered.filter((value) => value !== SKIPPED).toSorted()).toEqual(FILLABLE)

  // WHEN: Camille checks and imports it as the dialog proposes
  await goNext(page)
  await expectCount(page, 'added', 1)
  await importChecked(page)
  await expect(importDialog(page).getByRole('button', { name: 'Done' })).toBeVisible()

  // THEN: the contact is in, and the app filled the rest
  await expectCount(page, 'added', 1)
  await expect(outcomeOf(page, 'failed')).toHaveCount(0)
  expect(await peopleWhere(scene, "full_name = 'Agnes Moreau'")).toEqual(['Agnes'])
}

const expectUnfillableFieldsRefusedAlike = async (scene: ContactsScene): Promise<void> => {
  const { page } = scene
  const contact = { first_name: 'Agnes', last_name: 'Moreau' }
  for (const [field, value] of [
    ['full_name', 'Agnes Moreau'],
    ['added_on', '2026-03-14'],
    ['pause_letters', 'yes'],
    ['calls', '2'],
  ] as const) {
    // GIVEN: a script whose row fills a field nobody can fill
    const rows = [{ ...contact, [field]: value }]

    // WHEN: it asks what the import would do, then imports
    const checked = await sendRows(page, 'import/check', rows, { strategy: 'create' })
    const imported = await sendRows(page, 'import', rows, { strategy: 'create' })

    // THEN: both refuse it, naming the field in the same words
    expect.soft(checked.status(), `check of ${field}: ${await checked.text()}`).toBe(400)
    expect.soft(imported.status(), `import of ${field}: ${await imported.text()}`).toBe(400)
    expect.soft((await imported.json()).message, field).toContain(field)
    expect.soft((await checked.json()).message, field).toBe((await imported.json()).message)
  }

  // AND: nobody was added
  expect(await peopleWhere(scene, '1 = 1')).toEqual([])

  // WHEN: the same contact is sent without those fields
  const checked = await sendRows(page, 'import/check', [contact], { strategy: 'create' })
  const imported = await sendRows(page, 'import', [contact], { strategy: 'create' })

  // THEN: the check announces her and the import adds her
  expect(checked.status(), await checked.text()).toBe(200)
  expect(await checked.json()).toMatchObject({ outcomes: { added: 1 } })
  expect(imported.status(), await imported.text()).toBe(200)
  expect(await peopleWhere(scene, '1 = 1')).toEqual(['Agnes'])
}

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-006: What a file may fill', () => {
  test(
    'APP-CSV-MAPPING-021: should read a yes or a no in a tick box as the file writes it, and refuse any other word instead of reading it as a no',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const fixtures = { page, startServerWithSchema, createAuthenticatedUser, executeQuery }
      for (const engine of ['sqlite', 'postgres'] as const) {
        // GIVEN: on each database, a list marking people with yes, oui, x, TRUE, vrai or 1, and one remark
        const scene = await startAddressBook(fixtures, engine)
        // WHEN: the reader checks and imports it, then a script sends the same words
        // THEN: each yes is a tick, each no and each empty cell is none, and the remark is refused, as expectBoxesReadAsTheirAuthorTicksThem asserts
        await expectBoxesReadAsTheirAuthorTicksThem(scene)
      }
    }
  )

  test(
    'APP-CSV-MAPPING-022: should leave on Skip a column for a field the app works out, a creation day, a button or a link read from the other side, and offer none of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a list with a column for a name the app works out, a creation day, a button and a link read from the other side
      // WHEN: the reader reaches the columns, then imports as proposed
      // THEN: those four stay on Skip, no list offers them, and the contact is added, as expectOnlyFillableFieldsOffered asserts
      await expectOnlyFillableFieldsOffered(
        await startAddressBook({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
        })
      )
    }
  )

  test(
    'APP-CSV-ERRORS-011: should refuse a field nobody can fill at the check as at the import, naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: rows filling a worked-out name, a creation day, a button and a link read from the other side
      // WHEN: a script sends each to the check, then to the import
      // THEN: both answer 400 in the same words and add nobody, as expectUnfillableFieldsRefusedAlike asserts
      await expectUnfillableFieldsRefusedAlike(
        await startAddressBook({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
        })
      )
    }
  )

  test(
    'APP-CSV-IMPORT-017: should add every person whose cell is empty in a column of unique values, as the check announced',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a list of six people, four without an address, where no two people share one
      // WHEN: the reader checks and imports it, then a script sends others in each of the three ways
      // THEN: everybody is added with no address, as expectEmptyCellsGiveNoValue asserts
      await expectEmptyCellsGiveNoValue(
        await startAddressBook({
          page,
          startServerWithSchema,
          createAuthenticatedUser,
          executeQuery,
        })
      )
    }
  )

  test(
    'APP-CSV-WHAT-A-FILE-MAY-FILL-REGRESSION: a list kept in a spreadsheet fills only what a file can fill, and each cell as its author meant it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const fixtures = { page, startServerWithSchema, createAuthenticatedUser, executeQuery }

      await test.step('APP-CSV-MAPPING-021: read a yes or a no in a tick box as the file writes it, on either database', async () => {
        for (const engine of ['sqlite', 'postgres'] as const) {
          await expectBoxesReadAsTheirAuthorTicksThem(await startAddressBook(fixtures, engine))
        }
      })

      await test.step('APP-CSV-MAPPING-022: leave on Skip a column for a field nobody can fill, and offer none of them', async () => {
        await expectOnlyFillableFieldsOffered(await startAddressBook(fixtures))
      })

      await test.step('APP-CSV-ERRORS-011: refuse a field nobody can fill at the check as at the import, naming it', async () => {
        await expectUnfillableFieldsRefusedAlike(await startAddressBook(fixtures))
      })

      await test.step('APP-CSV-IMPORT-017: add every person whose cell is empty in a column of unique values', async () => {
        await expectEmptyCellsGiveNoValue(await startAddressBook(fixtures))
      })
    }
  )
})
