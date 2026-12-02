/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  cookieNameForScope,
  pickCandidateSlugs,
  resolveActiveAssignmentForScope,
} from '@/domain/models/app/auth/active-assignment-cookie'
import { valueNamesCurrentUser } from '@/domain/models/app/current-user-mention'
import {
  classifyCurrentUserValue,
  holdsUnresolvableCurrentUser,
  resolveCurrentUserList,
  resolveCurrentUserScalarValue,
} from '@/domain/models/app/pages/current-user-ref'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { CurrentUserRef, DataFilter } from '@/domain/models/app/pages/components/data-source'

/**
 * `$currentUser.activeAssignment` resolver — see
 * `domain/services/active-assignment-cookie.ts` for the cookie-name
 * contract and the pure validation/fallback predicates this file
 * composes.
 *
 * The resolver scans the configured `auth.scopeTables` (or, when
 * unavailable, falls back to scanning cookie names):
 *   1. For each candidate slug, read the
 *      `sovrium_active_assignment_<slug>` cookie value (if any).
 *   2. Validate the value against the user's `user_access` rows; on
 *      success the value wins.
 *   3. On tamper / absence, fall back to the first accessible record
 *      from `user_access` for that slug.
 *
 * Server-side validation defeats cookie tampering: a malicious cookie
 * pointing at a record outside the user's `user_access` is silently
 * discarded.
 *
 * Apps that need scope-specific resolution should use
 * `$currentUser.assignments.<table>` instead — that path does not honour
 * the active-scope cookie.
 */

export type CurrentUserResolutionContext = {
  readonly session: SessionInfo | undefined
  readonly cookies: Readonly<Record<string, string>> | undefined
  /**
   * Reads the user's accessible record-ids from `user_access` for one
   * scope table. Mandatory: it is the ONLY thing that distinguishes a
   * legitimate active-assignment cookie from a forged one, and the
   * resolved value feeds data filters. An optional reader would let a
   * caller silently disable that validation, so the type forbids it.
   */
  readonly fetchAssignments: (
    userId: string,
    tableSlug: string,
    role?: string
  ) => Promise<readonly string[]>
  /**
   * Scope-table slugs declared in `auth.scopeTables`, in declaration
   * order. Mandatory so cookie values are matched against the configured
   * scope set rather than against whatever slugs a request's cookie
   * names happen to spell. Pass `[]` for an app that declares no scope
   * tables — the resolver then falls back to a cookie-name scan, which
   * is safe because every candidate is still validated through
   * `fetchAssignments`.
   */
  readonly scopeTables: readonly string[]
}

/**
 * Normalise an app's declared scope tables into the list
 * {@link CurrentUserResolutionContext.scopeTables} requires.
 *
 * An app that declares no scope tables yields `[]` — a real
 * configuration, not a missing argument. Lives here rather than at each
 * call site so the three resolvers cannot drift on what "no scope
 * tables" means.
 */
export const scopeTablesOf = (app: {
  readonly auth?: { readonly scopeTables?: readonly string[] }
}): readonly string[] => app.auth?.scopeTables ?? []

/**
 * Discriminated outcome of resolving a single filter.
 *
 * - `ok` : the filter is resolved (or the value contains no $currentUser ref)
 * - `unauthorized` : a `$currentUser` ref was encountered without a session.
 *   The page route should respond 401 — see Z-1 §0.1 #3 in
 * [internal ref].
 * - `bypass` : the user is unrestricted (Better Auth admin) and the filter
 *   uses an assignments-based scope. The filter is dropped entirely so the
 *   data source returns all records.
 */
export type FilterResolution =
  | { readonly kind: 'ok'; readonly filter: DataFilter }
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'bypass' }

/**
 * Resolves a single filter's `value` if it contains a `$currentUser`
 * reference. Returns the filter unchanged when the value is a plain
 * literal.
 */
export const resolveFilter = async (
  filter: DataFilter,
  ctx: CurrentUserResolutionContext
): Promise<FilterResolution> => {
  // A value naming `$currentUser` in a spelling the engine does not know, or a
  // list holding one, matches no row: never the list compared as text, which a
  // `neq` would turn into every row.
  if (holdsUnresolvableCurrentUser(filter.value)) {
    return { kind: 'ok', filter: { ...filter, operator: 'in', value: [] } }
  }
  if (Array.isArray(filter.value)) return resolveListFilter(filter, filter.value, ctx)
  const classified = classifyCurrentUserValue(filter.value)
  if (classified.kind !== 'reference') return { kind: 'ok', filter }
  const { ref } = classified

  // Defense-in-depth: any $currentUser reference REQUIRES a session.
  if (!ctx.session) return { kind: 'unauthorized' }

  // Unrestricted bypass — global admins see all records that an assignment
  // filter would otherwise scope.
  if (ctx.session.isUnrestricted && isAssignmentRef(ref)) return { kind: 'bypass' }

  const resolved = await resolveRef(ref, ctx)
  // A value the reader does not have (no email on record) matches no row —
  // never the empty text, which a row can hold.
  if (resolved === NO_READER_VALUE) {
    return { kind: 'ok', filter: { ...filter, operator: 'in', value: [] } }
  }
  return { kind: 'ok', filter: { ...filter, value: resolved } }
}

/**
 * A filter whose value is a list, resolved entry by entry as a row rule's is
 * ({@link resolveCurrentUserList}): her own value in place of each reference,
 * the ids of an `.assignments.<table>` entry spread in. A list naming the
 * reader needs a session, as a single reference does; one entry the reader has
 * no value for leaves the whole list matching no row.
 */
