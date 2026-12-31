/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Row-level permission predicate evaluator (pure functions).
 *
 * `tablePermissions.rowLevelPermissions.{read,write,create,delete}.when` is
 * a `field/operator/value` triple that filters records server-side at the
 * API layer. The evaluator runs in two modes:
 *
 * 1. **Filter projection** — convert the predicate into the `QueryFilter`
 *    shape the table repository understands, so list queries are filtered
 *    at the SQL layer (no over-fetching).
 *
 * 2. **Per-record evaluation** — given a fetched record (or a candidate
 *    new record on create), check whether the predicate is satisfied. Used
 *    for direct GETs, PATCH/DELETE pre-checks, and create.when validation.
 *
 * The predicate `value` may be either a literal (string/number/array) or a
 * `$currentUser.<path>` reference (typed object form OR string-template
 * sugar). Literal values pass through unchanged; reference values are
 * resolved via the `CurrentUserContext` parameter (whose `assignments`
 * map is pre-fetched by the caller from the `user_access` junction).
 *
 * Operators supported here mirror `RowLevelFilterOperatorSchema`:
 *   - `eq`  / `neq` — scalar comparison
 *   - `in`          — array membership (value MUST resolve to an array)
 *   - `contains`    — the FIELD holds several values and one of them is the
 *     value (or one of a list); answered, like a chain, by the ids a
 *     per-request lookup admits (`chainMatches`), never by a text match
 *
 * On a field holding several values `eq` and `in` match when it holds one of
 * the values, `neq` when it holds something and none of them
 * (`row-rule-held-fields-service.ts`).
 *
 * These are mapped to the table repository's filter operators:
 *   - `eq`  → `equals`
 *   - `neq` → `notEquals`
 *   - `in`  → `in`
 */

import {
  comparedValuesOf,
  heldComparisonOf,
  heldValuesMatch,
  heldValuesOf,
  LIST_MEMBER_OPERATOR,
  LIST_NON_MEMBER_OPERATOR,
  type HeldComparison,
} from '@/domain/kernel/matching/held-values'
import { valueNamesCurrentUser } from '@/domain/models/app/current-user-mention'
import {
  classifyCurrentUserValue,
  resolveCurrentUserList,
  type CurrentUserValueKind,
} from '@/domain/models/app/pages/current-user-ref'
import { LINKED_RECORDS_OPERATOR } from './linked-records-filter-service'
import { matchesPlain, projectPlain } from './plain-comparison-service'
import {
  chainLeafKey,
  isLookupLeaf,
  isRowRuleChain,
  parseRowRuleChain,
} from './row-rule-chain-service'
import { exemptsFromRowRule } from './row-rule-exemption-service'
import {
  UNKNOWN_HELD_FIELDS,
  type HeldField,
  type KnownHeldFields,
  type WrittenLinks,
} from './row-rule-held-fields-service'
import { storedLinksValueOf } from './stored-links-filter-service'
import { matchesWorkedOut, projectWorkedOut } from './worked-out-comparison-service'
import type {
  RowLevelPermissions,
  RowLevelPredicate,
  RowLevelPredicateGroup,
  RowLevelWhen,
} from '@/domain/models/app/tables/permissions'

/**
 * Type guard distinguishing a composite predicate GROUP from a single
 * `field/operator/value` triple. A group is identified by the presence of a
 * `conditions` array; a triple has a `field` key.
 */
export const isPredicateGroup = (when: RowLevelWhen): when is RowLevelPredicateGroup =>
  typeof when === 'object' &&
  when !== null &&
  'conditions' in when &&
  Array.isArray((when as RowLevelPredicateGroup).conditions)

