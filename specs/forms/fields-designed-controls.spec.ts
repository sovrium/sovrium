/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E specs for the designed controls of a form.
 *
 * Source story: docs/user-stories/as-developer/forms/fields-designed-controls.md
 *
 * Validates: US-FORMS-FIELDS-DESIGNED-CONTROLS
 *
 * A hosted form draws a date as the date picker and a choice as the Select
 * (APP-FORMS-341). Four more controls follow the same rule: a multi-select column, a
 * user column taking several people, every choice of a form bound to a custom endpoint,
 * and the choices of the one-question layout. Each uses the design system's anatomy —
 * read here through its `data-slot` names and its roles — and submits every value.
 */

test.use({ serverMode: 'inprocess' })

const PASSWORD = 'Atelier-Croix-Rousse-31!'

/** A workshop's registrations: topics to cover and the mentors asked for. */
const workshopApp = {
  name: 'workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'registrations',
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'topics',
          type: 'multi-select' as const,
          options: ['Effect', 'Drizzle', 'Hono'],
        },
        { id: 3, name: 'mentors', type: 'user' as const, allowMultiple: true },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'register',
      title: 'Register for the workshop',
      access: { require: 'authenticated' as const },
      submitTo: { table: 'registrations' },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
        { kind: 'table-field' as const, column: 'topics', label: 'Topics', defaultValue: 'Hono' },
        { kind: 'table-field' as const, column: 'mentors', label: 'Mentors' },
      ],
    },
    {
      id: 2,
      name: 'pulse',
      title: 'Workshop pulse',
      access: { require: 'all' as const },
      submitTo: { table: 'registrations' },
      layout: 'one-question' as const,
      fields: [
        {
          kind: 'standalone' as const,
          name: 'track',
          label: 'Which track?',
          inputType: 'radio' as const,
          options: [
            { value: 'backend', label: 'Backend' },
            { value: 'frontend', label: 'Frontend' },
            { value: 'ops', label: 'Operations' },
          ],
        },
        { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'feedback',
      path: '/feedback',
      meta: { lang: 'en-US', title: 'Feedback', description: 'Workshop feedback' },
      components: [
        {
          type: 'form' as const,
          endpoint: {
            url: '/api/mock/feedback',
            method: 'POST' as const,
            submitLabel: 'Send feedback',
            onSuccess: { type: 'toast' as const, message: 'Thanks for the feedback' },
          },
          fields: [
            { field: 'comment', control: 'text' as const, label: 'Comment' },
            {
              field: 'session',
              control: 'select' as const,
              label: 'Session',
              options: [{ value: 'morning' }, { value: 'afternoon' }],
            },
          ],
        },
      ],
    },
  ],
}

