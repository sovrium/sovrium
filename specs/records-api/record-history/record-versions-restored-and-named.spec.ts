/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { DB_ENGINES } from '@/specs/helpers/db-engines'
import type { AppEncoded } from '@/domain/models/app'
import type { DbEngine } from '@/specs/helpers/db-engines'
import type { APIRequestContext } from '@playwright/test'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for record versions: an earlier version restored as a new change,
 * and a version named.
 *
 * Source story: docs/user-stories/as-developer/records-api/record-history.md
 *   → US-RECORDS-API-RECORD-HISTORY-VERSIONS (decision DEC-1534)
 *
 * WHY A NEW FILE. Each story of `record-history.md` maps to its own spec file,
 * and this is a new story of it. The history READ rules it builds on stay in
 * `comment-read-and-history.spec.ts`.
 *
 * Most criteria boot the same planning board; the regression reboots only for
 * another config, a restart, or the second database.
 */

const ADMIN = { email: 'ines.duarte@northwind.example', password: 'Northwind-Plans-2026' }
const MEMBER = { email: 'tomas.ortega@northwind.example', password: 'Northwind-Plans-2026' }
const VIEWER = { email: 'amara.okafor@northwind.example', password: 'Northwind-Plans-2026' }

/**
 * A planning board: `budget` is the admins' alone, `sign_off` is read by
 * everyone and written by admins, a plan is listed to members only when it is
 * shared, and a plan's `slug` is unique.
 */
const planBoardApp = {
  name: 'northwind-plans',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'plans',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'budget', type: 'number' as const },
        { id: 4, name: 'sign_off', type: 'single-line-text' as const },
        { id: 5, name: 'listing', type: 'single-line-text' as const },
        { id: 6, name: 'slug', type: 'single-line-text' as const, unique: true },
        { id: 7, name: 'notes', type: 'rich-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'budget', read: ['admin'], write: ['admin'] },
          { field: 'sign_off', write: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'listing', operator: 'eq' as const, value: 'shared' } },
      },
    },
  ],
}

/** The planning board, where an approved plan is frozen by a lock rule. */
const [plansTable] = planBoardApp.tables as unknown as readonly [
  { readonly fields: readonly Record<string, unknown>[] } & Record<string, unknown>,
]
const frozenPlanBoardApp = {
  ...planBoardApp,
  tables: [
    {
      ...plansTable,
      rules: [
        {
          name: 'approved-plan-frozen',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'approved' },
          blocks: ['update' as const],
          message: 'An approved plan is frozen.',
        },
      ],
    },
  ],
} as unknown as AppEncoded