/**
 * `true` when a row-level `when` names the signed-in person anywhere — a
 * `$currentUser.<path>` value, in either its string or its object form, in a
 * leaf or in any branch of a group, at any depth.
 *
 * SECURITY: this decides whether a rule can be evaluated for a reader with NO
 * session. A rule that names nobody (`status eq published`) applies to them as
 * to anyone; a rule that names the signed-in person must refuse them outright,
 * because evaluating it against an empty identity would compare the row with
 * blanks. The walk reads the parsed rule, never its text, and counts every
 * value {@link resolvePredicateValue} would not take as written: a reference,
 * an entry of a list that is one, and a value naming `$currentUser` in a
 * spelling the engine does not know (which admits no row to anyone).
 */
export const rowRuleNamesCurrentUser = (when: RowLevelWhen): boolean =>
  isPredicateGroup(when)
    ? when.conditions.some(rowRuleNamesCurrentUser)
    : valueNamesCurrentUser(when.value)

/** The references a leaf's value holds: itself, or each entry of its list. */
const referencesOf = (value: unknown): readonly CurrentUserValueKind[] =>
  (Array.isArray(value) ? value : [value]).map((entry: unknown) => classifyCurrentUserValue(entry))

/** A scalar `$currentUser.<name>` a rule can read about the signed-in person. */
export type CurrentUserScalar = 'id' | 'email' | 'role' | 'isUnrestricted'

/**
 * `true` when a row-level `when` reads `$currentUser.<name>` anywhere — in
 * either spelling, in a leaf or in any branch of a group.
 *
 * It decides which facts about the reader a door must look up before it can
 * judge the rule: a rule that never names the reader's email does not need it,
 * so nothing is read for it.
 */
export const ruleNamesCurrentUser = (when: RowLevelWhen, name: CurrentUserScalar): boolean => {
  if (isPredicateGroup(when)) {
    return when.conditions.some((child) => ruleNamesCurrentUser(child, name))
  }
  return referencesOf(when.value).some(
    (entry) =>
      entry.kind === 'reference' && entry.ref.path.kind === 'scalar' && entry.ref.path.name === name
  )
}

/**
 * `true` when ANY of a table's row-level rules — read, write, create or delete
 * — reads `$currentUser.<name>`.
 */
export const rulesNameCurrentUser = (
  rlp: RowLevelPermissions | undefined,
  name: CurrentUserScalar
): boolean =>
  [rlp?.read?.when, rlp?.write?.when, rlp?.create?.when, rlp?.delete?.when].some(
    (when) => when !== undefined && ruleNamesCurrentUser(when, name)
  )

/** The `auth.attributes` names a rule reads as `$currentUser.attributes.<name>`, each once. */
export const attributeNamesOfRule = (when: RowLevelWhen | undefined): readonly string[] => {
  if (when === undefined) return []
  if (isPredicateGroup(when)) return [...new Set(when.conditions.flatMap(attributeNamesOfRule))]
  return referencesOf(when.value).flatMap((entry) =>
    entry.kind === 'reference' && entry.ref.path.kind === 'attribute' ? [entry.ref.path.name] : []
  )
}

/** Whether any of a table's row rules reads an account attribute. */
export const rulesNameAttributes = (rlp: RowLevelPermissions | undefined): boolean =>
  [rlp?.read?.when, rlp?.write?.when, rlp?.create?.when, rlp?.delete?.when].some(
    (when) => attributeNamesOfRule(when).length > 0
  )

/** One `$currentUser.assignments` reference: a scope table, and the grant role it keeps, if any. */
export interface AssignmentScope {
  readonly tableSlug: string
  readonly role?: string | undefined
}

/**
 * The key a reader's assignments map holds one reference under: the table
 * (`projects`) for every grant in it, `<table>.<role>` (`projects.client`) for
 * the grants made under one role — the string form's own spelling.
 */
export const assignmentScopeKey = ({ tableSlug, role }: AssignmentScope): string =>
  role === undefined ? tableSlug : `${tableSlug}.${role}`

/** The scope an {@link assignmentScopeKey} names. A table name holds no `.`. */
export const parseAssignmentScopeKey = (key: string): AssignmentScope => {
  const dot = key.indexOf('.')
  return dot === -1
    ? { tableSlug: key }
    : { tableSlug: key.slice(0, dot), role: key.slice(dot + 1) }
}

