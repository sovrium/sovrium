/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run sweep's second half: no run keeps the values of a person whose
 * account was erased, whenever the erasure was.
 *
 * An erasure empties the runs that name her as it passes
 * (`account-purge-run-people.ts`). This pass holds the same rule afterwards, for
 * a run that was still going then and wrote its values back, a run an earlier
 * release recorded, and an erasure done before the rule. It runs once in the
 * background after the server starts, then with the daily run sweep and whenever
 * that sweep is asked for, whatever the retention window is.
 *
 * It empties what the index already says, then indexes the runs that never were
 * and, when there were any, empties again:
 * - the runs naming an account whose erasure the audit log records AND that no
 *   account holds today. An id nobody holds is not enough: a database restored
 *   in part, or an id written by hand, would empty runs nobody asked to empty,
 *   and nothing brings them back;
 * - the runs started by the act of a signer her request's evidence says erased;
 * - in an app serving customer organisations, the runs that read an erased one;
 * and takes the address the audit log keeps out of the runs created before the
 * erasure that only list the person in a thread. A later run is left alone: the
 * address may belong to somebody else by then.
 *
 * Who is erased is read before anything is written. When the audit log or the
 * accounts cannot be read, or no account at all is found, nothing is emptied:
 * the cause is logged and the next pass tries again. The runs are then emptied a
 * page at a time, in short transactions (`short-transactions.ts`), so nothing
 * else waits for the pass.
 */

import { sql } from 'drizzle-orm'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  ACCOUNT_REF,
  PARTICIPANT_REF,
  participantKey,
  SIGNER_REF,
  signerKey,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { parseCanonicalEvent } from '@/domain/models/app/signatures/signature-evidence-chain-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { settledRunsNaming } from './account-purge-run-people'
import { emptyRunsHolding, indexedKeys, overPages } from './automation-run-index-pages'
import { takeParticipantOut } from './automation-run-participant-removal'
import { indexPeopleOfRuns } from './automation-run-people-index'
import { holdErasuresOfOrganizations } from './organizations/organization-erasure-runs'
import { inShortTransactions } from './short-transactions'
import { readErasedEventsOn } from './signature-evidence-queries'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService } from './drizzle/layer'

/** How many audit entries one read answers. */
const ENTRIES_PAGE = 1000

/** One erasure the audit log records. */
interface RecordedErasure {
  readonly entry: string
  readonly account: string
  /** The address the account had that day; none for a guest. */
  readonly address: string | undefined
}

/** Whether the run index holds any entry under `name`. */
const holdsAny = async ({ client, dialect }: DatabaseService, name: string): Promise<boolean> =>
  (
    await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT run_id FROM ${dialect.sql.systemTableRef('automation_run_refs')} WHERE table_name = ${name} LIMIT 1`
    )
  ).length > 0

/** Those of `keys` the run index holds under `name`. */
const keysHeld = async (
  { client, dialect }: DatabaseService,
  name: string,
  keys: readonly string[]
): Promise<ReadonlySet<string>> => {
  const found = await inTurn(chunksOf(keys), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`SELECT DISTINCT record_id FROM ${dialect.sql.systemTableRef('automation_run_refs')}
          WHERE table_name = ${name} AND record_id IN (${inList(chunk)})`
    )
  )
  return new Set(found.flat().map((row) => String(row['record_id'])))
}

/** The erasure one audit entry records; none when it names no account. */
const erasureOf = (row: Readonly<Record<string, unknown>>): readonly RecordedErasure[] => {
  const { metadata } = row
  const details = (typeof metadata === 'string' ? parseJsonOr(metadata, {}) : metadata) as {
    readonly erasedUserId?: unknown
    readonly erasedEmail?: unknown
  } | null
  const account = details?.erasedUserId
  const address = details?.erasedEmail
  if (typeof account !== 'string' || account === '') return []
  return [
    {
      entry: String(row['id']),
      account,
      address: typeof address === 'string' && address !== '' ? address : undefined,
    },
  ]
}

/** Every erasure the audit log records, read a page at a time. */
const recordedErasures = async ({
  client,
  dialect,
}: DatabaseService): Promise<readonly RecordedErasure[]> => {
  let erasures: readonly RecordedErasure[] = []
  for (let after: string | undefined = ''; after !== undefined;) {
    const rows: ReadonlyArray<Record<string, unknown>> = await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT id, metadata FROM ${dialect.sql.systemTableRef('audit_log')}
          WHERE action = ${AUDIT_ACTIONS.ACCOUNT_DELETION_PURGED} AND id > ${after}
          ORDER BY id LIMIT ${ENTRIES_PAGE}`
    )
    erasures = [...erasures, ...rows.flatMap(erasureOf)]
    after = rows.length < ENTRIES_PAGE ? undefined : String(rows.at(-1)?.['id'])
  }
  return erasures
}

/** Raised when the accounts cannot vouch for who is gone: none is there at all. */
class NoAccountReadError extends Error {
  constructor() {
    super('no account was found, so none can be told erased')
    this.name = 'NoAccountReadError'
  }
}

/** Those of `ids` an account holds today. Rejects when the table holds no account at all. */
const accountsHeld = async (
  { client, dialect }: DatabaseService,
  ids: readonly string[]
): Promise<ReadonlySet<string>> => {
  const accounts = dialect.sql.authTableRef('user')
  const any = await executeRawOn(dialect.kind, client, sql`SELECT id FROM ${accounts} LIMIT 1`)
  if (any.length === 0) throw new NoAccountReadError()
  const found = await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      client,
      sql`SELECT id FROM ${accounts} WHERE CAST(id AS TEXT) IN (${inList(chunk)})`
    )
  )
  return new Set(found.flat().map((row) => String(row['id'])))
}

