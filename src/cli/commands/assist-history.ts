/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The History tab of one builder window: a checkpoint before each request
 * (kept across launches, `assist-checkpoints.ts`), each change, stop and return.
 *
 * A checkpoint keeps the app's configuration and each kind of thing's record
 * count. Going back returns the configuration only: records stay. Data of a
 * kind of thing or detail the checkpoint lacks is deleted, so a data-loss card
 * counts every loss first; otherwise a card counts the records recorded since
 * and says they stay, and the write waits for a yes bound to those counts. Undo
 * puts back what a change replaced while the file is still what it wrote. Both
 * meet the open-to-anyone card, and write through the guarded writer.
 */

import { createHash } from 'node:crypto'
import { relative } from 'node:path'
import { parseYamlContent } from '@/domain/models/app/app-content-parsing'
import { readAppParts, type EntityPart } from '@/domain/models/app/edit-operation-app-parts-service'
import { countAppRecords, type RecordCountTarget } from './app-prelude-record-counts'
import {
  EARLIER_CHECKPOINT,
  type CheckpointStore,
  type SavedCheckpoint,
} from './assist-checkpoints'
import { heldPlanOf } from './assist-consent'
import { writeContextOf } from './mcp-apps-write-context'
import { loadConfigGraph } from './mcp-config-graph'
import { buildConfigWriteOperations } from './mcp-config-write'
import { isHeldWrite, type HeldWrite, type HeldWriteContext } from './mcp-config-write-hold'
import type { ServedApp } from './mcp-apps-list'

/** One line of the History tab. */
export interface HistoryEntry {
  readonly id: string
  readonly at: string
  readonly text: string
  readonly kind: 'change' | 'checkpoint' | 'restore' | 'stopped' | 'sample-removed'
  readonly touchedData: boolean
  readonly canGoBack: boolean
}

interface Checkpoint {
  readonly configText: string
  readonly counts: Readonly<Record<string, number | null>>
  readonly earlier?: true // kept by an earlier window: going back to it always asks
}

/** A counted loss; `null` when it could not be counted. */
interface Loss {
  readonly what: string
  readonly count: number | null
}

/** What going back to a checkpoint needs or did. */
export type RestoreAnswer =
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'needs-consent'
      /**
       * `data-loss` when going back deletes data, `restore` when records only
       * stay, `open-to-anyone` when it opens records to anyone again.
       */
      readonly card: 'data-loss' | 'restore' | 'open-to-anyone'
      readonly planHash: string
      readonly losses: ReadonlyArray<Loss>
      /** The writer's mark of a held write back that sends records outside the app. */
      readonly sendsOutside?: boolean | undefined
    }
  | { readonly kind: 'restored' }
  | { readonly kind: 'refused'; readonly text: string }

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

const now = (): string => new Date().toISOString()

/** The app's configuration text and its kinds of thing, as the file holds them now. */
const readApp = async (
  app: ServedApp
): Promise<{ readonly text: string; readonly entities: readonly EntityPart[] } | undefined> => {
  if (app.configPath === undefined) return undefined
  const graph = await loadConfigGraph(app.configPath).catch(() => undefined)
  if (graph === undefined) return undefined
  return { text: graph.rootText, entities: readAppParts(graph.parsed).entities }
}

/** A configuration text as parsed, or nothing when it does not parse. */
const parsedText = (text: string): unknown => {
  try {
    return parseYamlContent(text, Bun.YAML)
  } catch {
    return undefined
  }
}

/** Why a write back did not happen: the person's yes it needs first, or a refusal. */
type NotWritten =
  | { readonly kind: 'held'; readonly held: HeldWrite }
  | { readonly kind: 'refused'; readonly text: string }

/**
 * Write `content` over the app's root file, refused when it changed since
 * `expectedText`; held, like any write of the builder, when it lets anyone see
 * a kind of thing (records or none yet) without the person's yes to that very
 * plan.
 */
