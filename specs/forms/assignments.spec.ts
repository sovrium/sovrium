/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findAutomationRunsByName, test } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Assigning a Form to People
 *
 * User Story: US-FORMS-ASSIGNMENTS
 * Source: docs/user-stories/as-developer/forms/assignments.md
 *
 * A recipe built only from what ships: an `assignments` table names who is
 * asked to answer a form, a form gated by role takes the answers, a form-trigger
 * automation stamps `answered_at` on the submitter's own assignment, and a page
 * the organiser alone opens lists who has and has not answered. No assignee is
 * written into the configuration: the people are rows the organiser files.
 */

const ORGANISER = {
  email: 'ines.moreau@atelier-marceau.example',
  password: 'Organiser!2026',
  name: 'Inès Moreau',
}
const AMARA = {
  email: 'amara.diallo@atelier-marceau.example',
  password: 'Assignee!2026a',
  name: 'Amara Diallo',
}
const BRUNO = {
  email: 'bruno.keller@atelier-marceau.example',
  password: 'Assignee!2026b',
  name: 'Bruno Keller',
}
const CHLOE = {
  email: 'chloe.nguyen@atelier-marceau.example',
  password: 'Assignee!2026c',
  name: 'Chloé Nguyen',
}
const DAVID = {
  email: 'david.okafor@atelier-marceau.example',
  password: 'Bystander!2026',
  name: 'David Okafor',
}

const FORM = 'safety-induction-review'

/**
 * The whole recipe as one app. The organiser is an admin; every assignee is a
 * member. The assignment table is the organiser's: only an admin files,
 * changes or removes one, and a member reads the one row that names her.
 */
