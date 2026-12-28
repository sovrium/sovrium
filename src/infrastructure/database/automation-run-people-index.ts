/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Indexing, once, the runs that never wrote who their trigger names: a run
 * recorded by an earlier release, or one a stop cut short.
 *
 * A run writes the people its trigger names beside the records it read, as it
 * ends or starts to wait, and marks itself (`automation-run-refs.ts`). This pass
 * reads the runs without that mark, oldest first, writes what they name and
 * marks them, so each is read once in its life. The history is read a page at a
 * time outside any transaction, and each few runs are written in a short one of
 * their own (`short-transactions.ts`): neither a request nor another write waits
 * for the pass, and a stop, or a failure, leaves the runs it had not marked for
 * the next one. Two passes at once write the same entries, once.
 *
 * A run another run fed (a call, a failure handler) holds what that run handed
 * it, so it takes the people that run names too, followed through its relay.
 * One whose feeder has not ended, or is not indexed yet, is tried again at the
 * end of the pass, then by a later one. A run that is itself still going is
 * left: it writes its own index when it ends. A run that keeps no trigger data
 * names nobody.
 *
 * The pass over the whole history looks at every run. The one before an erasure
 * goes on from the place the history is indexed up to
 * (`automation-run-index-place.ts`), as far as a bound.
 */

import { sql } from 'drizzle-orm'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  ACCOUNT_REF,
  INDEXED_REF,
  namingRefsOf,
  PARTICIPANT_REF,
  personFieldsOfRun,
  SIGNER_REF,
  type RunPeopleApp,
} from '@/domain/models/app/automations/run-named-people-service'
import { parseRelay } from '@/domain/models/app/automations/run-relay-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logWarning } from '@/infrastructure/logging/logger'
import { waitingRunsUnindexed } from './account-purge-waiting-runs'
import { forgetErasedReadsOf } from './automation-run-cut-organizations'
import {
  countRunsBeyond,
  indexedUpTo,
  markIndexedUpTo,
  pageOfRuns,
  RUN_UNDER_WAY,
  type PagedRun,
  type RunPlace,
} from './automation-run-index-place'
import { inPacedSlices, newPace, pacedTransaction, yieldToEventLoop } from './short-transactions'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { DatabaseService, TransactionOn } from './drizzle/layer'
import type { Pace } from './short-transactions'
import type { RecordRef } from '@/domain/models/app/automations/run-record-refs-service'

/** A run without the mark, as the pass reads it. */
interface UnindexedRun {
  readonly id: string
  /** Who its own trigger names. */
  readonly named: readonly RecordRef[]
  /** The run that handed it its trigger data, when one did. */
  readonly feeder: string | undefined
}

/** A JSON column as stored: parsed on SQLite, where it is text. */
export const storedJson = (value: unknown): unknown =>
  typeof value === 'string' ? parseJsonOr(value, value) : value

const feederOf = (relay: unknown): string | undefined => {
  const parsed = parseRelay(storedJson(relay))
  return parsed !== undefined && 'run' in parsed ? parsed.run : undefined
}

/**
 * Who the trigger of a stored run names, its captured record read by the table
 * its trigger entry reads today. A run that cannot be read names nobody: it is
 * logged by its id and marked as the others are, so it is reported once and
 * holds back no run after it.
 */
const namedBy = (
  app: RunPeopleApp,
  row: Readonly<Record<string, unknown>>
): readonly RecordRef[] => {
  try {
    const { automation, trigger_name: trigger } = row
    const personFields = personFieldsOfRun(app, {
      automationName: typeof automation === 'string' ? automation : undefined,
      triggerName: typeof trigger === 'string' ? trigger : undefined,
    })
    return namingRefsOf(storedJson(row['trigger_data']), personFields)
  } catch (error) {
    logWarning(
      '[automation-run-people-index] the trigger data of a run could not be read, so the run is indexed as naming nobody',
      { run: String(row['id']), 'error.class': error instanceof Error ? error.name : typeof error }
    )
    return []
  }
}

