/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Going back to before one change: the app put back as it was then, asked
 * first every time, in one write or none.
 *
 * It returns the configuration only: records stay. A kind of thing that holds
 * records is never deleted by going back: it is refused at once with their
 * number, for no yes could make the database drop them. The values a detail
 * would lose are counted on a data-loss card, and the files put back after the
 * yes let them go (`assist-history-letting-go.ts`); otherwise the card counts
 * the records recorded since and says they stay, or says that no record is lost.
 * The values the changes gone over had taken go back in the records after it;
 * those no copy holds are named on the card (`assist-history-returning.ts`). The
 * yes is bound to all of that, to every file and to how many later changes go too.
 *
 * It meets the guarded writer's bounds before anything is asked: a file of a
 * hidden folder or a protected place, a link leading out of the project, an app
 * that would not load are refused then. A going back that opens records to
 * anyone, sends some outside the app or brings back an automation that acts by
 * itself is asked about on a card of its own: the only one when no record is
 * at stake, else the one after, whose yes carries on the first.
 */

import { createHash } from 'node:crypto'
import { wordsOfLoss } from '@/domain/models/app/edit-operation-loss-words-service'
import { readHeldTables, type TakenByWrite } from './app-prelude-dropped-data'
import {
  entitiesWith,
  madeNow,
  pointNow,
  readApp,
  type AppNow,
  type AppPoint,
} from './assist-history-app'
import { goingBack, takesSomebodysWork, type PutBack } from './assist-history-created'
import { lettingGo } from './assist-history-letting-go'
import {
  counted,
  deletedByGoingBack,
  earlierDeleted,
  keptRecords,
  recordedSince,
  type KeptRecords,
  type Loss,
} from './assist-history-losses'
import {
  notReturned,
  returningValues,
  type LineGoneOver,
  type ReturningValues,
  type TakenOfLine,
} from './assist-history-returning'
import { judgeBack, plannedBack, writeBack } from './assist-history-write-back'
import { writeContextOf } from './mcp-apps-write-context'
import { heldFindingsOf, type HeldFindings } from './mcp-config-write-hold-findings'
import { plannedText } from './mcp-config-write-plan'
import type { ServedApp } from './mcp-apps-list'
import type { HeldWrite } from './mcp-config-write-hold'
import type { EntityPart } from '@/domain/models/app/edit-operation-app-parts-service'

/**
 * The card a going back asks on: `data-loss` when data goes, `restore` when
 * nothing does, and a card of its own for what the app would open to anyone,
 * send outside or do by itself again.
 */
export type GoingBackCard = 'data-loss' | 'restore' | 'open-to-anyone' | 'send-outside'

/** What going back needs or did. */
export type GoingBackAnswer =
  | {
      readonly kind: 'needs-consent'
      readonly card: GoingBackCard
      readonly planHash: string
      readonly losses: ReadonlyArray<Loss>
      /** The values the changes gone over took that nothing can bring back whole. */
      readonly missing: readonly Loss[]
      /** How many later changes go too: none when the app is already as it was. */
      readonly later: number
      /** On a card of its own, what the app would open, send or do by itself again. */
      readonly found?: HeldFindings | undefined
    }
  | {
      readonly kind: 'written'
      /** How the app was just before, which this going back can itself be gone back to. */
      readonly from: AppPoint | undefined
      readonly deletedData: boolean
      /** The values this going back took itself. */
      readonly taken: TakenByWrite | undefined
      /** What the lines gone over said they took, now back in the records or told as lost. */
      readonly settled: readonly TakenOfLine[]
      /** The values that are not back yet, counted: their copy is kept for the next going back. */
      readonly pending: readonly Loss[]
    }
  /**
   * `changed` when a file it would take away was changed by somebody since;
   * `not-allowed` when no yes could make the app take it.
   */
  | {
      readonly kind: 'refused'
      readonly why: 'unreadable' | 'changed' | 'not-allowed'
    }
  /** The records of the kinds of thing it would delete, which the app keeps. */
  | {
      readonly kind: 'refused'
      readonly why: 'holds-records'
      readonly kept: readonly KeptRecords[]
    }