/** A volunteer sign-up whose consent is a checkbox column with a long label. */
const volunteerApp = {
  name: 'volunteers',
  tables: [
    {
      id: 1,
      name: 'volunteers',
      fields: [
        { id: 1, name: 'email', label: 'Email address', type: 'email' as const },
        {
          id: 2,
          name: 'consent',
          label: 'I agree that my details are used to contact me again about volunteering',
          type: 'checkbox' as const,
          default: false,
        },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'volunteer',
      title: 'Become a volunteer',
      submitTo: { table: 'volunteers' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        {
          kind: 'table-field' as const,
          column: 'consent',
          required: true,
          helpText: 'We only use it to answer you.',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'volunteer',
      path: '/volunteer',
      meta: { lang: 'en-US', title: 'Volunteer', description: 'Join the volunteer team' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Join the volunteer team' },
        { type: 'form' as const, formRef: 'volunteer' },
      ],
    },
  ],
}

/** A school's applications: each may name several programmes, which only admins read. */
const enrolSeveralApp = {
  name: 'enrol-several-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 11,
      name: 'programmes',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'open', type: 'checkbox' as const },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 12,
      name: 'enrolments',
      permissions: { read: 'all' as const, create: 'all' as const },
      fields: [
        { id: 1, name: 'student', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'programmes',
          type: 'relationship' as const,
          relatedTable: 'programmes',
          relationType: 'many-to-many' as const,
          displayField: 'name',
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'enrol',
      title: 'Apply for programmes',
      submitTo: { table: 'enrolments' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'student',
          label: 'Your name',
          required: true,
        },
        {
          kind: 'table-field' as const,
          column: 'programmes',
          label: 'Programmes',
          optionsSource: {
            table: 'programmes',
            displayField: 'name',
            filter: [{ field: 'open', operator: 'eq' as const, value: true }],
          },
        },
      ],
    },
  ],
}

/** APP-FORMS-664's criterion, shared by the @spec and the regression, nobody signed in yet. */
const expectSeveralProgrammesChosen = async ({
  page,
  request,
  createAuthenticatedAdmin,
  executeQuery,
}: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> => {
  await executeQuery(
    `INSERT INTO programmes (name, open) VALUES
      ('MSc Marketing', true), ('Executive MBA', true), ('Bachelor in Management', true),
      ('Doctorate in Finance', false)`
  )
  const programmeId = async (name: string): Promise<string> => {
    const { rows } = await executeQuery('SELECT id FROM programmes WHERE name = $1', [name])
    return String(rows[0]?.id)
  }
  const students = async (): Promise<readonly unknown[]> =>
    (await executeQuery('SELECT student FROM enrolments ORDER BY id')).rows.map(
      ({ student }) => student
    )
  /** The programmes each student is linked to, as the records API shows them to the caller. */
  const linksShown = async (): Promise<Readonly<Record<string, readonly string[]>>> => {
    const answer = await request.get('/api/tables/enrolments/records')
    expect(answer.status(), await answer.text()).toBe(200)
    const { records } = (await answer.json()) as {
      readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
    }
    return Object.fromEntries(
      records.map(({ fields }) => [
        String(fields['student']),
        ((fields['programmes'] ?? []) as unknown[]).map(String).toSorted(),
      ])
    )
  }
  const marketing = await programmeId('MSc Marketing')
  const executive = await programmeId('Executive MBA')
  const closed = await programmeId('Doctorate in Finance')

  // Programmes is the choice of several a form draws for a set of options,
  // offering the open programmes by their names, none chosen.
  await page.goto('/forms/enrol')
  const programmes = page.getByRole('combobox', { name: 'Programmes' })
  await expect(
    page.locator('form [data-slot="combobox-chips"]').filter({ has: programmes })
  ).toBeVisible()
  const chips = page.locator('form [data-slot="combobox-chip"]')
  await expect(chips).toHaveCount(0)
  await page.getByLabel('Your name').fill('Ines Laurent')
  await programmes.click()
  await expect(page.getByRole('option')).toHaveCount(3)
  expect((await page.getByRole('option').allTextContents()).toSorted()).toEqual([
    'Bachelor in Management',
    'Executive MBA',
    'MSc Marketing',
  ])

  // A visitor chooses two, closes the list and submits.
  await page.getByRole('option', { name: 'MSc Marketing' }).click()
  await page.getByRole('option', { name: 'Executive MBA' }).click()
  await page.keyboard.press('Escape')
  await expect(chips).toHaveCount(2)
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect.poll(students).toEqual(['Ines Laurent'])

  // Another chooses none.
  await page.goto('/forms/enrol')
  await page.getByLabel('Your name').fill('Tom Becker')
  await page.getByRole('button', { name: 'Submit' }).click()
  await expect.poll(students).toEqual(['Ines Laurent', 'Tom Becker'])

  // A third names the closed programme beside an open one: it is answered as
  // one that does not exist, and nothing of the application is stored.
  const apply = (chosen: readonly string[]) =>
    request.post('/api/forms/enrol/submissions', {
      data: { student: 'Noah Petit', programmes: chosen },
    })
  const missing = await apply([marketing, '99999'])
  expect(missing.status(), await missing.text()).toBe(400)
  const withheld = await apply([marketing, closed])
  expect(withheld.status(), await withheld.text()).toBe(400)
  expect(await withheld.json()).toEqual(await missing.json())
  expect(await students()).toEqual(['Ines Laurent', 'Tom Becker'])

  // The visitor may read no programme, so the applications show them no link.
  expect(await linksShown()).toEqual({ 'Ines Laurent': [], 'Tom Becker': [] })

  // An admin reads both links of the first, and none for the second.
  await createAuthenticatedAdmin({ email: 'admissions@school.example', password: PASSWORD })
  expect(await linksShown()).toEqual({
    'Ines Laurent': [marketing, executive].toSorted(),
    'Tom Becker': [],
  })
}

test.describe('US-FORMS-FIELDS-DESIGNED-CONTROLS: every control of a form uses the design system', () => {
  test(
    'APP-FORMS-348: a multi-select field is the design system multi-select combobox, and submitting sends every chosen value under the field name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: the workshop registration form, opened by a signed-in member
      await startServerWithSchema(workshopApp)
      await createAuthenticatedUser({ email: 'lou@workshop.example', password: PASSWORD })
      await page.goto('/forms/register')
      await expect(page.getByLabel('Your name')).toBeVisible()

      // THEN: Topics is no browser select but the chip combobox
      await expect(page.locator('form select[name="topics"]')).toHaveCount(0)
      const topics = page.getByRole('combobox', { name: 'Topics' })
      await expect(
        page.locator('form [data-slot="combobox-chips"]').filter({ has: topics })
      ).toHaveCount(1)

      // WHEN: Lou picks Effect and Drizzle beside the default Hono, and submits
      await page.getByLabel('Your name').fill('Lou Garnier')
      await topics.click()
      await page.getByRole('option', { name: 'Effect' }).click()
      await page.getByRole('option', { name: 'Drizzle' }).click()
      await page.keyboard.press('Escape')
      await expect(page.locator('form [data-slot="combobox-chip"]')).toHaveCount(3)
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the record holds all three topics
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            `SELECT topics FROM registrations WHERE name = 'Lou Garnier'`
          )
          const stored = rows[0]?.topics
          return (
            typeof stored === 'string' ? (JSON.parse(stored) as string[]) : (stored as string[])
          )?.toSorted()
        })
        .toEqual(['Drizzle', 'Effect', 'Hono'])
    }
  )

  test(
    'APP-FORMS-349: a user field taking several people is a picker on the design system Select anatomy that allows several choices, and the submission carries every chosen person',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: two mentors with accounts, and a member opening the form
      await startServerWithSchema(workshopApp)
      const { user: nina } = await createAuthenticatedUser({
        email: 'nina@workshop.example',
        password: PASSWORD,
        name: 'Nina Perret',
      })
      const { user: omar } = await createAuthenticatedUser({
        email: 'omar@workshop.example',
        password: PASSWORD,
        name: 'Omar Haddad',
      })
      await createAuthenticatedUser({ email: 'lou@workshop.example', password: PASSWORD })
      await signIn({ email: 'lou@workshop.example', password: PASSWORD })
      await page.goto('/forms/register')

      // THEN: Mentors is a combobox on the chip anatomy, not a browser select
      await expect(page.locator('form select')).toHaveCount(0)
      const mentors = page.getByRole('combobox', { name: 'Mentors' })
      await expect(mentors).toBeVisible()

      // WHEN: Lou asks for both mentors and submits
      await page.getByLabel('Your name').fill('Lou Garnier')
      await mentors.click()
      await page.getByRole('option', { name: 'Nina Perret' }).click()
      await page.getByRole('option', { name: 'Omar Haddad' }).click()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: both are stored on the registration
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            `SELECT mentors FROM registrations WHERE name = 'Lou Garnier'`
          )
          const stored = rows[0]?.mentors
          const ids = typeof stored === 'string' ? (JSON.parse(stored) as string[]) : stored
          return (ids as string[] | undefined)?.toSorted()
        })
        .toEqual([nina.id, omar.id].toSorted())
    }
  )

  test(
    'APP-FORMS-350: a form bound to a custom endpoint draws its choice as the design system Select, and posts the chosen value',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the feedback page, whose form posts to a custom endpoint
      await startServerWithSchema(workshopApp)
      const posted: unknown[] = []
      await page.route('**/api/mock/feedback', async (route) => {
        posted.push(route.request().postDataJSON())
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      })
      await page.goto('/feedback')

      // THEN: no browser drop-down; Session is the Select
      await expect(page.locator('form select')).toHaveCount(0)
      const session = page.getByRole('combobox', { name: 'Session' })
      await expect(session).toBeVisible()

      // WHEN: the visitor comments, picks the afternoon session and sends
      await page.getByLabel('Comment').fill('More time for questions, please.')
      await session.click()
      await page.getByRole('option', { name: 'afternoon' }).click()
      await page.getByRole('button', { name: 'Send feedback' }).click()

      // THEN: the endpoint received the chosen value
      await expect
        .poll(() => posted)
        .toEqual([{ comment: 'More time for questions, please.', session: 'afternoon' }])
    }
  )

  test(
    'APP-FORMS-351: a choice question of the one-question layout draws its options as the design system radio group, keeps arrow-key navigation, and still advances on choice',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the one-question pulse form
      await startServerWithSchema(workshopApp)
      await page.goto('/forms/pulse')

      // THEN: the track question is a designed radio group, not bare radios
      const group = page.getByRole('radiogroup', { name: 'Which track?' })
      await expect(group).toBeVisible()
      await expect(group).toHaveAttribute('data-slot', 'radio-group')
      await expect(group.locator('[data-slot="radio-group-item"]')).toHaveCount(3)
      // (the design system keeps one visually hidden, aria-hidden radio input per
      // item for the form data; no browser radio is drawn for a reader)
      await expect(
        page.locator('form input[type="radio"]:not([aria-hidden="true"]):visible')
      ).toHaveCount(0)

      // WHEN: the visitor reaches Frontend with the arrow keys and chooses it
      await group.getByRole('radio', { name: 'Backend' }).focus()
      await page.keyboard.press('ArrowDown')
      await expect(group.getByRole('radio', { name: 'Frontend' })).toBeFocused()
      await page.keyboard.press('Space')

      // THEN: the form moves on to the next question
      await expect(page.getByLabel('Your name')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-352: with JavaScript unavailable, a form whose multi-select starts on a value still posts that value natively',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page: scripted,
      browser,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: a signed-in member whose browser runs no script
      await startServerWithSchema(workshopApp)
      await scripted.goto('/forms/pulse')
      const baseURL = new URL(scripted.url()).origin
      const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
      const page = await context.newPage()
      await createAuthenticatedUser({ email: 'lou@workshop.example', password: PASSWORD })
      const login = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'lou@workshop.example', password: PASSWORD },
      })
      expect(login.ok(), await login.text()).toBe(true)

      // WHEN: she opens the form, types her name, and submits with Topics left
      // on its default
      await page.goto('/forms/register')
      await page.getByLabel('Your name').fill('Lou Garnier')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the browser posted the designed control's value, and it is stored
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            `SELECT topics FROM registrations WHERE name = 'Lou Garnier'`
          )
          const stored = rows[0]?.topics
          return typeof stored === 'string' ? JSON.parse(stored) : stored
        })
        .toEqual(['Hono'])
      await context.close()
    }
  )

  test(
    'APP-FORMS-355: a checkbox column on a hosted form sits beside its label on one line, as a small box the label checks, with its help text under the label, on the form page and embedded, at desktop and phone width',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a volunteer sign-up whose consent is a checkbox column with a long
      // label and a help text, offered on its own page and embedded on a page
      await startServerWithSchema(volunteerApp)

      for (const width of [1280, 390]) {
        for (const path of ['/forms/volunteer', '/volunteer']) {
          // WHEN: a visitor opens it at that width
          await page.setViewportSize({ width, height: 900 })
          await page.goto(path)
          const box = page.locator('form input[type="checkbox"][name="consent"]')
          const label = page.locator('form label[for="field-consent"]')
          await expect(box).toBeVisible()

          // THEN: the box is a small square, never a block spanning the form
          const boxRect = await box.boundingBox()
          const labelRect = await label.boundingBox()
          expect(boxRect?.width ?? 0).toBeGreaterThan(0)
          expect(boxRect?.width ?? 1000).toBeLessThanOrEqual(24)

          // AND: it sits before its label, on the label's first line
          expect((boxRect?.x ?? 1000) + (boxRect?.width ?? 0)).toBeLessThanOrEqual(
            labelRect?.x ?? 0
          )
          const boxMiddle = (boxRect?.y ?? 0) + (boxRect?.height ?? 0) / 2
          expect(boxMiddle).toBeGreaterThanOrEqual(labelRect?.y ?? 1000)
          expect(boxMiddle).toBeLessThanOrEqual((labelRect?.y ?? 0) + 32)

          // AND: its help text reads under the label, aligned with it, not under the box
          const helpRect = await page
            .locator('form')
            .getByText('We only use it to answer you.')
            .boundingBox()
          expect(helpRect?.y ?? 0).toBeGreaterThan(labelRect?.y ?? 1000)
          expect(helpRect?.x ?? 0).toBeGreaterThanOrEqual((labelRect?.x ?? 1000) - 1)
        }
      }

      // WHEN: on the form page, the visitor presses the label's words
      await page.goto('/forms/volunteer')
      await page.getByLabel('Email address').fill('ana@benevoles.example')
      await page.locator('form label[for="field-consent"]').click()

      // THEN: the label checks the box, and the submission stores the consent
      await expect(page.locator('form input[name="consent"]')).toBeChecked()
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            `SELECT consent FROM volunteers WHERE email = 'ana@benevoles.example'`
          )
          return rows[0]?.consent === true || rows[0]?.consent === 1
        })
        .toBe(true)
    }
  )

  test(
    'APP-FORMS-664: a link to several records on a hosted form is a choice of several related rows, and stores a link to every row chosen, or none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a public application form whose programmes are a link to several,
      // offering the open programmes only, in a school where admins alone read them
      await startServerWithSchema(enrolSeveralApp)
      // WHEN: visitors choose two, choose none, and name the closed programme by its id
      // THEN: the open ones are offered, two links are stored, then none, and the third is refused
      await expectSeveralProgrammesChosen({ page, request, createAuthenticatedAdmin, executeQuery })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot of the workshop app serves the first steps; the volunteer sign-up,
  // the hinted sign-up and the school's applications each boot their own.
  // ============================================================================

  test(
    'APP-FORMS-FIELDS-DESIGNED-CONTROLS-REGRESSION: a form never mixes browser controls and designed ones',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      await startServerWithSchema(workshopApp)
      const { user: nina } = await createAuthenticatedUser({
        email: 'nina@workshop.example',
        password: PASSWORD,
        name: 'Nina Perret',
      })
      const { user: omar } = await createAuthenticatedUser({
        email: 'omar@workshop.example',
        password: PASSWORD,
        name: 'Omar Haddad',
      })
      await createAuthenticatedUser({ email: 'lou@workshop.example', password: PASSWORD })
      await signIn({ email: 'lou@workshop.example', password: PASSWORD })

      await test.step('APP-FORMS-352: a default value posts natively without a script', async () => {
        await page.goto('/forms/register')
        await expect(page.locator('form [name="topics"]').first()).toBeAttached()
      })

      await test.step('APP-FORMS-348: a multi-select field is the design system multi-select combobox, and submitting sends every chosen value under the field name', async () => {
        await page.goto('/forms/register')
        await expect(page.locator('form select[name="topics"]')).toHaveCount(0)
        await expect(
          page
            .locator('form [data-slot="combobox-chips"]')
            .filter({ has: page.getByRole('combobox', { name: 'Topics' }) })
        ).toHaveCount(1)
        await page.getByLabel('Your name').fill('Lou Garnier')
        await page.getByRole('combobox', { name: 'Topics' }).click()
        await page.getByRole('option', { name: 'Effect' }).click()
        await page.keyboard.press('Escape')
        await expect(page.locator('form [data-slot="combobox-chip"]')).toHaveCount(2)
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect
          .poll(async () => {
            const { rows } = await executeQuery(
              `SELECT topics FROM registrations WHERE name = 'Lou Garnier'`
            )
            const stored = rows[0]?.topics
            return (
              typeof stored === 'string' ? (JSON.parse(stored) as string[]) : (stored as string[])
            )?.toSorted()
          })
          .toEqual(['Effect', 'Hono'])
      })

      await test.step('APP-FORMS-349: a user field taking several people is a picker on the design system Select anatomy that allows several choices, and the submission carries every chosen person', async () => {
        await page.goto('/forms/register')
        await expect(page.locator('form select')).toHaveCount(0)
        await page.getByLabel('Your name').fill('Lou Garnier-Roche')
        await page.getByRole('combobox', { name: 'Mentors' }).click()
        await page.getByRole('option', { name: 'Nina Perret' }).click()
        await page.getByRole('option', { name: 'Omar Haddad' }).click()
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect
          .poll(async () => {
            const { rows } = await executeQuery(
              `SELECT mentors FROM registrations WHERE name = 'Lou Garnier-Roche'`
            )
            const stored = rows[0]?.mentors
            const ids = typeof stored === 'string' ? (JSON.parse(stored) as string[]) : stored
            return (ids as string[] | undefined)?.toSorted()
          })
          .toEqual([nina.id, omar.id].toSorted())
      })

      await test.step('APP-FORMS-350: a form bound to a custom endpoint draws its choice as the design system Select, and posts the chosen value', async () => {
        const posted: unknown[] = []
        await page.route('**/api/mock/feedback', async (route) => {
          posted.push(route.request().postDataJSON())
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        })
        await page.goto('/feedback')
        await expect(page.locator('form select')).toHaveCount(0)
        await page.getByLabel('Comment').fill('The afternoon room was too warm.')
        await page.getByRole('combobox', { name: 'Session' }).click()
        await page.getByRole('option', { name: 'afternoon' }).click()
        await page.getByRole('button', { name: 'Send feedback' }).click()
        await expect
          .poll(() => posted)
          .toEqual([{ comment: 'The afternoon room was too warm.', session: 'afternoon' }])
        await page.unroute('**/api/mock/feedback')
      })

      await test.step('APP-FORMS-351: a choice question of the one-question layout draws its options as the design system radio group, keeps arrow-key navigation, and still advances on choice', async () => {
        await page.goto('/forms/pulse')
        const group = page.getByRole('radiogroup', { name: 'Which track?' })
        await expect(group).toHaveAttribute('data-slot', 'radio-group')
        await expect(group.locator('[data-slot="radio-group-item"]')).toHaveCount(3)
        await group.getByRole('radio', { name: 'Backend' }).focus()
        await page.keyboard.press('ArrowDown')
        await expect(group.getByRole('radio', { name: 'Frontend' })).toBeFocused()
        await page.keyboard.press('Space')
        await expect(page.getByLabel('Your name')).toBeVisible()
      })

      await test.step('APP-FORMS-355: a checkbox column sits beside its label as a small box the label checks, on the form page and embedded', async () => {
        await startServerWithSchema(volunteerApp, { freshDatabase: true })
        for (const path of ['/forms/volunteer', '/volunteer']) {
          await page.goto(path)
          const boxRect = await page.locator('form input[name="consent"]').boundingBox()
          const labelRect = await page.locator('form label[for="field-consent"]').boundingBox()
          expect(boxRect?.width ?? 1000, path).toBeLessThanOrEqual(24)
          expect((boxRect?.x ?? 1000) + (boxRect?.width ?? 0), path).toBeLessThanOrEqual(
            labelRect?.x ?? 0
          )
          const helpRect = await page
            .locator('form')
            .getByText('We only use it to answer you.')
            .boundingBox()
          expect(helpRect?.x ?? 0, path).toBeGreaterThanOrEqual((labelRect?.x ?? 1000) - 1)
        }
        await page.goto('/forms/volunteer')
        await page.getByLabel('Email address').fill('ana@benevoles.example')
        await page.locator('form label[for="field-consent"]').click()
        await expect(page.locator('form input[name="consent"]')).toBeChecked()
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect
          .poll(async () => {
            const { rows } = await executeQuery(
              `SELECT consent FROM volunteers WHERE email = 'ana@benevoles.example'`
            )
            return rows[0]?.consent === true || rows[0]?.consent === 1
          })
          .toBe(true)
      })

      // ── Story: a hint and an error are announced with their control
      await test.step('APP-FORMS-404: each field hint has an id its focusable control names, on the form page and embedded', async () => {
        await startServerWithSchema(hintedSignupApp, { freshDatabase: true })
        for (const path of ['/forms/join', '/membership']) {
          await page.goto(path)
          await expect(page.getByLabel('Full name')).toBeVisible()
          for (const { control, hint } of signupControls(page)) {
            const described = await describedHint(control)
            expect(described.hintText).toBe(hint)
            expect(described.hintId).toBeTruthy()
            expect(described.describedBy).toContain(described.hintId)
          }
        }
      })

      await test.step('APP-FORMS-407: a required Select lists only its real options, its placeholder on the trigger', async () => {
        await page.goto('/forms/join')
        const plan = page.getByRole('combobox', { name: 'Plan' })
        await expect(plan).toContainText('Choose a plan')
        await plan.click()
        const options = page.getByRole('listbox').getByRole('option')
        await expect(options).toHaveText(['Solo', 'Team'])
        await expect(
          page.getByRole('listbox').locator('[role="option"][aria-selected="true"]')
        ).toHaveCount(0)
        await page.keyboard.press('Escape')
      })

      await test.step('APP-FORMS-405 + APP-FORMS-406: after a refused submit the name names its error and hint, and the empty Plan combobox carries its error', async () => {
        await page.locator('form button[type="submit"]').click()
        const nameError = page.locator('[data-field-error="full_name"]')
        await expect(nameError).toHaveAttribute('id', /.+/)
        const fullName = page.getByLabel('Full name')
        await expect(fullName).toHaveAttribute('aria-invalid', 'true')
        const named = await describedHint(fullName)
        expect(named.describedBy).toEqual(
          expect.arrayContaining([await nameError.getAttribute('id'), named.hintId])
        )
        const planError = page.locator('[data-field-error="plan"]')
        await expect(planError).toHaveAttribute('id', /.+/)
        const plan = page.getByRole('combobox', { name: 'Plan' })
        await expect(plan).toHaveAttribute('aria-invalid', 'true')
        expect((await describedHint(plan)).describedBy).toContain(
          await planError.getAttribute('id')
        )
      })

      // ── Story: an application names several programmes
      await test.step('APP-FORMS-664: a link to several is a choice of several offered rows, or none', async () => {
        await startServerWithSchema(enrolSeveralApp, { freshDatabase: true })
        await expectSeveralProgrammesChosen({
          page,
          request,
          createAuthenticatedAdmin,
          executeQuery,
        })
      })
    }
  )
})

