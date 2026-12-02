/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record sharing, as pure functions: who may share a table's records
 * (`permissions.share`), what a share of one record gives at each level, and
 * how that is capped by its sharer's access AT EVERY REQUEST.
 *
 * A share never gives more than its sharer holds on the record now. The caller
 * computes what she holds ({@link SharerOperations}: her current role and
 * groups, the table's rules, the row rule judged for her, her account active,
 * the record not in the trash, `share` still admitting her); this module turns
 * that and the share's level into the operations the recipient may use, the
 * fields she reads and writes, and the refusals a mint answers.
 */

import { isFieldReadableByCaller } from './field-read-filter-service'
import { forbiddenWriteFields } from './field-write-permission-service'
import type { App } from '@/domain/models/app'

/** The levels of a share, narrowest first. */
export const SHARE_LEVELS = ['view', 'comment', 'edit', 'full'] as const

export type ShareLevel = (typeof SHARE_LEVELS)[number]

/** What a person may do on one record, as far as sharing is concerned. */
export type ShareOperation = 'read' | 'comment' | 'update' | 'share'

/** The operations a sharer holds on the record right now. */
export type SharerOperations = ReadonlySet<ShareOperation>

/** The operations each level asks for, before the sharer's cap. */
const LEVEL_OPERATIONS: Readonly<Record<ShareLevel, readonly ShareOperation[]>> = {
  view: ['read'],
  comment: ['read', 'comment'],
  edit: ['read', 'comment', 'update'],
  full: ['read', 'comment', 'update', 'share'],
}

/** What a level needs its sharer to hold to be given at all. */
const LEVEL_REQUIRES: Readonly<Record<ShareLevel, readonly ShareOperation[]>> = {
  view: ['read'],
  comment: ['read', 'comment'],
  edit: ['read', 'update'],
  full: ['read', 'update', 'share'],
}

/** The rank of a level: `view` 0 … `full` 3. */
export const shareLevelRank = (level: ShareLevel): number => SHARE_LEVELS.indexOf(level)

/** Whether `value` is one of the four level words. */
export const isShareLevel = (value: unknown): value is ShareLevel =>
  typeof value === 'string' && (SHARE_LEVELS as readonly string[]).includes(value)

/** Whether a sharer holding `held` may give `level`. */
export const mayGiveLevel = (level: ShareLevel, held: SharerOperations): boolean =>
  LEVEL_REQUIRES[level].every((operation) => held.has(operation))

/** The levels a sharer holding `held` may give, narrowest first. */
export const givableLevels = (held: SharerOperations): readonly ShareLevel[] =>
  SHARE_LEVELS.filter((level) => mayGiveLevel(level, held))

/**
 * How many people a share may pass through: a share whose sharer holds the
 * record through three shares already would be the fourth link.
 */
export const SHARE_CHAIN_LINKS = 3

/**
 * The highest level a sharer holding `held` may give now, when she holds the
 * record through `links` shares; none once the record has been passed on as
 * far as a share may go.
 */
export const highestGivableLevel = (
  held: SharerOperations,
  links: number
): ShareLevel | undefined => (links > SHARE_CHAIN_LINKS ? undefined : givableLevels(held).at(-1))

/**
 * Whether a caller may change a share's level: she made or last changed it,
 * or she is an admin. Anyone else who may list the record's shares may remove
 * it, but not change it.
 */
export const mayChangeShare = (
  share: { readonly sharedBy: string },
  caller: { readonly userId: string; readonly adminEquivalent: boolean }
): boolean => caller.adminEquivalent || share.sharedBy === caller.userId

/**
 * The operations a share gives NOW: its level's, capped by what its sharer
 * holds at this request (`min(level, sharer's live operations)`), and none at
 * all once its end date has passed or the sharer no longer reads the record.
 */
export const liveShareOperations = (
  share: { readonly level: ShareLevel; readonly expiresAt: number | null },
  held: SharerOperations,
  now: number
): ReadonlySet<ShareOperation> => {
  if (share.expiresAt !== null && share.expiresAt <= now) return new Set()
  if (!held.has('read')) return new Set()
  return new Set(LEVEL_OPERATIONS[share.level].filter((operation) => held.has(operation)))
}