/** Why a going back is refused. */
export type GoingBackRefused = Extract<GoingBackAnswer, { readonly kind: 'refused' }>

/** One going back asked for. */
export interface GoingBackRequest {
  readonly id: string
  readonly point: AppPoint
  /** How many later changes go too. */
  readonly later: number
  /** The line gone back on, then each later one, with what its change took. */
  readonly over: readonly LineGoneOver[]
  /** The plan the person's yes allows, when this carries one. */
  readonly consentedPlanHash: string | undefined
  /**
   * The plan a card of its own followed, by that card's plan: a yes to it
   * carries on the going back it came from.
   */
  readonly followUps: Map<string, string>
  /**
   * Called just before the files are written, and waited for: how the app is,
   * whether data goes, and the values this going back takes.
   */
  readonly starting: (from: AppPoint, touchedData: boolean, taken: TakenByWrite) => Promise<void>
}

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** What going back costs, counted; nothing when the app would not load once gone back. */
const costOf = async (app: ServedApp, read: AppNow, point: AppPoint) => {
  const then = await entitiesWith(app, point.files)
  if (then === undefined) return undefined
  const deleted = (await deletedByGoingBack(app, read.entities, then)).filter(counted)
  const leaves = [...new Set(deleted.flatMap((loss) => loss.leaves ?? []))]
  const lost = deleted.filter((loss) => loss.blank !== true)
  if (lost.length > 0)
    return {
      then,
      losses: lost.map((loss): Loss => ({ ...wordsOfLoss(loss), count: loss.count })),
      deletes: true,
      leaves,
    }
  const since = (await recordedSince(app, read.entities, then, point.counts)).filter(counted)
  return { then, losses: since, deletes: false, leaves }
}

/** The card of its own a hold is asked on; none when going back's own card says enough. */
const cardOfHold = ({ sent, run, opened }: HeldFindings): GoingBackCard | undefined => {
  if (sent.length > 0) return 'send-outside'
  if (opened.length > 0) return 'open-to-anyone'
  return run.length > 0 ? 'data-loss' : undefined
}

/** Whether the person's yes is to the plan `planHash`, or to the card that followed it. */
const allows = ({ consentedPlanHash, followUps }: GoingBackRequest, planHash: string): boolean =>
  consentedPlanHash !== undefined &&
  (consentedPlanHash === planHash || followUps.get(consentedPlanHash) === planHash)

/** A going back read and judged: what it writes, what it costs and what holds it. */
interface JudgedBack {
  readonly read: AppNow
  readonly earlier: PutBack
  readonly losses: readonly Loss[]
  readonly deletes: boolean
  /** Every detail the card names or needs leave for: a yes covers those alone. */
  readonly covered: readonly string[]
  readonly held: HeldWrite | undefined
  readonly returning: ReturningValues
}

/** What a refusal of the guarded writer answers: the records in the way, when there are some. */
const refusedBack = async (
  app: ServedApp,
  read: AppNow,
  then: readonly EntityPart[],
  byDatabase: boolean
): Promise<GoingBackRefused> => {
  const kept = byDatabase ? await keptRecords(app, read.entities, then) : []
  return kept.length > 0
    ? { kind: 'refused', why: 'holds-records', kept }
    : { kind: 'refused', why: 'not-allowed' }
}

/** What the database of `app` holds: a change it has not taken yet is not in it. */
const heldTablesOf = async (app: ServedApp) =>
  readHeldTables(writeContextOf(app, app.configPath ?? app.folder))

