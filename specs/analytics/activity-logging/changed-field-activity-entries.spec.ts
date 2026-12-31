/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { bootNaming, DB_ENGINES } from '@/specs/helpers/db-engines'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { DbEngine } from '@/specs/helpers/db-engines'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for changed-field activity entries: what a record write leaves in
 * the activity log, for every table, and how a record's earlier versions are
 * rebuilt from it.
 *
 * Source story: docs/user-stories/as-business-admin/activity-monitoring/activity-logging.md
 *   → US-ACTIVITY-ACTIVITY-LOGGING-004 (decision DEC-1622 and its amendment A1)
 *
 * Each story of `activity-logging.md` maps to its own spec file (the US↔Spec gate derives
 * the path from the story's title), and this is one of them. The history read rules stay in
 * `specs/records-api/record-history/comment-read-and-history.spec.ts`, the restore and
 * naming rules in `record-versions-restored-and-named.spec.ts`.
 *
 * Criteria 001 to 018, but the config refusal and the dependents' delete (013),
 * boot the same client register, so the regression boots it once; 013's step
 * reboots on the register with its shipments, legs and invoices. 019 to 022 are
 * about a start, so they share the follow-up desk and two more of its starts;
 * 023 starts on a desk of its own, whose details have no number written, and
 * 024 and 025 share the edit of 019 to 022.
 */

const ADMIN = { email: 'nadia.benali@harbourline.example', password: 'Harbourline-Audit-2026' }
const ACCOUNT_MANAGER = {
  email: 'louis.marchand@harbourline.example',
  password: 'Harbourline-Audit-2026',
  name: 'Louis Marchand',
}

/** The header the token-gated sweeps answer to. */
const schedulerHeaders = { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN }

/**
 * A client register of twenty fields, `api_key` write-only, beside a table of
 * machine-written sensor readings. Signed-in people read, create and update
 * clients; deleting one is an admin's.
 */
const clientRegisterApp = {
  name: 'harbourline-clients',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'contact_name', type: 'single-line-text' as const },
        { id: 3, name: 'email', type: 'email' as const },
        { id: 4, name: 'phone', type: 'phone-number' as const },
        { id: 5, name: 'website', type: 'url' as const },
        { id: 6, name: 'street', type: 'single-line-text' as const },
        { id: 7, name: 'city', type: 'single-line-text' as const },
        { id: 8, name: 'postcode', type: 'single-line-text' as const },
        { id: 9, name: 'country', type: 'single-line-text' as const },
        { id: 10, name: 'vat_number', type: 'single-line-text' as const },
        { id: 11, name: 'tier', type: 'single-line-text' as const },
        { id: 12, name: 'status', type: 'single-line-text' as const },
        { id: 13, name: 'credit_limit', type: 'number' as const },
        { id: 14, name: 'payment_days', type: 'integer' as const },
        { id: 15, name: 'signed_on', type: 'date' as const },
        { id: 16, name: 'renewal_on', type: 'date' as const },
        { id: 17, name: 'language', type: 'single-line-text' as const },
        { id: 18, name: 'newsletter', type: 'checkbox' as const },
        { id: 19, name: 'notes', type: 'long-text' as const },
        { id: 20, name: 'api_key', type: 'single-line-text' as const, writeOnly: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'sensor_readings',
      fields: [
        { id: 1, name: 'sensor', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'celsius', type: 'number' as const },
      ],
    },
  ],
}

/**
 * The same register with records that hang off a client. A client's shipments
 * go with it, and each shipment's legs with the shipment: the database removes
 * them when the client goes for good. An invoice outlives its client: the link
 * is cleared, the invoice stays. A separate config, because a delete that
 * reaches child records answers differently from the single-table one the
 * other criteria read.
 */
const clientDependentsApp = {
  ...clientRegisterApp,
  name: 'harbourline-shipping',
  tables: [
    ...clientRegisterApp.tables,
    {
      id: 3,
      name: 'shipments',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'vessel', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          onDelete: 'cascade' as const,
        },
      ],
    },
    {
      id: 4,
      name: 'shipment_legs',
      fields: [
        { id: 1, name: 'port', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'consignee', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'shipment',
          type: 'relationship' as const,
          relatedTable: 'shipments',
          onDelete: 'cascade' as const,
        },
      ],
    },
    {
      id: 5,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'billing_contact', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          onDelete: 'set-null' as const,
        },
      ],
    },
  ],
}

/**
 * The same register after Harbourline renames its table: `clients` becomes
 * `customers` under the id the author wrote (1), so the database renames the
 * table and keeps every row (API-ACTIVITY-CHANGED-FIELDS-014).
 */
const customerRegisterApp = {
  ...clientRegisterApp,
  tables: clientRegisterApp.tables.map((table) =>
    table.id === 1 ? { ...table, name: 'customers' } : table
  ),
}

/** Harbourline's first client, as the account manager enters it. */
const quayside = {
  company: 'Quayside Freight',
  contact_name: 'Ana Lima',
  email: 'ana.lima@quayside.example',
  phone: '+33 4 65 71 12 34',
  website: 'https://quayside.example',
  street: '12 quai de la Sirène Distraite',
  city: 'Lyon',
  postcode: '69002',
  country: 'France',
  vat_number: 'FR40123456789',
  tier: 'silver',
  status: 'active',
  credit_limit: 25_000,
  payment_days: 30,
  signed_on: '2026-03-02',
  renewal_on: '2027-03-02',
  language: 'fr',
  newsletter: true,
  notes: 'Ships containers through Marseille every Tuesday.',
  api_key: 'qf-live-7d1c2e9a40b8',
}

/** One activity entry as the log stores it. */
interface StoredEntry {
  readonly id: string
  readonly action: string
  readonly user_id: string | null
  readonly record_id: string
  readonly created_at: unknown
  readonly changes: Record<string, unknown> | null
}

/** The activity entries of one record, in the order they were written. */
const storedEntries = async (
  executeQuery: ExecuteQueryFn,
  tableName: string,
  recordId: string
): Promise<readonly StoredEntry[]> =>
  (
    await executeQuery(
      `SELECT id, action, user_id, record_id, created_at, changes FROM system.activity_logs
       WHERE table_name = $1 AND record_id = $2 ORDER BY created_at, seq`,
      [tableName, recordId]
    )
  ).rows as StoredEntry[]

/**
 * Fix the order of a race between a write of a client and its delete for good
 * (API-ACTIVITY-CHANGED-FIELDS-016, -017): the write's update entry is held at
 * the moment it is written, on a lock this test alone holds (a key of its own,
 * PostgreSQL); the client is deleted for good meanwhile; then the entry is let
 * through. Answers both responses. Never a delay: the order is the lock's.
 */
const raceWriteAgainstDeleteForGood = async (
  scene: {
    readonly request: APIRequestContext
    readonly executeQuery: ExecuteQueryFn
    readonly databaseUrl: string
    readonly id: string
  },
  write: () => Promise<APIResponse>
): Promise<{ readonly written: APIResponse; readonly deleted: APIResponse }> => {
  const key = 1_000_000 + Math.floor(Math.random() * 1_000_000_000)
  const name = `hold_update_entry_${String(key)}`
  const holder = new Pool({ connectionString: scene.databaseUrl, max: 1 })
  await holder.query('SELECT pg_advisory_lock($1)', [key])
  await scene.executeQuery([
    `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN PERFORM pg_advisory_xact_lock_shared(${String(key)}); RETURN NEW; END $$`,
    `CREATE TRIGGER ${name} BEFORE INSERT ON system.activity_logs FOR EACH ROW
     WHEN (NEW.action = 'update' AND NEW.table_name = 'clients' AND NEW.record_id = '${scene.id}')
     EXECUTE FUNCTION public.${name}()`,
  ])
  const waitersOn = async (condition: string): Promise<number> =>
    Number((await holder.query(`SELECT count(*) AS n FROM pg_locks WHERE ${condition}`)).rows[0]?.n)
  try {
    const writing = write()
    await expect
      .poll(() => waitersOn(`locktype = 'advisory' AND objid = ${String(key)} AND NOT granted`))
      .toBe(1)
    const settled = { deleted: false }
    const deleting = scene.request
      .delete(`/api/tables/clients/records/${scene.id}?permanent=true`)
      .finally(() => {
        settled.deleted = true
      })
    await expect
      .poll(
        async () =>
          settled.deleted ||
          (await waitersOn(`locktype IN ('transactionid', 'tuple') AND NOT granted`)) > 0
      )
      .toBe(true)
    await holder.query('SELECT pg_advisory_unlock($1)', [key])
    const [written, deleted] = await Promise.all([writing, deleting])
    return { written, deleted }
  } finally {
    await holder.query('SELECT pg_advisory_unlock_all()')
    await holder.end()
  }
}

/** Expect the client `id` gone, its entries kept, and none of them holding a value it had. */
const expectNoValueLeft = async (
  executeQuery: ExecuteQueryFn,
  id: string,
  values: readonly string[]
): Promise<void> => {
  expect(
    (await executeQuery(`SELECT id FROM clients WHERE id = $1`, [Number(id)])).rows
  ).toHaveLength(0)
  const kept = await storedEntries(executeQuery, 'clients', id)
  expect(kept.map((e) => e.action)).toContain('permanent_delete')
  for (const written of kept) {
    expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
  }
  for (const value of values) expect(JSON.stringify(kept)).not.toContain(value)
}

/** Create a client through the records API and answer its id. */
const createClient = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const created = await request.post('/api/tables/clients/records', { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: number | string }).id)
}

/** Change some fields of a client through the records API. */
const patchClient = async (
  request: APIRequestContext,
  id: string,
  fields: Readonly<Record<string, unknown>>
): Promise<void> => {
  const updated = await request.patch(`/api/tables/clients/records/${id}`, { data: { fields } })
  expect(updated.status()).toBe(200)
}

/** A client's fields as a read of it answers them. */
const readClient = async (
  request: APIRequestContext,
  id: string
): Promise<Record<string, unknown>> => {
  const read = await request.get(`/api/tables/clients/records/${id}`)
  expect(read.status()).toBe(200)
  return ((await read.json()) as { fields: Record<string, unknown> }).fields
}