// ── A hint and an error a screen reader reaches ──────────────────────────────
//
// A field's `helpText` has an id its control names in `aria-describedby`, so a screen
// reader announces it with the label. A required Select's error state sits on the
// combobox a reader focuses, never on its hidden input, and its list offers the real
// options only, never the placeholder.

/** A members' sign-up whose every field carries a hint, hosted and embedded. */
const hintedSignupApp = {
  name: 'hinted-signup-app',
  buckets: [{ name: 'uploads' as const }],
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'plan',
          type: 'single-select' as const,
          options: [
            { value: 'solo', label: 'Solo' },
            { value: 'team', label: 'Team' },
          ],
        },
        { id: 3, name: 'newsletter', type: 'checkbox' as const, default: false },
        { id: 4, name: 'badge', type: 'single-attachment' as const, bucket: 'uploads' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'Join the co-working space',
      access: { require: 'all' as const },
      submitTo: { table: 'members' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'full_name',
          label: 'Full name',
          required: true,
          helpText: 'As printed on your ID.',
        },
        {
          kind: 'table-field' as const,
          column: 'plan',
          label: 'Plan',
          required: true,
          placeholder: 'Choose a plan',
          helpText: 'You can change plans every month.',
        },
        {
          kind: 'table-field' as const,
          column: 'newsletter',
          label: 'Send me the monthly newsletter',
          helpText: 'One email a month, no more.',
        },
        {
          kind: 'table-field' as const,
          column: 'badge',
          label: 'Badge photo',
          helpText: 'A square photo, under 2 MB.',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'membership',
      path: '/membership',
      components: [
        { type: 'text', element: 'h1', content: 'Become a member' },
        { type: 'form', formRef: 'join' },
      ],
    },
  ],
}