/** The widest level whose operations all lie in `operations`, or `undefined`. */
export const levelOfOperations = (
  operations: ReadonlySet<ShareOperation>
): ShareLevel | undefined =>
  SHARE_LEVELS.toReversed().find((level) =>
    LEVEL_OPERATIONS[level].every((operation) => operations.has(operation))
  )

// ---------------------------------------------------------------------------
// The fields a share shows and writes
// ---------------------------------------------------------------------------

/** One person, as a field rule judges her. */
export interface ShareFieldReader {
  readonly role: string
  readonly groups: readonly string[]
  readonly adminEquivalent?: boolean
}

/**
 * Whether a field of a shared record is shown to its recipient: the field rules
 * let BOTH her own role and the sharer's current role read it. A write-only
 * field is read by nobody, so it is never shown.
 */
export const isSharedFieldReadable = (
  app: App,
  tableName: string,
  people: { readonly recipient: ShareFieldReader; readonly sharer: ShareFieldReader },
  fieldName: string
): boolean =>
  isFieldReadableByCaller(app, tableName, people.recipient, fieldName) &&
  isFieldReadableByCaller(app, tableName, people.sharer, fieldName)

/** The fields of a written change that either person may not write (empty when all are). */
export const sharedForbiddenWrites = (
  app: App,
  tableName: string,
  people: { readonly recipient: ShareFieldReader; readonly sharer: ShareFieldReader },
  fields: Readonly<Record<string, unknown>>
): readonly string[] => [
  ...new Set([
    ...forbiddenWriteFields(app, tableName, people.recipient, fields),
    ...forbiddenWriteFields(app, tableName, people.sharer, fields),
  ]),
]

/**
 * {@link isSharedFieldReadable} along a chain of shares: a field shows only
 * when every person the access passes through may read it.
 */
export const isFieldReadableByAll = (
  app: App,
  tableName: string,
  readers: readonly ShareFieldReader[],
  fieldName: string
): boolean => readers.every((reader) => isFieldReadableByCaller(app, tableName, reader, fieldName))

/** The fields of a change that anyone along the chain may not write (empty when all are). */
export const forbiddenWritesOfAny = (
  app: App,
  tableName: string,
  readers: readonly ShareFieldReader[],
  fields: Readonly<Record<string, unknown>>
): readonly string[] => [
  ...new Set(readers.flatMap((reader) => forbiddenWriteFields(app, tableName, reader, fields))),
]

// ---------------------------------------------------------------------------
// The refusals of a mint
// ---------------------------------------------------------------------------

/** The longest a share may last, in days from now. */
export const SHARE_MAX_DAYS = 366

const DAY_MS = 86_400_000

/** Whether an end date (epoch ms) is accepted: after `now`, and at most a year ahead. */
export const isShareExpiryValid = (expiresAt: number, now: number): boolean =>
  !Number.isNaN(expiresAt) && expiresAt > now && expiresAt <= now + SHARE_MAX_DAYS * DAY_MS

// ---------------------------------------------------------------------------
// The hourly ceiling of mints and changes
// ---------------------------------------------------------------------------

/** The most shares one person makes or changes in a rolling hour. */
export const SHARE_MINTS_PER_HOUR = 30

const HOUR_MS = 3_600_000

/** The mints still inside the rolling hour before `now`. */
export const mintsInWindow = (mints: readonly number[], now: number): readonly number[] =>
  mints.filter((at) => at > now - HOUR_MS && at <= now)

/** The most recipient lookups one sharer may see refused in a rolling hour. */
export const SHARE_LOOKUP_MISSES_PER_HOUR = 10

/**
 * Whether one more mint is admitted, and otherwise the seconds until the
 * oldest mint of the window leaves it (always at least 1). `limit` is the
 * window's ceiling: the stored mints by default, or the refused lookups.
 */
export const admitMint = (
  mints: readonly number[],
  now: number,
  limit: number = SHARE_MINTS_PER_HOUR
): { readonly admitted: true } | { readonly admitted: false; readonly retryAfter: number } => {
  const window = mintsInWindow(mints, now)
  if (window.length < limit) return { admitted: true }
  const oldest = Math.min(...window)
  return { admitted: false, retryAfter: Math.max(1, Math.ceil((oldest + HOUR_MS - now) / 1000)) }
}