/**
 * The assignment keys ({@link assignmentScopeKey}) a row-level `when` reads,
 * in either spelling, across every condition of a group, each once — what a
 * door must load before it can judge the rule.
 */
export const assignmentScopeKeysOfRule = (when: RowLevelWhen | undefined): readonly string[] => {
  if (when === undefined) return []
  if (isPredicateGroup(when)) {
    return [...new Set(when.conditions.flatMap(assignmentScopeKeysOfRule))]
  }
  return [
    ...new Set(
      referencesOf(when.value).flatMap((entry) =>
        entry.kind === 'reference' && entry.ref.path.kind === 'assignment'
          ? [assignmentScopeKey(entry.ref.path)]
          : []
      )
    ),
  ]
}

export interface CurrentUserContext {
  readonly userId: string
  readonly email: string | undefined
  readonly role: string
  readonly isUnrestricted: boolean
  /**
   * Map of {@link assignmentScopeKey} → flattened record-id list from the
   * user_access rows of that table (and role, when the key names one).
   */
  readonly assignments: ReadonlyMap<string, readonly string[]>
  /** Most recent active-assignment record id (from cookie / session). */
  readonly activeAssignment?: string
  /**
   * A visitor with no session. Nothing about her resolves: every
   * `$currentUser.*` value is unknown, and a rule naming one admits no row —
   * see {@link signedOutContext}.
   */
  readonly signedOut?: boolean
  /**
   * For each lookup leaf of the rules (`chainLeafKey`): the ids the leaf
   * admits, looked up once for this reader — the related rows of a
   * `<relationship>.<column>` chain, or the rows whose field holds the value of
   * a `contains`. A lookup leaf with no entry admits no row — see
   * `row-rule-chain-service.ts`.
   */
  readonly chainMatches?: ReadonlyMap<string, readonly unknown[]>
  /**
   * The fields of the ruled table that hold several values (`withHeldFields`),
   * each compared by the values it holds, and its other ones, each compared by
   * the kind of value it keeps. A many-to-many one is judged on a
   * record by the rows `chainMatches` admits: with no entry it admits no row.
   * Required, so a door cannot read a rule without naming the ruled table.
   */
  readonly heldFields: KnownHeldFields
  /** The links the write being judged proposes, when a rule is read on a row as it would be written. */
  readonly writtenLinks?: WrittenLinks
  /**
   * The values an administrator set on the account (`auth.attributes`), read
   * by `$currentUser.attributes.<name>`. Absent, or a name it does not hold:
   * the reader has no such value, and a rule comparing with it admits no row.
   */
  readonly attributes?: Readonly<Record<string, unknown>>
}

/**
 * What is known of a reader before any table is named: no context a rule can be
 * read with until `withHeldFields` gives it the ruled table.
 */
export type ReaderFacts = Omit<CurrentUserContext, 'heldFields'>

/**
 * The context of a visitor with no session, as every door judges her.
 *
 * SECURITY: the records API carries a placeholder identity for such a request
 * (`guest`, as her id and as her role). Those are labels, not a person, and a
 * rule never reads them as values. So none of her `$currentUser.*` values
 * resolves, and a rule that names the signed-in person ANYWHERE — even in one
 * branch of an `or` — admits no row for her, in memory and in SQL alike: exactly
 * the record gate's answer for a reader who is not signed in (`readerRowRule` →
 * `none`). A rule naming no one (`status eq published`) still applies to her as
 * written.
 */
export const signedOutContext = (userId: string, role: string): ReaderFacts => ({
  userId,
  email: undefined,
  role,
  isUnrestricted: false,
  assignments: new Map(),
  signedOut: true,
})

/** A signed-out visitor under a rule that names the signed-in person: no row is hers. */
const refusesSignedOut = (when: RowLevelWhen, ctx: CurrentUserContext): boolean =>
  ctx.signedOut === true && rowRuleNamesCurrentUser(when)