/** The ids and actions of a client's history, oldest first. */
const historyOf = async (
  request: APIRequestContext,
  id: string,
  table = 'clients'
): Promise<readonly { readonly id: string; readonly action: string }[]> => {
  const history = await request.get(`/api/tables/${table}/records/${id}/history`)
  expect(history.status()).toBe(200)
  return ((await history.json()) as { history: { id: string; action: string }[] }).history
}

/** Restore the version a history entry left, and answer the restore's report. */
const restoreVersion = async (
  request: APIRequestContext,
  id: string,
  entryId: string
): Promise<{ readonly restoredFields: readonly string[] }> => {
  const restored = await request.post(
    `/api/tables/clients/records/${id}/history/${entryId}/restore`
  )
  expect(restored.status()).toBe(200)
  return (await restored.json()) as { restoredFields: string[] }
}

/** Create a record of any table through the records API and answer its id. */
const createRow = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: number | string }).id)
}

/** Change some fields of a record of any table through the records API. */
const patchRow = async (
  request: APIRequestContext,
  table: string,
  id: string,
  fields: Readonly<Record<string, unknown>>
): Promise<void> => {
  const updated = await request.patch(`/api/tables/${table}/records/${id}`, { data: { fields } })
  expect(updated.status()).toBe(200)
}

/**
 * A client with a shipment, a leg of that shipment and an invoice, each changed
 * once after it was entered, so each holds an update entry with its values.
 */
const seedClientWithDependents = async (
  request: APIRequestContext,
  company: string
): Promise<{
  readonly client: string
  readonly shipment: string
  readonly leg: string
  readonly invoice: string
}> => {
  const client = await createClient(request, { ...quayside, company })
  const shipment = await createRow(request, 'shipments', {
    reference: 'HBL-2026-0412',
    vessel: 'CMA CGM Rhone',
    client: Number(client),
  })
  await patchRow(request, 'shipments', shipment, { vessel: 'MSC Lirica' })
  const leg = await createRow(request, 'shipment_legs', {
    port: 'Marseille-Fos',
    consignee: 'Ana Lima',
    shipment: Number(shipment),
  })
  await patchRow(request, 'shipment_legs', leg, { consignee: 'Bruno Costa' })
  const invoice = await createRow(request, 'invoices', {
    number: 'INV-2026-0087',
    billing_contact: 'Ana Lima',
    client: Number(client),
  })
  await patchRow(request, 'invoices', invoice, { billing_contact: 'Bruno Costa' })
  return { client, shipment, leg, invoice }
}

/** The update entry of one record, as the log stores it. */
const updateEntryOf = async (
  executeQuery: ExecuteQueryFn,
  table: string,
  id: string
): Promise<StoredEntry | undefined> =>
  (await storedEntries(executeQuery, table, id)).find((e) => e.action === 'update')

/** Insert one client row by hand, as the database holds it, and answer its id. */
const insertClientRow = async (
  executeQuery: ExecuteQueryFn,
  id: number,
  values: { readonly company: string; readonly tier: string; readonly city: string }
): Promise<string> => {
  await executeQuery(
    `INSERT INTO clients (id, company, tier, city, country) VALUES ($1, $2, $3, $4, 'France')`,
    [id, values.company, values.tier, values.city]
  )
  return String(id)
}

/** Write one activity entry by hand, `daysAgo` days old. */
const insertEntry = async (
  executeQuery: ExecuteQueryFn,
  entry: {
    readonly id: string
    readonly userId: string
    readonly action: string
    readonly recordId: string
    readonly changes: Readonly<Record<string, unknown>> | null
    readonly daysAgo: number
  }
): Promise<void> => {
  await executeQuery(
    `INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
     VALUES ($1, '1', $2, $3, 'clients', $4, $5::jsonb, now() - make_interval(days => $6))`,
    [
      entry.id,
      entry.userId,
      entry.action,
      entry.recordId,
      entry.changes === null ? null : JSON.stringify(entry.changes),
      entry.daysAgo,
    ]
  )
}

/**
 * The follow-up desk of the register: what a client was quoted and what was
 * agreed with her. The margin is the direction's: signed-in people write it,
 * the admin alone reads it back.
 */
const followUpFields = {
  company: { id: 1, name: 'company', type: 'single-line-text' as const, required: true },
  stage: { id: 2, name: 'stage', type: 'single-line-text' as const },
  margin: { id: 3, name: 'margin', type: 'single-line-text' as const },
  callback: { id: 4, name: 'callback', type: 'single-line-text' as const },
}

/** A link from a follow-up to the one before it, and the stage that one had reached, worked out through it. */
const earlierFollowUp = [
  {
    id: 11,
    name: 'follows',
    type: 'relationship' as const,
    relatedTable: 'follow_ups',
    relationType: 'many-to-one' as const,
  },
  {
    id: 12,
    name: 'stage_before',
    type: 'lookup' as const,
    relationshipField: 'follows',
    relatedField: 'stage',
  },
] as const

/** The stage the follow-up before had reached, under the name and number of a detail people wrote. */
const workedOutAs = ({ id, name }: { readonly id: number; readonly name: string }) => ({
  id,
  name,
  type: 'lookup' as const,
  relationshipField: 'follows' as const,
  relatedField: 'stage' as const,
})

/** A detail as people write it, and one worked out from the stage. */
const written = (id: number, name: string) => ({ id, name, type: 'single-line-text' as const })
const fromTheStage = (id: number, name: string) => ({
  id,
  name,
  type: 'formula' as const,
  formula: 'UPPER(stage)',
  resultType: 'string',
})

/** The outcome of a follow-up, written by people first, then worked out from its stage. */
const writtenOutcome = written(13, 'outcome')
const workedOutOutcome = fromTheStage(13, 'outcome')

/** One detail of the desk; `id` is left out by a desk that numbers its details by their place. */
type FollowUpField =
  | (typeof followUpFields)[keyof typeof followUpFields]
  | (typeof earlierFollowUp)[number]
  | ReturnType<typeof workedOutAs>
  | typeof workedOutOutcome
  | RenamedField
interface RenamedField {
  readonly id?: number
  readonly name: string
  readonly type: 'single-line-text'
}

/** The desk with these details; `heldBack` names the one the admin alone reads back. */
const followUpApp = (
  fields: readonly FollowUpField[],
  heldBack?: string,
  table: string = 'follow_ups'
) => ({
  name: 'harbourline-follow-up',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: table,
      allowDestructive: true,
      fields: [...fields],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        ...(heldBack === undefined
          ? {}
          : { fields: [{ field: heldBack, read: ['admin'], write: 'authenticated' as const }] }),
      },
    },
  ],
})

/** The desk as Harbourline first wrote it. */
const { company, stage, margin, callback } = followUpFields
const firstFollowUpApp = followUpApp([company, stage, margin, callback], 'margin')

/**
 * The desk of someone who writes no number on a detail, then the same desk
 * after one edit: the follow-ups become calls under the table's own number,
 * and a phone stands where the margin stood.
 */
const unnumbered = ({ name }: { readonly name: string }) => ({
  name,
  type: 'single-line-text' as const,
})
const unnumberedDesk = followUpApp([company, stage, margin, callback].map(unnumbered), 'margin')
const callsDesk = followUpApp(
  [company, stage, { name: 'phone' }, callback].map(unnumbered),
  undefined,
  'calls'
)

/** Where `engine` keeps a system table. */
const systemTable = (engine: DbEngine, name: string): string =>
  engine === 'postgres' ? `system.${name}` : `system_${name}`

/** A bound value as `engine`'s driver numbers it. */
const bound = (engine: DbEngine, position: number): string =>
  `${engine === 'postgres' ? '$' : '?'}${String(position)}`

/** The value sides of a follow-up's update entry, as the database holds them. */
const storedFollowUpChange = async (
  executeQuery: ExecuteQueryFn,
  engine: DbEngine,
  id: string,
  table = 'follow_ups'
): Promise<{
  readonly by: unknown
  readonly before: Record<string, unknown>
  readonly after: Record<string, unknown>
}> => {
  const { rows } = await executeQuery(
    `SELECT user_id, changes FROM ${systemTable(engine, 'activity_logs')}
     WHERE table_name = ${bound(engine, 1)} AND record_id = ${bound(engine, 2)} AND action = 'update' ORDER BY created_at`,
    [table, id]
  )
  expect(rows).toHaveLength(1)
  const stored = rows[0]!['changes']
  const changes = (typeof stored === 'string' ? JSON.parse(stored) : stored) as {
    before?: Record<string, unknown>
    after?: Record<string, unknown>
  }
  return { by: rows[0]!['user_id'], before: changes.before ?? {}, after: changes.after ?? {} }
}

/** Write on a follow-up's update entry, by hand, a detail the app never had or no longer has. */
const addToStoredChange = async (
  executeQuery: ExecuteQueryFn,
  engine: DbEngine,
  id: string,
  added: { readonly name: string; readonly before: string; readonly after: string }
): Promise<void> => {
  const { before, after } = await storedFollowUpChange(executeQuery, engine, id)
  await executeQuery(
    `UPDATE ${systemTable(engine, 'activity_logs')} SET changes = ${bound(engine, 1)}
     WHERE table_name = 'follow_ups' AND record_id = ${bound(engine, 2)} AND action = 'update'`,
    [
      JSON.stringify({
        before: { ...before, [added.name]: added.before },
        after: { ...after, [added.name]: added.after },
      }),
      id,
    ]
  )
}

/** One entry as an activity door answers it. */
interface AnsweredEntry {
  readonly id: string
  readonly action: string
  readonly createdAt: string
  readonly user?: { readonly id: string; readonly name: string }
  readonly changes: { before?: Record<string, unknown>; after?: Record<string, unknown> } | null
}

/** The one update entry in a record's history, as whoever is signed in gets it. */
const updateInHistory = async (
  request: APIRequestContext,
  id: string,
  table = 'follow_ups'
): Promise<AnsweredEntry> => {
  const read = await request.get(`/api/tables/${table}/records/${id}/history`)
  expect(read.status()).toBe(200)
  const { history } = (await read.json()) as { history: AnsweredEntry[] }
  const updates = history.filter((answered) => answered.action === 'update')
  expect(updates).toHaveLength(1)
  return updates[0]!
}