const judge = async (
  app: ServedApp,
  { point, over }: GoingBackRequest
): Promise<JudgedBack | GoingBackRefused> => {
  const made = await madeNow(app)
  const read = await readApp(app, { ...made, ...point.files })
  if (read === undefined) return { kind: 'refused', why: 'unreadable' }
  const back = goingBack(point, made)
  if (takesSomebodysWork(back.removed, read.files, made)) return { kind: 'refused', why: 'changed' }
  const cost = await costOf(app, read, point)
  if (cost === undefined) return { kind: 'refused', why: 'not-allowed' }
  const { then } = cost
  const earlier = await lettingGo(app, back, cost.leaves)
  const { covered, ...also } = await earlierDeleted(
    app,
    read.entities,
    plannedBack(earlier, read.files)
  )
  const deletes = cost.deletes || also.unasked
  const losses = deletes ? [...(cost.deletes ? cost.losses : []), ...also.losses] : cost.losses
  const met = await judgeBack(app, { now: read.files, earlier, covered })
  if (met?.kind === 'refused') return refusedBack(app, read, then, met.byDatabase)
  const returning = await returningValues(read.entities, then, over, await heldTablesOf(app))
  return { read, earlier, losses, deletes, covered, held: met?.held, returning }
}

/** The plan the person says yes to: a yes to another state of the app, or to other counts, is none. */
const planHashOf = (
  { id, later }: GoingBackRequest,
  { read, earlier, losses, deletes, held, returning }: JudgedBack
): string => {
  const written = plannedText(plannedBack(earlier, read.files))
  const { missing } = returning
  return digest(JSON.stringify([id, deletes, written, losses, later, missing, held?.planHash]))
}

/** The card to ask on before going back; none once the person allowed it all. */
const cardToAsk = (
  request: GoingBackRequest,
  judged: JudgedBack
): Extract<GoingBackAnswer, { readonly kind: 'needs-consent' }> | undefined => {
  const { losses, deletes, held } = judged
  const { missing } = judged.returning
  const later = plannedBack(judged.earlier, judged.read.files).length === 0 ? 0 : request.later
  const planHash = planHashOf(request, judged)
  const allowed = allows(request, planHash)
  const found = held === undefined ? undefined : heldFindingsOf(held)
  const ownCard = found === undefined ? undefined : cardOfHold(found)
  if (held !== undefined && ownCard !== undefined) {
    const isNext = allowed ? request.consentedPlanHash !== held.planHash : losses.length === 0
    if (isNext) {
      request.followUps.set(held.planHash, planHash)
      const { planHash: heldPlan, losses: named } = held
      const card = { card: ownCard, planHash: heldPlan, losses: named, missing, later, found }
      return { kind: 'needs-consent', ...card }
    }
  }
  if (allowed) return undefined
  const card = deletes ? 'data-loss' : 'restore'
  return { kind: 'needs-consent', card, planHash, losses, missing, later }
}

/**
 * Why a going back the person allowed is refused: records may have been added
 * since it was judged. One that now takes something else is asked again.
 */
const refusedAfterYes = async (
  app: ServedApp,
  request: GoingBackRequest
): Promise<Extract<GoingBackAnswer, { readonly kind: 'refused' | 'needs-consent' }>> => {
  const again = await judge(app, request)
  if ('kind' in again) return again
  return cardToAsk(request, again) ?? { kind: 'refused', why: 'not-allowed' }
}

/** Go back to `request.point`, or answer what the person must allow first. */
export const goBack = async (
  app: ServedApp,
  request: GoingBackRequest
): Promise<GoingBackAnswer> => {
  const judged = await judge(app, request)
  if ('kind' in judged) return judged
  const asked = cardToAsk(request, judged)
  if (asked !== undefined) return asked
  const { read, earlier, deletes, covered, held, returning } = judged
  const from = await pointNow(app)
  const { values, told } = returning
  const back = { now: read.files, earlier, covered, values }
  const done = await writeBack(app, back, held?.planHash, async (taken) => {
    if (from !== undefined) await request.starting(from, deletes, taken)
  })
  // The app changed between the two readings: asked again, about what it is now.
  if (done.kind === 'held') return goBack(app, { ...request, consentedPlanHash: undefined })
  if (done.kind === 'refused') return refusedAfterYes(app, request)
  const settled = [...told, ...done.returned.map(({ line, taken }) => ({ line, taken }))]
  const pending = notReturned(values, done.returned)
  return { kind: 'written', from, deletedData: deletes, taken: done.taken, settled, pending }
}