/**
 * Resolved value of a predicate's `value` field after `$currentUser`
 * substitution. May be `undefined` when an unknown reference is used; the
 * caller treats `undefined` as "no records match" for safety.
 */
export type ResolvedPredicateValue =
  string | number | boolean | readonly string[] | readonly number[] | undefined

/**
 * Resolve a predicate's `value` field. Literal values pass through; a
 * `$currentUser.<path>` reference is replaced with the corresponding
 * value from `ctx`.
 *
 * Behaviour:
 *  - `id`, `email`, `role`, `isUnrestricted` → scalar from session
 *  - `assignments.<tableSlug>`                → readonly string[] (flattened
 *    record_ids); empty array if the user has no rows for that scope
 *  - `assignments.<tableSlug>.<role>`         → the same, from the rows granted
 *    under that role only
 *  - `activeAssignment`                       → string (from session/cookie)
 *
 * A list is resolved entry by entry, an assignment entry contributing its ids.
 *
 * A value naming `$currentUser` in a spelling the engine does not know
 * collapses to `undefined`, and so does a reference to a value the reader does
 * not have (no email, no active assignment): a rule naming it matches no row.
 * A list holding one such entry is `undefined` as a whole, never applied in
 * part: dropping the entry would widen a `neq`-like reading of the rest.
 */
export const resolvePredicateValue = (
  value: RowLevelPredicate['value'],
  ctx: CurrentUserContext
): ResolvedPredicateValue => {
  if (Array.isArray(value)) return resolveListValue(value as readonly unknown[], ctx)
  const classified = classifyCurrentUserValue(value)
  if (classified.kind === 'reference') return resolveRefScalar(classified.ref, ctx)
  if (classified.kind === 'unresolvable') return undefined
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : undefined
}

/** A list resolved entry by entry ({@link resolveCurrentUserList}), or `undefined` when any entry does not resolve. */
const resolveListValue = (
  list: readonly unknown[],
  ctx: CurrentUserContext
): ResolvedPredicateValue =>
  resolveCurrentUserList(list, (ref) => resolveRefScalar(ref, ctx)) as ResolvedPredicateValue

/**
 * A value the reader does not have — no email on record, no active
 * assignment — as `undefined`, never as the empty string.
 *
 * SECURITY: an empty string is a value a row can hold. Read as `''`, a missing
 * email matched every row whose ruled field is empty, in memory and in SQL
 * alike, and a reader whose email was simply not loaded was refused her own
 * rows while being served everybody's blank ones. `undefined` resolves to "no
 * row matches" on both sides: {@link evaluateTriple} answers `false`, and
 * {@link projectPredicateToFilter} answers nothing to project.
 */
const knownValue = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value

/** An attribute's value as a rule compares it: a set scalar, or `undefined` (admits no row). */
const attributeValue = (value: unknown): string | number | boolean | undefined => {
  if (typeof value === 'number' || typeof value === 'boolean') return value
  return typeof value === 'string' && value !== '' ? value : undefined
}

const resolveRefScalar = (
  ref: Extract<CurrentUserValueKind, { kind: 'reference' }>['ref'],
  ctx: CurrentUserContext
): ResolvedPredicateValue => {
  const { path } = ref
  if (ctx.signedOut === true) return undefined
  if (path.kind === 'scalar') {
    if (path.name === 'id') return knownValue(ctx.userId)
    if (path.name === 'email') return knownValue(ctx.email)
    if (path.name === 'role') return knownValue(ctx.role)
    return ctx.isUnrestricted
  }

  if (path.kind === 'assignment') {
    return ctx.assignments.get(assignmentScopeKey(path)) ?? []
  }

  if (path.kind === 'attribute') return attributeValue(ctx.attributes?.[path.name])

  // activeAssignment
  return knownValue(ctx.activeAssignment)
}

