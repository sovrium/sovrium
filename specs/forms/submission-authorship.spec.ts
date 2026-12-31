/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * E2E Tests for Form Submission Authorship
 *
 * User Story: US-FORMS-SUBMISSION-AUTHORSHIP
 * Source: docs/user-stories/as-developer/forms/submission-authorship.md
 *
 * The bound-table write carries the authenticated submitter's id, and every
 * `created-by`-typed field is populated by name: the literal `created_by` column and a
 * custom-named one alike. Both columns are generated `TEXT NOT NULL`, so a write that
 * left either empty would fail with 422.
 */

const authConfig = {
  strategies: [{ type: 'emailAndPassword' as const }] as const,
}

/** A public repair-request form asking for two dates, bound to `noticed` and `fixed`. */
const repairRequestsApp = (dates: { readonly noticed: string; readonly fixed: string }) => ({
  name: 'facilities-requests',
  tables: [
    {
      id: 1,
      name: 'repair_requests',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text', required: true },
        { id: 2, name: dates.noticed, type: 'datetime' },
        { id: 3, name: dates.fixed, type: 'datetime' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'report-repair',
      title: 'Report a repair',
      submitTo: { table: 'repair_requests' },
      fields: [
        { kind: 'table-field', column: 'summary', label: 'What needs fixing', required: true },
        { kind: 'table-field', column: dates.noticed, label: 'Noticed on' },
        { kind: 'table-field', column: dates.fixed, label: 'Fixed on' },
      ],
    },
  ],
})

/** APP-FORMS-655: questions bound to datetimes named created_at and deleted_at are refused, and dates of the table's own are stored. Shared by the `@spec` test and its regression step. */
const expectNamedEngineDateQuestionsToBeRefused = async ({
  startServerWithSchema,
  request,
  executeQuery,
}: Pick<Fixtures, 'startServerWithSchema' | 'request' | 'executeQuery'>): Promise<void> => {
  // GIVEN: a public request form whose author bound two questions to the
  // table's `created_at` and `deleted_at`, declared as datetimes
  const bound = repairRequestsApp({ noticed: 'created_at', fixed: 'deleted_at' })

  // WHEN: the app starts
  // THEN: it is refused, naming the form, each of the two fields and what to
  // write instead
  for (const field of ['created_at', 'deleted_at']) {
    await expect(startServerWithSchema(bound as never, { freshDatabase: true })).rejects.toThrow(
      `The form 'report-repair' writes "${field}" of table 'repair_requests', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.`
    )
  }

  // WHEN (control): the questions are bound to dates of the table's own, and a
  // visitor reports a leak, filling both
  await startServerWithSchema(
    repairRequestsApp({ noticed: 'noticed_at', fixed: 'fixed_at' }) as never,
    { freshDatabase: true }
  )
  const submission = await request.post('/api/forms/report-repair/submissions', {
    data: {
      summary: 'Leaking radiator in room 4B',
      noticed_at: '2020-01-06T09:00:00.000Z',
      fixed_at: '2020-01-07T17:00:00.000Z',
    },
  })

  // THEN: both typed dates are stored
  expect(submission.status(), await submission.text()).toBe(201)
  const row = await executeQuery(
    `SELECT noticed_at, fixed_at FROM repair_requests WHERE summary = 'Leaking radiator in room 4B'`
  )
  expect(new Date(String(row.noticed_at)).toISOString()).toBe('2020-01-06T09:00:00.000Z')
  expect(new Date(String(row.fixed_at)).toISOString()).toBe('2020-01-07T17:00:00.000Z')
}

/** A public volunteer sign-up asking until when she is available, bound to `until`. */
const volunteerSignupsApp = (until: string) => ({
  name: 'volunteer-signups',
  tables: [
    {
      id: 1,
      name: 'volunteers',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text', required: true },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
        { id: 3, name: 'available_until', type: 'datetime' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'volunteer',
      title: 'Volunteer with us',
      submitTo: { table: 'volunteers' },
      fields: [
        { kind: 'table-field', column: 'full_name', label: 'Your name', required: true },
        { kind: 'table-field', column: until, label: 'Available until' },
      ],
    },
  ],
})

/** APP-FORMS-656: a question bound to a deleted-at field is refused, and one bound to a date of the table's own starts. Shared by the `@spec` test and its regression step. */
const expectTypedDeletedAtQuestionToBeRefused = async ({
  startServerWithSchema,
}: Pick<Fixtures, 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: a public sign-up form whose author bound a question to the
  // table's `deleted-at` field
  // WHEN: the app starts
  // THEN: it is refused, naming the form, the field and what to write instead
  await expect(
    startServerWithSchema(volunteerSignupsApp('deleted_at') as never, { freshDatabase: true })
  ).rejects.toThrow(
    `The form 'volunteer' writes "deleted_at" of table 'volunteers', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.`
  )

  // WHEN (control): the question is bound to a date of the table's own, the
  // table keeping its `deleted-at` field
  // THEN: the app starts
  await startServerWithSchema(volunteerSignupsApp('available_until') as never, {
    freshDatabase: true,
  })
}

test.describe('US-FORMS-SUBMISSION-AUTHORSHIP: Submission Authorship', () => {
  test(
    'APP-FORMS-153: authenticated submission populates the literal created_by column with the submitter id',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: An authenticated form bound to a table with a literal created_by field
      await startServerWithSchema({
        name: 'authorship-app',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'applications',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            access: { require: 'authenticated' },
            submitTo: { table: 'applications' },
            fields: [{ kind: 'table-field', column: 'company', required: true }],
          },
        ],
      } as never)

      // WHEN: An authenticated user submits the form
      const { user } = await createAuthenticatedUser({
        email: 'applicant@example.com',
        password: 'SecurePass123!',
        name: 'Applicant',
      })
      const submission = await request.post('/api/forms/apply/submissions', {
        data: { company: 'Acme Inc' },
      })

      // THEN: The submission succeeds AND the bound-table row records the
      // submitter as created_by.
      expect(submission.status()).toBe(201)
      const row = await executeQuery(
        `SELECT created_by FROM applications WHERE company = 'Acme Inc'`
      )
      expect(row.created_by).toBe(user.id)
    }
  )

  test(
    'APP-FORMS-154: authenticated submission populates a custom-named created-by field with the submitter id',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: An authenticated form bound to a table whose created-by field has
      // a CUSTOM name ('author'). created-by columns are generated TEXT NOT NULL,
      // so leaving it unpopulated makes the INSERT fail.
      await startServerWithSchema({
        name: 'custom-authorship-app',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'applications',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text', required: true },
              { id: 2, name: 'author', type: 'created-by' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            access: { require: 'authenticated' },
            submitTo: { table: 'applications' },
            fields: [{ kind: 'table-field', column: 'company', required: true }],
          },
        ],
      } as never)

      // WHEN: An authenticated user submits the form
      const { user } = await createAuthenticatedUser({
        email: 'author@example.com',
        password: 'SecurePass123!',
        name: 'Author',
      })
      const submission = await request.post('/api/forms/apply/submissions', {
        data: { company: 'Globex' },
      })

      // THEN: The submission succeeds AND the custom-named author column records
      // the submitter.
      expect(submission.status()).toBe(201)
      const row = await executeQuery(`SELECT author FROM applications WHERE company = 'Globex'`)
      expect(row.author).toBe(user.id)
    }
  )

  // ── Anonymous submissions ─────────────────────────────────────────────────
  //
  // A PUBLIC form has no submitter to name. A `created-by` column is generated `TEXT NOT NULL` once
  // auth is configured, so the write must still name an author, or the visitor would read a 422.
  //
  // The automation fired by the SAME submission acts as the system actor, and an automation-authored
  // create stamps `created_by = 'system'` (`action-handlers/record/record.ts`). An
  // anonymous form write is a write the SYSTEM makes on a visitor's behalf, so
  // it takes the same sentinel. Authorship columns carry no foreign key to
  // `auth.user` (`src/domain/models/app/auth/guest-session.ts`), so `'system'`
  // is a valid value there.
  //
  // Both engines: each engine's DDL generator emits its own NOT NULL.
  eachDialect('Anonymous submission into a table with created-by fields', (dialect) => {
    test(
      'APP-FORMS-207: an anonymous submission to a public form succeeds and stamps every created-by column with the system actor',
      { tag: ['@spec', '@domain:forms'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        // GIVEN: an app with auth configured (which is what makes created-by
        // columns NOT NULL) and a PUBLIC form — no `access` block — bound to a
        // table carrying BOTH a literal `created_by` and a custom-named
        // `created-by` field
        await startServerWithSchema(
          {
            name: 'anonymous-authorship-app',
            auth: authConfig,
            tables: [
              {
                id: 1,
                name: 'programmes',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'created_by', type: 'created-by' },
                  { id: 3, name: 'proposed_by', type: 'created-by' },
                ],
              },
            ],
            forms: [
              {
                id: 1,
                name: 'propose-programme',
                title: 'Propose a programme',
                submitTo: { table: 'programmes' },
                fields: [{ kind: 'table-field', column: 'title', required: true }],
              },
            ],
          } as never,
          { databaseEngine: dialect }
        )

        // WHEN: a visitor who never signed in submits the form
        const submission = await request.post('/api/forms/propose-programme/submissions', {
          data: { title: 'Executive MBA Madrid' },
        })

        // THEN: the submission is accepted even though both created-by
        // columns are NOT NULL.
        expect(submission.status()).toBe(201)

        // AND: the row landed, and each created-by column names the system
        // actor — the same value an automation-authored create writes, so a
        // report filtering on `created_by = 'system'` counts both kinds of
        // unattended write together.
        const row = await executeQuery(
          `SELECT created_by, proposed_by FROM programmes WHERE title = 'Executive MBA Madrid'`
        )
        expect(row.created_by).toBe('system')
        expect(row.proposed_by).toBe('system')
      }
    )
  })

  test(
    "APP-FORMS-655: a form whose questions are bound to created_at and deleted_at declared as datetimes is refused at start, naming the form, each field and to write a date field of the author's own; bound to such fields, the dates the visitor types are stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a public request form whose author bound two questions to the
      // table's `created_at` and `deleted_at`, declared as datetimes
      // WHEN: the app starts
      // THEN: it is refused, naming the form, each field and what to write instead
      // WHEN (control): the questions are bound to dates of the table's own,
      // and a visitor reports a leak, filling both
      // THEN: both typed dates are stored
      await expectNamedEngineDateQuestionsToBeRefused({
        startServerWithSchema,
        request,
        executeQuery,
      })
    }
  )

  test(
    "APP-FORMS-656: a form with a question bound to a deleted-at field is refused at start, naming the form, the field and to write a date field of the author's own; the table may still declare the deleted-at field",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a public sign-up form whose author bound a question to the
      // table's `deleted-at` field
      // WHEN: the app starts
      // THEN: it is refused, naming the form, the field and what to write instead
      // WHEN (control): the question is bound to a date of the table's own
      // THEN: the app starts, the table keeping its `deleted-at` field
      await expectTypedDeletedAtQuestionToBeRefused({ startServerWithSchema })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-FORMS-SUBMISSION-AUTHORSHIP-REGRESSION: form submissions record the authenticated submitter',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(60_000)

      // GIVEN: One form bound to a table that has BOTH a literal created_by and a
      // custom-named author authorship column.
      await startServerWithSchema({
        name: 'authorship-regression-app',
        auth: authConfig,
        tables: [
          {
            id: 1,
            name: 'applications',
            fields: [
              { id: 1, name: 'company', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
              { id: 3, name: 'author', type: 'created-by' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'apply',
            title: 'Apply',
            access: { require: 'authenticated' },
            submitTo: { table: 'applications' },
            fields: [{ kind: 'table-field', column: 'company', required: true }],
          },
        ],
      } as never)

      const { user } = await createAuthenticatedUser({
        email: 'applicant@example.com',
        password: 'SecurePass123!',
        name: 'Applicant',
      })

      await test.step('APP-FORMS-153 + APP-FORMS-154: submission populates literal and custom created-by columns', async () => {
        const submission = await request.post('/api/forms/apply/submissions', {
          data: { company: 'Acme Inc' },
        })
        expect(submission.status()).toBe(201)
        const row = await executeQuery(
          `SELECT created_by, author FROM applications WHERE company = 'Acme Inc'`
        )
        expect(row.created_by).toBe(user.id)
        expect(row.author).toBe(user.id)
      })

      // ── Story 1: an anonymous submission into a table with created-by fields is authored by the system actor

      {
        await test.step('APP-FORMS-SUBMISSION-AUTHORSHIP-REGRESSION-2: an anonymous submission into a table with created-by fields is authored by the system actor', async () => {
          // GIVEN: auth configured and a PUBLIC form over a table with a literal
          // and a custom-named created-by field
          await startServerWithSchema(
            {
              name: 'anonymous-authorship-regression-app',
              auth: authConfig,
              tables: [
                {
                  id: 1,
                  name: 'programmes',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text', required: true },
                    { id: 2, name: 'created_by', type: 'created-by' },
                    { id: 3, name: 'proposed_by', type: 'created-by' },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'propose-programme',
                  title: 'Propose a programme',
                  submitTo: { table: 'programmes' },
                  fields: [{ kind: 'table-field', column: 'title', required: true }],
                },
              ],
            } as never,
            { freshDatabase: true }
          )
        })

        await test.step('APP-FORMS-207: an anonymous submission succeeds and stamps the system actor', async () => {
          const submission = await request.post('/api/forms/propose-programme/submissions', {
            data: { title: 'Executive MBA Madrid' },
          })
          expect(submission.status()).toBe(201)
          const row = await executeQuery(
            `SELECT created_by, proposed_by FROM programmes WHERE title = 'Executive MBA Madrid'`
          )
          expect(row.created_by).toBe('system')
          expect(row.proposed_by).toBe('system')
        })
      }

      await test.step('APP-FORMS-655: questions bound to datetimes named created_at and deleted_at are refused, and dates of the table are stored', async () => {
        await expectNamedEngineDateQuestionsToBeRefused({
          startServerWithSchema,
          request,
          executeQuery,
        })
      })

      await test.step('APP-FORMS-656: a question bound to a deleted-at field is refused', async () => {
        await expectTypedDeletedAtQuestionToBeRefused({ startServerWithSchema })
      })
    }
  )
})
