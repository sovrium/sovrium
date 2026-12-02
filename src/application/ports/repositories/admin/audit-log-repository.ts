/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The admin audit log, as the use-cases that write and read it see it.
 *
 * Every method is TOTAL: the store absorbs its own failures (a missing table
 * on a boot path, a transient driver error) and answers with the empty value,
 * logging the cause. An audit write must never fail the request whose action
 * already succeeded, and a read endpoint must answer rather than 500 when the
 * table is not there yet.
 *
 * One method is not: `appendOrFail`, for an action that must not go ahead
 * unless its entry is stored (a reveal of write-only values). It fails with
 * {@link AuditLogWriteError} instead of absorbing.
 */

import { Context, Data, type Effect, type Option } from 'effect'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/** An entry `appendOrFail` was asked to store was not stored. */
export class AuditLogWriteError extends Data.TaggedError('AuditLogWriteError')<{
  readonly cause: unknown
}> {}

export interface AuditListFilter {
  readonly actorId?: string | undefined
  readonly action?: string | undefined
  /**
   * Transport ("canal") filter — narrows the feed to entries made through one
   * modality (`config-file | env | api | mcp | restore`). Backs the
   * `GET /api/admin/audit-log?transport=` filter.
   */
  readonly transport?: string | undefined
  /**
   * Resource-type filter — narrows the feed to entries touching one kind of
   * resource (`config`, `form`, `form.submission`, `table.record`, …). Backs
   * the `GET /api/admin/audit-log?resourceType=` filter.
   *
   * Matched EXACTLY, never by prefix: several catalog resource types are
   * dotted compounds sharing a parent's prefix (`form` vs `form.submission`,
   * `automation` vs `automation.run`), so a prefix match would silently
   * over-return the children when the parent is requested.
   *
   * The value set is OPEN — every new `ACTION_CATALOG` row may introduce a
   * resource type — so an unrecognised value is a predicate that matches
   * nothing (200 with an empty item set), not a client error.
   */
  readonly resourceType?: string | undefined
  /**
   * Resource-id filter — narrows the feed to entries about ONE resource (an
   * automation's name, a user's id). Matched exactly. Used with `action` to
   * find, say, the latest `automation.resumed` of one automation.
   */
  readonly resourceId?: string | undefined
  /** Entries at or after this instant only. */
  readonly since?: Readonly<Date> | undefined
  /** Entries strictly before this instant only. */
  readonly until?: Readonly<Date> | undefined
  /**
   * Free-text term over the actor email, the action and the resource id, as a
   * case-insensitive literal substring. Never the metadata, which holds
   * whatever an emitter attached. `undefined` means no search.
   */
  readonly q?: string | undefined
  /** Entries whose severity is one of these. An empty list matches nothing. */
  readonly severities?: readonly string[] | undefined
  /** Entries whose action is one of these. An empty list matches nothing. */
  readonly actions?: readonly string[] | undefined
  /**
   * `true` leaves the reads out: every entry whose action ends in `.queried`
   * or `.read`, which records someone looking and nothing changing. Absent or
   * `false` keeps them, as the trail has always answered.
   */
  readonly withoutReads?: boolean | undefined
}

/**
 * A position in the trail's newest-first order: the entry's instant (ISO, to
 * the millisecond) and its id, which breaks ties on the instant.
 */
export interface AuditPagePosition {
  readonly timestamp: string
  readonly id: string
}

/** One page request: the filter, the page size, and the entry the page starts after. */
export interface AuditPageQuery {
  readonly filter: AuditListFilter
  readonly limit: number
  readonly after?: AuditPagePosition | undefined
}

/** One page of the trail, and whether any entry follows its last one. */
export interface AuditPage {
  readonly entries: readonly AuditLogEntry[]
  readonly hasMore: boolean
}

/** One actor the trail names, labelled as the list shows it, with its entry count. */
export interface AuditActorFacet {
  readonly id: string
  readonly label: string
  readonly count: number
}

/** The actors and the actions the trail holds, most entries first. */
export interface AuditFacets {
  readonly actors: readonly AuditActorFacet[]
  readonly actions: readonly AuditActionCount[]
}

/** One action's count over a window, most frequent first. */
export interface AuditActionCount {
  readonly action: string
  readonly count: number
}

export class AuditLogRepository extends Context.Service<
  AuditLogRepository,
  {
    /** Persist one entry. */
    readonly append: (entry: Readonly<AuditLogEntry>) => Effect.Effect<void>
    /**
     * Persist one entry, or fail: for an action that must not proceed unless
     * the trail holds it. Never absorbs the store's failure.
     */
    readonly appendOrFail: (
      entry: Readonly<AuditLogEntry>
    ) => Effect.Effect<void, AuditLogWriteError>
    /** Entries matching the filter, newest first. */
    readonly list: (filter?: AuditListFilter) => Effect.Effect<readonly AuditLogEntry[]>
    /**
     * One page of the entries matching the filter, newest first, ties on the
     * instant broken by the id (descending): the order the cursor names, read
     * in the database so a page costs its own rows rather than the whole trail.
     */
    readonly listPage: (query: Readonly<AuditPageQuery>) => Effect.Effect<AuditPage>
    /** The entry of this id, if the trail holds one. */
    readonly get: (id: string) => Effect.Effect<Option.Option<AuditLogEntry>>
    /** Per-action counts inside a half-open window, capped at `limit`. */
    readonly countByAction: (input: {
      readonly since: Readonly<Date>
      readonly until: Readonly<Date>
      readonly severities: readonly string[]
      readonly limit: number
    }) => Effect.Effect<readonly AuditActionCount[]>
    /** The actors and actions of the whole trail, each capped at `limit`, most entries first. */
    readonly facets: (limit: number) => Effect.Effect<AuditFacets>
  }
>()('AuditLogRepository') {}