/** The planning board with a supplier access code, write-only or readable. */
const planBoardWithAccessCode = (writeOnly: boolean) =>
  ({
    ...planBoardApp,
    tables: [
      {
        ...plansTable,
        fields: [
          ...plansTable.fields,
          {
            id: 8,
            name: 'access_code',
            type: 'single-line-text' as const,
            ...(writeOnly ? { writeOnly: true } : {}),
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/**
 * The planning board with a campaigns table whose `updated_at` and
 * `deleted_at` are declared as plain datetimes: the record's own dates.
 */
const campaignBoardApp = {
  ...planBoardApp,
  tables: [
    ...planBoardApp.tables,
    {
      id: 2,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'updated_at', type: 'datetime' as const },
        { id: 4, name: 'deleted_at', type: 'datetime' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
} as unknown as AppEncoded

/** A change to `record`'s dates as an earlier version recorded it in the history. */
const recordedChange = (
  recordId: string,
  change: { readonly before: object; readonly after: object }
): string =>
  `INSERT INTO system.activity_logs (action, table_name, table_id, record_id, changes) VALUES ('update', 'campaigns', '2', '${recordId}', '${JSON.stringify(change)}'::jsonb)`

interface HistoryEntry {
  readonly id?: string
  readonly label?: string | null
  readonly restoredFrom?: string
  readonly action: string
  readonly changes: Record<string, unknown> | null
}

/** The record's history as its caller reads it, oldest first. */
async function historyOf(
  request: APIRequestContext,
  recordId: string,
  query = ''
): Promise<{ readonly history: readonly HistoryEntry[]; readonly total: number }> {
  const response = await request.get(`/api/tables/plans/records/${recordId}/history${query}`)
  expect(response.status()).toBe(200)
  return (await response.json()) as { history: readonly HistoryEntry[]; total: number }
}

/** The id of the entry at `index` in the record's history, which must carry one. */
async function entryIdAt(
  request: APIRequestContext,
  recordId: string,
  index: number
): Promise<string> {
  const { history } = await historyOf(request, recordId)
  const id = history[index]?.id
  expect(typeof id).toBe('string')
  return String(id)
}

/** Creates a plan and answers its id. */
async function createPlan(
  request: APIRequestContext,
  fields: Record<string, unknown>
): Promise<string> {
  const created = await request.post('/api/tables/plans/records', { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** Updates a plan, which must succeed. */
async function updatePlan(
  request: APIRequestContext,
  recordId: string,
  fields: Record<string, unknown>
): Promise<void> {
  const updated = await request.patch(`/api/tables/plans/records/${recordId}`, {
    data: { fields },
  })
  expect(updated.status()).toBe(200)
}

/** A plan's fields as its caller reads them. */
async function readPlan(
  request: APIRequestContext,
  recordId: string
): Promise<Record<string, unknown>> {
  const response = await request.get(`/api/tables/plans/records/${recordId}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

const restoreUrl = (recordId: string, entryId: string) =>
  `/api/tables/plans/records/${recordId}/history/${entryId}/restore`

const labelUrl = (recordId: string, entryId: string) =>
  `/api/tables/plans/records/${recordId}/history/${entryId}/label`

/** API-TABLES-RECORDS-VERSIONS-009: a restored version holding the record's own dates writes the rest. Shared by the `@spec` test and its regression step. */
const expectRestoreToLeaveEngineDatesToTheEngine = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: Pick<
  Fixtures,
  'request' | 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: a campaign whose history, kept from an earlier version, holds a
  // change that set its `deleted_at` and an old `updated_at`, then one that
  // cleared `deleted_at` again
  await startServerWithSchema(campaignBoardApp, { freshDatabase: true })
  await createAuthenticatedAdmin(ADMIN)
  const created = await request.post('/api/tables/campaigns/records', {
    data: { fields: { title: 'Spring mailing', status: 'draft' } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const campaignId = String(((await created.json()) as { id: string | number }).id)
  await executeQuery(
    recordedChange(campaignId, {
      before: { status: 'draft', deleted_at: null, updated_at: '2026-03-02T08:00:00.000Z' },
      after: {
        status: 'paused',
        deleted_at: '2026-03-02T09:00:00.000Z',
        updated_at: '2020-01-01T09:00:00.000Z',
      },
    })
  )
  await executeQuery(
    recordedChange(campaignId, {
      before: { status: 'paused', deleted_at: '2026-03-02T09:00:00.000Z' },
      after: { status: 'draft', deleted_at: null },
    })
  )
  const sent = await request.patch(`/api/tables/campaigns/records/${campaignId}`, {
    data: { fields: { status: 'sent' } },
  })
  expect(sent.status(), await sent.text()).toBe(200)
  const history = await request.get(`/api/tables/campaigns/records/${campaignId}/history`)
  const entries = ((await history.json()) as { history: readonly HistoryEntry[] }).history
  // AND: positive control that the recorded changes are in the history
  expect(entries.map((entry) => entry.action)).toEqual(['create', 'update', 'update', 'update'])
  const pausedEntryId = String(entries[1]?.id)
  const beforeRestore = Date.now() - 60_000

  // WHEN: the paused version is restored
  const restored = await request.post(
    `/api/tables/campaigns/records/${campaignId}/history/${pausedEntryId}/restore`
  )

  // THEN: the status comes back, and no date of the record is written
  expect(restored.status(), await restored.text()).toBe(200)
  const answer = (await restored.json()) as { restoredFields: readonly string[] }
  expect(answer.restoredFields).toEqual(['status'])

  // AND: the campaign is still live, paused, and changed now
  const read = await request.get(`/api/tables/campaigns/records/${campaignId}`)
  expect(read.status(), 'the campaign is not in the trash').toBe(200)
  const campaign = (await read.json()) as {
    fields: Record<string, unknown>
    updatedAt?: string
  }
  expect(campaign.fields['status']).toBe('paused')
  expect(Date.parse(String(campaign.updatedAt))).toBeGreaterThan(beforeRestore)
}

/**
 * The planning board where a plan also carries its brief, a file only admins
 * download, while a member may still change the plan.
 */
const briefedPlansApp = {
  ...planBoardApp,
  buckets: [
    {
      name: 'briefs',
      permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      ...plansTable,
      fields: [
        ...plansTable.fields,
        { id: 8, name: 'brief', type: 'single-attachment' as const, bucket: 'briefs' },
      ],
    },
  ],
} as unknown as typeof planBoardApp

/** The keys of every stored file, on either engine. */
const storedFileKeys = async (
  executeQuery: Fixtures['executeQuery'],
  engine: DbEngine
): Promise<readonly string[]> =>
  (
    await executeQuery(
      `SELECT key FROM ${engine === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'} ORDER BY key`
    )
  ).rows.map((row) => String((row as { readonly key: unknown }).key))

/** Stores a brief as the admin signed in, and answers its key. */
const storeBrief = async (request: APIRequestContext, name: string): Promise<string> => {
  const stored = await request.post('/api/buckets/briefs/files', {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) },
    },
  })
  expect(stored.status(), await stored.text()).toBe(201)
  return ((await stored.json()) as { key: string }).key
}

/** Restores the version at `index` of a plan's history, and answers what it wrote and left. */
const restoreVersion = async (
  request: APIRequestContext,
  recordId: string,
  index: number
): Promise<{ readonly restored: readonly string[]; readonly skipped: readonly string[] }> => {
  const response = await request.post(
    restoreUrl(recordId, await entryIdAt(request, recordId, index))
  )
  expect(response.status(), await response.text()).toBe(200)
  const answer = (await response.json()) as {
    restoredFields: readonly string[]
    skippedFields: readonly string[]
  }
  return { restored: answer.restoredFields, skipped: answer.skippedFields }
}

/**
 * A plan whose brief was replaced then cleared, restored by a member who may
 * not download briefs and by an admin who may: the title comes back each time,
 * the brief and the stored files never move.
 */
const expectRestoreToLeaveFilesAlone = async (
  fx: Pick<
    Fixtures,
    | 'request'
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'signIn'
    | 'executeQuery'
  >,
  engine: DbEngine
): Promise<void> => {
  const { request, executeQuery } = fx
  await fx.startServerWithSchema(briefedPlansApp, {
    databaseEngine: engine,
    freshDatabase: true,
    useStorage: engine === 'postgres',
    mode: 'spawn',
  })
  await fx.createAuthenticatedMember(MEMBER)
  await fx.createAuthenticatedAdmin(ADMIN)
  const [first, second] = [
    await storeBrief(request, 'brief-lancement.pdf'),
    await storeBrief(request, 'brief-lancement-v2.pdf'),
  ]
  const planId = await createPlan(request, {
    title: 'Q4 launch plan',
    listing: 'shared',
    brief: first,
  })
  await updatePlan(request, planId, { title: 'Q4 launch plan (cut scope)', brief: second })
  const whileNamed = await storedFileKeys(executeQuery, engine)
  expect(whileNamed, engine).toContain(second)

  // The version that named the first brief, restored by a member who may not download it.
  await fx.signIn(MEMBER)
  const byMember = await restoreVersion(request, planId, 0)
  expect(byMember, engine).toEqual({ restored: ['title'], skipped: ['brief'] })
  await fx.signIn(ADMIN)
  const kept = await readPlan(request, planId)
  expect(kept['title'], engine).toBe('Q4 launch plan')
  expect(JSON.stringify(kept['brief']), engine).toContain(second)
  expect(await storedFileKeys(executeQuery, engine), engine).toEqual(whileNamed)

  // The same version once the brief is cleared, restored by an admin who may download it.
  await updatePlan(request, planId, { title: 'Q4 launch plan (on hold)', brief: null })
  const whileEmpty = await storedFileKeys(executeQuery, engine)
  const byAdmin = await restoreVersion(request, planId, 0)
  expect(byAdmin, engine).toEqual({ restored: ['title'], skipped: ['brief'] })
  const empty = await readPlan(request, planId)
  expect(empty['title'], engine).toBe('Q4 launch plan')
  expect(empty['brief'] ?? null, engine).toBeNull()
  expect(await storedFileKeys(executeQuery, engine), engine).toEqual(whileEmpty)
}

test.describe('US-RECORDS-API-RECORD-HISTORY-VERSIONS: Record versions, restored and named', () => {
  test(
    'API-TABLES-RECORDS-VERSIONS-001: restoring an earlier version writes its values back as a new change, and the earlier entries stay as they were',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a plan drafted, cut down in review, then approved
      await startServerWithSchema(planBoardApp)
      await createAuthenticatedAdmin(ADMIN)
      const planId = await createPlan(request, {
        title: 'Q4 launch plan',
        status: 'draft',
        listing: 'shared',
        slug: 'q4-launch',
      })
      await updatePlan(request, planId, { title: 'Q4 launch plan (cut scope)', status: 'review' })
      await updatePlan(request, planId, { status: 'approved' })
      const before = await historyOf(request, planId)
      expect(before.history).toHaveLength(3)
      const draftEntryId = await entryIdAt(request, planId, 0)

      // WHEN: the drafted version is restored
      const restored = await request.post(restoreUrl(planId, draftEntryId))

      // THEN: it answers the record with what it wrote
      expect(restored.status()).toBe(200)
      const answer = (await restored.json()) as {
        restoredFrom: string
        restoredFields: readonly string[]
        skippedFields: readonly string[]
      }
      expect(answer.restoredFrom).toBe(draftEntryId)
      expect([...answer.restoredFields].sort()).toEqual(['status', 'title'])
      expect(answer.skippedFields).toEqual([])

      // AND: the plan reads as it was drafted
      const plan = await readPlan(request, planId)
      expect(plan['title']).toBe('Q4 launch plan')
      expect(plan['status']).toBe('draft')

      // AND: the history gained one update naming the version it restored
      const after = await historyOf(request, planId)
      expect(after.history).toHaveLength(4)
      expect(after.history[3]?.action).toBe('update')
      expect(after.history[3]?.restoredFrom).toBe(draftEntryId)

      // AND: the three earlier entries are unchanged
      expect(after.history.slice(0, 3)).toEqual(before.history)
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-002: a restore writes only the fields its caller may read and write, never naming one she may not read',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: an admin drafts a plan with a budget and a pending sign-off, then
      // retitles it, cuts the budget and signs it off
      await startServerWithSchema(planBoardApp)
      await createAuthenticatedAdmin(ADMIN)
      const planId = await createPlan(request, {
        title: 'Warehouse move',
        budget: 120_000,
        sign_off: 'pending',
        listing: 'shared',
      })
      await updatePlan(request, planId, {
        title: 'Warehouse move, phase 1',
        budget: 95_000,
        sign_off: 'approved',
      })
      const draftEntryId = await entryIdAt(request, planId, 0)

      // AND: a member, who may not read the budget nor write the sign-off
      await createAuthenticatedMember(MEMBER)

      // WHEN: the member restores the drafted version
      const restored = await request.post(restoreUrl(planId, draftEntryId))

      // THEN: only the title is written, and the sign-off is listed as left
      expect(restored.status()).toBe(200)
      const wire = await restored.text()
      const answer = JSON.parse(wire) as {
        restoredFields: readonly string[]
        skippedFields: readonly string[]
      }
      expect(answer.restoredFields).toEqual(['title'])
      expect(answer.skippedFields).toEqual(['sign_off'])

      // AND: nothing in the answer names the budget or carries its values
      expect(wire).not.toContain('budget')
      expect(wire).not.toContain('120000')
      expect(wire).not.toContain('95000')

      // AND: the admin reads the drafted title beside today's budget and sign-off
      await signIn(ADMIN)
      const plan = await readPlan(request, planId)
      expect(plan['title']).toBe('Warehouse move')
      expect(plan['budget']).toBe(95_000)
      expect(plan['sign_off']).toBe('approved')
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-003: a restore is answered with the same 404 as a missing record for a hidden record, another record entry, an unknown entry and a reader, and with 401 when signed out',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the board, and a caller who has not signed in
      await startServerWithSchema(planBoardApp)
      const signedOut = await request.post(restoreUrl('1', '6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11'))
      expect(signedOut.status()).toBe(401)

      // AND: an admin edits one shared plan and one private plan
      await createAuthenticatedAdmin(ADMIN)
      const sharedId = await createPlan(request, { title: 'Hiring plan', listing: 'shared' })
      await updatePlan(request, sharedId, { title: 'Hiring plan, revised' })
      const privateId = await createPlan(request, { title: 'Reorganisation', listing: 'private' })
      await updatePlan(request, privateId, { title: 'Reorganisation, final' })
      const sharedEntryId = await entryIdAt(request, sharedId, 0)
      const privateEntryId = await entryIdAt(request, privateId, 0)

      // AND: a member, to whom the private plan does not exist
      await createAuthenticatedMember(MEMBER)
      expect((await request.get(`/api/tables/plans/records/${privateId}`)).status()).toBe(404)

      // WHEN: she restores an entry of a missing record (the reference answer)
      const missing = await request.post(restoreUrl('987654', sharedEntryId))
      expect(missing.status()).toBe(404)
      const notFound = await missing.json()

      // THEN: the private plan's entry, the shared plan's entry under the private
      // plan's address, the private plan's entry under the shared plan's address
      // and an unknown entry are each that same 404
      for (const url of [
        restoreUrl(privateId, privateEntryId),
        restoreUrl(privateId, sharedEntryId),
        restoreUrl(sharedId, privateEntryId),
        restoreUrl(sharedId, '0b7e5c3a-9f2d-4c1e-8a6b-5d4c3b2a1f00'),
      ]) {
        const refused = await request.post(url)
        expect(refused.status()).toBe(404)
        expect(await refused.json()).toEqual(notFound)
      }

      // AND: a viewer, who reads the shared plan but may not update it, gets that 404 too
      await createAuthenticatedViewer(VIEWER)
      const byViewer = await request.post(restoreUrl(sharedId, sharedEntryId))
      expect(byViewer.status()).toBe(404)
      expect(await byViewer.json()).toEqual(notFound)

      // AND: nothing changed on either plan
      await signIn(ADMIN)
      expect((await readPlan(request, sharedId))['title']).toBe('Hiring plan, revised')
      expect((await readPlan(request, privateId))['title']).toBe('Reorganisation, final')

      // AND (positive control): the member restores the shared plan
      await signIn(MEMBER)
      expect((await request.post(restoreUrl(sharedId, sharedEntryId))).status()).toBe(200)
      expect((await readPlan(request, sharedId))['title']).toBe('Hiring plan')
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-004: restoring or naming a version a deletion left is refused, and a restore repeating a unique value is refused with 409 and changes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a plan deleted and brought back from the trash
      await startServerWithSchema(planBoardApp)
      await createAuthenticatedAdmin(ADMIN)
      const binnedId = await createPlan(request, { title: 'Office party', listing: 'shared' })
      expect((await request.delete(`/api/tables/plans/records/${binnedId}`)).status()).toBe(204)
      expect((await request.post(`/api/tables/plans/records/${binnedId}/restore`)).status()).toBe(
        200
      )
      const binned = await historyOf(request, binnedId)
      const deletionEntryId = binned.history.find((entry) => entry.action === 'delete')?.id
      expect(typeof deletionEntryId).toBe('string')

      // WHEN: the version the deletion left is restored, then named
      const restoreDeleted = await request.post(restoreUrl(binnedId, String(deletionEntryId)))
      const nameDeleted = await request.put(labelUrl(binnedId, String(deletionEntryId)), {
        data: { label: 'Deleted by mistake' },
      })

      // THEN: each is refused with its sentence, pointing to the trash
      expect(restoreDeleted.status()).toBe(400)
      expect((await restoreDeleted.json()).message).toBe(
        'A record can be restored only to a version a create, an update or a restore left; a deleted record comes back from the trash'
      )
      expect(nameDeleted.status()).toBe(400)
      expect((await nameDeleted.json()).message).toBe(
        'Only a version a create, an update or a restore left can be named'
      )

      // GIVEN: a plan whose slug was changed, and another plan that took the old slug
      const renamedId = await createPlan(request, {
        title: 'Spring catalogue',
        listing: 'shared',
        slug: 'spring-catalogue',
      })
      await updatePlan(request, renamedId, { slug: 'spring-catalogue-2025' })
      await createPlan(request, {
        title: 'Spring catalogue 2026',
        listing: 'shared',
        slug: 'spring-catalogue',
      })
      const firstEntryId = await entryIdAt(request, renamedId, 0)
      const entriesBefore = (await historyOf(request, renamedId)).total

      // WHEN: the first version, holding the slug now taken, is restored
      const collision = await request.post(restoreUrl(renamedId, firstEntryId))

      // THEN: it is refused as an update repeating that value is, and nothing changes
      expect(collision.status()).toBe(409)
      expect((await readPlan(request, renamedId))['slug']).toBe('spring-catalogue-2025')
      expect((await historyOf(request, renamedId)).total).toBe(entriesBefore)
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-005: someone who may update the record names and renames a version, named=true lists only named versions, and a reader may not name one',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a plan written twice
      await startServerWithSchema(planBoardApp)
      await createAuthenticatedAdmin(ADMIN)
      const planId = await createPlan(request, { title: 'Pricing review', listing: 'shared' })
      await updatePlan(request, planId, { title: 'Pricing review, after the board' })
      const firstEntryId = await entryIdAt(request, planId, 0)

      // WHEN: the first version is named
      const named = await request.put(labelUrl(planId, firstEntryId), {
        data: { label: 'Before the board review' },
      })

      // THEN: the answer is the entry with its name, and the history shows it
      expect(named.status()).toBe(200)
      expect(((await named.json()) as { entry: HistoryEntry }).entry.label).toBe(
        'Before the board review'
      )
      const all = await historyOf(request, planId)
      expect(all.history.map((entry) => entry.label)).toEqual(['Before the board review', null])

      // AND: named=true lists that version alone
      const onlyNamed = await historyOf(request, planId, '?named=true')
      expect(onlyNamed.total).toBe(1)
      expect(onlyNamed.history.map((entry) => entry.id)).toEqual([firstEntryId])

      // WHEN: it is renamed, then given a name of 101 characters
      const renamed = await request.put(labelUrl(planId, firstEntryId), {
        data: { label: 'Board draft' },
      })
      const tooLong = await request.put(labelUrl(planId, firstEntryId), {
        data: { label: 'B'.repeat(101) },
      })

      // THEN: the rename holds and the long name is refused, keeping the rename
      expect(renamed.status()).toBe(200)
      expect(tooLong.status()).toBe(400)
      expect((await tooLong.json()).message).toBe("A version's name is at most 100 characters")
      expect((await historyOf(request, planId)).history[0]?.label).toBe('Board draft')

      // AND: a viewer, who reads the plan but may not update it, gets the
      // missing-record 404 and the name stays
      await createAuthenticatedViewer(VIEWER)
      const byViewer = await request.put(labelUrl(planId, firstEntryId), {
        data: { label: 'Viewer note' },
      })
      expect(byViewer.status()).toBe(404)
      expect((await historyOf(request, planId)).history[0]?.label).toBe('Board draft')

      // WHEN: the admin removes the name
      await signIn(ADMIN)
      const cleared = await request.put(labelUrl(planId, firstEntryId), { data: { label: null } })

      // THEN: no version is named any more
      expect(cleared.status()).toBe(200)
      expect((await historyOf(request, planId, '?named=true')).total).toBe(0)
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-006: rich text restored from a version is stored and served cleaned, in the record and in its history',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a plan with a short brief
      await startServerWithSchema(planBoardApp)
      const { user } = await createAuthenticatedAdmin(ADMIN)
      const planId = await createPlan(request, {
        title: 'Partner summit',
        listing: 'shared',
        notes: '<p>Brief to follow.</p>',
      })

      // AND: an older version of its notes, stored before links were cleaned,
      // with a class, an id and a target on its link
      const stored = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (gen_random_uuid(), '1', '${user.id}', 'update', 'plans', '${planId}',
          '{"before": {"notes": "<p>Brief to follow.</p>"}, "after": {"notes": "<p>See <a href=\\"https://intranet.northwind.example/summit\\" class=\\"btn\\" id=\\"summit-link\\" target=\\"_blank\\">the brief</a>.</p>"}}',
          NOW())
        RETURNING id
      `)
      const legacyEntryId = String((stored.rows[0] as { id: string }).id)

      // WHEN: the history is read
      const { history } = await historyOf(request, planId)
      const legacy = history.find((entry) => entry.id === legacyEntryId)

      // THEN: the old version's link is served cleaned
      const served = JSON.stringify(legacy?.changes)
      expect(served).toContain('https://intranet.northwind.example/summit')
      expect(served).toContain('noopener noreferrer nofollow')
      expect(served).not.toContain('class=')
      expect(served).not.toContain('summit-link')

      // WHEN: that version is restored
      const restored = await request.post(restoreUrl(planId, legacyEntryId))

      // THEN: the notes are stored cleaned: the address kept, the fixed rel added,
      // the class and the id gone
      expect(restored.status()).toBe(200)
      const notes = String((await readPlan(request, planId))['notes'])
      expect(notes).toContain('href="https://intranet.northwind.example/summit"')
      expect(notes).toContain('rel="noopener noreferrer nofollow"')
      expect(notes).not.toContain('class=')
      expect(notes).not.toContain('summit-link')
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-007: a version of a record a lock rule holds can still be named by someone who may update it, while restoring that version is refused as an update of the record is',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a plan drafted, then approved, which freezes it
      await startServerWithSchema(frozenPlanBoardApp)
      await createAuthenticatedAdmin(ADMIN)
      const planId = await createPlan(request, {
        title: 'Harbour expansion',
        status: 'draft',
        listing: 'shared',
      })
      await updatePlan(request, planId, { status: 'approved' })
      const draftEntryId = await entryIdAt(request, planId, 0)

      // WHEN: the drafted version is restored
      const restored = await request.post(restoreUrl(planId, draftEntryId))

      // THEN: it is refused as an update of the approved plan is, and the plan stays approved
      expect([400, 409]).toContain(restored.status())
      expect((await readPlan(request, planId))['status']).toBe('approved')

      // WHEN: the same version is named
      const named = await request.put(labelUrl(planId, draftEntryId), {
        data: { label: 'Draft before approval' },
      })

      // THEN: the name is kept and the history shows it
      expect(named.status(), await named.text()).toBe(200)
      const { history } = await historyOf(request, planId)
      expect(history[0]?.label).toBe('Draft before approval')
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-008: a value the history kept masked, because its field was write-only when the change was made, is never written back by a restore, even once the field has become readable',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: plans whose supplier access code is write-only
      await startServerWithSchema(planBoardWithAccessCode(true))
      await createAuthenticatedAdmin(ADMIN)

      // AND: a plan whose code was set, then rotated, while the code was write-only
      const planId = await createPlan(request, {
        title: 'Supplier portal',
        status: 'draft',
        listing: 'shared',
        access_code: 'KILN-2026-ALPHA',
      })
      await updatePlan(request, planId, {
        title: 'Supplier portal v2',
        access_code: 'KILN-2026-BRAVO',
      })
      const firstEntryId = await entryIdAt(request, planId, 0)

      // AND: the code is now readable (the restart under test keeps the database)
      await startServerWithSchema(planBoardWithAccessCode(false))
      await signIn(ADMIN)
      expect((await readPlan(request, planId))['access_code']).toBe('KILN-2026-BRAVO')

      // WHEN: the first version is restored
      const restored = await request.post(restoreUrl(planId, firstEntryId))

      // THEN: the title comes back, and the code is neither written nor listed
      expect(restored.status(), await restored.text()).toBe(200)
      const answer = (await restored.json()) as {
        restoredFields: readonly string[]
        skippedFields: readonly string[]
      }
      expect(answer.restoredFields).toEqual(['title'])
      expect(answer.skippedFields).toEqual([])

      // AND: the plan keeps today's code
      const plan = await readPlan(request, planId)
      expect(plan['title']).toBe('Supplier portal')
      expect(plan['access_code']).toBe('KILN-2026-BRAVO')
    }
  )

  test(
    "API-TABLES-RECORDS-VERSIONS-009: restoring a version that holds a value for one of the record's own dates writes the other fields back and leaves the record's dates to the engine, so the record stays live and its change time is the restore",
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a campaign whose history, kept from an earlier version, holds a
      // change that set its `deleted_at` and an old `updated_at`, then one that
      // cleared `deleted_at` again
      // AND: positive control that the recorded changes are in the history
      // WHEN: the paused version is restored
      // THEN: the status comes back, and no date of the record is written
      // AND: the campaign is still live, paused, and changed now
      await expectRestoreToLeaveEngineDatesToTheEngine({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-TABLES-RECORDS-VERSIONS-010: restoring a version never touches a file field, so it removes no file and names none again, for a member who may not download the file as for an admin who may, and the answer lists the field as left',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: on each database, a plan whose brief was replaced by a second one
      // WHEN: a member who may not download briefs restores the version naming the first
      // THEN: the title comes back, the brief stays the second one, and no file goes
      // AND: once the brief is cleared, an admin's restore of that version leaves it empty
      for (const engine of DB_ENGINES) {
        await expectRestoreToLeaveFilesAlone(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
            executeQuery,
          },
          engine
        )
      }
    }
  )

  test(
    'API-RECORDS-RECORD-HISTORY-VERSIONS-REGRESSION: a planning team brings a plan back to the version it named before a review, sees a field it may not read left alone, and finds the restore in the history',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      executeQuery,
    }) => {
      // One boot serves every step: the planning board.
      await startServerWithSchema(planBoardApp)
      const unauthenticated = await request.post(
        restoreUrl('1', '6f1c2a9e-1d3b-4f3e-9a51-2b7c9e0d4f11')
      )
      expect(unauthenticated.status()).toBe(401)
      const { user } = await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedViewer(VIEWER)
      await signIn(ADMIN)

      await test.step('API-TABLES-RECORDS-VERSIONS-001: a restore writes the version back as a new change', async () => {
        const planId = await createPlan(request, {
          title: 'Q4 launch plan',
          status: 'draft',
          listing: 'shared',
        })
        await updatePlan(request, planId, { title: 'Q4 launch plan (cut scope)', status: 'review' })
        const before = await historyOf(request, planId)
        const draftEntryId = await entryIdAt(request, planId, 0)
        const restored = await request.post(restoreUrl(planId, draftEntryId))
        expect(restored.status()).toBe(200)
        expect((await readPlan(request, planId))['status']).toBe('draft')
        const after = await historyOf(request, planId)
        expect(after.history.at(-1)?.restoredFrom).toBe(draftEntryId)
        expect(after.history.slice(0, before.history.length)).toEqual(before.history)
      })

      await test.step('API-TABLES-RECORDS-VERSIONS-002: a field the caller may not read is left alone and never named', async () => {
        const planId = await createPlan(request, {
          title: 'Warehouse move',
          budget: 120_000,
          sign_off: 'pending',
          listing: 'shared',
        })
        await updatePlan(request, planId, {
          title: 'Warehouse move, phase 1',
          budget: 95_000,
          sign_off: 'approved',
        })
        const draftEntryId = await entryIdAt(request, planId, 0)
        await signIn(MEMBER)
        const restored = await request.post(restoreUrl(planId, draftEntryId))
        const wire = await restored.text()
        expect(restored.status()).toBe(200)
        expect(wire).not.toContain('budget')
        expect(JSON.parse(wire).skippedFields).toEqual(['sign_off'])
        await signIn(ADMIN)
        expect((await readPlan(request, planId))['budget']).toBe(95_000)
      })

      await test.step('API-TABLES-RECORDS-VERSIONS-003: hidden, foreign and unknown entries answer the missing-record 404', async () => {
        const privateId = await createPlan(request, { title: 'Reorganisation', listing: 'private' })
        await updatePlan(request, privateId, { title: 'Reorganisation, final' })
        const privateEntryId = await entryIdAt(request, privateId, 0)
        await signIn(MEMBER)
        const missing = await request.post(restoreUrl('987654', privateEntryId))
        const hidden = await request.post(restoreUrl(privateId, privateEntryId))
        expect(hidden.status()).toBe(404)
        expect(await hidden.json()).toEqual(await missing.json())
        await signIn(VIEWER)
        expect((await request.post(restoreUrl(privateId, privateEntryId))).status()).toBe(404)
        await signIn(ADMIN)
        expect((await readPlan(request, privateId))['title']).toBe('Reorganisation, final')
      })

      await test.step('API-TABLES-RECORDS-VERSIONS-004: a deletion is not a version, and a unique clash changes nothing', async () => {
        const binnedId = await createPlan(request, { title: 'Office party', listing: 'shared' })
        await request.delete(`/api/tables/plans/records/${binnedId}`)
        await request.post(`/api/tables/plans/records/${binnedId}/restore`)
        const deletion = (await historyOf(request, binnedId)).history.find(
          (entry) => entry.action === 'delete'
        )
        expect((await request.post(restoreUrl(binnedId, String(deletion?.id)))).status()).toBe(400)
        const renamedId = await createPlan(request, {
          title: 'Spring catalogue',
          listing: 'shared',
          slug: 'spring-catalogue',
        })
        await updatePlan(request, renamedId, { slug: 'spring-catalogue-2025' })
        await createPlan(request, {
          title: 'Spring 2026',
          listing: 'shared',
          slug: 'spring-catalogue',
        })
        const firstEntryId = await entryIdAt(request, renamedId, 0)
        expect((await request.post(restoreUrl(renamedId, firstEntryId))).status()).toBe(409)
        expect((await readPlan(request, renamedId))['slug']).toBe('spring-catalogue-2025')
      })

      await test.step('API-TABLES-RECORDS-VERSIONS-005: a version is named, listed and restored by its name', async () => {
        const planId = await createPlan(request, { title: 'Pricing review', listing: 'shared' })
        await updatePlan(request, planId, { title: 'Pricing review, after the board' })
        const firstEntryId = await entryIdAt(request, planId, 0)
        expect(
          (
            await request.put(labelUrl(planId, firstEntryId), {
              data: { label: 'Before the board review' },
            })
          ).status()
        ).toBe(200)
        const named = await historyOf(request, planId, '?named=true')
        expect(named.total).toBe(1)
        const namedId = String(named.history[0]?.id)
        expect((await request.post(restoreUrl(planId, namedId))).status()).toBe(200)
        expect((await readPlan(request, planId))['title']).toBe('Pricing review')
        await signIn(VIEWER)
        expect(
          (await request.put(labelUrl(planId, firstEntryId), { data: { label: 'x' } })).status()
        ).toBe(404)
        await signIn(ADMIN)
      })

      await test.step('API-TABLES-RECORDS-VERSIONS-006: rich text from a version comes back cleaned', async () => {
        const planId = await createPlan(request, {
          title: 'Partner summit',
          listing: 'shared',
          notes: '<p>Brief to follow.</p>',
        })
        const stored = await executeQuery(`
          INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
          VALUES (gen_random_uuid(), '1', '${user.id}', 'update', 'plans', '${planId}',
            '{"after": {"notes": "<p>See <a href=\\"https://intranet.northwind.example/summit\\" class=\\"btn\\">the brief</a>.</p>"}}',
            NOW())
          RETURNING id
        `)
        const legacyEntryId = String((stored.rows[0] as { id: string }).id)
        expect((await request.post(restoreUrl(planId, legacyEntryId))).status()).toBe(200)
        const notes = String((await readPlan(request, planId))['notes'])
        expect(notes).toContain('rel="noopener noreferrer nofollow"')
        expect(notes).not.toContain('class=')
      })

      // A reboot step: the lock rule is another config, booted on a fresh database.
      await test.step('API-TABLES-RECORDS-VERSIONS-007: a frozen plan still takes a version name', async () => {
        await startServerWithSchema(frozenPlanBoardApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const planId = await createPlan(request, {
          title: 'Harbour expansion',
          status: 'draft',
          listing: 'shared',
        })
        await updatePlan(request, planId, { status: 'approved' })
        const draftEntryId = await entryIdAt(request, planId, 0)
        expect([400, 409]).toContain(
          (await request.post(restoreUrl(planId, draftEntryId))).status()
        )
        const named = await request.put(labelUrl(planId, draftEntryId), {
          data: { label: 'Draft before approval' },
        })
        expect(named.status()).toBe(200)
      })

      // A reboot step, then a restart keeping the database: the code turns readable.
      await test.step('API-TABLES-RECORDS-VERSIONS-008: a value kept masked is not restored', async () => {
        await startServerWithSchema(planBoardWithAccessCode(true), { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const planId = await createPlan(request, {
          title: 'Supplier portal',
          listing: 'shared',
          access_code: 'KILN-2026-ALPHA',
        })
        await updatePlan(request, planId, {
          title: 'Supplier portal v2',
          access_code: 'KILN-2026-BRAVO',
        })
        const firstEntryId = await entryIdAt(request, planId, 0)
        await startServerWithSchema(planBoardWithAccessCode(false))
        await signIn(ADMIN)
        const restored = await request.post(restoreUrl(planId, firstEntryId))
        expect(restored.status()).toBe(200)
        expect(((await restored.json()) as { restoredFields: string[] }).restoredFields).toEqual([
          'title',
        ])
        expect((await readPlan(request, planId))['access_code']).toBe('KILN-2026-BRAVO')
      })

      await test.step("API-TABLES-RECORDS-VERSIONS-009: a version holding the record's own dates restores the rest, and the record stays live", async () => {
        await expectRestoreToLeaveEngineDatesToTheEngine({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          executeQuery,
        })
      })

      // Two reboot steps, one per database: plans that carry a file are another config.
      for (const engine of DB_ENGINES) {
        await test.step(`API-TABLES-RECORDS-VERSIONS-010: a restore leaves a plan's file and the stored files alone, on ${engine}`, async () => {
          await expectRestoreToLeaveFilesAlone(
            {
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              createAuthenticatedMember,
              signIn,
              executeQuery,
            },
            engine
          )
        })
      }
    }
  )
})
