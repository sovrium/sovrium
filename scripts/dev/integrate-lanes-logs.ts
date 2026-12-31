/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Append-only logs `integrate:lanes` may resolve by itself: a conflict whose
 * two sides each only ADD whole entries at the top resolves as the union,
 * newest id first. Everything else still stops the merge.
 *
 * Why: `docs/user-stories/decisions.md` is newest first, so two lanes that each
 * add a `## DEC-…` entry insert at the same line and conflict, though neither
 * touched the other's text. Keeping both sides, newest first, is the
 * resolution a person makes every time; the conditions below are what make it
 * mechanical.
 *
 * The resolution works on whole ENTRIES of the three versions git holds
 * (base, ours, theirs), never on the conflict markers: git moves lines the two
 * insertions share (a blank line, a `---`) out of the conflicted hunk, so a
 * hunk can hold half an entry. It resolves only when ALL of these hold, and
 * refuses with the reason otherwise:
 *
 * 1. The preamble (everything above the first entry) is the same in all three.
 * 2. No version holds an id twice.
 * 3. Every base entry is in both sides, in the base order. Its text is the
 *    base text in at least one side (the other side's edit is taken, as git
 *    takes a one-sided change); edited differently on both sides, it refuses.
 * 4. Each side's new entries (ids the base does not hold) sit above every base
 *    entry, each is a well-formed entry (its heading, then a non-blank body),
 *    and every new id is above the base's highest.
 * 5. An id new on BOTH sides refuses, unless the two texts are identical (the
 *    same commit reached both branches): two lanes that each took DEC-1772
 *    must stop, never be unioned.
 *
 * `docs/user-stories/FEATURES.md` is not such a log (a contract edited in
 * place), and the changelogs are generated: neither is declared here.
 */

import * as Effect from 'effect/Effect'
import { gitStrict } from '../lib/lane-gates'

/** A log the tool may union: its path and the heading that opens one entry, id captured. */
export interface AppendOnlyLog {
  readonly file: string
  readonly heading: RegExp
}

