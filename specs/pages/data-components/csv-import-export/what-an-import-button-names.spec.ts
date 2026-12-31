/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the fields an Import button's page names
 *
 * User Story: US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-007
 * Source: src/presentation/render/resolve/open-import-gate.ts
 *
 * An Import button hands its dialog the fields a file may fill. They are the
 * fields its reader may read, and a reader who may not read the table is drawn
 * no button at all: the check and the import both answer her as for a table
 * that does not exist.
 */

const ADMIN = { email: 'lucette@bakery.example', password: 'TestPassword123!' }
const MEMBER = { email: 'hugo@bakery.example', password: 'TestPassword123!' }

/**
 * A bakery working in two languages: recipes whose title and house method are
 * written in both, the method read by admins alone, and a suggestion box
 * everybody signed in may add to and admins alone may read. Its suppliers each
 * have an ordering key, which admins set and nobody reads back, and a buying
 * circle, from a table admins alone may read.
 */
const bakery = {
  name: 'bakery-recipes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'recipes.title': 'Recipe name', 'recipes.method': 'House method' },
      fr: { 'recipes.title': 'Nom de la recette', 'recipes.method': 'Tour de main' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'recipes',
      fields: [
        {
          id: 1,
          name: 'title',
          type: 'single-line-text' as const,
          label: '$t:recipes.title',
          translatable: true,
        },
        {
          id: 2,
          name: 'secret_method',
          type: 'long-text' as const,
          label: '$t:recipes.method',
          translatable: true,
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        fields: [{ field: 'secret_method', read: ['admin'], write: ['admin'] }],
      },
    },
    {
      id: 2,
      name: 'suggestions',
      fields: [
        { id: 1, name: 'idea', type: 'long-text' as const, label: 'What should change' },
        {
          id: 2,
          name: 'about_whom',
          type: 'single-select' as const,
          label: 'About whom',
          options: [
            { value: 'night_team', label: 'The night team' },
            { value: 'the_owner', label: 'The owner' },
          ],
        },
      ],
      permissions: { read: ['admin'], create: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const, label: 'Company' },
        {
          id: 2,
          name: 'ordering_key',
          type: 'single-line-text' as const,
          label: 'Ordering key',
          writeOnly: true,
        },
        {
          id: 3,
          name: 'bought_with',
          type: 'relationship' as const,
          label: 'Bought with',
          relatedTable: 'circles',
          relationType: 'many-to-one' as const,
          displayField: 'circle_name',
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        fields: [{ field: 'ordering_key', write: ['admin'] }],
      },
    },
    {
      id: 4,
      name: 'circles',
      label: 'Buying circle',
      labelPlural: 'Buying circles',
      fields: [
        { id: 1, name: 'circle_name', type: 'single-line-text' as const, label: 'Circle' },
        {
          id: 2,
          name: 'rebate_code',
          type: 'single-line-text' as const,
          label: 'Rebate code',
          required: true,
        },
      ],
      permissions: { read: ['admin'], create: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'recipes',
      path: '/recipes',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Recipes' },
        {
          type: 'button' as const,
          content: 'Import recipes',
          action: { action: 'openImport' as const, table: 'recipes' },
        },
      ],
    },
    {
      name: 'box',
      path: '/box',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Suggestion box' },
        {
          type: 'button' as const,
          content: 'Import suggestions',
          action: { action: 'openImport' as const, table: 'suggestions' },
        },
      ],
    },
    {
      name: 'suppliers',
      path: '/suppliers',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Suppliers' },
        {
          type: 'button' as const,
          content: 'Import suppliers',
          action: { action: 'openImport' as const, table: 'suppliers' },
        },
      ],
    },
  ],
}

/** What names the house method: the field, and its label in each language. */
const METHOD_NAMES = ['secret_method', 'House method', 'Tour de main'] as const

/** Those an admin's page, read in English, has: the server knows the other languages' words. */
const METHOD_NAMES_IN_ENGLISH = ['secret_method', 'House method'] as const

/** What names the title on that page: the field in each language, and its label. */
const TITLE_NAMES = ['title.en', 'title.fr', 'Recipe name'] as const

/** What names a field of the suggestion box, or one of its choices. */
const SUGGESTION_NAMES = [
  'about_whom',
  'About whom',
  'What should change',
  'night_team',
  'The night team',
  'the_owner',
] as const