const writeBack = async (
  app: ServedApp,
  expectedText: string,
  content: string,
  options: {
    readonly acknowledgeDataLoss: boolean
    readonly consentedPlanHash?: string | undefined
  }
): Promise<NotWritten | undefined> => {
  if (app.configPath === undefined)
    return { kind: 'refused', text: 'This app has no configuration to change.' }
  const context: HeldWriteContext = {
    ...writeContextOf(app, app.configPath),
    consentedPlanHash: options.consentedPlanHash,
    askEvenWhenEmpty: true,
    desktop: true,
  }
  const outcome = await buildConfigWriteOperations(context).writeFile({
    path: relative(app.folder, app.configPath),
    content,
    expectedSha: digest(expectedText),
    acknowledgeDataLoss: options.acknowledgeDataLoss,
  })
  if (outcome.kind === 'result' && isHeldWrite(outcome.payload))
    return { kind: 'held', held: outcome.payload }
  return outcome.kind === 'refused' ? { kind: 'refused', text: outcome.message } : undefined
}

/** What a window remembers between its frames. */
interface HistoryBook {
  entries: ReadonlyArray<HistoryEntry>
  /** The checkpoint of the request in progress, or of the last one. */
  latest: string | undefined
  readonly checkpoints: Map<string, Checkpoint>
  readonly changes: Map<string, { readonly before: string; readonly after: string }>
  /**
   * The plan a going back was allowed under, by the digest of the opening it
   * then met: the yes to that opening carries on the yes already given.
   */
  readonly followUps: Map<string, string>
  /** Where each checkpoint is kept across launches, once the window's transcript is open. */
  store: CheckpointStore | undefined
}

const addEntry = (
  book: HistoryBook,
  entry: Omit<HistoryEntry, 'id' | 'at'>,
  id: string = crypto.randomUUID()
): string => {
  book.entries = [...book.entries, { id, at: now(), ...entry }]
  return id
}

/** The records each kind of thing holds now, by stored name; `null` where not counted. */
const countsNow = async (
  app: ServedApp,
  entities: readonly EntityPart[]
): Promise<Readonly<Record<string, number | null>>> => {
  const env = writeContextOf(app, app.configPath ?? app.folder).env ?? process.env
  const counts = await countAppRecords(
    app.folder,
    env,
    entities.map((entity) => ({ table: entity.name }))
  )
  return Object.fromEntries(entities.map((entity, index) => [entity.name, counts[index] ?? null]))
}

/** The same kind of thing or detail in another version: by id when both carry one, else by name. */
const matches = (
  a: { readonly id: number | undefined; readonly name: string },
  b: { readonly id: number | undefined; readonly name: string }
): boolean => (a.id !== undefined && b.id !== undefined ? a.id === b.id : a.name === b.name)

/** A count worth a line on a card: unknown, or more than none. */
const counted = (loss: Loss): boolean => loss.count === null || loss.count > 0

/**
 * What going back would delete: the records of a kind of thing the checkpoint
 * does not have, and the values of a detail it does not have, each counted.
 */
const deletedByGoingBack = async (
  app: ServedApp,
  now: readonly EntityPart[],
  then: readonly EntityPart[]
): Promise<readonly Loss[]> => {
  const parts = now.flatMap((entity): ReadonlyArray<RecordCountTarget & { what: string }> => {
    const kept = then.find((old) => matches(old, entity))
    if (kept === undefined)
      return [{ table: entity.name, what: entity.display.toLowerCase(), column: undefined }]
    return entity.fields
      .filter((field) => !kept.fields.some((old) => matches(old, field)))
      .map((field) => ({
        table: entity.name,
        column: field.name,
        what: `${field.display.toLowerCase()} of ${entity.display.toLowerCase()}`,
      }))
  })
  const env = writeContextOf(app, app.configPath ?? app.folder).env ?? process.env
  const counts = await countAppRecords(app.folder, env, parts)
  return parts.map((part, index) => ({ what: part.what, count: counts[index] ?? null }))
}