export const APPEND_ONLY_LOGS: readonly AppendOnlyLog[] = [
  { file: 'docs/user-stories/decisions.md', heading: /^## DEC-(\d+): \S/ },
]

/** The declared log for a path, if any. */
export const appendOnlyLogOf = (file: string): AppendOnlyLog | undefined =>
  APPEND_ONLY_LOGS.find((log) => log.file === file)

interface Entry {
  readonly id: number
  readonly text: string
}

interface ParsedLog {
  readonly preamble: string
  readonly entries: readonly Entry[]
}

/** Split a log into its preamble and its entries; each entry runs to the next heading. */
export const parseLog = (text: string, heading: RegExp): ParsedLog => {
  const lines = text.split(/(?<=\n)/)
  const starts = lines.flatMap((line, index) => (heading.test(line) ? [index] : []))
  const first = starts[0] ?? lines.length
  return {
    preamble: lines.slice(0, first).join(''),
    entries: starts.map((start, k) => ({
      id: Number(heading.exec(lines[start] ?? '')?.[1]),
      text: lines.slice(start, starts[k + 1] ?? lines.length).join(''),
    })),
  }
}

export type UnionOutcome =
  | { readonly kind: 'resolved'; readonly text: string; readonly added: readonly number[] }
  | { readonly kind: 'refused'; readonly reason: string }

const refused = (reason: string): UnionOutcome => ({ kind: 'refused', reason })

const duplicateId = (log: ParsedLog): number | undefined =>
  log.entries.find((entry, index) => log.entries.findIndex((e) => e.id === entry.id) !== index)?.id

/** A side's new entries, or the reason they are not a top-of-log insertion of whole entries. */
const newEntriesOf = (
  side: ParsedLog,
  baseIds: ReadonlySet<number>,
  maxBase: number,
  name: string
): readonly Entry[] | string => {
  const firstBase = side.entries.findIndex((entry) => baseIds.has(entry.id))
  const fresh = side.entries.filter((entry) => !baseIds.has(entry.id))
  const below = side.entries.slice(firstBase === -1 ? side.entries.length : firstBase)
  if (below.some((entry) => !baseIds.has(entry.id)))
    return `${name} adds an entry below an existing one`
  const empty = fresh.find((entry) => entry.text.split('\n').slice(1).join('').trim() === '')
  if (empty !== undefined) return `${name}'s entry ${empty.id} has no body`
  const low = fresh.find((entry) => entry.id <= maxBase)
  if (low !== undefined) return `${name}'s new id ${low.id} is not above the base's highest`
  return fresh
}

/**
 * The union of two sides' additions to a log, or why it is not safe. Pure;
 * see the module doc for the conditions.
 */
export const unionAppendOnlyLog = (
  base: string,
  ours: string,
  theirs: string,
  log: AppendOnlyLog
): UnionOutcome => {
  const [b, o, t] = [base, ours, theirs].map((text) => parseLog(text, log.heading)) as [
    ParsedLog,
    ParsedLog,
    ParsedLog,
  ]
  if (b.preamble !== o.preamble || b.preamble !== t.preamble)
    return refused('the text above the first entry changed')
  for (const [name, parsed] of [
    ['the base', b],
    ['ours', o],
    ['theirs', t],
  ] as const) {
    const duplicate = duplicateId(parsed)
    if (duplicate !== undefined) return refused(`${name} holds id ${duplicate} twice`)
  }
  const baseIds = new Set(b.entries.map((entry) => entry.id))
  const maxBase = Math.max(0, ...baseIds)
  const keptOf = (side: ParsedLog) => side.entries.filter((entry) => baseIds.has(entry.id))
  const [oursKept, theirsKept] = [keptOf(o), keptOf(t)]
  if (
    oursKept.map((e) => e.id).join() !== b.entries.map((e) => e.id).join() ||
    theirsKept.map((e) => e.id).join() !== b.entries.map((e) => e.id).join()
  )
    return refused('an existing entry was removed or moved')
  const merged: Entry[] = []
  for (const [index, entry] of b.entries.entries()) {
    const mine = oursKept[index] as Entry
    const other = theirsKept[index] as Entry
    if (mine.text === entry.text) merged.push(other)
    else if (other.text === entry.text || other.text === mine.text) merged.push(mine)
    else return refused(`entry ${entry.id} was edited differently on both sides`)
  }
  const oursNew = newEntriesOf(o, baseIds, maxBase, 'ours')
  if (typeof oursNew === 'string') return refused(oursNew)
  const theirsNew = newEntriesOf(t, baseIds, maxBase, 'theirs')
  if (typeof theirsNew === 'string') return refused(theirsNew)
  const shared = theirsNew.filter((entry) => oursNew.some((mine) => mine.id === entry.id))
  const clash = shared.find(
    (entry) => oursNew.find((mine) => mine.id === entry.id)?.text !== entry.text
  )
  if (clash !== undefined)
    return refused(
      `both sides added a different entry ${clash.id}: allocate a new id with bun run ids:next`
    )
  const added = [...oursNew, ...theirsNew.filter((entry) => !shared.includes(entry))].toSorted(
    (x, y) => y.id - x.id
  )
  return {
    kind: 'resolved',
    text: [
      b.preamble,
      ...added.map((entry) => withSeparator(entry.text)),
      ...merged.map((e) => e.text),
    ].join(''),
    added: added.map((entry) => entry.id),
  }
}

/** An entry moved above another must end with a blank line, so the next heading stays a heading. */
const withSeparator = (text: string): string =>
  text.endsWith('\n\n') ? text : text.endsWith('\n') ? `${text}\n` : `${text}\n\n`

/**
 * The union of an append-only log's three versions, read off git: the merge's
 * index stages (`:1:`, `:2:`, `:3:`) during a merge, or three revisions for a
 * dry run. A version git does not hold is a refusal, never an empty file.
 */
export const unionOfLog = (
  cwd: string,
  file: string,
  [base, ours, theirs]: readonly [string, string, string]
) =>
  Effect.gen(function* () {
    const log = appendOnlyLogOf(file)
    if (log === undefined) return { kind: 'refused', reason: 'not a declared log' } as const
    const read = (rev: string) => gitStrict(['show', `${rev}${file}`], cwd)
    return unionAppendOnlyLog(yield* read(base), yield* read(ours), yield* read(theirs), log)
  })