/**
 * Map a row-level operator to the table repository's filter operator.
 *
 * Returns `undefined` for an operator no column filter answers: `contains` is
 * membership in a field holding several values, never the repository's text
 * `contains`, so it is projected from its lookup instead
 * ({@link projectPredicateToFilter}). Any other unknown operator is rejected
 * conservatively rather than silently widening access.
 */
export const mapRowLevelOperator = (
  operator: RowLevelPredicate['operator']
): 'equals' | 'notEquals' | 'in' | undefined => {
  if (operator === 'eq') return 'equals'
  if (operator === 'neq') return 'notEquals'
  if (operator === 'in') return 'in'
  return undefined
}

/** The operators a projected leaf asks the database with. */
type RowLevelFilterOperator =
  | 'equals'
  | 'notEquals'
  | 'in'
  | 'notIn'
  | typeof LIST_MEMBER_OPERATOR
  | typeof LIST_NON_MEMBER_OPERATOR
  | typeof LINKED_RECORDS_OPERATOR

/** The several-valued field a leaf compares, and how, or `undefined` for any other leaf. */
const heldLeafOf = (
  predicate: RowLevelPredicate,
  ctx: CurrentUserContext
): { readonly held: HeldField; readonly comparison: HeldComparison } | undefined => {
  const held =
    ctx.heldFields === UNKNOWN_HELD_FIELDS ? undefined : ctx.heldFields.get(predicate.field)
  const comparison = heldComparisonOf(predicate.operator)
  if (held === undefined || comparison === undefined) return undefined
  return held.kind === 'worked-out' || held.kind === 'plain' ? undefined : { held, comparison }
}

/**
 * How the field a leaf names is compared, by the kind of value it keeps: as a
 * worked out one or as a plain one. `undefined` when its kind is not told: its
 * value is then compared as written.
 */
const comparisonOf = (predicate: RowLevelPredicate, ctx: CurrentUserContext) => {
  const held =
    ctx.heldFields === UNKNOWN_HELD_FIELDS ? undefined : ctx.heldFields.get(predicate.field)
  const { operator } = predicate
  if (held?.kind === 'plain') {
    const { stored: kind } = held
    return {
      project: (value: unknown) => projectPlain(kind, operator, value),
      matches: (stored: unknown, value: unknown) => matchesPlain(kind, operator, stored, value),
    }
  }
  // A copied link is compared as written.
  if (held?.kind !== 'worked-out' || held.stored === 'key') return undefined
  const { stored: kind } = held
  return {
    project: (value: unknown) => projectWorkedOut(kind, operator, value),
    matches: (stored: unknown, value: unknown) => matchesWorkedOut(kind, operator, stored, value),
  }
}

/**
 * A leaf comparing a field that holds several values, as the SQL list asks it:
 * a membership test of its list column, or its links as stored. `undefined`
 * (no row visible) when its value does not resolve for this reader.
 */
const projectHeldLeaf = (
  predicate: RowLevelPredicate,
  { held, comparison }: NonNullable<ReturnType<typeof heldLeafOf>>,
  ctx: CurrentUserContext
): RowLevelLeafClause | undefined => {
  const values = comparedValuesOf(resolvePredicateValue(predicate.value, ctx))
  if (values === undefined) return undefined
  const { field } = predicate
  if (held.kind === 'links') {
    const value = storedLinksValueOf(held.ends, predicate.operator, values)
    return { field, operator: LINKED_RECORDS_OPERATOR, value }
  }
  const operator = comparison === 'any' ? LIST_MEMBER_OPERATOR : LIST_NON_MEMBER_OPERATOR
  return { field, operator, value: values }
}

/**
 * Project a row-level predicate into a single `QueryFilter` clause that
 * the table repository can append (AND) to its WHERE clause.
 *
 * Returns `undefined` when the predicate cannot be safely projected (e.g.
 * unknown operator, unresolved reference). Callers should treat this as
 * "no records visible" — i.e., return an empty list — to avoid leaking
 * unscoped data.
 */