const ASSIGNMENTS_APP = {
  name: 'atelier-assignments',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'assignments',
      fields: [
        { id: 1, name: 'person', type: 'user' as const, required: true },
        { id: 2, name: 'form', type: 'single-line-text' as const, required: true },
        { id: 3, name: 'answered_at', type: 'datetime' as const },
        { id: 4, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'person', operator: 'eq' as const, value: '$currentUser.id' } },
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: FORM,
      title: 'Safety induction review',
      access: { require: ['member'] },
      submitTo: { storeSubmission: true },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'feedback',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'mark-assignment-answered',
      trigger: { type: 'form' as const, form: FORM },
      actions: [
        {
          name: 'stampAnswer',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'assignments',
            filter: {
              logic: 'and' as const,
              conditions: [
                { field: 'person', operator: 'equals' as const, value: '{{trigger.user.id}}' },
                { field: 'form', operator: 'equals' as const, value: FORM },
                { field: 'answered_at', operator: 'isEmpty' as const },
              ],
            },
            data: { answered_at: '{{now}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'follow-up',
      path: '/follow-up',
      meta: { lang: 'en-GB', title: 'Who has answered', description: 'Assignment follow-up' },
      access: { require: ['admin'] },
      components: [
        {
          type: 'list' as const,
          props: { id: 'not-answered' },
          dataSource: {
            table: 'assignments',
            filter: [
              { field: 'form', operator: 'eq' as const, value: FORM },
              { field: 'person', operator: 'isNotEmpty' as const },
              { field: 'answered_at', operator: 'isEmpty' as const },
            ],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.person' }],
        },
        {
          type: 'list' as const,
          props: { id: 'answered' },
          dataSource: {
            table: 'assignments',
            filter: [
              { field: 'form', operator: 'eq' as const, value: FORM },
              { field: 'person', operator: 'isNotEmpty' as const },
              { field: 'answered_at', operator: 'isNotEmpty' as const },
            ],
          },
          children: [{ type: 'text' as const, element: 'p' as const, content: '$record.person' }],
        },
      ],
    },
  ],
}

interface AssignmentRow {
  readonly id: number | string
  readonly person: string | null
  readonly answered_at: unknown
}

/** Sign up the organiser and three assignees, then let the organiser file one assignment each. */
const assignThree = async (fixtures: {
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (
    data?: Record<string, string>
  ) => Promise<{ user: { id: string } }>
  readonly createAuthenticatedMember: (
    data?: Record<string, string>
  ) => Promise<{ user: { id: string } }>
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}) => {
  const amara = await fixtures.createAuthenticatedMember(AMARA)
  const bruno = await fixtures.createAuthenticatedMember(BRUNO)
  const chloe = await fixtures.createAuthenticatedMember(CHLOE)
  const organiser = await fixtures.createAuthenticatedAdmin(ORGANISER)
  for (const person of [amara, bruno, chloe]) {
    const filed = await fixtures.request.post('/api/tables/assignments/records', {
      data: { fields: { person: person.user.id, form: FORM } },
    })
    expect(filed.status(), await filed.text()).toBe(201)
  }
  return { organiser, amara, bruno, chloe }
}

/** The assignment rows, read straight from the database. */
const assignmentRows = async (
  executeQuery: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>
): Promise<readonly AssignmentRow[]> =>
  (await executeQuery('SELECT id, person, answered_at FROM assignments ORDER BY id'))
    .rows as AssignmentRow[]

/** The names a follow-up list shows, in order. */
const listedNames = async (page: Page, listId: string): Promise<readonly string[]> =>
  (await page.locator(`#${listId} p`).allTextContents()).map((name) => name.trim())

test.describe('US-FORMS-ASSIGNMENTS: Assigning a form to people and following who answered', () => {
  test(
    'APP-FORMS-ASSIGNMENTS-001: each assignee reads only her own assignment while the organiser reads all of them',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the organiser has assigned the review to Amara, Bruno and Chloé
      await startServerWithSchema(ASSIGNMENTS_APP)
      const { amara } = await assignThree({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: the organiser lists the assignments
      const asOrganiser = await request.get('/api/tables/assignments/records')
      expect(asOrganiser.status()).toBe(200)

      // THEN: she reads all three
      expect((await asOrganiser.json()).records as unknown[]).toHaveLength(3)

      // WHEN: Amara lists them
      await signIn(AMARA)
      const asAmara = await request.get('/api/tables/assignments/records')
      expect(asAmara.status()).toBe(200)

      // THEN: she reads one assignment, her own
      const hers = (await asAmara.json()).records as { fields: { person: unknown } }[]
      expect(hers).toHaveLength(1)
      expect(JSON.stringify(hers[0]!.fields.person)).toContain(amara.user.id)
    }
  )

  test(
    'APP-FORMS-ASSIGNMENTS-002: an assignee who submits the form has her own assignment marked answered and nobody else’s',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three open assignments
      await startServerWithSchema(ASSIGNMENTS_APP)
      const { amara } = await assignThree({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: Amara, signed in, answers the form
      await signIn(AMARA)
      const answered = await request.post(`/api/forms/${FORM}/submissions`, {
        data: { feedback: 'The ladder section was clear; the fire exits could use a map.' },
      })
      expect(answered.status(), await answered.text()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
            (run) => run.status
          )
        )
        .toEqual(['completed'])

      // THEN: her assignment carries an answer time and the two others are still open
      const rows = await assignmentRows(executeQuery)
      const answeredPeople = rows.filter((row) => row.answered_at !== null).map((row) => row.person)
      expect(answeredPeople).toEqual([amara.user.id])
      expect(rows.filter((row) => row.answered_at === null)).toHaveLength(2)
    }
  )

  test(
    'APP-FORMS-ASSIGNMENTS-003: a submitter cannot mark someone else’s assignment answered, through the form or the records API',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three open assignments
      await startServerWithSchema(ASSIGNMENTS_APP)
      const { amara, bruno } = await assignThree({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const brunoRow = (await assignmentRows(executeQuery)).find(
        (row) => row.person === bruno.user.id
      )!

      // WHEN: Amara answers and names Bruno in what she sends
      await signIn(AMARA)
      const answered = await request.post(`/api/forms/${FORM}/submissions`, {
        data: {
          feedback: 'Answering for Bruno too.',
          person: bruno.user.id,
          user: { id: bruno.user.id },
        },
      })
      expect(answered.status(), await answered.text()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
            (run) => run.status
          )
        )
        .toEqual(['completed'])

      // AND: she tries to set Bruno's answer time, and her own, through the records API
      const onBruno = await request.patch(`/api/tables/assignments/records/${brunoRow.id}`, {
        data: { fields: { answered_at: '2026-11-16T09:00:00.000Z' } },
      })
      const amaraRow = (await assignmentRows(executeQuery)).find(
        (row) => row.person === amara.user.id
      )!
      const onHerOwn = await request.patch(`/api/tables/assignments/records/${amaraRow.id}`, {
        data: { fields: { answered_at: '2026-11-16T09:00:00.000Z' } },
      })

      // THEN: both writes answer as a record that does not exist
      expect(onBruno.status()).toBe(404)
      expect(onHerOwn.status()).toBe(404)

      // AND: her answer marked her own assignment, the positive control, while
      // Bruno's is still open whatever the submission named
      const after = await assignmentRows(executeQuery)
      expect(after.find((row) => row.person === amara.user.id)!.answered_at).not.toBeNull()
      expect(after.find((row) => row.person === bruno.user.id)!.answered_at).toBeNull()
    }
  )

  test(
    'APP-FORMS-ASSIGNMENTS-004: the organiser’s follow-up page lists who has not answered and who has, and answers 404 to anyone else',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three assignments, of which Bruno has answered
      await startServerWithSchema(ASSIGNMENTS_APP)
      await assignThree({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await signIn(BRUNO)
      const answered = await request.post(`/api/forms/${FORM}/submissions`, {
        data: { feedback: 'Done during the Tuesday shift.' },
      })
      expect(answered.status(), await answered.text()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
            (run) => run.status
          )
        )
        .toEqual(['completed'])

      // WHEN: the organiser opens the follow-up page
      await signIn(ORGANISER)
      const asOrganiser = await page.goto('/follow-up')

      // THEN: Amara and Chloé are listed as not answered, Bruno as answered
      expect(asOrganiser?.status()).toBe(200)
      expect([...(await listedNames(page, 'not-answered'))].sort()).toEqual([
        AMARA.name,
        CHLOE.name,
      ])
      expect(await listedNames(page, 'answered')).toEqual([BRUNO.name])

      // WHEN: Amara, an assignee, opens the same address
      await signIn(AMARA)
      const asAssignee = await page.goto('/follow-up')

      // THEN: the page does not exist for her
      expect(asAssignee?.status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-ASSIGNMENTS-005: a visitor who is not signed in, or a signed-in person with no assignment, changes no assignment by submitting',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: three open assignments, and David, a member nobody assigned
      await startServerWithSchema(ASSIGNMENTS_APP)
      await assignThree({ request, createAuthenticatedAdmin, createAuthenticatedMember, signIn })
      await createAuthenticatedMember(DAVID)

      // WHEN: David answers the form
      const fromDavid = await request.post(`/api/forms/${FORM}/submissions`, {
        data: { feedback: 'I was not on the list but read it anyway.' },
      })

      // THEN: his answer is taken, the automation runs, and no assignment changes
      expect(fromDavid.status(), await fromDavid.text()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
            (run) => run.status
          )
        )
        .toEqual(['completed'])
      expect((await assignmentRows(executeQuery)).every((row) => row.answered_at === null)).toBe(
        true
      )

      // WHEN: a visitor who is not signed in posts to the form
      await signOut()
      const fromVisitor = await request.post(`/api/forms/${FORM}/submissions`, {
        data: { feedback: 'Anonymous answer' },
      })

      // THEN: the form does not exist for her, no run starts and no assignment changes
      expect(fromVisitor.status()).toBe(404)
      expect(await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).toHaveLength(
        1
      )
      expect((await assignmentRows(executeQuery)).every((row) => row.answered_at === null)).toBe(
        true
      )
    }
  )

  test(
    'APP-FORMS-ASSIGNMENTS-006: once an assignee’s account is erased, her assignment row is deleted and she leaves both follow-up lists',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: three assignments, and Amara has answered
      await startServerWithSchema(ASSIGNMENTS_APP)
      const { amara, bruno, chloe } = await assignThree({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      await signIn(AMARA)
      const answered = await request.post(`/api/forms/${FORM}/submissions`, {
        data: { feedback: 'Read and understood.' },
      })
      expect(answered.status(), await answered.text()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
            (run) => run.status
          )
        )
        .toEqual(['completed'])

      // WHEN: Amara's account is erased
      const scheduled = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${amara.user.id}'`
      )
      const purged = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)

      // THEN: her assignment row is gone from the table, not kept with the person
      // cleared, while Bruno's and Chloé's stay
      const herRowId = await executeQuery(
        `SELECT id FROM assignments WHERE answered_at IS NOT NULL`
      )
      expect(herRowId.rows).toEqual([])
      const rows = await assignmentRows(executeQuery)
      expect(rows.map((row) => row.person).sort()).toEqual([bruno.user.id, chloe.user.id].sort())

      // AND: the organiser's follow-up page lists only Bruno and Chloé, both not answered
      await signIn(ORGANISER)
      expect((await page.goto('/follow-up'))?.status()).toBe(200)
      expect([...(await listedNames(page, 'not-answered'))].sort()).toEqual([
        BRUNO.name,
        CHLOE.name,
      ])
      expect(await listedNames(page, 'answered')).toEqual([])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-FORMS-ASSIGNMENTS-REGRESSION: an organiser assigns a form to people and follows who answered',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: one boot serves every step; the organiser assigns the review to three members
      await startServerWithSchema(ASSIGNMENTS_APP)
      const { amara, bruno, chloe } = await assignThree({
        request,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      const runStatuses = async () =>
        (await findAutomationRunsByName(executeQuery, 'mark-assignment-answered')).map(
          (run) => run.status
        )

      await test.step('APP-FORMS-ASSIGNMENTS-001: each assignee reads only her own assignment while the organiser reads all of them', async () => {
        const asOrganiser = await request.get('/api/tables/assignments/records')
        expect(asOrganiser.status()).toBe(200)
        expect((await asOrganiser.json()).records as unknown[]).toHaveLength(3)

        await signIn(AMARA)
        const asAmara = await request.get('/api/tables/assignments/records')
        expect(asAmara.status()).toBe(200)
        const hers = (await asAmara.json()).records as { fields: { person: unknown } }[]
        expect(hers).toHaveLength(1)
        expect(JSON.stringify(hers[0]!.fields.person)).toContain(amara.user.id)
      })

      await test.step('APP-FORMS-ASSIGNMENTS-002: an assignee who submits the form has her own assignment marked answered and nobody else’s', async () => {
        const answered = await request.post(`/api/forms/${FORM}/submissions`, {
          data: { feedback: 'The ladder section was clear; the fire exits could use a map.' },
        })
        expect(answered.status(), await answered.text()).toBe(201)
        await expect.poll(runStatuses).toEqual(['completed'])
        const rows = await assignmentRows(executeQuery)
        expect(rows.filter((row) => row.answered_at !== null).map((row) => row.person)).toEqual([
          amara.user.id,
        ])
        expect(rows.filter((row) => row.answered_at === null)).toHaveLength(2)
      })

      await test.step('APP-FORMS-ASSIGNMENTS-003: a submitter cannot mark someone else’s assignment answered, through the form or the records API', async () => {
        const again = await request.post(`/api/forms/${FORM}/submissions`, {
          data: {
            feedback: 'Answering for Bruno too.',
            person: bruno.user.id,
            user: { id: bruno.user.id },
          },
        })
        expect(again.status(), await again.text()).toBe(201)
        await expect.poll(runStatuses).toEqual(['completed', 'completed'])
        const rows = await assignmentRows(executeQuery)
        const brunoRow = rows.find((row) => row.person === bruno.user.id)!
        const amaraRow = rows.find((row) => row.person === amara.user.id)!
        const onBruno = await request.patch(`/api/tables/assignments/records/${brunoRow.id}`, {
          data: { fields: { answered_at: '2026-11-16T09:00:00.000Z' } },
        })
        const onHerOwn = await request.patch(`/api/tables/assignments/records/${amaraRow.id}`, {
          data: { fields: { answered_at: '2026-11-16T09:00:00.000Z' } },
        })
        expect(onBruno.status()).toBe(404)
        expect(onHerOwn.status()).toBe(404)
        const after = await assignmentRows(executeQuery)
        expect(after.find((row) => row.person === bruno.user.id)!.answered_at).toBeNull()
      })

      await test.step('APP-FORMS-ASSIGNMENTS-004: the organiser’s follow-up page lists who has not answered and who has, and answers 404 to anyone else', async () => {
        expect((await page.goto('/follow-up'))?.status()).toBe(404)

        await signIn(ORGANISER)
        expect((await page.goto('/follow-up'))?.status()).toBe(200)
        expect([...(await listedNames(page, 'not-answered'))].sort()).toEqual([
          BRUNO.name,
          CHLOE.name,
        ])
        expect(await listedNames(page, 'answered')).toEqual([AMARA.name])
      })

      await test.step('APP-FORMS-ASSIGNMENTS-005: a visitor who is not signed in, or a signed-in person with no assignment, changes no assignment by submitting', async () => {
        await createAuthenticatedMember(DAVID)
        const fromDavid = await request.post(`/api/forms/${FORM}/submissions`, {
          data: { feedback: 'I was not on the list but read it anyway.' },
        })
        expect(fromDavid.status(), await fromDavid.text()).toBe(201)
        await expect.poll(runStatuses).toEqual(['completed', 'completed', 'completed'])
        const open = (await assignmentRows(executeQuery)).filter((row) => row.answered_at === null)
        expect(open.map((row) => row.person)).not.toContain(amara.user.id)
        expect(open).toHaveLength(2)

        await signOut()
        const fromVisitor = await request.post(`/api/forms/${FORM}/submissions`, {
          data: { feedback: 'Anonymous answer' },
        })
        expect(fromVisitor.status()).toBe(404)
        expect(await runStatuses()).toHaveLength(3)
        expect(
          (await assignmentRows(executeQuery)).filter((row) => row.answered_at === null)
        ).toHaveLength(2)
      })

      await test.step('APP-FORMS-ASSIGNMENTS-006: once an assignee’s account is erased, her assignment row is deleted and she leaves both follow-up lists', async () => {
        await signIn(AMARA)
        const scheduled = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${amara.user.id}'`
        )
        const purged = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(purged.status()).toBe(200)

        const herRowId = await executeQuery(
          `SELECT id FROM assignments WHERE answered_at IS NOT NULL`
        )
        expect(herRowId.rows).toEqual([])
        const rows = await assignmentRows(executeQuery)
        expect(rows.map((row) => row.person).sort()).toEqual([bruno.user.id, chloe.user.id].sort())

        await signIn(ORGANISER)
        expect((await page.goto('/follow-up'))?.status()).toBe(200)
        expect([...(await listedNames(page, 'not-answered'))].sort()).toEqual([
          BRUNO.name,
          CHLOE.name,
        ])
        expect(await listedNames(page, 'answered')).toEqual([])
      })
    }
  )
})
