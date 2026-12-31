/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which detail, and which kind of thing, of one version of an app is which in
 * the version that follows it, read as the database reads it when the app takes
 * the change (`rename-detection.ts` reads the tables and the columns the same
 * way; `rename-detection.agreement.test.ts` holds the two together):
 *
 * 1. one of the same name is the same one, whatever its number;
 * 2. else one of the same number is the same one under another name, but only
 *    when the old name has left and the new name is new;
 * 3. else it goes, and nothing takes its place.
 *
 * What is stored has a number either way: the one written, or the one the
 * decode gives an entry that writes none (the highest written, plus one, in
 * list order), never its place in the list. In the version that follows, a
 * detail is read the same way, but a kind of thing claims to be another one
 * only by a number its author WROTE.
 *
 * A detail that holds values and one that is worked out, or keeps its links
 * outside the table, are never the same one, whatever the name and the number: the
 * one that was there goes, and the other is new. One worked out goes on as another
 * worked out.
 */

import { autoGenerateTableIds } from './table-transforms-service'

/** A detail or a kind of thing, as a file writes it, as decoded, or as the edit operations read it. */
interface NumberedEntry {
  readonly id?: unknown
  readonly name?: unknown
}

/** A detail, with its type when it is known. */
interface NumberedDetail extends NumberedEntry {
  readonly type?: unknown
  readonly relationType?: unknown
}

const nameOf = (entry: NumberedEntry): string | undefined =>
  typeof entry.name === 'string' && entry.name !== '' ? entry.name : undefined

/** The number the app gives each of `entries`, in order. */
export const entryNumbers = (entries: readonly NumberedEntry[]): readonly unknown[] =>
  autoGenerateTableIds(entries.map(({ id }) => ({ id }))).map(({ id }) => id)

/** One version: its entries, and the number each is known by (`undefined`: by its name alone). */
interface NumberedVersion<Entry> {
  readonly entries: readonly Entry[]
  readonly numbers: readonly unknown[]
}

/** Each entry of `before` the version `after` keeps, with the entry it is there. */
const pairEntries = <Before extends NumberedEntry, After extends NumberedEntry>(
  before: NumberedVersion<Before>,
  after: NumberedVersion<After>,
  continues: (entry: Before, now: After) => boolean = () => true
): ReadonlyMap<Before, After> => {
  const byName = new Map(after.entries.map((entry) => [nameOf(entry), entry] as const))
  const namesBefore = new Set(before.entries.map(nameOf))
  const byNumber = new Map(
    after.entries
      .map((entry, index) => [after.numbers[index], entry] as const)
      .filter(([number]) => number !== undefined)
  )
  /** The entry holding the number of `before.entries[index]`, under a name that is new. */
  const renamed = (index: number): After | undefined => {
    const other = byNumber.get(before.numbers[index])
    const name = other === undefined ? undefined : nameOf(other)
    return name !== undefined && namesBefore.has(name) ? undefined : other
  }
  return new Map(
    before.entries.flatMap((entry, index) => {
      const name = nameOf(entry)
      const now = (name === undefined ? undefined : byName.get(name)) ?? renamed(index)
      return now === undefined || !continues(entry, now) ? [] : [[entry, now] as const]
    })
  )
}

/** The types of details worked out from others, and of a button: none holds a value anywhere. */
const VALUELESS_TYPES: ReadonlySet<unknown> = new Set([
  'formula',
  'lookup',
  'rollup',
  'count',
  'button',
])

/** The links kept outside the table: by the other kind of thing, or in a table of their own. */
const LINKS_KEPT_ELSEWHERE: ReadonlySet<unknown> = new Set(['one-to-many', 'many-to-many'])

/** Whether a detail is worked out from others, or a button: nobody typed what it shows. */
export const isWorkedOut = ({ type }: NumberedDetail): boolean => VALUELESS_TYPES.has(type)

/** Whether a detail holds values in its own table; one whose type is not known is taken to. */
export const holdsValues = ({ type, relationType }: NumberedDetail): boolean =>
  !isWorkedOut({ type }) && !(type === 'relationship' && LINKS_KEPT_ELSEWHERE.has(relationType))

/** Each detail of `before` the version `after` keeps, with the detail it is there. */
export const pairDetails = <Before extends NumberedDetail, After extends NumberedDetail>(
  before: readonly Before[],
  after: readonly After[]
): ReadonlyMap<Before, After> =>
  pairEntries(
    { entries: before, numbers: entryNumbers(before) },
    { entries: after, numbers: entryNumbers(after) },
    (detail, now) => holdsValues(now) === holdsValues(detail)
  )

/**
 * Each kind of thing of `before` the version `after` keeps, with the one it is
 * there. `writtenNumber` answers the number the author of `after` wrote for a
 * kind of thing: its `id` in a file as parsed, one of the authored ids once
 * decoded.
 */
export const pairKinds = <Before extends NumberedEntry, After extends NumberedEntry>(
  before: readonly Before[],
  after: readonly After[],
  writtenNumber: (kind: After) => unknown = (kind) => kind.id
): ReadonlyMap<Before, After> =>
  pairEntries(
    { entries: before, numbers: entryNumbers(before) },
    { entries: after, numbers: after.map(writtenNumber) }
  )