/** What one pass did. */
interface HeldErasures {
  readonly emptied: number
  readonly unlisted: number
}

/** Take each erased person's address out of the runs, older than her erasure, that list her. */
const unlistErased = async (
  database: DatabaseService,
  erasures: readonly RecordedErasure[]
): Promise<number> => {
  const addressed = erasures.flatMap(({ entry, address }) =>
    address === undefined ? [] : [{ entry, address, key: participantKey(address) }]
  )
  const listed = await keysHeld(
    database,
    PARTICIPANT_REF,
    addressed.map(({ key }) => key)
  )
  const counts = await inTurn(
    addressed.filter(({ key }) => listed.has(key)),
    ({ entry, address, key }) =>
      overPages(
        (after) =>
          settledRunsNaming(
            database,
            { name: PARTICIPANT_REF, key: (held) => sql`${held} = ${key}`, before: entry },
            after
          ),
        (runIds) =>
          inShortTransactions(database, runIds, (on, slice) =>
            takeParticipantOut(on, slice, address)
          )
      )
  )
  return counts.reduce((total, count) => total + count, 0)
}

/** Hold the erasures of accounts: the runs naming one, then those listing one's address. */
const holdAccountErasures = async (database: DatabaseService): Promise<HeldErasures> => {
  const naming = await holdsAny(database, ACCOUNT_REF)
  const listing = await holdsAny(database, PARTICIPANT_REF)
  if (!naming && !listing) return { emptied: 0, unlisted: 0 }
  const recorded = await recordedErasures(database)
  if (recorded.length === 0) return { emptied: 0, unlisted: 0 }
  const held = await accountsHeld(
    database,
    recorded.map((erasure) => erasure.account)
  )
  const erased = recorded.filter((erasure) => !held.has(erasure.account))
  const accounts = [...new Set(erased.map((erasure) => erasure.account))]
  return {
    emptied: await emptyRunsHolding(database, ACCOUNT_REF, accounts),
    unlisted: listing ? await unlistErased(database, erased) : 0,
  }
}

/** Those of the signers `keys` (`signerKey`) whose request's own evidence says erased. */
const erasedSigners = async (
  database: DatabaseService,
  keys: readonly string[]
): Promise<readonly string[]> => {
  const requests = [...new Set(keys.map((key) => key.slice(0, key.indexOf('/'))))]
  const events = await inTurn(chunksOf(requests), (chunk) =>
    readErasedEventsOn(database.client, database.dialect, chunk)
  )
  const erased = new Set(
    events.flat().flatMap(({ requestId, canonicalBytes }) => {
      const signer = parseCanonicalEvent(canonicalBytes)?.signer
      return signer === undefined ? [] : [signerKey(requestId, signer)]
    })
  )
  return keys.filter((key) => erased.has(key))
}

/** Hold the erasures of signers, as each signing request's own evidence records them. */
const holdSignerErasures = async (database: DatabaseService): Promise<number> => {
  let emptied = 0
  await overPages(
    (after) => indexedKeys(database, SIGNER_REF, after),
    async (keys) => {
      emptied += await emptyRunsHolding(database, SIGNER_REF, await erasedSigners(database, keys))
    }
  )
  return emptied
}

/** `step`, its failure logged with its cause and answered `otherwise`: the next pass tries again. */
const tolerating = async <A>(what: string, otherwise: A, step: () => Promise<A>): Promise<A> => {
  try {
    return await step()
  } catch (error) {
    logError(`[automation-run-erasures] ${what}; the next run sweep tries again`, error)
    return otherwise
  }
}

/** Empty what the run index says already: the runs of erased accounts, signers, then organisations. */
const holdKnownErasures = async (database: DatabaseService, app: RunPeopleApp): Promise<void> => {
  const accounts = await tolerating(
    'the runs naming erased accounts were left as they are',
    { emptied: 0, unlisted: 0 },
    () => holdAccountErasures(database)
  )
  const signed = await tolerating('the runs of erased signers were left as they are', 0, () =>
    holdSignerErasures(database)
  )
  if (servesOrganizations(app))
    await tolerating('the runs that read an erased organisation were left as they are', 0, () =>
      holdErasuresOfOrganizations(database)
    )
  const emptied = accounts.emptied + signed
  if (emptied + accounts.unlisted === 0) return
  logInfo(
    `[automation-run-erasures] Emptied ${String(emptied)} run(s) naming a person whose account was erased, and took an erased person's address out of ${String(accounts.unlisted)} run(s) listing her in a thread`
  )
}

/**
 * One pass over the run history (see the module header). Never rejects: each
 * part that fails is logged, changes nothing more, and is tried again by the
 * next pass.
 *
 * @param database - the database the runs, the accounts and the audit log are in.
 * @param app - the app, whose tables say which fields of a captured record hold people.
 */
export const holdErasuresOverRuns = async (
  database: DatabaseService,
  app: RunPeopleApp
): Promise<void> => {
  // What is already known goes first: indexing a long history takes its time.
  await holdKnownErasures(database, app)
  const indexed = await tolerating<number | undefined>(
    'indexing the runs of an earlier release failed',
    undefined,
    () => indexPeopleOfRuns(database, app)
  )
  if (indexed !== 0) await holdKnownErasures(database, app)
}