export const projectPredicateToFilter = (
  predicate: RowLevelPredicate,
  ctx: CurrentUserContext
): RowLevelLeafClause | undefined => {
  if (isLookupLeaf(predicate)) return projectLookupLeaf(predicate, ctx)
  const heldLeaf = heldLeafOf(predicate, ctx)
  if (heldLeaf !== undefined) return projectHeldLeaf(predicate, heldLeaf, ctx)
  if (ctx.heldFields === UNKNOWN_HELD_FIELDS) return undefined
  const op = mapRowLevelOperator(predicate.operator)
  if (!op) return undefined

  const resolved = resolvePredicateValue(predicate.value, ctx)
  if (resolved === undefined) return undefined

  const comparison = comparisonOf(predicate, ctx)
  if (comparison !== undefined) {
    const clause = comparison.project(resolved)
    return clause === undefined ? undefined : { field: predicate.field, ...clause }
  }

  // For `in`, value must be an array; coerce singletons rather than fail
  // the request, but keep an empty array as-is (the SQL layer turns
  // `IN ()` into a no-match clause via its own dedicated path).
  if (op === 'in') {
    const arr = Array.isArray(resolved) ? resolved : [resolved]
    return { field: predicate.field, operator: 'in', value: arr }
  }

  return { field: predicate.field, operator: op, value: resolved }
}

// ---------------------------------------------------------------------------
// Composite predicate projection (nestable AND/OR filter tree)
// ---------------------------------------------------------------------------

/** A single SQL filter leaf clause projected from a predicate triple. */
export interface RowLevelLeafClause {
  readonly field: string
  readonly operator: RowLevelFilterOperator
  readonly value: unknown
  readonly readAs?: 'number' | 'text' | 'day' | 'instant'
}

/**
 * Nestable filter node projected from a row-level `when` predicate. A leaf is a
 * single clause; `and`/`or` nodes compose children. The SQL WHERE builder walks
 * this tree, emitting `( … AND … )` / `( … OR … )` groups.
 */
export type RowLevelFilterNode =
  | RowLevelLeafClause
  | { readonly and: readonly RowLevelFilterNode[] }
  | { readonly or: readonly RowLevelFilterNode[] }

/**
 * A leaf that matches NO rows. Used when a sub-predicate cannot be projected
 * (unknown operator / unresolved reference) inside a composite group: an
 * unmatchable branch must NOT collapse the whole predicate, only that branch.
 * Rendered by the SQL layer as `id IN (NULL)` (an empty `in` → matches none).
 */
const MATCH_NOTHING_LEAF: RowLevelLeafClause = {
  field: 'id',
  operator: 'in',
  value: [] as readonly string[],
}

/** The filter every row matches: what a rule answers a role it exempts (`exemptRoles`). */
const MATCH_EVERYTHING: RowLevelFilterNode = { and: [] }

/**
 * Project a row-level `when` predicate (single triple OR composite group)
 * into a nestable filter tree the SQL WHERE builder can render.
 *
 * Returns:
 *  - a {@link RowLevelFilterNode} tree on success
 *  - `undefined` when a TOP-LEVEL single triple cannot be projected (unknown
 *    operator / unresolved reference) — callers treat this as "no records
 *    visible" exactly as the legacy `projectPredicateToFilter` contract.
 *
 * Inside a composite group an un-projectable leaf becomes a match-nothing
 * branch (NOT a whole-predicate failure) so an `or` group stays satisfiable
 * via its other branches — and an empty `in` is scoped to its own branch.
 */
export const projectWhenToFilter = (
  when: RowLevelWhen,
  ctx: CurrentUserContext
): RowLevelFilterNode | undefined => {
  // A role the rule exempts reads every row its table permissions let her reach.
  if (exemptsFromRowRule(when, ctx)) return MATCH_EVERYTHING
  if (refusesSignedOut(when, ctx)) return MATCH_NOTHING_LEAF
  if (!isPredicateGroup(when)) {
    return projectPredicateToFilter(when, ctx)
  }
  const children = when.conditions.map((child) =>
    isPredicateGroup(child)
      ? (projectWhenToFilter(child, ctx) ?? MATCH_NOTHING_LEAF)
      : (projectPredicateToFilter(child, ctx) ?? MATCH_NOTHING_LEAF)
  )
  return when.logic === 'or' ? { or: children } : { and: children }
}