/** The records recorded since the checkpoint in kinds of thing both versions have. */
const recordedSince = async (
  app: ServedApp,
  now: readonly EntityPart[],
  then: readonly EntityPart[],
  checkpoint: Checkpoint
): Promise<readonly Loss[]> => {
  const kept = now.filter((entity) => then.some((old) => matches(old, entity)))
  const counts = await countsNow(app, kept)
  return kept.map((entity) => {
    const nowCount = counts[entity.name] ?? null
    const thenCount = checkpoint.counts[entity.name] ?? 0
    return {
      what: entity.display.toLowerCase(),
      count: nowCount === null || thenCount === null ? null : Math.max(0, nowCount - thenCount),
    }
  })
}

/** What undoing a change did or needs. */
export type UndoAnswer =
  | { readonly kind: 'undone' }
  | { readonly kind: 'needs-consent'; readonly held: HeldWrite }
  | { readonly kind: 'refused'; readonly text: string }

/**
 * Put back what a change replaced, while the file is what it wrote; the
 * person's yes first when putting it back opens records to anyone.
 */
const undoChange = async (
  app: ServedApp,
  book: HistoryBook,
  changeId: string,
  consentedPlanHash: string | undefined
): Promise<UndoAnswer> => {
  const change = book.changes.get(changeId)
  if (change === undefined)
    return { kind: 'refused', text: 'That change is not one this window made.' }
  const read = await readApp(app)
  if (read?.text !== change.after)
    return {
      kind: 'refused',
      text: 'The app changed since, so this change cannot be undone on its own.',
    }
  const notWritten = await writeBack(app, change.after, change.before, {
    acknowledgeDataLoss: false,
    consentedPlanHash,
  })
  if (notWritten?.kind === 'held') return { kind: 'needs-consent', held: notWritten.held }
  if (notWritten !== undefined)
    return { kind: 'refused', text: 'The change could not be undone. Nothing was written.' }
  book.changes.delete(changeId)
  return { kind: 'undone' }
}

/** What going back asks about: its card, the counted losses and the plan's digest. */
const restorePlan = async (
  app: ServedApp,
  read: { readonly text: string; readonly entities: readonly EntityPart[] },
  checkpointId: string,
  checkpoint: Checkpoint
) => {
  const then = readAppParts(parsedText(checkpoint.configText)).entities
  const deleted = (await deletedByGoingBack(app, read.entities, then)).filter(counted)
  const since = (await recordedSince(app, read.entities, then, checkpoint)).filter(counted)
  const card = deleted.length > 0 ? ('data-loss' as const) : ('restore' as const)
  const losses = deleted.length > 0 ? deleted : since
  const planHash = digest(
    `${digest(read.text)}\n${checkpointId}\n${card}\n${JSON.stringify(losses)}`
  )
  const asks = losses.length > 0 || checkpoint.earlier === true
  return { card, losses, planHash, deletes: deleted.length > 0, asks }
}

/**
 * Go back to a checkpoint, asking first when data would go or records were
 * recorded since, then when it opens records to anyone: the yes to that
 * second card carries on the first.
 */
