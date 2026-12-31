/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where each source table goes in an app that has an `import.yaml`.
 *
 * In this order: the decision an earlier import recorded, or a person
 * corrected; the app's own names and labels; the listed words. A table that
 * could be two, or whose place another list already has, is kept apart in a
 * list of its own, never placed by a guess; one the app has no table for is
 * added beside. By words alone a table of the app receives one source table,
 * the one matching by an own name before the one matching by a word, and
 * neither of two that match equally.
 */

import {
  identitiesOfAddedTables,
  type AddedInto,
} from '@/domain/models/app/tables/added-identity-service'
import {
  avoidReservedName,
  fitName,
  prefixedName,
  toSnakeName,
  uniqueNames,
} from './import-names-service'
import { isNamed, matchKeyOf } from './match-name-service'
import type { CanonicalBase, CanonicalTable } from './canonical-base'
import type { ImportDecision } from './import-match-file'
import type { AppTable } from './match-app-service'

/** Where one source table goes. */
export interface TablePlace {
  readonly source: CanonicalTable
  /** The name of the table that receives its records. */
  readonly name: string
  /** The number of a list of its own to write. */
  readonly id?: number
  /** That table, when the app already has it; absent for a list of its own to write. */
  readonly target?: AppTable
  readonly outcome: 'filled' | 'kept-apart' | 'added'
  /** The tables it could have been; empty when nothing was in doubt. */
  readonly couldBe: readonly string[]
  /** The decision it follows, recorded by an earlier import. */
  readonly decision?: ImportDecision
}

/** What the placing reads. */
export interface TablePlacingInput {
  readonly base: CanonicalBase
  readonly app: readonly AppTable[]
  readonly decisions: readonly ImportDecision[]
  /** What the tables were read from, as a decision records it. */
  readonly from: string
  /** The tables an author listed words for: never a list an import wrote. */
  readonly worded: ReadonlySet<string>
  /** Names a list of its own may not take: the app's pages. */
  readonly taken: ReadonlySet<string>
  readonly prefix?: string
  /** The app the lists of their own go in: each gets a number and a stored name nothing there had. */
  readonly into: AddedInto
}

/** The decision recorded for a source table: by its id there, else by its name. */
export const decisionFor = (
  decisions: readonly ImportDecision[],
  from: string,
  table: CanonicalTable
): ImportDecision | undefined => {
  const mine = decisions.filter((one) => one.from === from)
  return (
    mine.find((one) => one.id !== undefined && one.id === table.sourceId) ??
    mine.find((one) => one.source === table.name)
  )
}

/** The place found for one table, before it is given a name when it needs one. */
type Found = Omit<TablePlace, 'name' | 'id'> & { readonly name?: string }

/** The tables a name matches: by an own name when any does, else by a word. */
const matching = (
  app: readonly AppTable[],
  name: string
): { readonly by: 'own' | 'word'; readonly tables: readonly AppTable[] } => {
  const key = matchKeyOf(name)
  const own = app.filter((table) => isNamed(table.own, name))
  return own.length > 0
    ? { by: 'own', tables: own }
    : { by: 'word', tables: app.filter((table) => table.words.has(key)) }
}

/** What a recorded decision says: still apart when it was in doubt and nobody settled it. */
const decided = (
  input: TablePlacingInput,
  source: CanonicalTable,
  decision: ImportDecision
): Found => {
  const target = input.app.find((table) => table.name === decision.into)
  const { couldBe = [], into } = decision
  const apart = couldBe.length > 0 && !couldBe.includes(into) && !input.worded.has(into)
  if (target === undefined) {
    const outcome = apart ? ('kept-apart' as const) : ('added' as const)
    return {
      source,
      name: toSnakeName(into, 'table'),
      outcome,
      couldBe: apart ? couldBe : [],
      decision,
    }
  }
  return apart
    ? { source, name: into, target, outcome: 'kept-apart', couldBe, decision }
    : { source, name: into, target, outcome: 'filled', couldBe: [], decision }
}

/** The place of a table no decision names, among the tables it matches and the ones that match it. */
const fresh = (
  input: TablePlacingInput,
  source: CanonicalTable,
  others: readonly CanonicalTable[]
): Found => {
  const { by, tables } = matching(input.app, source.name)
  const [target, ...more] = tables
  if (target === undefined) return { source, outcome: 'added', couldBe: [] }
  const apart: Found = { source, outcome: 'kept-apart', couldBe: tables.map((table) => table.name) }
  if (more.length > 0) return apart
  if (input.decisions.some((decision) => decision.into === target.name)) return apart
  const rivals = others
    .filter((other) => other !== source)
    .map((other) => matching(input.app, other.name))
    .filter((other) => other.tables.length === 1 && other.tables[0] === target)
  const wins = rivals.every((other) => by === 'own' && other.by === 'word')
  return wins ? { source, name: target.name, target, outcome: 'filled', couldBe: [] } : apart
}

/** Place every table of a base, each list of its own under a name nothing else has. */
export const placeTables = (input: TablePlacingInput): readonly TablePlace[] => {
  const { base, app, decisions, from, prefix } = input
  const undecided = base.tables.filter((table) => decisionFor(decisions, from, table) === undefined)
  const found = base.tables.map((table): Found => {
    const decision = decisionFor(decisions, from, table)
    return decision === undefined ? fresh(input, table, undecided) : decided(input, table, decision)
  })
  const taken = new Set([
    ...input.taken,
    ...app.map((table) => table.name),
    ...found.flatMap((one) =>
      one.target === undefined && one.name !== undefined ? [one.name] : []
    ),
  ])
  const unnamed = found.filter((one) => one.name === undefined)
  const names = uniqueNames(
    unnamed.map(({ source }) =>
      avoidReservedName(prefixedName(prefix, toSnakeName(source.name, 'table'), 'snake'), 'table')
    ),
    'snake',
    taken
  )
  const named = found.map((one) => ({
    ...one,
    name: one.name ?? fitName(names[unnamed.indexOf(one)] ?? 'table', 'snake'),
  }))
  const beside = named.filter((one) => one.target === undefined)
  const identities = identitiesOfAddedTables(
    { ...input.into, reserved: input.taken },
    beside.map((one) => one.name)
  )
  return named.map((one) => ({ ...one, ...identities[beside.indexOf(one)] }))
}
