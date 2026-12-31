/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Field Groups
 *
 * User Story: US-FORMS-FIELD-GROUPS
 *
 * Covers single-page section dividers (`fieldGroups[]`): optional presence,
 * label / fields[] schema constraints, optional `visibleWhen` rule, operator
 * vocabulary, hide-when-false semantics (label + fields hidden, validation
 * skipped), and renderer ordering.
 */

const candidatesTable = {
  id: 1,
  name: 'candidates',
  fields: [
    { id: 1, name: 'first_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'last_name', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The application form, its groups each carrying a line of guidance or not. */
const guidedApplyApp = {
  name: 'guided-apply-app',
  tables: [candidatesTable],
  forms: [
    {
      id: 1,
      name: 'apply',
      title: 'Apply',
      submitTo: { table: 'candidates' },
      fields: [
        { kind: 'table-field' as const, column: 'first_name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
      fieldGroups: [
        {
          label: 'About you',
          description: 'The name we will use in every reply.',
          fields: ['first_name'],
        },
        { label: 'How to reach you', fields: ['email'] },
      ],
    },
  ],
}

/** The applicants a relocation form writes to. */
const applicantsTable = {
  id: 2,
  name: 'applicants',
  fields: [{ id: 1, name: 'full_name', type: 'single-line-text' as const, required: true }],
  permissions: { read: 'all', create: 'all' } as const,
}

/** An applicant's questions: a name, whether they would relocate, and where to. */
const relocationQuestions = [
  { kind: 'table-field' as const, column: 'full_name', label: 'Full name', required: true },
  {
    kind: 'standalone' as const,
    name: 'wants_relocation',
    inputType: 'checkbox' as const,
    label: 'I am open to relocating',
  },
  {
    kind: 'standalone' as const,
    name: 'relocation_country',
    inputType: 'short-text' as const,
    label: 'Preferred country',
    required: true,
  },
]

/** The relocation section, shown only once the applicant says they would move. */
const relocationGroup = {
  label: 'Relocation',
  description: 'Tell us where you would like to work.',
  fields: ['relocation_country'],
  visibleWhen: { field: 'wants_relocation', operator: 'eq' as const, value: true },
}

/** A single-page application form with a conditional relocation section. */
const relocationApp = {
  name: 'relocation-app',
  tables: [applicantsTable],
  forms: [
    {
      id: 1,
      name: 'apply',
      title: 'Apply',
      submitTo: { table: 'applicants' },
      fields: relocationQuestions,
      display: { submitLabel: 'Send my application' },
      fieldGroups: [
        { label: 'About you', fields: ['full_name', 'wants_relocation'] },
        relocationGroup,
      ],
    },
  ],
}

/** The same questions on a one-step multi-step form, the relocation group still declared. */
const relocationStepsApp = {
  name: 'relocation-steps-app',
  tables: [applicantsTable],
  forms: [
    {
      id: 1,
      name: 'move',
      title: 'Apply',
      layout: 'multi-step' as const,
      submitTo: { table: 'applicants' },
      fields: relocationQuestions,
      display: { submitLabel: 'Send my application' },
      steps: [
        {
          id: 'about',
          title: 'About you',
          fields: ['full_name', 'wants_relocation', 'relocation_country'],
        },
      ],
      fieldGroups: [relocationGroup],
    },
  ],
}

/** The relocation section's heading and its one question, on a page. */
const relocationSection = (page: Page) => ({
  heading: page.getByRole('heading', { name: 'Relocation' }),
  guidance: page.getByText('Tell us where you would like to work.'),
  country: page.getByLabel('Preferred country'),
  opensUp: page.getByLabel('I am open to relocating'),
})

const expectGroupHiddenUntilItsConditionHolds = async (page: Page) => {
  // WHEN: an applicant opens the form
  await page.goto('/forms/apply')
  const section = relocationSection(page)

  // THEN: the relocation section is hidden, heading, guidance and question alike
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible()
  await expect(section.heading).toBeHidden()
  await expect(section.guidance).toBeHidden()
  await expect(section.country).toBeHidden()

  // WHEN: the applicant says they are open to relocating
  await section.opensUp.check()

  // THEN: the section appears, its question with it
  await expect(section.heading).toBeVisible()
  await expect(section.guidance).toBeVisible()
  await expect(section.country).toBeVisible()

  // WHEN: the applicant changes their mind
  await section.opensUp.uncheck()

  // THEN: the section is hidden again
  await expect(section.heading).toBeHidden()
  await expect(section.country).toBeHidden()
}

const expectHiddenGroupSubmitsWithoutItsQuestion = async (
  page: Page,
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly unknown[] }>,
  name: string
) => {
  // WHEN: the applicant, section hidden, sends the form with their name alone
  await page.getByLabel('Full name').fill(name)
  await page.getByRole('button', { name: 'Send my application' }).click()

  // THEN: the application is stored, the hidden required question asked nothing
  await expect
    .poll(
      async () =>
        (await executeQuery(`SELECT full_name FROM applicants WHERE full_name = '${name}'`)).rows
          .length
    )
    .toBe(1)
}

test.describe('US-FORMS-FIELD-GROUPS: Section Dividers in Single-Page Forms', () => {
  test(
    'APP-FORMS-134: fieldGroups[] is optional; omitted renders fields in source order',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with no fieldGroups[] declared
      await startServerWithSchema({
        name: 'no-groups-app',
        tables: [candidatesTable],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            submitTo: { table: 'candidates' },
            fields: [
              { kind: 'table-field', column: 'first_name', required: true },
              { kind: 'table-field', column: 'last_name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: The form is rendered
      const response = await request.get('/forms/apply')
      const html = await response.text()

      // THEN: All three fields render in source order with no section headers
      expect(response.status()).toBe(200)
      const firstNameIndex = html.indexOf('first_name')
      const lastNameIndex = html.indexOf('last_name')
      const emailIndex = html.indexOf('email')
      expect(firstNameIndex).toBeGreaterThan(-1)
      expect(firstNameIndex).toBeLessThan(lastNameIndex)
      expect(lastNameIndex).toBeLessThan(emailIndex)
    }
  )

  test(
    'APP-FORMS-135: when present, fieldGroups[] requires at least one group with non-empty label and fields',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose only fieldGroup has an empty label
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'empty-label-app',
          tables: [candidatesTable],
          forms: [
            {
              id: 1,
              name: 'apply',
              title: 'Apply',
              submitTo: { table: 'candidates' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
              fieldGroups: [{ label: '', fields: ['email'] }], // empty label
            },
          ],
        })
        // THEN: Schema validation rejects with label-length constraint message
      ).rejects.toThrow(/label/i)
    }
  )

  test(
    'APP-FORMS-136: groups without visibleWhen always render; with visibleWhen render only when rule is true',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A form with a static group "About you" (no visibleWhen) and a
      // conditional group "Relocation" gated on visa_status eq "Need sponsorship"
      await startServerWithSchema({
        name: 'visible-when-app',
        tables: [candidatesTable],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            submitTo: { table: 'candidates' },
            fields: [
              { kind: 'table-field', column: 'first_name', required: true },
              {
                kind: 'standalone',
                name: 'visa_status',
                inputType: 'select',
                options: [
                  { value: 'citizen', label: 'Citizen' },
                  { value: 'sponsor', label: 'Need sponsorship' },
                ],
              },
              { kind: 'standalone', name: 'relocation_country', inputType: 'short-text' },
            ],
            fieldGroups: [
              { label: 'About you', fields: ['first_name', 'visa_status'] },
              {
                label: 'Relocation',
                fields: ['relocation_country'],
                visibleWhen: { field: 'visa_status', operator: 'eq', value: 'sponsor' },
              },
            ],
          },
        ],
      })

      // WHEN: The form is opened without any pre-filled visa_status
      await page.goto('/forms/apply')

      // THEN: "About you" header always shown; "Relocation" header hidden initially
      await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Relocation' })).toBeHidden()
    }
  )

  test(
    'APP-FORMS-137: visibleWhen.field non-empty + visibleWhen.operator constrained to allowed vocabulary',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose visibleWhen.operator is "gt" (in the allow-list of
      // comparison operators: eq/neq/contains/empty/notEmpty/gt/gte/lt/lte/in/notIn)
      // WHEN: The schema validator runs
      // THEN: The "gt" operator is accepted (positive vocabulary assertion)
      await startServerWithSchema({
        name: 'gt-operator-app',
        tables: [candidatesTable],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            submitTo: { table: 'candidates' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
            fieldGroups: [
              {
                label: 'Conditional',
                fields: ['email'],
                visibleWhen: { field: 'email', operator: 'gt', value: 'x' },
              },
            ],
          },
        ],
      })

      // WHEN: The schema validator runs against a genuinely-invalid operator
      // ("matches-regex" is NOT in the ConditionOperatorSchema vocabulary)
      // THEN: Schema validation rejects with operator vocabulary error
      await expect(
        startServerWithSchema({
          name: 'bad-operator-app',
          tables: [candidatesTable],
          forms: [
            {
              id: 1,
              name: 'apply',
              title: 'Apply',
              submitTo: { table: 'candidates' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
              fieldGroups: [
                {
                  label: 'Conditional',
                  fields: ['email'],
                  visibleWhen: { field: 'email', operator: 'matches-regex', value: 'x' } as never,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/operator/i)
    }
  )

  test(
    'APP-FORMS-138: hidden group hides label + every field, and excludes hidden fields from required validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form where the second group has visibleWhen=false at submit time
      // and contains a "required" field that should be skipped from validation
      await startServerWithSchema({
        name: 'hidden-skip-validate-app',
        tables: [candidatesTable],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            submitTo: { table: 'candidates' },
            fields: [
              { kind: 'table-field', column: 'first_name', required: true },
              { kind: 'table-field', column: 'last_name', required: true },
              { kind: 'table-field', column: 'email', required: true },
              {
                kind: 'standalone',
                name: 'wantsRelocation',
                inputType: 'checkbox',
              },
              {
                kind: 'standalone',
                name: 'relocation_country',
                inputType: 'short-text',
                required: true,
              },
            ],
            fieldGroups: [
              { label: 'About you', fields: ['first_name', 'last_name', 'email'] },
              {
                label: 'Preferences',
                fields: ['wantsRelocation'],
              },
              {
                label: 'Relocation',
                fields: ['relocation_country'],
                visibleWhen: { field: 'wantsRelocation', operator: 'eq', value: true },
              },
            ],
          },
        ],
      })

      // WHEN: Submitter opts out of relocation and submits without the gated field
      const submission = await request.post('/api/forms/apply/submissions', {
        data: {
          first_name: 'Ada',
          last_name: 'Lovelace',
          email: 'ada@example.com',
          wantsRelocation: false,
        },
      })

      // THEN: Submission succeeds (hidden required field excluded from validation)
      expect(submission.status()).toBe(201)
      const result = await executeQuery('SELECT email FROM candidates WHERE email = $1', [
        'ada@example.com',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly email: string }>
      expect(rows[0]?.email).toBe('ada@example.com')
    }
  )

  test(
    'APP-FORMS-139: renderer emits one section header per group in fieldGroups[] array order',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with three groups in declaration order: "Basic info", "Contact", "Bio"
      await startServerWithSchema({
        name: 'group-order-app',
        tables: [candidatesTable],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            submitTo: { table: 'candidates' },
            fields: [
              { kind: 'table-field', column: 'first_name', required: true },
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'standalone', name: 'bio', inputType: 'long-text' },
            ],
            fieldGroups: [
              { label: 'Basic info', fields: ['first_name'] },
              { label: 'Contact', fields: ['email'] },
              { label: 'Bio', fields: ['bio'] },
            ],
          },
        ],
      })

      // WHEN: The form is rendered
      const html = await (await request.get('/forms/apply')).text()

      // THEN: Each group's label appears in HTML in declaration order
      const basicIndex = html.indexOf('Basic info')
      const contactIndex = html.indexOf('Contact')
      const bioIndex = html.indexOf('Bio')
      expect(basicIndex).toBeGreaterThan(-1)
      expect(basicIndex).toBeLessThan(contactIndex)
      expect(contactIndex).toBeLessThan(bioIndex)
    }
  )

  test(
    'APP-FORMS-612: a conditional group is hidden, heading and questions, until its condition holds, appears as soon as it does and hides again when it stops, and a hidden group asks nothing on submit',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an application form whose relocation section shows only for an applicant open to moving
      await startServerWithSchema(relocationApp)

      // WHEN: an applicant opens the form and ticks, then unticks, the relocation box
      // THEN: the section follows the box, as expectGroupHiddenUntilItsConditionHolds asserts
      await expectGroupHiddenUntilItsConditionHolds(page)

      // AND: sent with the section hidden, the form is not held back by its required question
      await expectHiddenGroupSubmitsWithoutItsQuestion(page, executeQuery, 'Ada Lovelace')
    }
  )

  test(
    'APP-FORMS-613: without JavaScript, a conditional group whose condition is false is hidden on first render, and the form is sent without its questions',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the same application form, opened in a browser that runs no script
      await startServerWithSchema(relocationApp)
      await page.goto('/forms/apply')
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()

      // WHEN: the applicant opens it
      await still.goto('/forms/apply')
      const section = relocationSection(still)

      // THEN: the relocation section is not shown
      await expect(still.getByRole('heading', { name: 'About you' })).toBeVisible()
      await expect(section.heading).toBeHidden()
      await expect(section.country).toBeHidden()

      // AND: sending the form with a name alone stores the application
      await expectHiddenGroupSubmitsWithoutItsQuestion(still, executeQuery, 'Grace Hopper')
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-614: on a multi-step form a conditional group draws no heading, but hides its questions in their step until its condition holds and shows them as soon as it does',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the relocation questions on a multi-step form, the group still declared
      await startServerWithSchema(relocationStepsApp)

      // WHEN: an applicant opens the first step
      await page.goto('/forms/move')
      const section = relocationSection(page)

      // THEN: the step shows the name, and the relocation question is hidden
      await expect(page.getByLabel('Full name')).toBeVisible()
      await expect(section.country).toBeHidden()

      // WHEN: the applicant says they are open to relocating
      await section.opensUp.check()

      // THEN: the question appears in its step, under no group heading
      await expect(section.country).toBeVisible()
      await expect(section.heading).toHaveCount(0)

      // WHEN: the applicant changes their mind
      await section.opensUp.uncheck()

      // THEN: the question is hidden again
      await expect(section.country).toBeHidden()
    }
  )

  test(
    'APP-FORMS-FIELD-GROUPS-REGRESSION: full field-groups workflow with conditional section',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, page, browser }) => {
      await test.step('APP-FORMS-134 + APP-FORMS-136 + APP-FORMS-138 + APP-FORMS-139: Boot a 4-group candidate form with one conditional Relocation group holding a required field', async () => {
        await startServerWithSchema({
          name: 'field-groups-regression',
          tables: [candidatesTable],
          forms: [
            {
              id: 1,
              name: 'candidate',
              title: 'Apply for Senior Engineer',
              submitTo: { table: 'candidates' },
              fields: [
                { kind: 'table-field', column: 'first_name', required: true },
                { kind: 'table-field', column: 'last_name', required: true },
                { kind: 'table-field', column: 'email', required: true },
                {
                  kind: 'standalone',
                  name: 'years_of_experience',
                  inputType: 'number',
                  required: true,
                },
                { kind: 'standalone', name: 'github_url', inputType: 'url' },
                { kind: 'standalone', name: 'cover_letter', inputType: 'long-text' },
                {
                  kind: 'standalone',
                  name: 'relocation_country',
                  inputType: 'short-text',
                  required: true,
                },
              ],
              fieldGroups: [
                { label: 'About you', fields: ['first_name', 'last_name', 'email'] },
                { label: 'Your experience', fields: ['years_of_experience', 'github_url'] },
                { label: 'Why us', fields: ['cover_letter'] },
                {
                  label: 'Relocation',
                  fields: ['relocation_country'],
                  visibleWhen: { field: 'years_of_experience', operator: 'eq', value: 'Senior' },
                },
              ],
            },
          ],
        })
        const booted = await request.get('/forms/candidate')
        expect(booted.status()).toBe(200)
      })

      await test.step('APP-FORMS-136: an ungated group always renders while a gated group is not shown on first render', async () => {
        await page.goto('/forms/candidate')
        await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Relocation' })).toBeHidden()
      })

      await test.step('APP-FORMS-139: Section headers render in declaration order', async () => {
        const html = await (await request.get('/forms/candidate')).text()
        const aboutIndex = html.indexOf('About you')
        const expIndex = html.indexOf('Your experience')
        expect(aboutIndex).toBeLessThan(expIndex)
      })

      await test.step('APP-FORMS-138: a hidden group excludes its required field from validation', async () => {
        const r = await request.post('/api/forms/candidate/submissions', {
          data: {
            first_name: 'Grace',
            last_name: 'Hopper',
            email: 'grace@example.com',
            years_of_experience: 10,
          },
        })
        expect(r.status()).toBe(201)
        const result = await executeQuery('SELECT email FROM candidates WHERE email = $1', [
          'grace@example.com',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly email: string }>
        expect(rows[0]?.email).toBe('grace@example.com')
      })

      await test.step('APP-FORMS-137: a comparison operator from the allowed vocabulary boots, an invented one does not', async () => {
        await startServerWithSchema({
          name: 'field-groups-regression-gt-operator',
          tables: [candidatesTable],
          forms: [
            {
              id: 1,
              name: 'candidate',
              title: 'Apply',
              submitTo: { table: 'candidates' },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
              fieldGroups: [
                {
                  label: 'Conditional',
                  fields: ['email'],
                  visibleWhen: { field: 'email', operator: 'gt', value: 'x' },
                },
              ],
            },
          ],
        })
        const accepted = await request.get('/forms/candidate')
        expect(accepted.status()).toBe(200)

        await expect(
          startServerWithSchema({
            name: 'field-groups-regression-bad-operator',
            tables: [candidatesTable],
            forms: [
              {
                id: 1,
                name: 'candidate',
                title: 'Apply',
                submitTo: { table: 'candidates' },
                fields: [{ kind: 'table-field', column: 'email', required: true }],
                fieldGroups: [
                  {
                    label: 'Conditional',
                    fields: ['email'],
                    visibleWhen: { field: 'email', operator: 'matches-regex', value: 'x' } as never,
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/operator/i)
      })

      await test.step('APP-FORMS-135: a fieldGroup with an empty label is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'field-groups-regression-empty-label',
            tables: [candidatesTable],
            forms: [
              {
                id: 1,
                name: 'candidate',
                title: 'Apply',
                submitTo: { table: 'candidates' },
                fields: [{ kind: 'table-field', column: 'email', required: true }],
                fieldGroups: [{ label: '', fields: ['email'] }],
              },
            ],
          })
        ).rejects.toThrow(/label/i)
      })

      await test.step('APP-FORMS-FIELD-GROUPS-REGRESSION-2: a candidate reads the guidance a group gives before its fields', async () => {
        await startServerWithSchema(guidedApplyApp)
        await page.goto('/forms/apply')
      })

      await test.step('APP-FORMS-286: the description sits under the group label', async () => {
        await expect(page.getByText('The name we will use in every reply.')).toBeVisible()
      })

      // ── Story 3: a conditional section hidden until its condition holds ──
      await test.step('APP-FORMS-FIELD-GROUPS-REGRESSION-3: an applicant opens a form with a conditional relocation section', async () => {
        await startServerWithSchema(relocationApp, { freshDatabase: true })
      })

      await test.step('APP-FORMS-612: the section appears and hides with its condition, and asks nothing when hidden', async () => {
        await expectGroupHiddenUntilItsConditionHolds(page)
        await expectHiddenGroupSubmitsWithoutItsQuestion(page, executeQuery, 'Ada Lovelace')
      })

      await test.step('APP-FORMS-613: without JavaScript the section is hidden on first render', async () => {
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()
        await still.goto('/forms/apply')
        await expect(relocationSection(still).country).toBeHidden()
        await expectHiddenGroupSubmitsWithoutItsQuestion(still, executeQuery, 'Grace Hopper')
        await noScript.close()
      })

      await test.step('APP-FORMS-614: on a multi-step form the group hides its questions in their step', async () => {
        await startServerWithSchema(relocationStepsApp, { freshDatabase: true })
        await page.goto('/forms/move')
        const section = relocationSection(page)
        await expect(section.country).toBeHidden()
        await section.opensUp.check()
        await expect(section.country).toBeVisible()
        await expect(section.heading).toHaveCount(0)
      })
    }
  )
})

test.describe('US-FORMS-FIELD-GROUPS: a line of guidance under a group', () => {
  test(
    'APP-FORMS-286: a field group draws its description under its label and above its fields, as a page form section does',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an application form whose first group carries a line of guidance
      await startServerWithSchema(guidedApplyApp)

      // WHEN: a candidate opens it
      await page.goto('/forms/apply')

      // THEN: the guidance is drawn between the group label and its field
      const heading = await page.getByText('About you', { exact: true }).boundingBox()
      const guidance = await page.getByText('The name we will use in every reply.').boundingBox()
      const field = await page.locator('input[name="first_name"]').boundingBox()
      expect(guidance, 'the description is drawn').not.toBeNull()
      expect(heading?.y ?? 0).toBeLessThan(guidance?.y ?? 0)
      expect(guidance?.y ?? 0).toBeLessThan(field?.y ?? 0)

      // AND (control): the second group, declaring none, draws only its label
      await expect(page.getByText('How to reach you', { exact: true })).toBeVisible()
    }
  )
})