/**
 * A lookup leaf ({@link isLookupLeaf}) as the SQL list asks it, by the ids its
 * lookup admitted: a chain — the row's relationship is one of the related rows
 * the leaf admits; a `contains` on the table's own field — the row is one of
 * the rows whose field holds the value. `undefined` (no row visible) when the
 * chain cannot be followed or the leaf was not looked up for this reader.
 */
const projectLookupLeaf = (
  predicate: RowLevelPredicate,
  ctx: CurrentUserContext
): RowLevelLeafClause | undefined => {
  const ids = ctx.chainMatches?.get(chainLeafKey(predicate))
  if (ids === undefined) return undefined
  if (!isRowRuleChain(predicate.field)) return { field: 'id', operator: 'in', value: ids }
  const chain = parseRowRuleChain(predicate.field)
  return chain === undefined ? undefined : { field: chain.relation, operator: 'in', value: ids }
}

/** A lookup leaf against one record: the row (or the row it points to) is an admitted one. */
const evaluateLookupLeaf = (
  record: Readonly<Record<string, unknown>>,
  predicate: RowLevelPredicate,
  ctx: CurrentUserContext
): boolean => {
  const clause = projectLookupLeaf(predicate, ctx)
  if (clause === undefined) return false
  return compareValues('in', record[clause.field], clause.value as ResolvedPredicateValue)
}

/**
 * A leaf comparing a many-to-many field against one record: the record is one
 * of the rows the leaf's lookup admitted. On a row as a write would leave it,
 * the links the write names are judged with it: alone when they are the whole
 * set, laid over the stored verdict when the write adds them.
 */
const evaluateLinksLeaf = (
  record: Readonly<Record<string, unknown>>,
  leaf: {
    readonly predicate: RowLevelPredicate
    readonly comparison: HeldComparison
    readonly values: readonly string[]
  },
  ctx: CurrentUserContext
): boolean => {
  const { predicate, comparison, values } = leaf
  const admitted = ctx.chainMatches?.get(chainLeafKey(predicate)) ?? []
  const stored = compareValues('in', record['id'], admitted as ResolvedPredicateValue)
  const { sent, replaces } = ctx.writtenLinks ?? { sent: {}, replaces: false }
  const links = sent[predicate.field]
  if (links === undefined) return stored
  const linksPass = heldValuesMatch(links, comparison, values)
  if (replaces) return linksPass
  // An empty list clears the field: no link is left for the rule to match.
  if (heldValuesOf(links).length === 0) return false
  return comparison === 'any' ? stored || linksPass : stored && linksPass
}

/** A leaf comparing a field that holds several values, against one record. */
const evaluateHeldLeaf = (
  record: Readonly<Record<string, unknown>>,
  predicate: RowLevelPredicate,
  { held, comparison }: NonNullable<ReturnType<typeof heldLeafOf>>,
  ctx: CurrentUserContext
): boolean => {
  const values = comparedValuesOf(resolvePredicateValue(predicate.value, ctx))
  if (values === undefined) return false
  return held.kind === 'links'
    ? evaluateLinksLeaf(record, { predicate, comparison, values }, ctx)
    : heldValuesMatch(record[predicate.field], comparison, values)
}

/**
 * Evaluate a single `field/operator/value` triple against a record (base
 * case of {@link evaluateRecordAgainstPredicate}).
 */
