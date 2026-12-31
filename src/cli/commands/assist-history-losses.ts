/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What going back to before a change costs, counted in the app's database: the
 * records and values it deletes, those of the trash included, the records that
 * keep their kind of thing in the app, and the records added since, which stay.
 * All but those of a refusal are counted, however many the app holds.
 */

import {
  singularDisplayOf,
  type EntityPart,
} from '@/domain/models/app/edit-operation-app-parts-service'
import {
  heldIn,
  sameDetails,
  valuesWords,
  type HeldDetail,
} from '@/domain/models/app/edit-operation-leaving-values-service'
import {
  lostInPart,
  wordsOfLoss,
  type LossWords,
} from '@/domain/models/app/edit-operation-loss-words-service'
import { isWorkedOut, pairKinds } from '@/domain/models/app/tables/identity-pairing-service'
import { lossesToCount, valueChangeOf } from '@/domain/models/app/tables/value-change-service'
import { countAppRecords, type RecordCountTarget } from './app-prelude-record-counts'
import { readAppTakenTables } from './app-prelude-stored-names'
import { writeContextOf } from './mcp-apps-write-context'
import { earlierLosses } from './mcp-config-write-last-taken'
import type { ServedApp } from './mcp-apps-list'
import type { PlannedFile } from './mcp-config-write-plan'

/** A counted loss; `null` when it could not be counted. */
export interface Loss extends LossWords {
  readonly count: number | null
  /** Set for values that keep a part: the nearest the detail holds stays, or comes back. */
  readonly inPart?: true | undefined
}

/** What going back would delete, counted. */
export interface DeletedData extends Loss {
  /** For the values of a detail, the kind of thing they leave, by its name once gone back. */
  readonly leaves?: string | undefined
  /** Whatever the detail holds, blank text too: it needs leave to go, and is no loss by itself. */
  readonly blank?: true | undefined
}

/** The records that keep a kind of thing in the app, and how many of them are in the trash. */
export interface KeptRecords extends Loss {
  readonly trashed: number
}

/** The records each kind of thing holds now, by stored name; `null` where not counted. */
export const countsNow = async (
  app: ServedApp,
  entities: readonly EntityPart[]
): Promise<Readonly<Record<string, number | null>>> => {
  const env = writeContextOf(app, app.configPath ?? app.folder).env ?? process.env
  const counts = await countAppRecords(
    app.folder,
    env,
    entities.map((entity) => ({ table: entity.name, tableId: entity.id, exact: true as const }))
  )
  return Object.fromEntries(entities.map((entity, index) => [entity.name, counts[index] ?? null]))
}

/** A count worth a line on a card: unknown, or more than none. */
export const counted = (loss: Loss): boolean => loss.count === null || loss.count > 0

type DeletedPart = RecordCountTarget & LossWords & Pick<DeletedData, 'leaves' | 'blank'>

/** One detail of the app as it is now, with where its database holds it and what the app was then. */
interface DetailNow {
  readonly entity: EntityPart
  readonly field: EntityPart['fields'][number]
  readonly held: HeldDetail | undefined
  readonly kept: EntityPart
  /** The same detail then; nothing when the app did not have it. */
  readonly old: EntityPart['fields'][number] | undefined
}

/** What going back takes from one detail of a kind of thing it keeps, `now` being all the app has. */
const partsOfDetail = (
  { entity, field, held, kept, old }: DetailNow,
  now: readonly EntityPart[]
): readonly DeletedPart[] => {
  // The database never took it: nothing of it is there to go.
  if (held === undefined) return []
  const part = {
    table: held.table,
    tableId: entity.id,
    column: held.column,
    trashed: true as const,
    exact: true as const,
    what: valuesWords(entity, field, now),
    leaves: kept.name,
  }
  // One worked out from others is no loss: the version left is kept, and works it out again.
  if (old === undefined)
    return [
      ...(isWorkedOut(field.raw) ? [] : [{ ...part, written: true as const }]),
      { ...part, blank: true },
    ]
  if (valueChangeOf(field.raw, old.raw) === undefined) return []
  const change = { before: held.shape, after: old.raw }
  return [
    ...lossesToCount(change.before, change.after).map((that) => ({
      ...part,
      ...(that === 'inPart' ? lostInPart(part) : {}),
      changing: { ...change, that },
    })),
    { ...part, changing: { ...change, that: 'emptied' }, blank: true },
  ]
}