/** The runs `ids` with whom their triggers name, in that order. */
const readRuns = async (
  { client, dialect }: DatabaseService,
  app: RunPeopleApp,
  ids: readonly string[]
): Promise<readonly UnindexedRun[]> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT r.id, r.trigger_data, r.relay, r.trigger_name, d.name AS automation
        FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
        LEFT JOIN ${dialect.sql.systemTableRef('automation_definitions')} AS d ON d.id = r.automation_id
        WHERE r.id IN (${inList(ids)}) AND r.trigger_data IS NOT NULL`
  )
  return rows.map((row) => ({
    id: String(row['id']),
    named: namedBy(app, row),
    feeder: feederOf(row['relay']),
  }))
}

/** What the runs that fed a slice from outside it say: who they name, and which cannot say yet. */
interface Feeders {
  readonly people: ReadonlyMap<string, readonly RecordRef[]>
  /** Still going, or keeping trigger data nobody indexed yet. */
  readonly unread: ReadonlySet<string>
}

const readFeeders = async (
  { client, dialect }: DatabaseService,
  ids: readonly string[]
): Promise<Feeders> => {
  const found = await inTurn(chunksOf(ids), async (chunk) => ({
    refs: await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT run_id, table_name, record_id FROM ${dialect.sql.systemTableRef('automation_run_refs')}
          WHERE run_id IN (${inList(chunk)}) AND table_name IN (${inList([ACCOUNT_REF, SIGNER_REF, PARTICIPANT_REF])})`
    ),
    unread: await executeRawOn(
      dialect.kind,
      client,
      sql`SELECT r.id FROM ${dialect.sql.systemTableRef('automation_runs')} AS r
          WHERE r.id IN (${inList(chunk)}) AND (r.status IN (${inList(RUN_UNDER_WAY)})
            OR (r.trigger_data IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS m
              WHERE m.run_id = r.id AND m.table_name = ${INDEXED_REF})))`
    ),
  }))
  const refs = found.flatMap((part) => part.refs)
  return {
    people: new Map(
      [...Map.groupBy(refs, (row) => String(row['run_id']))].map(([run, rows]) => [
        run,
        rows.map((row) => ({
          table: String(row['table_name']),
          record: String(row['record_id']),
        })),
      ])
    ),
    unread: new Set(found.flatMap((part) => part.unread).map((row) => String(row['id']))),
  }
}

/** `refs`, each once. */
const distinct = (refs: readonly RecordRef[]): readonly RecordRef[] => [
  ...new Map(refs.map((ref) => [`${ref.table} ${ref.record}`, ref])).values(),
]

/**
 * Who each run of the slice names: its own trigger's people, then those of the
 * run that fed it, through the slice as far as it goes. A run whose feeder
 * cannot say yet, or waits for one that cannot, is left out.
 */
const peopleOfSlice = (
  slice: readonly UnindexedRun[],
  feeders: Feeders
): ReadonlyMap<string, readonly RecordRef[]> => {
  const byId = new Map(slice.map((run) => [run.id, run]))
  const peopleOf = (
    run: UnindexedRun,
    seen: ReadonlySet<string>
  ): readonly RecordRef[] | undefined => {
    const own = run.named
    if (run.feeder === undefined || seen.has(run.feeder)) return own
    const inSlice = byId.get(run.feeder)
    if (inSlice === undefined) {
      if (feeders.unread.has(run.feeder)) return undefined
      return [...own, ...(feeders.people.get(run.feeder) ?? [])]
    }
    const handed = peopleOf(inSlice, new Set([...seen, run.id]))
    return handed === undefined ? undefined : distinct([...own, ...handed])
  }
  return new Map(
    slice.flatMap((run) => {
      const people = peopleOf(run, new Set([run.id]))
      return people === undefined ? [] : [[run.id, people] as const]
    })
  )
}

/**
 * Write what the runs of `people` name and mark them, those deleted since they
 * were read left out: their rows are held so none goes before its entries.
 */
