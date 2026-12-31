/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An update stamp a trigger sets again when a rollback restores a record
 * cannot be set back. The undo then answers the stamp it left (`now`) next to
 * the one the undone update replaced (`replaced`): an older write of the same
 * record left `replaced` there, and is compared with `now` instead. The
 * substitution is applied to the older writes' journal entries, so an undo cut
 * and resumed, or taken over by another sweeper, compares what an uninterrupted
 * one would.
 */

/** A record an undone update left stamped again. */
export interface RunWriteRestamp {
  /** The stamps the undone update replaced: what an older write of the record left there. */
  readonly replaced: Readonly<Record<string, unknown>>
  /** The stamps the record holds after the undo. */
  readonly now: Readonly<Record<string, unknown>>
}

/** A value as the journal keeps and compares it: JSON, a large integer as text, nothing as `null`. */
export const journalValueText = (value: unknown): string =>
  value === undefined
    ? 'null'
    : JSON.stringify(value, (_key, inner: unknown) =>
        typeof inner === 'bigint' ? inner.toString() : inner
      )

/**
 * The values an older write of a restamped record is compared with: each
 * column holding the stamp the undone update replaced holds the stamp the undo
 * left instead. Applying it twice changes nothing more.
 */
export const afterRestamp = (
  after: Readonly<Record<string, unknown>>,
  restamp: RunWriteRestamp | undefined
): Readonly<Record<string, unknown>> =>
  restamp === undefined
    ? after
    : Object.fromEntries(
        Object.entries(after).map(([column, value]) =>
          Object.hasOwn(restamp.now, column) &&
          journalValueText(value) === journalValueText(restamp.replaced[column])
            ? [column, restamp.now[column]]
            : [column, value]
        )
      )

/**
 * The restamp of an undone update: the columns it could not set back, as the
 * record holds them now, and what the update had replaced in them (`before`;
 * a column it did not journal replaced nothing, compared as `null`).
 */
export const restampOf = (
  restamped: Readonly<Record<string, unknown>>,
  before: Readonly<Record<string, unknown>>
): RunWriteRestamp => ({
  now: restamped,
  replaced: Object.fromEntries(Object.keys(restamped).map((column) => [column, before[column]])),
})