const restoreCheckpoint = async (
  app: ServedApp,
  book: HistoryBook,
  checkpointId: string,
  consentedPlanHash: string | undefined
): Promise<RestoreAnswer> => {
  const checkpoint = book.checkpoints.get(checkpointId)
  if (checkpoint === undefined) return { kind: 'unknown' }
  const read = await readApp(app)
  if (read === undefined) return { kind: 'refused', text: 'The app could not be read.' }
  const plan = await restorePlan(app, read, checkpointId, checkpoint)
  const { card, losses, planHash, deletes } = plan
  const consent = consentedPlanHash ?? ''
  const allowed = consent === planHash || book.followUps.get(consent) === planHash
  if (plan.asks && !allowed) return { kind: 'needs-consent', card, planHash, losses }
  const notWritten = await writeBack(app, read.text, checkpoint.configText, {
    acknowledgeDataLoss: deletes,
    consentedPlanHash,
  })
  if (notWritten?.kind === 'held') {
    book.followUps.set(notWritten.held.planHash, planHash)
    return { kind: 'needs-consent', card: 'open-to-anyone', ...heldPlanOf(notWritten.held) }
  }
  if (notWritten !== undefined)
    return { kind: 'refused', text: 'Going back was refused. Nothing was written.' }
  addEntry(book, {
    text: 'Went back to a checkpoint',
    kind: 'restore',
    touchedData: false,
    canGoBack: false,
  })
  return { kind: 'restored' }
}

/** Keep each checkpoint in `store`, listing first those earlier windows kept. */
const adopt = (book: HistoryBook, store: CheckpointStore, saved: readonly SavedCheckpoint[]) => {
  book.store = store
  saved.forEach(({ id, configText, counts }) =>
    book.checkpoints.set(id, { configText, counts, earlier: true })
  )
  const listed = saved.map(({ id, at, text }) => ({ id, at, text, ...EARLIER_CHECKPOINT }))
  book.entries = [...listed, ...book.entries]
}

/** The History tab of one window. */
export const createHistory = (app: ServedApp) => {
  const book: HistoryBook = {
    entries: [],
    latest: undefined,
    checkpoints: new Map(),
    changes: new Map(),
    followUps: new Map(),
    store: undefined,
  }
  return {
    entries: (): ReadonlyArray<HistoryEntry> => book.entries.toReversed(),

    /** Keep how the app is before a request; its id, when the app could be read. */
    checkpoint: async (request: string): Promise<string | undefined> => {
      const read = await readApp(app)
      if (read === undefined) return undefined
      const counts = await countsNow(app, read.entities)
      const id = addEntry(book, {
        text: `Before: ${request}`.slice(0, 500),
        kind: 'checkpoint',
        touchedData: false,
        canGoBack: true,
      })
      book.checkpoints.set(id, { configText: read.text, counts })
      book.latest = id
      const { at, text } = book.entries.at(-1) ?? { at: now(), text: request }
      await book.store?.save({ id, at, text, configText: read.text, counts })
      return id
    },

    adopt: (store: CheckpointStore, saved: readonly SavedCheckpoint[]) => adopt(book, store, saved),

    /** Whether the checkpoint `id` is kept, so a change card may go back to it. */
    keeps: (id: string): boolean => book.checkpoints.has(id),

    /** The app as the last checkpoint kept it, as parsed: its labels word a card. */
    namesAsOf: (): unknown => {
      const kept = book.latest === undefined ? undefined : book.checkpoints.get(book.latest)
      return kept === undefined ? undefined : parsedText(kept.configText)
    },

    /** The configuration text as it is now, to remember what a change replaced. */
    configText: async (): Promise<string | undefined> => (await readApp(app))?.text,

    change: (changeId: string, text: string, before: string, after: string): void => {
      book.changes.set(changeId, { before, after })
      addEntry(book, { text, kind: 'change', touchedData: false, canGoBack: false }, changeId)
    },

    stopped: (text: string): void => {
      addEntry(book, { text, kind: 'stopped', touchedData: false, canGoBack: false })
    },

    undo: async (changeId: string, consentedPlanHash?: string): Promise<UndoAnswer> =>
      undoChange(app, book, changeId, consentedPlanHash),

    restore: async (checkpointId: string, consentedPlanHash?: string): Promise<RestoreAnswer> =>
      restoreCheckpoint(app, book, checkpointId, consentedPlanHash),
  }
}

/** The History tab of one window. */
export type History = ReturnType<typeof createHistory>