/** The same entry from each door that gives one: the history, the feed, the naming of a version. */
const updateFromEveryDoor = async (
  request: APIRequestContext,
  id: string,
  table = 'follow_ups'
): Promise<readonly AnsweredEntry[]> => {
  const listed = await updateInHistory(request, id, table)
  const single = await request.get(`/api/activity/${listed.id}`)
  expect(single.status()).toBe(200)
  const named = await request.put(`/api/tables/${table}/records/${id}/history/${listed.id}/label`, {
    data: { label: 'After the call' },
  })
  expect(named.status()).toBe(200)
  const { entry: labelled } = (await named.json()) as { readonly entry: AnsweredEntry }
  return [listed, (await single.json()) as AnsweredEntry, labelled]
}

/** What the desk writes down on a first call, then on a second one. */
const firstCall = {
  company: 'Quayside Freight',
  stage: 'quoted',
  margin: 'eighteen percent',
  callback: 'Monday morning',
}
const secondCall = { stage: 'agreed', margin: 'twelve percent', callback: 'Friday noon' }

/** The desk open with an admin and Louis, who enters a client and calls her a second time. */
const openFollowUpDesk = async (scene: {
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (user: typeof ADMIN) => Promise<unknown>
  readonly createAuthenticatedUser: (user: typeof ACCOUNT_MANAGER) => Promise<{
    readonly user: { readonly id: string }
  }>
}): Promise<{ readonly id: string; readonly louis: string }> => {
  await scene.createAuthenticatedAdmin(ADMIN)
  const { user } = await scene.createAuthenticatedUser(ACCOUNT_MANAGER)
  const id = await createRow(scene.request, 'follow_ups', firstCall)
  await patchRow(scene.request, 'follow_ups', id, secondCall)
  return { id, louis: user.id }
}

/** Restore the call `id` as it was entered, and expect its phone as empty as before. */
const expectNoPhoneRestored = async (request: APIRequestContext, id: string): Promise<void> => {
  const [created] = await historyOf(request, id, 'calls')
  const restored = await request.post(
    `/api/tables/calls/records/${id}/history/${created!.id}/restore`
  )
  expect(restored.status()).toBe(200)
  const read = await request.get(`/api/tables/calls/records/${id}`)
  expect(read.status()).toBe(200)
  const { fields } = (await read.json()) as { fields: Record<string, unknown> }
  expect(fields).toMatchObject({ stage: 'quoted', callback: 'Monday morning' })
  expect(fields['phone'] ?? null).toBeNull()
}

/** Whether an entry carries field values on either side. */
const valueSidesOf = (entry: StoredEntry | undefined) => ({
  before: (entry?.changes as { before?: unknown } | null)?.before,
  after: (entry?.changes as { after?: unknown } | null)?.after,
})

/** A seeded entry id ending in `suffix`. */
const entry = (suffix: string): string => `c1a0b000-0000-4000-8000-000000000${suffix}`