const resolveListFilter = async (
  filter: DataFilter,
  list: readonly unknown[],
  ctx: CurrentUserResolutionContext
): Promise<FilterResolution> => {
  if (!valueNamesCurrentUser(list)) return { kind: 'ok', filter }
  if (!ctx.session) return { kind: 'unauthorized' }
  const values = await Promise.all(
    list.map((entry) => {
      const classified = classifyCurrentUserValue(entry)
      return classified.kind === 'reference' ? resolveRef(classified.ref, ctx) : undefined
    })
  )
  const resolved = resolveCurrentUserList(list, (_ref, index) =>
    values[index] === NO_READER_VALUE ? undefined : values[index]
  )
  return resolved === undefined
    ? { kind: 'ok', filter: { ...filter, operator: 'in', value: [] } }
    : { kind: 'ok', filter: { ...filter, value: resolved as DataFilter['value'] } }
}

/**
 * Resolves an array of filters. Short-circuits on the first
 * `unauthorized` result.
 *
 * Returns either:
 * - `{ kind: 'ok', filter: DataFilter[] }` with bypassed filters dropped
 * - `{ kind: 'unauthorized' }` if any $currentUser ref was hit without auth
 */
export type FiltersResolution =
  | { readonly kind: 'ok'; readonly filter: readonly DataFilter[] }
  | { readonly kind: 'unauthorized' }

export const resolveFilters = async (
  filters: readonly DataFilter[] | undefined,
  ctx: CurrentUserResolutionContext
): Promise<FiltersResolution> => {
  if (!filters || filters.length === 0) return { kind: 'ok', filter: filters ?? [] }

  const resolutions = await Promise.all(filters.map((f) => resolveFilter(f, ctx)))
  if (resolutions.some((r) => r.kind === 'unauthorized')) return { kind: 'unauthorized' }

  const ok = resolutions
    .filter((r): r is { kind: 'ok'; filter: DataFilter } => r.kind === 'ok')
    .map((r) => r.filter)
  return { kind: 'ok', filter: ok }
}

/**
 * Returns true when at least one filter names `$currentUser` — a reference in
 * either form, a spelling the engine does not resolve, or a list entry that is
 * one of them — so the filter is read by {@link resolveFilters}.
 */
export const hasCurrentUserRef = (filters: readonly DataFilter[] | undefined): boolean => {
  if (!filters || filters.length === 0) return false
  return filters.some((f) => valueNamesCurrentUser(f.value))
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const isAssignmentRef = (ref: CurrentUserRef): boolean =>
  ref.path.kind === 'assignment' || ref.path.kind === 'activeAssignment'

/** What {@link resolveRef} answers for a scalar the reader does not have. */
const NO_READER_VALUE: unique symbol = Symbol('no reader value')

/** The account's value of one attribute; one it holds no value for matches no row. */
const attributeOf = (
  session: NonNullable<CurrentUserResolutionContext['session']>,
  name: string
): string | number | boolean | typeof NO_READER_VALUE => {
  const value = session.attributes?.[name]
  if (typeof value === 'number' || typeof value === 'boolean') return value
  return typeof value === 'string' && value !== '' ? value : NO_READER_VALUE
}

const resolveRef = async (
  ref: CurrentUserRef,
  ctx: CurrentUserResolutionContext
): Promise<string | number | boolean | readonly string[] | typeof NO_READER_VALUE> => {
  const session = ctx.session!

  if (ref.path.kind === 'scalar') {
    const scalar = resolveCurrentUserScalarValue(ref, session)
    return scalar.kind === 'resolved' ? scalar.value : NO_READER_VALUE
  }

  if (ref.path.kind === 'assignment') {
    return ctx.fetchAssignments(session.userId, ref.path.tableSlug, ref.path.role)
  }

  if (ref.path.kind === 'attribute') return attributeOf(session, ref.path.name)

  // activeAssignment — read the active-scope cookie set by P-6 with
  // server-side validation and tamper-resistant fallback. No active scope is a
  // value the reader does not have: no row, never the empty text a row can hold.
  const active = await resolveActiveAssignment(session.userId, ctx)
  return active === '' ? NO_READER_VALUE : active
}

/**
 * Resolve the active-assignment recordId for the current user.
 *
 * Walks the candidate scope-table slugs (deterministic declaration order
 * from `auth.scopeTables`, or cookie-derived fallback) and returns the
 * first slug whose validation chain produces a valid recordId.
 *
 * For each candidate slug:
 *   - If the cookie value is present AND included in the user's
 *     `user_access.record_ids`, return it (happy path).
 *   - Otherwise, return the first accessible record_id (fallback).
 *
 * Returns `''` when no scope yields a valid recordId — keeps downstream
 * filter equality checks producing zero rows rather than crashing.
 */
const resolveActiveAssignment = async (
  userId: string,
  ctx: CurrentUserResolutionContext
): Promise<string> => {
  const cookies = ctx.cookies ?? {}
  const { fetchAssignments } = ctx

  const candidateSlugs = pickCandidateSlugs(ctx.scopeTables, Object.keys(cookies))

  // Walk slugs in declaration order; first valid recordId wins.
  // We iterate sequentially (Promise reduce) rather than parallel because
  // we usually only have one or two scope tables and a serial walk reads
  // the simplest under the no-mutable-loops rule.
  return candidateSlugs.reduce<Promise<string>>(async (accPromise, slug) => {
    const acc = await accPromise
    if (acc !== '') return acc

    const cookieValue = cookies[cookieNameForScope(slug)]
    const accessible = await fetchAssignments(userId, slug)
    return resolveActiveAssignmentForScope(cookieValue, accessible)
  }, Promise.resolve(''))
}