/** What names the buying circles a supplier is linked to, or one of their fields. */
const CIRCLE_NAMES = ['Buying circles', 'circle_name', 'rebate_code', 'Rebate code'] as const

/** An admin's page names the circles and what a new one needs; a member's names the link alone. */
const expectTheLinkedTableNamedToItsReaders = async (
  page: Page,
  signInAs: { readonly admin: () => Promise<unknown>; readonly member: () => Promise<unknown> }
): Promise<void> => {
  await signInAs.admin()
  expect(await carriedBy(page, '/suppliers', 'Suppliers', CIRCLE_NAMES)).toEqual(CIRCLE_NAMES)
  await signInAs.member()
  expect(await carriedBy(page, '/suppliers', 'Suppliers', ['Bought with'])).toEqual(['Bought with'])
  expect(await carriedBy(page, '/suppliers', 'Suppliers', CIRCLE_NAMES)).toEqual([])
}

/** Which of `names` the page at `path` carries for its reader, wherever they are written. */
const carriedBy = async (
  page: Page,
  path: string,
  heading: string,
  names: readonly string[]
): Promise<readonly string[]> => {
  const document = await (await page.request.get(path)).text()
  await page.goto(path)
  await expect(page.getByRole('heading', { name: heading })).toBeVisible()
  const drawn = await page.content()
  return names.filter((name) => document.includes(name) || drawn.includes(name))
}

/** The field a column of the file fills, by the column's header; none when left on Skip. */
const fieldOf = (page: Page, column: string) =>
  page.getByRole('dialog').locator(`[data-column="${column}"]`).getByRole('combobox')

/** Open the suppliers' import on a file of two, each with its ordering key, up to the columns. */
const openSuppliersColumns = async (page: Page): Promise<void> => {
  await page.goto('/suppliers')
  await page.getByRole('button', { name: 'Import suppliers' }).click()
  await page
    .getByRole('dialog')
    .locator('input[type="file"]')
    .setInputFiles({
      name: 'suppliers.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'Company,Ordering key\nMoulins de Brie,brie-4471\nBeurrerie Hugon,hugon-2093'
      ),
    })
  await page.getByRole('dialog').getByRole('button', { name: 'Next', exact: true }).click()
}

/** An admin fills the ordering keys from her file: they are kept, and read back nowhere. */
const expectAnAdminFillsTheKeys = async (
  page: Page,
  executeQuery: ServerFixtures['executeQuery']
): Promise<void> => {
  await openSuppliersColumns(page)
  await expect(fieldOf(page, 'Company')).toHaveValue('company')
  await expect(fieldOf(page, 'Ordering key')).toHaveValue('ordering_key')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible()
  const { rows } = await executeQuery(
    'SELECT company, ordering_key FROM suppliers ORDER BY company'
  )
  expect(rows).toEqual([
    { company: 'Beurrerie Hugon', ordering_key: 'hugon-2093' },
    { company: 'Moulins de Brie', ordering_key: 'brie-4471' },
  ])
  const listed = await page.request.get('/api/tables/suppliers/records')
  expect(listed.status()).toBe(200)
  const said = await listed.text()
  expect(said).toContain('Beurrerie Hugon')
  expect(said).not.toContain('hugon-2093')
}

/** A member may not set the ordering keys: the column stays on Skip, and no list offers them. */
const expectAMemberIsNotOfferedTheKeys = async (page: Page): Promise<void> => {
  await openSuppliersColumns(page)
  await expect(fieldOf(page, 'Company')).toHaveValue('company')
  await expect(fieldOf(page, 'Ordering key')).toHaveValue('')
  await expect(page.getByRole('dialog').locator('option[value="ordering_key"]')).toHaveCount(0)
}

/** What the server says the columns of a file are, asked by whoever is signed in. */
const askColumns = async (page: Page, table: string, columns: readonly string[]) => {
  const answer = await page.request.post(`/api/tables/${table}/records/import/columns`, {
    data: { columns },
  })
  return { status: answer.status(), body: await answer.text() }
}

/** Columns headed with each name of the house method, bare and in each language. */
const METHOD_COLUMNS = [...METHOD_NAMES, 'secret_method.fr'] as const