/** Validate a config through the CLI and expect it refused with every phrase. */
const expectValidateRefuses = async (
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** An ingest app written for 0.47 that kept its readings out of the activity log. */
const unauditedIngestConfig = {
  name: 'harbourline-ingest',
  tables: [
    {
      id: 1,
      name: 'sensor_readings',
      fields: [
        { id: 1, name: 'sensor', type: 'single-line-text', required: true },
        { id: 2, name: 'celsius', type: 'number' },
      ],
      activityLog: false,
    },
  ],
}

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-004: Changed-Field Activity Entries', () => {
  // ============================================================================
  // @spec tests - one per acceptance criterion
  // ============================================================================

  test(
    'API-ACTIVITY-CHANGED-FIELDS-001: changing one field of a twenty-field record leaves an entry holding that field alone, before and after',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client of twenty fields, entered in full
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // WHEN: the client moves from silver to gold, nothing else changing
      await patchClient(request, id, { tier: 'gold' })

      // THEN: the update's entry holds the tier alone on each side: no other
      // field, and none of the stamps the engine writes on every write
      const update = (await storedEntries(executeQuery, 'clients', id)).find(
        (entry) => entry.action === 'update'
      )
      expect(update?.changes).toEqual({ before: { tier: 'silver' }, after: { tier: 'gold' } })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-002: creating a record leaves an entry naming the action, the person, the time and the record, with no field values',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the client register and its admin
      await startServerWithSchema(clientRegisterApp)
      const { user } = await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin enters a new client
      const id = await createClient(request, quayside)

      // THEN: one create entry names the action, the admin, a time and the record…
      const entries = await storedEntries(executeQuery, 'clients', id)
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ action: 'create', user_id: user.id, record_id: id })
      expect(entries[0]?.created_at).toBeTruthy()

      // AND: holds none of the client's values: the record is the creation state
      expect(valueSidesOf(entries[0])).toEqual({ before: undefined, after: undefined })
      expect(JSON.stringify(entries[0]?.changes ?? null)).not.toContain('Quayside Freight')
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-003: saving a record without changing any value writes no entry',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client already entered
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)
      expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(1)

      // WHEN: the form is saved again with the values it already holds
      await patchClient(request, id, { tier: 'silver', city: 'Lyon', credit_limit: 25_000 })

      // THEN: the save succeeded and the log holds the create alone
      expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(1)

      // AND (control): a save that does change a value is logged
      await patchClient(request, id, { city: 'Marseille' })
      expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(2)
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-004: a record changed twice lists three versions, and restoring the first gives the record as it was created',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a client created, then changed twice
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)
      await patchClient(request, id, { tier: 'gold' })
      await patchClient(request, id, { tier: 'platinum', city: 'Marseille', payment_days: 45 })

      // WHEN: its history is read
      const history = await historyOf(request, id)

      // THEN: it lists three versions, oldest first
      expect(history.map((entry) => entry.action)).toEqual(['create', 'update', 'update'])

      // WHEN: the first version is restored
      const report = await restoreVersion(request, id, history[0]!.id)

      // THEN: every field the two changes moved is written back…
      expect([...report.restoredFields].sort()).toEqual(['city', 'payment_days', 'tier'])

      // AND: the client reads as it was created
      expect(await readClient(request, id)).toMatchObject({
        tier: 'silver',
        city: 'Lyon',
        payment_days: 30,
        company: 'Quayside Freight',
      })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-005: versions are rebuilt across entries written before the upgrade, which hold whole rows, and entries written after it',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client whose history spans the upgrade: a create holding no
      // values, an update written before the upgrade holding whole rows, and an
      // update written after it holding the city alone
      await startServerWithSchema(clientRegisterApp)
      const { user } = await createAuthenticatedAdmin(ADMIN)
      const id = await insertClientRow(executeQuery, 501, {
        company: 'Port Saint-Louis Logistics',
        tier: 'gold',
        city: 'Marseille',
      })
      await insertEntry(executeQuery, {
        id: 'c1a0b000-0000-4000-8000-000000000501',
        userId: user.id,
        action: 'create',
        recordId: id,
        changes: null,
        daysAgo: 30,
      })
      await insertEntry(executeQuery, {
        id: 'c1a0b000-0000-4000-8000-000000000502',
        userId: user.id,
        action: 'update',
        recordId: id,
        changes: {
          before: {
            id: 501,
            company: 'Port Saint-Louis Logistics',
            tier: 'silver',
            city: 'Lyon',
            country: 'France',
          },
          after: {
            id: 501,
            company: 'Port Saint-Louis Logistics',
            tier: 'gold',
            city: 'Lyon',
            country: 'France',
          },
        },
        daysAgo: 20,
      })
      await insertEntry(executeQuery, {
        id: 'c1a0b000-0000-4000-8000-000000000503',
        userId: user.id,
        action: 'update',
        recordId: id,
        changes: { before: { city: 'Lyon' }, after: { city: 'Marseille' } },
        daysAgo: 2,
      })

      // WHEN: the version the pre-upgrade update left is restored
      await restoreVersion(request, id, 'c1a0b000-0000-4000-8000-000000000502')

      // THEN: the client is gold in Lyon, as it stood just after that update
      expect(await readClient(request, id)).toMatchObject({ tier: 'gold', city: 'Lyon' })

      // WHEN: the create's version is restored
      await restoreVersion(request, id, 'c1a0b000-0000-4000-8000-000000000501')

      // THEN: the client is silver in Lyon, as it was created
      expect(await readClient(request, id)).toMatchObject({
        tier: 'silver',
        city: 'Lyon',
        company: 'Port Saint-Louis Logistics',
      })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-006: a change to a write-only field is named in its entry without either value',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client holding an API key
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // WHEN: the key is rotated, and nothing else
      await patchClient(request, id, { api_key: 'qf-live-55e0aa31c9f2' })

      // THEN: the rotation's entry names the key alone, masked on both sides
      const update = (await storedEntries(executeQuery, 'clients', id)).find(
        (entry) => entry.action === 'update'
      )
      expect(update?.changes).toEqual({ before: { api_key: '***' }, after: { api_key: '***' } })

      // AND: neither key is stored anywhere in the client's trail
      const trail = JSON.stringify(await storedEntries(executeQuery, 'clients', id))
      expect(trail).not.toContain('qf-live-7d1c2e9a40b8')
      expect(trail).not.toContain('qf-live-55e0aa31c9f2')
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-007: a config that turns a table activity log off is refused, naming the changed-field entries that replace it',
    { tag: ['@spec', '@domain:activity'] },
    async () => {
      // GIVEN: an ingest app written for 0.47 with `activityLog: false` on its readings
      // WHEN: the config is validated
      // THEN: it is refused, naming the key and what every table now does
      await expectValidateRefuses(unauditedIngestConfig, [
        '`activityLog` has been removed',
        'every table',
        'changed',
      ])

      // AND (control): the same app without the key validates
      const { activityLog: _removed, ...table } = unauditedIngestConfig.tables[0]!
      const configPath = await createTempConfigFile(
        JSON.stringify({ ...unauditedIngestConfig, tables: [table] }),
        'json'
      )
      try {
        expect((await captureCliCommand('validate', [configPath])).exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-008: rows a machine writes in batches are logged like those of any other table',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the register, whose sensor readings are written by a gateway
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the gateway posts three readings in one batch
      const batch = await request.post('/api/tables/sensor_readings/records/batch', {
        data: {
          records: [
            { fields: { sensor: 'dock-3-reefer-12', celsius: -18.4 } },
            { fields: { sensor: 'dock-3-reefer-13', celsius: -17.9 } },
            { fields: { sensor: 'dock-4-reefer-02', celsius: -19.1 } },
          ],
        },
      })
      expect(batch.status()).toBe(201)

      // THEN: each reading has its create entry, with no values in it
      const entries = (
        await executeQuery(
          `SELECT action, changes FROM system.activity_logs WHERE table_name = 'sensor_readings'`
        )
      ).rows as StoredEntry[]
      expect(entries.map((entry) => entry.action)).toEqual(['create', 'create', 'create'])
      expect(JSON.stringify(entries)).not.toContain('dock-3-reefer-12')
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-009: a delete, a restore from the trash and a permanent delete leave entries with no field values',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client entered by the admin
      await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // WHEN: the client is deleted, restored from the trash, then deleted for good
      expect((await request.delete(`/api/tables/clients/records/${id}`)).status()).toBe(204)
      expect((await request.post(`/api/tables/clients/records/${id}/restore`, {})).status()).toBe(
        200
      )
      expect(
        (await request.delete(`/api/tables/clients/records/${id}?permanent=true`)).status()
      ).toBe(200)

      // THEN: the three entries are written, in order…
      const entries = await storedEntries(executeQuery, 'clients', id)
      expect(entries.map((entry) => entry.action)).toEqual([
        'create',
        'delete',
        'restore',
        'permanent_delete',
      ])

      // AND: none of them holds a value of the client: the trash keeps the
      // row, a restore reads it there, and a permanent delete erases it
      for (const written of entries.slice(1)) {
        expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
      }
      expect(JSON.stringify(entries)).not.toContain('Quayside Freight')
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-010: entries older than one year are swept, and a version a kept entry left still restores whole',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client created fourteen months ago, made gold ten days ago and
      // moved to Marseille two days ago, its entries holding what changed
      await startServerWithSchema(clientRegisterApp)
      const { user } = await createAuthenticatedAdmin(ADMIN)
      const id = await insertClientRow(executeQuery, 601, {
        company: 'Calanques Cold Chain',
        tier: 'gold',
        city: 'Marseille',
      })
      await insertEntry(executeQuery, {
        id: entry('601'),
        userId: user.id,
        action: 'create',
        recordId: id,
        changes: null,
        daysAgo: 425,
      })
      await insertEntry(executeQuery, {
        id: entry('602'),
        userId: user.id,
        action: 'update',
        recordId: id,
        changes: { before: { tier: 'silver' }, after: { tier: 'gold' } },
        daysAgo: 10,
      })
      await insertEntry(executeQuery, {
        id: entry('603'),
        userId: user.id,
        action: 'update',
        recordId: id,
        changes: { before: { city: 'Lyon' }, after: { city: 'Marseille' } },
        daysAgo: 2,
      })

      // WHEN: the nightly sweep runs
      const sweep = await request.post('/api/account/retention-due', { headers: schedulerHeaders })
      expect(sweep.status()).toBe(200)

      // THEN: the create entry is gone and the history lists the two kept changes
      expect((await storedEntries(executeQuery, 'clients', id)).map((e) => e.id)).toEqual([
        entry('602'),
        entry('603'),
      ])
      expect((await historyOf(request, id)).map((e) => e.id)).toEqual([entry('602'), entry('603')])

      // WHEN: the version the older kept change left is restored
      await restoreVersion(request, id, entry('602'))

      // THEN: the client is gold in Lyon, as it stood then
      expect(await readClient(request, id)).toMatchObject({ tier: 'gold', city: 'Lyon' })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-011: erasing an account deletes its entries, and the entries of others no longer name the person',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: a client the admin entered…
      await startServerWithSchema(clientRegisterApp)
      const { user: admin } = await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // AND: an account manager who moves it to onboarding
      const { user: manager } = await createAuthenticatedUser(ACCOUNT_MANAGER)
      await patchClient(request, id, { status: 'onboarding' })

      // AND: the admin, who extends its payment terms afterwards
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await patchClient(request, id, { payment_days: 60 })
      expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(3)

      // WHEN: the account manager's account is erased
      await signIn({ email: ACCOUNT_MANAGER.email, password: ACCOUNT_MANAGER.password })
      const scheduled = await request.post('/api/account/delete', { data: { confirm: true } })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [manager.id]
      )
      const purge = await request.post('/api/account/purge-due', { headers: schedulerHeaders })
      expect(purge.status()).toBe(200)

      // THEN: the account manager's entry is deleted, the admin's two stay
      const kept = await storedEntries(executeQuery, 'clients', id)
      expect(kept.map((entry) => entry.user_id)).toEqual([admin.id, admin.id])

      // AND: the admin's update holds the terms she changed and nothing naming him
      expect(kept[1]?.changes).toEqual({
        before: { payment_days: 30 },
        after: { payment_days: 60 },
      })
      expect(JSON.stringify(kept)).not.toContain(manager.id)
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-012: deleting a record for good removes the values its earlier entries hold and keeps who did what and when, while a record sent to the trash keeps its trail',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two clients the admin entered, each later moved to Marseille
      // under a new contact
      await startServerWithSchema(clientRegisterApp)
      const { user: admin } = await createAuthenticatedAdmin(ADMIN)
      const erased = await createClient(request, quayside)
      await patchClient(request, erased, { city: 'Marseille', contact_name: 'Bruno Costa' })
      const trashed = await createClient(request, {
        ...quayside,
        company: 'Joliette Reefers',
        email: 'ines.faure@joliette.example',
      })
      await patchClient(request, trashed, { city: 'Marseille', contact_name: 'Ines Faure' })

      // AND: before any delete, each update entry holds what changed
      const updateOf = async (id: string) =>
        (await storedEntries(executeQuery, 'clients', id)).find((e) => e.action === 'update')
      expect(valueSidesOf(await updateOf(erased))).toEqual({
        before: { city: 'Lyon', contact_name: 'Ana Lima' },
        after: { city: 'Marseille', contact_name: 'Bruno Costa' },
      })

      // WHEN: the first client is deleted for good and the second sent to the trash
      expect(
        (await request.delete(`/api/tables/clients/records/${erased}?permanent=true`)).status()
      ).toBe(200)
      expect((await request.delete(`/api/tables/clients/records/${trashed}`)).status()).toBe(204)

      // THEN: every entry of the erased client stays, naming the action, the
      // person and the record…
      const kept = await storedEntries(executeQuery, 'clients', erased)
      expect(kept.map((e) => e.action)).toEqual(['create', 'update', 'permanent_delete'])
      expect(kept.map((e) => e.user_id)).toEqual([admin.id, admin.id, admin.id])

      // AND: none of them holds a value the client had
      for (const written of kept) {
        expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
      }
      expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
      expect(JSON.stringify(kept)).not.toContain('Ana Lima')

      // AND: the client in the trash keeps its trail, so a restore finds it whole
      expect(valueSidesOf(await updateOf(trashed))).toEqual({
        before: { city: 'Lyon', contact_name: 'Ana Lima' },
        after: { city: 'Marseille', contact_name: 'Ines Faure' },
      })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-013: deleting a record for good also removes the values held by the entries of the records the database deletes with it, at every level, while a record that outlives it keeps its trail',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client with a shipment, a leg of that shipment and an invoice;
      // the shipment goes with the client, the leg with the shipment, and the
      // invoice only loses its link
      await startServerWithSchema(clientDependentsApp)
      const { user: admin } = await createAuthenticatedAdmin(ADMIN)
      const seeded = await seedClientWithDependents(request, 'Mourepiane Docks')

      // AND: before the delete, each dependent's update entry holds what changed
      expect(valueSidesOf(await updateEntryOf(executeQuery, 'shipments', seeded.shipment))).toEqual(
        { before: { vessel: 'CMA CGM Rhone' }, after: { vessel: 'MSC Lirica' } }
      )
      expect(valueSidesOf(await updateEntryOf(executeQuery, 'shipment_legs', seeded.leg))).toEqual({
        before: { consignee: 'Ana Lima' },
        after: { consignee: 'Bruno Costa' },
      })

      // WHEN: the client is deleted for good
      expect(
        (
          await request.delete(`/api/tables/clients/records/${seeded.client}?permanent=true`)
        ).status()
      ).toBe(200)

      // THEN: the database took the shipment and its leg with the client
      expect(
        (await executeQuery(`SELECT id FROM shipments WHERE id = $1`, [Number(seeded.shipment)]))
          .rows
      ).toHaveLength(0)
      expect(
        (await executeQuery(`SELECT id FROM shipment_legs WHERE id = $1`, [Number(seeded.leg)]))
          .rows
      ).toHaveLength(0)

      // AND: their entries stay, naming the action and the person…
      for (const [table, id] of [
        ['shipments', seeded.shipment],
        ['shipment_legs', seeded.leg],
      ] as const) {
        const kept = await storedEntries(executeQuery, table, id)
        expect(kept.map((e) => e.action)).toEqual(['create', 'update'])
        expect(kept.map((e) => e.user_id)).toEqual([admin.id, admin.id])

        // …and none of them holds a value the deleted record had
        for (const written of kept) {
          expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
        }
        expect(JSON.stringify(kept)).not.toContain('MSC Lirica')
        expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
      }

      // AND: the invoice is still there, and keeps its trail whole
      expect(
        (await executeQuery(`SELECT client FROM invoices WHERE id = $1`, [Number(seeded.invoice)]))
          .rows
      ).toEqual([{ client: null }])
      expect(valueSidesOf(await updateEntryOf(executeQuery, 'invoices', seeded.invoice))).toEqual({
        before: { billing_contact: 'Ana Lima' },
        after: { billing_contact: 'Bruno Costa' },
      })
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-014: a table renamed under the id its author wrote keeps the entries of its records, and deleting one of them for good then removes the values those entries hold',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client entered and then moved to Marseille under a new contact,
      // while the register is still called `clients`
      await startServerWithSchema(clientRegisterApp)
      const { user: admin } = await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, { ...quayside, company: 'Fort Saint-Jean Logistics' })
      await patchClient(request, id, { city: 'Marseille', contact_name: 'Bruno Costa' })
      expect((await historyOf(request, id)).map((e) => e.action)).toEqual(['create', 'update'])

      // WHEN: the register is renamed `customers` under the same id, on the same database
      await startServerWithSchema(customerRegisterApp)

      // THEN: the record is still there under the new name…
      const read = await request.get(`/api/tables/customers/records/${id}`)
      expect(read.status()).toBe(200)
      expect(((await read.json()) as { fields: Record<string, unknown> }).fields).toMatchObject({
        company: 'Fort Saint-Jean Logistics',
        contact_name: 'Bruno Costa',
      })

      // AND: its history still lists what was written before the rename
      expect((await historyOf(request, id, 'customers')).map((e) => e.action)).toEqual([
        'create',
        'update',
      ])
      const renamed = await storedEntries(executeQuery, 'customers', id)
      expect(valueSidesOf(renamed.find((e) => e.action === 'update'))).toEqual({
        before: { city: 'Lyon', contact_name: 'Ana Lima' },
        after: { city: 'Marseille', contact_name: 'Bruno Costa' },
      })
      expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(0)

      // WHEN: the client is deleted for good under the new name
      expect(
        (await request.delete(`/api/tables/customers/records/${id}?permanent=true`)).status()
      ).toBe(200)

      // THEN: every entry stays, naming the action and the person…
      const kept = await storedEntries(executeQuery, 'customers', id)
      expect(kept.map((e) => e.action)).toEqual(['create', 'update', 'permanent_delete'])
      expect(kept.map((e) => e.user_id)).toEqual([admin.id, admin.id, admin.id])

      // AND: none of them, written before or after the rename, holds a value
      for (const written of kept) {
        expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
      }
      expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
      expect(JSON.stringify(kept)).not.toContain('Ana Lima')
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-015: should leave no values in the entries of a record deleted for good while an update of it was still writing its entry',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client the admin entered
      const { databaseUrl } = await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // AND: the update's activity entry is held at the moment it is written,
      // so the order of the race is fixed rather than left to timing: a trigger
      // makes the entry wait on a lock this test holds (PostgreSQL)
      const holder = new Pool({ connectionString: databaseUrl, max: 1 })
      await holder.query('SELECT pg_advisory_lock(1019)')
      await executeQuery([
        `CREATE FUNCTION public.hold_update_entry() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN PERFORM pg_advisory_xact_lock_shared(1019); RETURN NEW; END $$`,
        `CREATE TRIGGER hold_update_entry BEFORE INSERT ON system.activity_logs FOR EACH ROW
         WHEN (NEW.action = 'update' AND NEW.table_name = 'clients' AND NEW.record_id = '${id}')
         EXECUTE FUNCTION public.hold_update_entry()`,
      ])
      const waitersOn = async (condition: string): Promise<number> =>
        Number(
          (await holder.query(`SELECT count(*) AS n FROM pg_locks WHERE ${condition}`)).rows[0]?.n
        )

      try {
        // WHEN: the account manager moves the client to Marseille, and the
        // update reaches its activity entry
        const updating = request.patch(`/api/tables/clients/records/${id}`, {
          data: { fields: { city: 'Marseille', contact_name: 'Bruno Costa' } },
        })
        await expect
          .poll(() => waitersOn(`locktype = 'advisory' AND objid = 1019 AND NOT granted`))
          .toBe(1)

        // AND: the admin deletes the client for good at that same moment
        const settled = { deleted: false }
        const deleting = request
          .delete(`/api/tables/clients/records/${id}?permanent=true`)
          .finally(() => {
            settled.deleted = true
          })
        await expect
          .poll(
            async () =>
              settled.deleted ||
              (await waitersOn(`locktype IN ('transactionid', 'tuple') AND NOT granted`)) > 0
          )
          .toBe(true)

        // AND: the update's entry is let through
        await holder.query('SELECT pg_advisory_unlock(1019)')
        const [updated, deleted] = await Promise.all([updating, deleting])
        expect(deleted.status()).toBe(200)
        expect([200, 404]).toContain(updated.status())

        // THEN: the client is gone, and its entries stay, naming who did what…
        expect(
          (await executeQuery(`SELECT id FROM clients WHERE id = $1`, [Number(id)])).rows
        ).toHaveLength(0)
        const kept = await storedEntries(executeQuery, 'clients', id)
        expect(kept.map((e) => e.action)).toContain('permanent_delete')

        // AND: none of them holds a value the client had, the update's included
        for (const written of kept) {
          expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
        }
        expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
        expect(JSON.stringify(kept)).not.toContain('Ana Lima')
      } finally {
        await holder.query('SELECT pg_advisory_unlock_all()')
        await holder.end()
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-016: should leave no values in the entries of a record deleted for good while a batch update of it was still writing its entry',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client the admin entered
      const { databaseUrl } = await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // WHEN: the account manager moves the client to Marseille in a batch
      // update, and the admin deletes it for good while the batch is writing
      // its entry (the order is fixed by a lock the test holds)
      const { written, deleted } = await raceWriteAgainstDeleteForGood(
        { request, executeQuery, databaseUrl: databaseUrl ?? '', id },
        () =>
          request.patch('/api/tables/clients/records/batch', {
            data: {
              records: [{ id, fields: { city: 'Marseille', contact_name: 'Bruno Costa' } }],
            },
          })
      )
      expect(deleted.status()).toBe(200)
      expect([200, 404]).toContain(written.status())

      // THEN: the client is gone, and none of its entries holds a value it
      // had, the batch update's included
      await expectNoValueLeft(executeQuery, id, ['Bruno Costa', 'Ana Lima', 'Marseille'])
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-017: should leave no values in the entries of a record deleted for good while an upsert that updates it was still writing its entry',
    { tag: ['@spec', '@domain:activity'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a client the admin entered
      const { databaseUrl } = await startServerWithSchema(clientRegisterApp)
      await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      // WHEN: an import upserts the client by its email, moving it to
      // Marseille, and the admin deletes it for good while the upsert is
      // writing its entry (the order is fixed by a lock the test holds)
      const { written, deleted } = await raceWriteAgainstDeleteForGood(
        { request, executeQuery, databaseUrl: databaseUrl ?? '', id },
        () =>
          request.post('/api/tables/clients/records/upsert', {
            data: {
              records: [
                {
                  fields: {
                    email: quayside.email,
                    company: quayside.company,
                    city: 'Marseille',
                    contact_name: 'Bruno Costa',
                  },
                },
              ],
              matchFields: ['email'],
            },
          })
      )
      expect(deleted.status()).toBe(200)
      expect(written.status()).toBeLessThan(500)

      // THEN: none of the client's entries holds a value it had, the upsert's
      // update included (an upsert that ran after the delete may have created
      // a new client: that one is not the deleted client)
      await expectNoValueLeft(executeQuery, id, ['Bruno Costa', 'Ana Lima'])
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-018: should list the details the app has in the history of a record, and name who changed another one and when',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk without a callback, and a client called twice
          await startServerWithSchema(followUpApp([company, stage]), bootNaming(engine))
          await createAuthenticatedAdmin(ADMIN)
          const { user: louis } = await createAuthenticatedUser(ACCOUNT_MANAGER)
          const id = await createRow(request, 'follow_ups', {
            company: 'Quayside Freight',
            stage: 'quoted',
          })
          await patchRow(request, 'follow_ups', id, { stage: 'agreed' })

          // AND: her entry also holds a detail the app does not have
          await addToStoredChange(executeQuery, engine, id, {
            name: 'callback',
            before: 'Monday morning',
            after: 'Friday noon',
          })
          expect((await storedFollowUpChange(executeQuery, engine, id)).after).toEqual({
            stage: 'agreed',
            callback: 'Friday noon',
          })

          // WHEN: Louis, then the admin, ask every door that gives that entry
          for (const person of [ACCOUNT_MANAGER, ADMIN]) {
            await signIn(person)
            for (const answered of await updateFromEveryDoor(request, id)) {
              // THEN: it lists the detail the app has, and not the other
              expect(answered.changes).toEqual({
                before: { stage: 'quoted' },
                after: { stage: 'agreed' },
              })
            }

            // AND: it still says who changed the record, and when
            const listed = await updateInHistory(request, id)
            expect(listed.user?.id).toBe(louis.id)
            expect(Number.isNaN(Date.parse(listed.createdAt))).toBe(false)
          }
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-019: should take the values of a detail out of the entries that held them when the app starts without it',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk, and a client called twice, her callback and her margin changed
          await startServerWithSchema(firstFollowUpApp, bootNaming(engine))
          const { id, louis } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })
          expect((await storedFollowUpChange(executeQuery, engine, id)).before).toEqual({
            stage: 'quoted',
            margin: 'eighteen percent',
            callback: 'Monday morning',
          })

          // WHEN: Harbourline removes the margin, and the app starts without it
          await startServerWithSchema(followUpApp([company, stage, callback]), bootNaming(engine))

          // THEN: the entry is still there, Louis's, with the details the app has
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: louis,
            before: { stage: 'quoted', callback: 'Monday morning' },
            after: { stage: 'agreed', callback: 'Friday noon' },
          })

          // AND: so is the history Louis and the admin read
          for (const person of [ACCOUNT_MANAGER, ADMIN]) {
            await signIn(person)
            for (const answered of await updateFromEveryDoor(request, id)) {
              expect(answered.changes).toEqual({
                before: { stage: 'quoted', callback: 'Monday morning' },
                after: { stage: 'agreed', callback: 'Friday noon' },
              })
            }
          }
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-020: should keep the history of a detail that changed name under its number',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk, and a client called twice, her callback and her margin changed
          await startServerWithSchema(firstFollowUpApp, bootNaming(engine))
          const { id } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })

          // WHEN: the callback becomes the next call and the margin the discount room, each
          // under its number, and the app starts
          await startServerWithSchema(
            followUpApp(
              [
                company,
                stage,
                { ...margin, name: 'discount_room' },
                { ...callback, name: 'next_call' },
              ],
              'discount_room'
            ),
            bootNaming(engine)
          )

          // THEN: the admin's history names each by its new name
          await signIn(ADMIN)
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual({
              before: {
                stage: 'quoted',
                discount_room: 'eighteen percent',
                next_call: 'Monday morning',
              },
              after: { stage: 'agreed', discount_room: 'twelve percent', next_call: 'Friday noon' },
            })
          }

          // AND: Louis's lists the details he works with
          await signIn(ACCOUNT_MANAGER)
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual({
              before: { stage: 'quoted', next_call: 'Monday morning' },
              after: { stage: 'agreed', next_call: 'Friday noon' },
            })
          }

          // AND: going back to the client as entered gives the next call its first value
          const history = await request.get(`/api/tables/follow_ups/records/${id}/history`)
          const created = ((await history.json()) as { history: AnsweredEntry[] }).history[0]!
          const restored = await request.post(
            `/api/tables/follow_ups/records/${id}/history/${created.id}/restore`
          )
          expect(restored.status()).toBe(200)
          expect(((await restored.json()) as { fields: unknown }).fields).toMatchObject({
            stage: 'quoted',
            next_call: 'Monday morning',
          })
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-021: should start a detail added to the app with no history of its own',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk without a callback, and a client whose entry holds one from before
          await startServerWithSchema(followUpApp([company, stage]), bootNaming(engine))
          await createAuthenticatedAdmin(ADMIN)
          await createAuthenticatedUser(ACCOUNT_MANAGER)
          const id = await createRow(request, 'follow_ups', {
            company: 'Quayside Freight',
            stage: 'quoted',
          })
          await patchRow(request, 'follow_ups', id, { stage: 'agreed' })
          await addToStoredChange(executeQuery, engine, id, {
            name: 'callback',
            before: 'Monday morning',
            after: 'Friday noon',
          })

          // AND: that entry holds one more, under a name the app will work out
          await addToStoredChange(executeQuery, engine, id, {
            name: 'stage_before',
            before: 'met at the fair',
            after: 'called',
          })

          // WHEN: Harbourline adds a callback, and the stage reached the time before, worked
          // out from the follow-up it follows, and the app starts with them
          await startServerWithSchema(
            followUpApp([company, stage, callback, ...earlierFollowUp]),
            bootNaming(engine)
          )

          // THEN: no entry holds a value for either, and the other detail keeps its own
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: expect.any(String),
            before: { stage: 'quoted' },
            after: { stage: 'agreed' },
          })
          for (const person of [ACCOUNT_MANAGER, ADMIN]) {
            await signIn(person)
            for (const answered of await updateFromEveryDoor(request, id)) {
              expect(answered.changes).toEqual({
                before: { stage: 'quoted' },
                after: { stage: 'agreed' },
              })
            }
          }

          // AND: its history begins with the first value written in it
          await patchRow(request, 'follow_ups', id, { callback: 'Tuesday' })
          const after = await request.get(`/api/tables/follow_ups/records/${id}/history`)
          expect(
            ((await after.json()) as { history: AnsweredEntry[] }).history.at(-1)?.changes?.after
          ).toEqual({ callback: 'Tuesday' })
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-022: should keep every value the entries hold for the details the app still has when it starts',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk, and a client called twice, her callback and her margin changed
          await startServerWithSchema(firstFollowUpApp, bootNaming(engine))
          const { id, louis } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })
          const everyValue = {
            by: louis,
            before: {
              stage: 'quoted',
              margin: 'eighteen percent',
              callback: 'Monday morning',
            },
            after: { stage: 'agreed', margin: 'twelve percent', callback: 'Friday noon' },
          }
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual(everyValue)

          // WHEN: the callback is removed and added back under its name between two starts, so
          // it has another number, and the app starts
          await startServerWithSchema(
            followUpApp([company, stage, margin, { ...callback, id: 9 }], 'margin'),
            bootNaming(engine)
          )

          // THEN: every value is still there
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual(everyValue)

          // WHEN: the database has no record of the files last applied, as after a move, and
          // the app starts on it with one more detail
          await executeQuery(`DELETE FROM ${systemTable(engine, 'schema_checksum')}`)
          await startServerWithSchema(
            followUpApp(
              [
                company,
                stage,
                margin,
                { ...callback, id: 9 },
                { id: 10, name: 'channel', type: 'single-line-text' },
              ],
              'margin'
            ),
            bootNaming(engine)
          )

          // THEN: every value is still there, and the admin's history lists them all
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual(everyValue)
          await signIn(ADMIN)
          expect((await updateInHistory(request, id)).changes).toEqual({
            before: everyValue.before,
            after: everyValue.after,
          })
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-023: should start a detail with no history of its own when it and its table take other names in the same change',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: a desk whose details have no number written, and a client called twice
          await startServerWithSchema(unnumberedDesk, bootNaming(engine))
          const { id, louis } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })

          // WHEN: the follow-ups become calls and a phone stands where the margin stood, in
          // one change, and the app starts
          await startServerWithSchema(callsDesk, bootNaming(engine))

          // THEN: the entry followed the calls, with the details that kept their name
          const kept = {
            before: { stage: 'quoted', callback: 'Monday morning' },
            after: { stage: 'agreed', callback: 'Friday noon' },
          }
          expect(await storedFollowUpChange(executeQuery, engine, id, 'calls')).toEqual({
            by: louis,
            ...kept,
          })
          for (const person of [ADMIN, ACCOUNT_MANAGER]) {
            await signIn(person)
            for (const answered of await updateFromEveryDoor(request, id, 'calls')) {
              expect(answered.changes).toEqual(kept)
            }
          }

          // AND: Louis going back to the client as entered writes nothing in the phone
          await expectNoPhoneRestored(request, id)
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-024: should start a worked-out detail put in the place of a written one of the same name with no history of its own, and the reverse',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      const [follows] = earlierFollowUp
      const kept = {
        before: { stage: 'quoted', margin: 'eighteen percent' },
        after: { stage: 'agreed', margin: 'twelve percent' },
      }
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk, where a follow-up links to the one before, and a client called
          // twice, her callback changed
          await startServerWithSchema(
            followUpApp([company, stage, margin, callback, follows], 'margin'),
            bootNaming(engine)
          )
          const { id, louis } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })

          // WHEN: in one change, the callback becomes the stage of the follow-up before, worked
          // out under the same name and number, and the app starts
          await startServerWithSchema(
            followUpApp([company, stage, margin, workedOutAs(callback), follows], 'margin'),
            bootNaming(engine)
          )

          // THEN: no entry holds a value for it, and the other details keep theirs
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: louis,
            ...kept,
          })
          await signIn(ADMIN)
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual(kept)
          }
          await signIn(ACCOUNT_MANAGER)
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual({
              before: { stage: 'quoted' },
              after: { stage: 'agreed' },
            })
          }

          // WHEN: an entry holds a value for the worked-out callback, and the callback is
          // written by hand again in the next change
          await addToStoredChange(executeQuery, engine, id, {
            name: 'callback',
            before: 'quoted',
            after: 'agreed',
          })
          await startServerWithSchema(
            followUpApp([company, stage, margin, callback, follows], 'margin'),
            bootNaming(engine)
          )

          // THEN: that value is gone too, and the other details still keep theirs
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: louis,
            ...kept,
          })
        })
      }
    }
  )

  test(
    'API-ACTIVITY-CHANGED-FIELDS-025: should start a detail with no history of its own when it takes another name and stops being written to be worked out, or the reverse',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      const kept = {
        before: { stage: 'quoted', margin: 'eighteen percent' },
        after: { stage: 'agreed', margin: 'twelve percent' },
      }
      for (const engine of DB_ENGINES) {
        await test.step(engine, async () => {
          // GIVEN: the desk, and a client called twice, her callback changed
          await startServerWithSchema(firstFollowUpApp, bootNaming(engine))
          const { id, louis } = await openFollowUpDesk({
            request,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
          })

          // WHEN: in one change, the callback becomes a headline worked out from the stage,
          // under the same number, and the app starts
          await startServerWithSchema(
            followUpApp([company, stage, margin, fromTheStage(callback.id, 'headline')], 'margin'),
            bootNaming(engine)
          )

          // THEN: no entry holds a value under either name, and the other details keep theirs
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: louis,
            ...kept,
          })
          await signIn(ADMIN)
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual(kept)
          }

          // WHEN: an entry holds a value for the headline, and in the next change a remark
          // people write takes its place under the same number
          await addToStoredChange(executeQuery, engine, id, {
            name: 'headline',
            before: 'QUOTED',
            after: 'AGREED',
          })
          await startServerWithSchema(
            followUpApp([company, stage, margin, written(callback.id, 'remark')], 'margin'),
            bootNaming(engine)
          )

          // THEN: that value is under neither name, and the other details still keep theirs
          expect(await storedFollowUpChange(executeQuery, engine, id)).toEqual({
            by: louis,
            ...kept,
          })
          for (const answered of await updateFromEveryDoor(request, id)) {
            expect(answered.changes).toEqual(kept)
          }
        })
      }
    }
  )

  // ============================================================================
  // @regression test - ONE workflow covering every criterion above
  // ============================================================================

  test(
    'API-ACTIVITY-CHANGED-FIELDS-REGRESSION: a client register keeps a year of changed-field entries and rebuilds every version from them',
    { tag: ['@regression', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: one boot of the client register serves every step below
      const { databaseUrl } = await startServerWithSchema(clientRegisterApp)
      const { user: admin } = await createAuthenticatedAdmin(ADMIN)
      const id = await createClient(request, quayside)

      await test.step('API-ACTIVITY-CHANGED-FIELDS-002: a create entry holds no field values', async () => {
        const entries = await storedEntries(executeQuery, 'clients', id)
        expect(entries).toHaveLength(1)
        expect(entries[0]).toMatchObject({ action: 'create', user_id: admin.id })
        expect(valueSidesOf(entries[0])).toEqual({ before: undefined, after: undefined })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-003: a save that changes no value writes no entry', async () => {
        await patchClient(request, id, { tier: 'silver', city: 'Lyon' })
        expect(await storedEntries(executeQuery, 'clients', id)).toHaveLength(1)
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-001: one field changed, one field logged', async () => {
        await patchClient(request, id, { tier: 'gold' })
        const update = (await storedEntries(executeQuery, 'clients', id)).at(-1)
        expect(update?.changes).toEqual({ before: { tier: 'silver' }, after: { tier: 'gold' } })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-006: a write-only change is named, never valued', async () => {
        await patchClient(request, id, { api_key: 'qf-live-55e0aa31c9f2' })
        const update = (await storedEntries(executeQuery, 'clients', id)).at(-1)
        expect(update?.changes).toEqual({ before: { api_key: '***' }, after: { api_key: '***' } })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-004: versions are rebuilt back to the creation', async () => {
        await patchClient(request, id, { city: 'Marseille', payment_days: 45 })
        const history = await historyOf(request, id)
        expect(history.map((entry) => entry.action)).toEqual([
          'create',
          'update',
          'update',
          'update',
        ])
        await restoreVersion(request, id, history[0]!.id)
        expect(await readClient(request, id)).toMatchObject({
          tier: 'silver',
          city: 'Lyon',
          payment_days: 30,
        })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-005: versions span entries written before the upgrade', async () => {
        const seeded = await insertClientRow(executeQuery, 501, {
          company: 'Port Saint-Louis Logistics',
          tier: 'gold',
          city: 'Marseille',
        })
        await insertEntry(executeQuery, {
          id: 'c1a0b000-0000-4000-8000-000000000501',
          ...{ userId: admin.id, action: 'create', recordId: seeded, changes: null, daysAgo: 30 },
        })
        await insertEntry(executeQuery, {
          id: 'c1a0b000-0000-4000-8000-000000000502',
          ...{ userId: admin.id, action: 'update', recordId: seeded, daysAgo: 20 },
          changes: {
            before: { id: 501, tier: 'silver', city: 'Lyon' },
            after: { id: 501, tier: 'gold', city: 'Lyon' },
          },
        })
        await insertEntry(executeQuery, {
          id: 'c1a0b000-0000-4000-8000-000000000503',
          ...{ userId: admin.id, action: 'update', recordId: seeded, daysAgo: 2 },
          changes: { before: { city: 'Lyon' }, after: { city: 'Marseille' } },
        })
        await restoreVersion(request, seeded, 'c1a0b000-0000-4000-8000-000000000501')
        expect(await readClient(request, seeded)).toMatchObject({ tier: 'silver', city: 'Lyon' })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-018: an entry lists the details the app has, and still says who and when', async () => {
        const seeded = await insertClientRow(executeQuery, 551, {
          company: 'Vieux-Port Chandlers',
          tier: 'gold',
          city: 'Marseille',
        })
        await insertEntry(executeQuery, {
          id: 'c1a0b000-0000-4000-8000-000000000551',
          ...{ userId: admin.id, action: 'update', recordId: seeded, daysAgo: 2 },
          changes: {
            before: { tier: 'silver', loading_dock: 'dock 3' },
            after: { tier: 'gold', loading_dock: 'dock 5' },
          },
        })
        for (const answered of await updateFromEveryDoor(request, seeded, 'clients')) {
          expect(answered.changes).toEqual({ before: { tier: 'silver' }, after: { tier: 'gold' } })
        }
        const listed = await updateInHistory(request, seeded, 'clients')
        expect(listed.user?.id).toBe(admin.id)
        expect(Number.isNaN(Date.parse(listed.createdAt))).toBe(false)
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-010: the sweep keeps a year, and kept versions restore whole', async () => {
        const seeded = await insertClientRow(executeQuery, 601, {
          company: 'Calanques Cold Chain',
          tier: 'gold',
          city: 'Marseille',
        })
        await insertEntry(executeQuery, {
          id: entry('601'),
          ...{ userId: admin.id, action: 'create', recordId: seeded, changes: null, daysAgo: 425 },
        })
        await insertEntry(executeQuery, {
          id: entry('602'),
          ...{ userId: admin.id, action: 'update', recordId: seeded, daysAgo: 10 },
          changes: { before: { tier: 'silver' }, after: { tier: 'gold' } },
        })
        await insertEntry(executeQuery, {
          id: entry('603'),
          ...{ userId: admin.id, action: 'update', recordId: seeded, daysAgo: 2 },
          changes: { before: { city: 'Lyon' }, after: { city: 'Marseille' } },
        })
        const sweep = await request.post('/api/account/retention-due', {
          headers: schedulerHeaders,
        })
        expect(sweep.status()).toBe(200)
        expect((await historyOf(request, seeded)).map((e) => e.id)).toEqual([
          entry('602'),
          entry('603'),
        ])
        await restoreVersion(request, seeded, entry('602'))
        expect(await readClient(request, seeded)).toMatchObject({ tier: 'gold', city: 'Lyon' })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-008: batch-written rows are logged', async () => {
        const batch = await request.post('/api/tables/sensor_readings/records/batch', {
          data: {
            records: [
              { fields: { sensor: 'dock-3-reefer-12', celsius: -18.4 } },
              { fields: { sensor: 'dock-3-reefer-13', celsius: -17.9 } },
            ],
          },
        })
        expect(batch.status()).toBe(201)
        const logged = await executeQuery(
          `SELECT action FROM system.activity_logs WHERE table_name = 'sensor_readings'`
        )
        expect(logged.rows).toHaveLength(2)
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-009: deletions and trash restores hold no values', async () => {
        const doomed = await createClient(request, { ...quayside, company: 'Estaque Barges' })
        expect((await request.delete(`/api/tables/clients/records/${doomed}`)).status()).toBe(204)
        expect(
          (await request.post(`/api/tables/clients/records/${doomed}/restore`, {})).status()
        ).toBe(200)
        expect(
          (await request.delete(`/api/tables/clients/records/${doomed}?permanent=true`)).status()
        ).toBe(200)
        const entries = await storedEntries(executeQuery, 'clients', doomed)
        expect(entries.map((entry) => entry.action)).toEqual([
          'create',
          'delete',
          'restore',
          'permanent_delete',
        ])
        expect(JSON.stringify(entries)).not.toContain('Estaque Barges')
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-012: a record deleted for good keeps its entries without values, a trashed one its trail', async () => {
        const erased = await createClient(request, { ...quayside, company: 'Mourepiane Docks' })
        await patchClient(request, erased, { city: 'Marseille', contact_name: 'Bruno Costa' })
        const trashed = await createClient(request, { ...quayside, company: 'Joliette Reefers' })
        await patchClient(request, trashed, { city: 'Marseille', contact_name: 'Ines Faure' })
        expect(
          (await request.delete(`/api/tables/clients/records/${erased}?permanent=true`)).status()
        ).toBe(200)
        expect((await request.delete(`/api/tables/clients/records/${trashed}`)).status()).toBe(204)
        const kept = await storedEntries(executeQuery, 'clients', erased)
        expect(kept.map((e) => e.action)).toEqual(['create', 'update', 'permanent_delete'])
        expect(kept.map((e) => e.user_id)).toEqual([admin.id, admin.id, admin.id])
        for (const written of kept) {
          expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
        }
        expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
        const trashedUpdate = (await storedEntries(executeQuery, 'clients', trashed)).find(
          (e) => e.action === 'update'
        )
        expect(valueSidesOf(trashedUpdate)).toEqual({
          before: { city: 'Lyon', contact_name: 'Ana Lima' },
          after: { city: 'Marseille', contact_name: 'Ines Faure' },
        })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-015: an update still writing its entry when the record is deleted for good leaves no value behind', async () => {
        const raced = await createClient(request, { ...quayside, company: 'Arenc Freight' })
        const holder = new Pool({ connectionString: databaseUrl, max: 1 })
        await holder.query('SELECT pg_advisory_lock(1019)')
        await executeQuery([
          `CREATE FUNCTION public.hold_update_entry() RETURNS trigger LANGUAGE plpgsql AS $$
           BEGIN PERFORM pg_advisory_xact_lock_shared(1019); RETURN NEW; END $$`,
          `CREATE TRIGGER hold_update_entry BEFORE INSERT ON system.activity_logs FOR EACH ROW
           WHEN (NEW.action = 'update' AND NEW.table_name = 'clients' AND NEW.record_id = '${raced}')
           EXECUTE FUNCTION public.hold_update_entry()`,
        ])
        const waitersOn = async (condition: string): Promise<number> =>
          Number(
            (await holder.query(`SELECT count(*) AS n FROM pg_locks WHERE ${condition}`)).rows[0]?.n
          )
        try {
          const updating = request.patch(`/api/tables/clients/records/${raced}`, {
            data: { fields: { city: 'Marseille', contact_name: 'Bruno Costa' } },
          })
          await expect
            .poll(() => waitersOn(`locktype = 'advisory' AND objid = 1019 AND NOT granted`))
            .toBe(1)
          const settled = { deleted: false }
          const deleting = request
            .delete(`/api/tables/clients/records/${raced}?permanent=true`)
            .finally(() => {
              settled.deleted = true
            })
          await expect
            .poll(
              async () =>
                settled.deleted ||
                (await waitersOn(`locktype IN ('transactionid', 'tuple') AND NOT granted`)) > 0
            )
            .toBe(true)
          await holder.query('SELECT pg_advisory_unlock(1019)')
          const [updated, deleted] = await Promise.all([updating, deleting])
          expect(deleted.status()).toBe(200)
          expect([200, 404]).toContain(updated.status())
          const kept = await storedEntries(executeQuery, 'clients', raced)
          expect(kept.map((e) => e.action)).toContain('permanent_delete')
          for (const written of kept) {
            expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
          }
          expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
        } finally {
          await holder.query('SELECT pg_advisory_unlock_all()')
          await holder.end()
          await executeQuery([
            'DROP TRIGGER hold_update_entry ON system.activity_logs',
            'DROP FUNCTION public.hold_update_entry()',
          ])
        }
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-016: a batch update still writing its entry when the record is deleted for good leaves no value behind', async () => {
        const raced = await createClient(request, {
          ...quayside,
          company: 'Estaque Cargo',
          email: 'ana.lima@estaque.example',
        })
        const { written, deleted } = await raceWriteAgainstDeleteForGood(
          { request, executeQuery, databaseUrl: databaseUrl ?? '', id: raced },
          () =>
            request.patch('/api/tables/clients/records/batch', {
              data: {
                records: [
                  { id: raced, fields: { city: 'Marseille', contact_name: 'Bruno Costa' } },
                ],
              },
            })
        )
        expect(deleted.status()).toBe(200)
        expect([200, 404]).toContain(written.status())
        await expectNoValueLeft(executeQuery, raced, ['Bruno Costa', 'Estaque Cargo'])
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-017: an upsert that updates a record still writing its entry when the record is deleted for good leaves no value behind', async () => {
        const email = 'ana.lima@mourepiane.example'
        const raced = await createClient(request, {
          ...quayside,
          company: 'Mourepiane Docks',
          email,
        })
        const { written, deleted } = await raceWriteAgainstDeleteForGood(
          { request, executeQuery, databaseUrl: databaseUrl ?? '', id: raced },
          () =>
            request.post('/api/tables/clients/records/upsert', {
              data: {
                records: [
                  {
                    fields: {
                      email,
                      company: 'Mourepiane Docks',
                      city: 'Marseille',
                      contact_name: 'Bruno Costa',
                    },
                  },
                ],
                matchFields: ['email'],
              },
            })
        )
        expect(deleted.status()).toBe(200)
        expect(written.status()).toBeLessThan(500)
        await expectNoValueLeft(executeQuery, raced, ['Bruno Costa', 'Mourepiane Docks'])
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-011: erasure deletes the person entries and leaves no trace of them in others', async () => {
        const { user: manager } = await createAuthenticatedUser(ACCOUNT_MANAGER)
        await patchClient(request, id, { status: 'onboarding' })
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [manager.id]
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: schedulerHeaders })).status()
        ).toBe(200)
        const kept = await storedEntries(executeQuery, 'clients', id)
        expect(kept.every((entry) => entry.user_id === admin.id)).toBe(true)
        expect(JSON.stringify(kept)).not.toContain(manager.id)
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-007: a config turning a table activity log off is refused', async () => {
        await expectValidateRefuses(unauditedIngestConfig, ['`activityLog` has been removed'])
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-014: a table renamed under its id keeps its records entries, and a delete for good then blanks them', async () => {
        // The erasure above took the signed-in session, so the admin signs in again.
        await signIn(ADMIN)
        const moved = await createClient(request, {
          ...quayside,
          company: 'Fort Saint-Jean Logistics',
        })
        await patchClient(request, moved, { city: 'Marseille', contact_name: 'Bruno Costa' })
        // A reboot on the same database, with `clients` renamed `customers` under id 1
        await startServerWithSchema(customerRegisterApp)
        expect((await historyOf(request, moved, 'customers')).map((e) => e.action)).toEqual([
          'create',
          'update',
        ])
        const renamed = await storedEntries(executeQuery, 'customers', moved)
        expect(valueSidesOf(renamed.find((e) => e.action === 'update'))).toEqual({
          before: { city: 'Lyon', contact_name: 'Ana Lima' },
          after: { city: 'Marseille', contact_name: 'Bruno Costa' },
        })
        expect(await storedEntries(executeQuery, 'clients', moved)).toHaveLength(0)
        expect(
          (await request.delete(`/api/tables/customers/records/${moved}?permanent=true`)).status()
        ).toBe(200)
        const kept = await storedEntries(executeQuery, 'customers', moved)
        expect(kept.map((e) => e.action)).toEqual(['create', 'update', 'permanent_delete'])
        expect(kept.map((e) => e.user_id)).toEqual([admin.id, admin.id, admin.id])
        for (const written of kept) {
          expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
        }
        expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
        expect(JSON.stringify(kept)).not.toContain('Ana Lima')
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-013: the records deleted with a record for good lose their values too, a record that outlives it keeps its trail', async () => {
        // A fresh reboot on the register with its dependents, and a new admin on it.
        await startServerWithSchema(clientDependentsApp, { freshDatabase: true })
        const { user: owner } = await createAuthenticatedAdmin(ADMIN)
        const seeded = await seedClientWithDependents(request, 'Mourepiane Docks')
        expect(
          (
            await request.delete(`/api/tables/clients/records/${seeded.client}?permanent=true`)
          ).status()
        ).toBe(200)
        for (const [table, recordId] of [
          ['shipments', seeded.shipment],
          ['shipment_legs', seeded.leg],
        ] as const) {
          const kept = await storedEntries(executeQuery, table, recordId)
          expect(kept.map((e) => e.action)).toEqual(['create', 'update'])
          expect(kept.map((e) => e.user_id)).toEqual([owner.id, owner.id])
          for (const written of kept) {
            expect(valueSidesOf(written)).toEqual({ before: undefined, after: undefined })
          }
          expect(JSON.stringify(kept)).not.toContain('MSC Lirica')
          expect(JSON.stringify(kept)).not.toContain('Bruno Costa')
        }
        expect(valueSidesOf(await updateEntryOf(executeQuery, 'invoices', seeded.invoice))).toEqual(
          {
            before: { billing_contact: 'Ana Lima' },
            after: { billing_contact: 'Bruno Costa' },
          }
        )
      })

      // The follow-up desk, on a database of its own: one edit removes the margin, renames
      // the callback under its number, adds a channel and a worked-out detail, works out the
      // outcome people wrote, gives the stage another number, and turns a mood people wrote
      // into a headline worked out, and a tally worked out into a remark people write.
      const desk = {
        company,
        stage: { ...stage, id: 9 },
        nextCall: { ...callback, name: 'next_call' },
        channel: { id: 5, name: 'channel', type: 'single-line-text' as const },
      }
      const followed = {
        before: { stage: 'quoted', next_call: 'Monday morning' },
        after: { stage: 'agreed', next_call: 'Friday noon' },
      }
      let followUp = { id: '', louis: '' }

      await test.step('API-ACTIVITY-CHANGED-FIELDS-019: a detail removed takes its values out of the entries', async () => {
        await startServerWithSchema(
          followUpApp(
            [
              company,
              stage,
              margin,
              callback,
              writtenOutcome,
              written(14, 'mood'),
              fromTheStage(15, 'tally'),
            ],
            'margin'
          ),
          { freshDatabase: true }
        )
        followUp = await openFollowUpDesk({
          request,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        await addToStoredChange(executeQuery, 'postgres', followUp.id, {
          name: 'channel',
          before: 'by phone',
          after: 'by letter',
        })
        await addToStoredChange(executeQuery, 'postgres', followUp.id, {
          name: 'stage_before',
          before: 'met at the fair',
          after: 'called',
        })
        await addToStoredChange(executeQuery, 'postgres', followUp.id, {
          name: 'outcome',
          before: 'undecided',
          after: 'signed',
        })
        for (const name of ['mood', 'tally']) {
          await addToStoredChange(executeQuery, 'postgres', followUp.id, {
            name,
            before: 'wary',
            after: 'keen',
          })
        }
        await startServerWithSchema(
          followUpApp([
            desk.company,
            desk.stage,
            desk.nextCall,
            desk.channel,
            ...earlierFollowUp,
            workedOutOutcome,
            fromTheStage(14, 'headline'),
            written(15, 'remark'),
          ])
        )
        const stored = await storedFollowUpChange(executeQuery, 'postgres', followUp.id)
        expect(stored.by).toBe(followUp.louis)
        expect(Object.keys({ ...stored.before, ...stored.after })).not.toContain('margin')
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-024: a worked-out detail in the place of a written one starts with no history of its own', async () => {
        const stored = await storedFollowUpChange(executeQuery, 'postgres', followUp.id)
        expect(Object.keys({ ...stored.before, ...stored.after })).not.toContain('outcome')
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-025: a detail that takes another name and stops being written, or the reverse, starts with no history of its own', async () => {
        const stored = await storedFollowUpChange(executeQuery, 'postgres', followUp.id)
        const names = Object.keys({ ...stored.before, ...stored.after })
        for (const name of ['mood', 'headline', 'tally', 'remark']) {
          expect(names).not.toContain(name)
        }
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-022: a start keeps every value of the details the app still has', async () => {
        // The stage has another number under its name, and kept its values.
        expect(await storedFollowUpChange(executeQuery, 'postgres', followUp.id)).toEqual({
          by: followUp.louis,
          ...followed,
        })
        // A start with no record of the files last applied, and one more detail
        await executeQuery('DELETE FROM system.schema_checksum')
        await startServerWithSchema(
          followUpApp([
            desk.company,
            desk.stage,
            desk.nextCall,
            desk.channel,
            ...earlierFollowUp,
            workedOutOutcome,
            fromTheStage(14, 'headline'),
            written(15, 'remark'),
            { id: 10, name: 'city', type: 'single-line-text' },
          ])
        )
        expect(await storedFollowUpChange(executeQuery, 'postgres', followUp.id)).toEqual({
          by: followUp.louis,
          ...followed,
        })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-020: a detail that changed name keeps its history under the new one', async () => {
        for (const person of [ADMIN, ACCOUNT_MANAGER]) {
          await signIn(person)
          for (const answered of await updateFromEveryDoor(request, followUp.id)) {
            expect(answered.changes).toEqual(followed)
          }
        }
        const [created] = await historyOf(request, followUp.id, 'follow_ups')
        const restored = await request.post(
          `/api/tables/follow_ups/records/${followUp.id}/history/${created!.id}/restore`
        )
        expect(restored.status()).toBe(200)
        expect(((await restored.json()) as { fields: unknown }).fields).toMatchObject({
          stage: 'quoted',
          next_call: 'Monday morning',
        })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-021: a detail added starts with no history of its own', async () => {
        const answers = async (): Promise<readonly AnsweredEntry[]> => {
          const read = await request.get(`/api/tables/follow_ups/records/${followUp.id}/history`)
          return ((await read.json()) as { history: AnsweredEntry[] }).history
        }
        expect(JSON.stringify(await answers())).not.toContain('channel')
        expect(JSON.stringify(await answers())).not.toContain('stage_before')
        await patchRow(request, 'follow_ups', followUp.id, { channel: 'by phone' })
        expect((await answers()).at(-1)?.changes?.after).toEqual({ channel: 'by phone' })
      })

      await test.step('API-ACTIVITY-CHANGED-FIELDS-023: a detail that takes another name with its table starts with no history of its own', async () => {
        await startServerWithSchema(unnumberedDesk, { freshDatabase: true })
        const { id: call, louis } = await openFollowUpDesk({
          request,
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        await startServerWithSchema(callsDesk)
        const kept = {
          before: { stage: 'quoted', callback: 'Monday morning' },
          after: { stage: 'agreed', callback: 'Friday noon' },
        }
        expect(await storedFollowUpChange(executeQuery, 'postgres', call, 'calls')).toEqual({
          by: louis,
          ...kept,
        })
        for (const person of [ADMIN, ACCOUNT_MANAGER]) {
          await signIn(person)
          expect((await updateInHistory(request, call, 'calls')).changes).toEqual(kept)
        }
        await expectNoPhoneRestored(request, call)
      })
    }
  )
})