const evaluateTriple = (
  record: Readonly<Record<string, unknown>>,
  predicate: RowLevelPredicate,
  ctx: CurrentUserContext
): boolean => {
  if (isLookupLeaf(predicate)) return evaluateLookupLeaf(record, predicate, ctx)
  const heldLeaf = heldLeafOf(predicate, ctx)
  if (heldLeaf !== undefined) return evaluateHeldLeaf(record, predicate, heldLeaf, ctx)
  if (ctx.heldFields === UNKNOWN_HELD_FIELDS) return false
  const resolved = resolvePredicateValue(predicate.value, ctx)
  if (resolved === undefined) return false

  const fieldValue = record[predicate.field]
  const comparison = comparisonOf(predicate, ctx)
  return comparison === undefined
    ? compareValues(predicate.operator, fieldValue, resolved)
    : comparison.matches(fieldValue, resolved)
}

/**
 * Evaluate a record against a row-level `when` predicate. Used for:
 *  - direct GET-by-id (404 if false)
 *  - PATCH / DELETE pre-checks (404 if false)
 *  - create.when validation (404 if false, so the scope is not discoverable)
 *
 * Handles both forms:
 *  - single triple: the record's `field` value is compared against the
 *    resolved predicate value using the operator semantics. An empty value
 *    (`null`) or a field the record does not have (`undefined`) satisfies no
 *    operator — not `eq`, not `in`, and not `neq` either — as the records list
 *    answers the same rule in SQL, where `NULL <> 'draft'` is not true. A field
 *    holding several values is compared by the values it holds.
 *  - composite group: recurses over `conditions`, combining with `every`
 *    (logic `'and'`, the default) or `some` (logic `'or'`).
 */
export const evaluateRecordAgainstPredicate = (
  record: Readonly<Record<string, unknown>>,
  predicate: RowLevelWhen,
  ctx: CurrentUserContext
): boolean => {
  if (exemptsFromRowRule(predicate, ctx)) return true
  if (refusesSignedOut(predicate, ctx)) return false
  if (isPredicateGroup(predicate)) {
    const evaluateChild = (child: RowLevelWhen): boolean =>
      evaluateRecordAgainstPredicate(record, child, ctx)
    return predicate.logic === 'or'
      ? predicate.conditions.some(evaluateChild)
      : predicate.conditions.every(evaluateChild)
  }
  return evaluateTriple(record, predicate, ctx)
}

/**
 * `fieldValue` (the stored value) satisfies `operator` against `resolved`.
 *
 * SECURITY: an empty stored value satisfies nothing, `neq` included. The list
 * answers the rule in SQL, where a NULL compares as unknown and the row is
 * dropped; a single-record door that admitted it would reach a row the list
 * hides.
 */
const compareValues = (
  operator: RowLevelPredicate['operator'],
  fieldValue: unknown,
  resolved: ResolvedPredicateValue
): boolean => {
  if (fieldValue === undefined || fieldValue === null) return false
  if (operator === 'eq') return scalarEquals(fieldValue, resolved)
  if (operator === 'neq') return !scalarEquals(fieldValue, resolved)
  if (operator === 'in') {
    const arr = Array.isArray(resolved) ? resolved : [resolved]
    return arr.some((candidate) => scalarEquals(fieldValue, candidate))
  }
  return false
}

/**
 * The number a rule value written as text names (`'12.50'` → `12.5`), or
 * `undefined` for text that is not a number.
 */
const numberWrittenAsText = (value: string): number | undefined => {
  if (value.trim() === '') return undefined
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : undefined
}

/**
 * `a` (the stored value, read by `readStoredValues`) equals `b` (the rule's).
 *
 * A stored number is compared as a number, as the database compares it when
 * the list answers the rule in SQL: `12.5` equals a rule value written
 * `'12.50'`. Any other pair of different types is compared by its text, so a
 * numeric id equals the same id written as text.
 */
const scalarEquals = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (a === undefined || a === null || b === undefined || b === null) return false
  if (typeof a === typeof b) return false
  if (typeof a === 'number' && typeof b === 'string') return numberWrittenAsText(b) === a
  return String(a) === String(b)
}