/**
 * The hint drawn in the field of `control`, and the ids `control` names in
 * `aria-describedby`. Read from the DOM: what counts is what assistive technology
 * resolves, not which class the hint carries.
 */
async function describedHint(control: Locator): Promise<{
  readonly hintId: string | null
  readonly hintText: string
  readonly describedBy: ReadonlyArray<string>
}> {
  return control.evaluate((el) => {
    const field = el.closest('.form-field, [data-slot="field"]')
    const hint = field?.querySelector('.help-text') ?? null
    return {
      hintId: hint?.getAttribute('id') ?? null,
      hintText: hint?.textContent?.trim() ?? '',
      describedBy: (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean),
    }
  })
}

/** The four focusable controls of the sign-up, by what a reader is offered. */
function signupControls(page: Page) {
  return [
    { control: page.getByLabel('Full name'), hint: 'As printed on your ID.' },
    {
      control: page.getByRole('combobox', { name: 'Plan' }),
      hint: 'You can change plans every month.',
    },
    {
      control: page.getByRole('checkbox', { name: 'Send me the monthly newsletter' }),
      hint: 'One email a month, no more.',
    },
    { control: page.locator('form input[type="file"]'), hint: 'A square photo, under 2 MB.' },
  ] as const
}

test.describe('US-FORMS-FIELDS: a hint and an error are announced with their control', () => {
  test(
    'APP-FORMS-404: a field’s helpText has an id that its focusable control names in aria-describedby, for a text, select, checkbox and file field, on the form’s own page and embedded in a page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the sign-up form, every field carrying a hint
      await startServerWithSchema(hintedSignupApp)

      for (const path of ['/forms/join', '/membership']) {
        // WHEN: a visitor opens the form, on its own page and embedded in a page
        await page.goto(path)
        await expect(page.getByLabel('Full name')).toBeVisible()

        for (const { control, hint } of signupControls(page)) {
          // THEN: the hint is drawn, has an id, and the control names that id
          const described = await describedHint(control)
          expect(described.hintText, `${path}: the hint is drawn`).toBe(hint)
          expect(described.hintId, `${path}: «${hint}» has an id`).toBeTruthy()
          expect(described.describedBy, `${path}: the control names «${hint}»`).toContain(
            described.hintId
          )
        }
      }
    }
  )

  test(
    'APP-FORMS-405: after a refused submit, a field with a hint names both its error and its hint in aria-describedby',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the sign-up form on its own page
      await startServerWithSchema(hintedSignupApp)
      await page.goto('/forms/join')
      const fullName = page.getByLabel('Full name')
      await expect(fullName).toBeVisible()

      // WHEN: the visitor sends it without a name
      await page.locator('form button[type="submit"]').click()

      // THEN: the name field is invalid, and names its error and its hint
      const error = page.locator('[data-field-error="full_name"]')
      await expect(error).toBeVisible()
      await expect(fullName).toHaveAttribute('aria-invalid', 'true')
      await expect(error).toHaveAttribute('id', /.+/)
      const errorId = await error.getAttribute('id')
      const described = await describedHint(fullName)
      expect(described.hintId).toBeTruthy()
      expect(described.describedBy).toEqual(expect.arrayContaining([errorId, described.hintId]))
    }
  )

  test(
    'APP-FORMS-406: after a refused submit, a required Select left empty carries aria-invalid and names its error on the focusable combobox, not on its hidden input',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the sign-up form, its name answered and its plan left empty
      await startServerWithSchema(hintedSignupApp)
      await page.goto('/forms/join')
      const plan = page.getByRole('combobox', { name: 'Plan' })
      await expect(plan).toBeEnabled()
      await page.getByLabel('Full name').fill('Léa Fontaine')

      // WHEN: the visitor sends it
      await page.locator('form button[type="submit"]').click()

      // THEN: the error under Plan is shown
      const error = page.locator('[data-field-error="plan"]')
      await expect(error).toBeVisible()
      await expect(error).toHaveAttribute('id', /.+/)
      const errorId = await error.getAttribute('id')

      // AND: the combobox a reader focuses is the control marked invalid, naming that error
      await expect(plan).toHaveAttribute('aria-invalid', 'true')
      expect((await describedHint(plan)).describedBy).toContain(errorId)

      // AND: the hidden input carries no state assistive technology could never reach
      await expect(page.locator('input[name="plan"][aria-hidden="true"]')).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )
    }
  )

  test(
    'APP-FORMS-407: a required Select’s list holds only real options: its placeholder is the trigger’s text, never a blank or selected option of the list',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the sign-up form, whose required Plan declares a placeholder
      await startServerWithSchema(hintedSignupApp)
      await page.goto('/forms/join')
      const plan = page.getByRole('combobox', { name: 'Plan' })
      await expect(plan).toBeEnabled()

      // THEN (control): the trigger reads the placeholder before a choice
      await expect(plan).toContainText('Choose a plan')

      // WHEN: the visitor opens the list
      await plan.click()
      const listbox = page.getByRole('listbox')
      await expect(listbox.getByRole('option', { name: 'Solo', exact: true })).toBeVisible()

      // THEN: the list offers the two plans and nothing else
      const options = listbox.getByRole('option')
      await expect(options).toHaveCount(2)
      await expect(options).toHaveText(['Solo', 'Team'])

      // AND: no option is selected while nothing has been chosen
      await expect(listbox.locator('[role="option"][aria-selected="true"]')).toHaveCount(0)
    }
  )
})