/**
 * What going back would delete: the records of a kind of thing the app would
 * no longer have, the values of a detail it would no longer have, and those a
 * detail could no longer hold, a choice that goes or another kind of value.
 */
export const deletedByGoingBack = async (
  app: ServedApp,
  now: readonly EntityPart[],
  then: readonly EntityPart[]
): Promise<readonly DeletedData[]> => {
  const kinds = pairKinds(now, then)
  const env = writeContextOf(app, app.configPath ?? app.folder).env ?? process.env
  const heldOf = heldIn(await readAppTakenTables(app.folder, env), now)
  const parts = now.flatMap((entity): readonly DeletedPart[] => {
    const kept = kinds.get(entity)
    if (kept === undefined)
      return [
        {
          table: entity.name,
          tableId: entity.id,
          trashed: true,
          exact: true,
          what: entity.display.toLowerCase(),
        },
      ]
    const details = sameDetails(entity, kept)
    return entity.fields.flatMap((field) =>
      partsOfDetail(
        { entity, field, kept, held: heldOf(entity, field), old: details.get(field) },
        now
      )
    )
  })
  const counts = await countAppRecords(app.folder, env, parts)
  return parts.map((part, index) => ({
    ...wordsOfLoss(part),
    leaves: part.leaves,
    blank: part.blank,
    count: counts[index] ?? null,
  }))
}

/** What earlier changes let go that goes with a going back, and every detail a yes to it covers. */
export interface EarlierDeleted {
  readonly losses: readonly Loss[]
  /** Those of a change the person was not asked about yet. */
  readonly unasked: boolean
  readonly covered: readonly string[]
}

/** What the app would also lose once it takes `files`: what earlier changes let go and it still holds. */
export const earlierDeleted = async (
  app: ServedApp,
  now: readonly EntityPart[],
  files: readonly PlannedFile[]
): Promise<EarlierDeleted> => {
  if (app.configPath === undefined) return { losses: [], unasked: false, covered: [] }
  const { losses, covered } = await earlierLosses(writeContextOf(app, app.configPath), files)
  return {
    losses: losses.map(({ entity, field, count, inPart }) => {
      const words = { what: valuesWords(entity, field, now) }
      return { ...(inPart ? lostInPart(words) : words), count }
    }),
    unasked: losses.some(({ allowed }) => !allowed),
    covered,
  }
}

/**
 * The records of each kind of thing the app would no longer have: it is never
 * deleted while it holds some. Read only for a refusal, once with the trash and
 * once without, to say which records the person will not see in the list.
 */
export const keptRecords = async (
  app: ServedApp,
  now: readonly EntityPart[],
  then: readonly EntityPart[]
): Promise<readonly KeptRecords[]> => {
  const kinds = pairKinds(now, then)
  const gone = now.filter((entity) => !kinds.has(entity))
  const env = writeContextOf(app, app.configPath ?? app.folder).env ?? process.env
  const counts = await countAppRecords(app.folder, env, [
    ...gone.map((entity) => ({ table: entity.name, tableId: entity.id, trashed: true as const })),
    ...gone.map((entity) => ({ table: entity.name, tableId: entity.id })),
  ])
  return gone
    .map((entity, index) => {
      const count = counts[index] ?? null
      const live = counts[gone.length + index] ?? null
      return {
        what: (count === 1 ? singularDisplayOf(entity) : entity.display).toLowerCase(),
        count,
        trashed: count === null || live === null ? 0 : count - live,
      }
    })
    .filter(counted)
}

/** The records recorded since the change in kinds of thing both versions have. */
export const recordedSince = async (
  app: ServedApp,
  now: readonly EntityPart[],
  then: readonly EntityPart[],
  countsThen: Readonly<Record<string, number | null>>
): Promise<readonly Loss[]> => {
  const kinds = pairKinds(now, then)
  const kept = now.filter((entity) => kinds.has(entity))
  const counts = await countsNow(app, kept)
  return kept.map((entity) => {
    const nowCount = counts[entity.name] ?? null
    const thenCount = countsThen[kinds.get(entity)?.name ?? entity.name] ?? 0
    return {
      what: entity.display.toLowerCase(),
      count: nowCount === null || thenCount === null ? null : Math.max(0, nowCount - thenCount),
    }
  })
}