/** Columns headed with the suppliers' fields, and with what names the circles they are linked to. */
const SUPPLIER_COLUMNS = ['Company', 'Ordering key', 'Bought with', ...CIRCLE_NAMES] as const

/** An admin's answer names all she may fill (control), and a member's no more than her button. */
const expectTheServerToSayNoMoreThanTheButton = async (
  page: Page,
  signInAs: { readonly admin: () => Promise<unknown>; readonly member: () => Promise<unknown> }
): Promise<void> => {
  await signInAs.admin()
  const toAdmin = await askColumns(page, 'suppliers', SUPPLIER_COLUMNS)
  expect(toAdmin.status, toAdmin.body).toBe(200)
  expect(JSON.parse(toAdmin.body)).toEqual({
    columns: [
      { field: 'company' },
      { field: 'ordering_key' },
      { field: 'bought_with' },
      ...CIRCLE_NAMES.map(() => ({})),
    ],
    options: [],
  })
  for (const name of METHOD_NAMES) {
    const { body } = await askColumns(page, 'recipes', [name])
    expect(JSON.parse(body), name).toEqual({ columns: [{ field: 'secret_method' }], options: [] })
  }
  expect((await askColumns(page, 'suggestions', SUGGESTION_NAMES)).status).toBe(200)

  await signInAs.member()
  const toMember = await askColumns(page, 'suppliers', SUPPLIER_COLUMNS)
  expect(toMember.status, toMember.body).toBe(200)
  expect(JSON.parse(toMember.body)).toEqual({
    columns: [{ field: 'company' }, {}, { field: 'bought_with' }, ...CIRCLE_NAMES.map(() => ({}))],
    options: [],
  })
  const ofMethod = await askColumns(page, 'recipes', METHOD_COLUMNS)
  expect(ofMethod.status, ofMethod.body).toBe(200)
  expect(ofMethod.body).not.toContain('secret_method')

  // A table she may add to and not read is answered as one that is not there
  const ofBox = await askColumns(page, 'suggestions', SUGGESTION_NAMES)
  const ofNothing = await askColumns(page, 'nothing-here', SUGGESTION_NAMES)
  expect(ofBox.status, ofBox.body).toBe(404)
  expect(ofBox).toEqual(ofNothing)
}

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-007: What an Import button names', () => {
  test(
    'APP-CSV-MAPPING-029: should name on the page of an Import button, in an app of several languages, only the translated fields its reader may read, whatever the language',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: recipes with a title and a house method in two languages, the method read by admins alone
      await startServerWithSchema(bakery)

      // WHEN: an admin opens the page of the Import button
      await createAuthenticatedAdmin(ADMIN)

      // THEN: it names the method (control)
      expect(await carriedBy(page, '/recipes', 'Recipes', METHOD_NAMES)).toEqual(
        METHOD_NAMES_IN_ENGLISH
      )

      // WHEN: a member, who may import recipes, opens it
      await createAuthenticatedMember(MEMBER)

      // THEN: it has the button and the title for each language, and nothing names the method
      expect(await carriedBy(page, '/recipes', 'Recipes', TITLE_NAMES)).toEqual(TITLE_NAMES)
      await expect(page.getByRole('button', { name: 'Import recipes' })).toBeVisible()
      expect(await carriedBy(page, '/recipes', 'Recipes', METHOD_NAMES)).toEqual([])
    }
  )

  test(
    'APP-CSV-MAPPING-030: should draw no Import button for a reader who may add to a table and not read it, and name none of its fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a suggestion box everybody signed in may add to, and admins alone may read
      await startServerWithSchema(bakery)
      const button = page.getByRole('button', { name: 'Import suggestions' })

      // WHEN: an admin opens its page
      await createAuthenticatedAdmin(ADMIN)

      // THEN: she has the Import button, which names its fields and choices (control)
      expect(await carriedBy(page, '/box', 'Suggestion box', SUGGESTION_NAMES)).toEqual(
        SUGGESTION_NAMES
      )
      await expect(button).toBeVisible()

      // WHEN: a member, who may add a suggestion and read none, opens it
      await createAuthenticatedMember(MEMBER)

      // THEN: she has no Import button, and nothing on the page names a field or a choice
      expect(await carriedBy(page, '/box', 'Suggestion box', SUGGESTION_NAMES)).toEqual([])
      await expect(button).toHaveCount(0)
    }
  )

  test(
    'APP-CSV-MAPPING-031: should fill a field nobody reads back from the file of a reader who may set it, and not offer it to one who may not',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: suppliers whose ordering key admins set and nobody reads back
      await startServerWithSchema(bakery)

      // WHEN: an admin imports a file giving two suppliers and their keys
      // THEN: each key is kept with its supplier, and no list of records says it
      await createAuthenticatedAdmin(ADMIN)
      await expectAnAdminFillsTheKeys(page, executeQuery)

      // WHEN: a member brings in the same file
      // THEN: the key's column stays on Skip, and no list offers it
      await createAuthenticatedMember(MEMBER)
      await expectAMemberIsNotOfferedTheKeys(page)
    }
  )

  test(
    'APP-CSV-MAPPING-032: should name the table a link goes to, and what a new record of it needs, only to a reader of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: suppliers linked to buying circles, which admins alone may read
      await startServerWithSchema(bakery)

      // WHEN: an admin, then a member, opens the page of the suppliers' Import button
      // THEN: the admin's names the circles and their fields, and the member's names the link alone, as expectTheLinkedTableNamedToItsReaders asserts
      await expectTheLinkedTableNamedToItsReaders(page, {
        admin: () => createAuthenticatedAdmin(ADMIN),
        member: () => createAuthenticatedMember(MEMBER),
      })
    }
  )

  test(
    'APP-CSV-MAPPING-033: should name to whoever asks the server what the columns of a file are no more than her Import button does',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a key nobody reads back, a method, a box and circles that admins alone may read
      await startServerWithSchema(bakery)

      // WHEN: an admin, then a member, asks what columns headed with all of their names are
      // THEN: the member is told of none of them, as expectTheServerToSayNoMoreThanTheButton asserts
      await expectTheServerToSayNoMoreThanTheButton(page, {
        admin: () => createAuthenticatedAdmin(ADMIN),
        member: () => createAuthenticatedMember(MEMBER),
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-CSV-IMPORT-BUTTON-FIELDS-REGRESSION: an Import button names its reader only what she may read',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      await test.step('Setup: Start the bakery with an admin signed in', async () => {
        await startServerWithSchema(bakery)
        await createAuthenticatedAdmin(ADMIN)
        expect(await carriedBy(page, '/recipes', 'Recipes', METHOD_NAMES)).toEqual(
          METHOD_NAMES_IN_ENGLISH
        )
        expect(await carriedBy(page, '/box', 'Suggestion box', SUGGESTION_NAMES)).toEqual(
          SUGGESTION_NAMES
        )
      })

      await test.step('APP-CSV-MAPPING-031: Fill the keys nobody reads back for an admin, and offer them to no member', async () => {
        await expectAnAdminFillsTheKeys(page, executeQuery)
        await createAuthenticatedMember(MEMBER)
        await expectAMemberIsNotOfferedTheKeys(page)
      })

      await test.step('APP-CSV-MAPPING-032: Name the table a link goes to, and its fields, to its readers alone', async () => {
        await expectTheLinkedTableNamedToItsReaders(page, {
          admin: () => signIn(ADMIN),
          member: () => signIn(MEMBER),
        })
      })

      await test.step('APP-CSV-MAPPING-033: Say no more from the server than from the button', async () => {
        await expectTheServerToSayNoMoreThanTheButton(page, {
          admin: () => signIn(ADMIN),
          member: () => signIn(MEMBER),
        })
      })

      await test.step('APP-CSV-MAPPING-029: Name only the translated fields she may read', async () => {
        expect(await carriedBy(page, '/recipes', 'Recipes', TITLE_NAMES)).toEqual(TITLE_NAMES)
        await expect(page.getByRole('button', { name: 'Import recipes' })).toBeVisible()
        expect(await carriedBy(page, '/recipes', 'Recipes', METHOD_NAMES)).toEqual([])
      })

      await test.step('APP-CSV-MAPPING-030: Draw no button for a table she may not read', async () => {
        expect(await carriedBy(page, '/box', 'Suggestion box', SUGGESTION_NAMES)).toEqual([])
        await expect(page.getByRole('button', { name: 'Import suggestions' })).toHaveCount(0)
      })
    }
  )
})