const writeIndex = async (
  { tx, dialect }: TransactionOn,
  people: ReadonlyMap<string, readonly RecordRef[]>
): Promise<void> => {
  const held = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id IN (${inList([...people.keys()])})${
      // SQLite has no row locks and a single writer: nothing to take.
      dialect.sql.singleWriter ? sql`` : sql` ORDER BY id COLLATE "C" FOR KEY SHARE`
    }`
  )
  const rows = held.flatMap((row) => {
    const run = String(row['id'])
    return [...(people.get(run) ?? []), { table: INDEXED_REF, record: '' }].map((ref) => ({
      run,
      ...ref,
    }))
  })
  await inTurn(chunksOf(rows), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`INSERT INTO ${dialect.sql.systemTableRef('automation_run_refs')} (run_id, table_name, record_id)
          VALUES ${sql.join(
            chunk.map((row) => sql`(${row.run}, ${row.table}, ${row.record})`),
            sql`, `
          )} ON CONFLICT DO NOTHING`
    )
  )
}

/** One pass's own state: what it reads by, and the size its slices came to. */
interface Pass {
  readonly database: DatabaseService
  readonly app: RunPeopleApp
  readonly pace: Pace
}

/** Index the runs `ids`; answers those left for later, their feeder having nothing to say yet. */
const indexRuns = async (
  { database, app, pace }: Pass,
  ids: readonly string[]
): Promise<readonly string[]> => {
  let waiting: readonly string[] = []
  await inPacedSlices(ids, pace, async (slice) => {
    const runs = await readRuns(database, app, slice)
    const inSlice = new Set(runs.map((run) => run.id))
    const outside = runs.flatMap(({ feeder }) =>
      feeder === undefined || inSlice.has(feeder) ? [] : [feeder]
    )
    const people = peopleOfSlice(runs, await readFeeders(database, [...new Set(outside)]))
    waiting = [...waiting, ...runs.flatMap((run) => (people.has(run.id) ? [] : [run.id]))]
    if (people.size === 0) return
    await yieldToEventLoop()
    await pacedTransaction(database, pace, [...people.keys()], async (on, ids) => {
      if (servesOrganizations(app)) await forgetErasedReadsOf(on, ids)
      await writeIndex(on, people)
    })
  })
  return waiting
}

/** Index `waiting` again for as long as one of them can be; answers how many were. */
const indexWaiting = async (pass: Pass, waiting: readonly string[]): Promise<number> => {
  if (waiting.length === 0) return 0
  const still = await indexRuns(pass, waiting)
  return still.length === waiting.length
    ? 0
    : waiting.length - still.length + (await indexWaiting(pass, still))
}

/** The last run of `page` before the first that is not `settled`. */
const lastSettled = (
  page: readonly PagedRun[],
  settled: (run: PagedRun) => boolean
): PagedRun | undefined => {
  const first = page.findIndex((run) => !settled(run))
  return first === -1 ? page.at(-1) : page[first - 1]
}

/** Where a walk over the history stands, between two pages. */
interface Standing {
  /** The last run read; the next page starts after it. */
  readonly after: RunPlace | undefined
  /** Whether every run read so far is indexed, or needs nothing. */
  readonly unbroken: boolean
  /** The last run up to which that holds. */
  readonly upTo: RunPlace | undefined
  /** How many due runs were read. */
  readonly read: number
  /** Those of them left, their feeder having nothing to say yet. */
  readonly waiting: readonly string[]
  readonly ended: boolean
}

/**
 * Index what the next page holds. The place the history is indexed up to moves
 * on with a page that wrote something, so a stop costs the next erasure one page.
 */
const walkPage = async (pass: Pass, from: Standing): Promise<Standing> => {
  const page = await pageOfRuns(pass.database, from.after)
  const due = page.runs.flatMap((run) => (run.state === 'due' ? [run.id] : []))
  const left = await indexRuns(pass, due)
  const leftIds = new Set(left)
  const reached = from.unbroken
    ? lastSettled(page.runs, (run) => run.state !== 'going' && !leftIds.has(run.id))
    : undefined
  if (due.length > 0 && reached !== undefined) await markIndexedUpTo(pass.database, reached)
  await yieldToEventLoop()
  const last = page.runs.at(-1)
  return {
    after: last ?? from.after,
    unbroken: from.unbroken && (last === undefined || reached?.id === last.id),
    upTo: reached ?? from.upTo,
    read: from.read + due.length,
    waiting: [...from.waiting, ...left],
    ended: page.last,
  }
}

/** How far a walk goes. */
interface Bounds {
  readonly pages: number
  readonly runs: number
}

/** Walk the history after `from`, indexing what is due, to its end or to `bounds`. */
const walk = async (
  pass: Pass,
  from: RunPlace | undefined,
  bounds: Bounds
): Promise<{
  readonly indexed: number
  /** Where a bounded walk stopped short of the end. */
  readonly stoppedAt: RunPlace | undefined
}> => {
  const start = { after: from, unbroken: true, upTo: undefined, read: 0, waiting: [], ended: false }
  let at: Standing = start
  for (let pages = 0; !at.ended && pages < bounds.pages && at.read < bounds.runs; pages += 1)
    at = await walkPage(pass, at)
  if (at.upTo !== undefined) await markIndexedUpTo(pass.database, at.upTo)
  const later = at.ended ? await indexWaiting(pass, at.waiting) : 0
  return {
    indexed: at.read - at.waiting.length + later,
    stoppedAt: at.ended ? undefined : at.after,
  }
}

/**
 * Index every run of the history without the mark. Rejects when a slice fails:
 * what the ones before it marked stays marked.
 *
 * @returns how many runs were indexed.
 */
export const indexPeopleOfRuns = async (
  database: DatabaseService,
  app: RunPeopleApp
): Promise<number> => {
  const everything = { pages: Number.POSITIVE_INFINITY, runs: Number.POSITIVE_INFINITY }
  return (await walk({ database, app, pace: newPace() }, undefined, everything)).indexed
}

/** How far the pass before an erasure goes: enough for a day's runs, in a second or two. */
const BEFORE_ERASURE: Bounds = { pages: 10, runs: 5000 }

/**
 * Index the runs that wait, wherever they are in the history: an erasure closes
 * those as it passes. Then those after the place it is indexed up to, as far as
 * {@link BEFORE_ERASURE}.
 *
 * @returns how many runs come after where it stopped: none once it reached the end.
 */
export const indexPeopleBeforeErasure = async (
  database: DatabaseService,
  app: RunPeopleApp
): Promise<number> => {
  const pass = { database, app, pace: newPace() }
  await indexRuns(pass, await waitingRunsUnindexed(database))
  const { stoppedAt } = await walk(pass, await indexedUpTo(database), BEFORE_ERASURE)
  return stoppedAt === undefined ? 0 : countRunsBeyond(database, stoppedAt)
}
