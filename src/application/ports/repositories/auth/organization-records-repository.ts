/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { App } from '@/domain/models/app'

/** Database error for the statements about records and the organisation they belong to. */
export class OrganizationRecordsDatabaseError extends Data.TaggedError(
  'OrganizationRecordsDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** How many records of one table are concerned. */
export interface TableRecordCount {
  readonly table: string
  readonly count: number
}

/**
 * What assigning came to: `absent`, no customer has that organisation;
 * `closed`, it takes no record any more; `assigned`, how many it was given in
 * each table that held some.
 */
export type OrganizationAssignment =
  | { readonly kind: 'absent' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'assigned'; readonly tables: readonly TableRecordCount[] }

/** Some rows, and how many there are in all. */
interface Sample<A> {
  readonly shown: readonly A[]
  readonly total: number
}

/** Where the organisations and the records describing them do not match. */
export interface OrganizationMismatches {
  /** Organisations no record of the table naming them describes. */
  readonly withoutRecord: Sample<{ readonly id: string; readonly name: string }>
  /** Records of that table describing no organisation there is. */
  readonly withoutOrganization: Sample<string>
}

/**
 * Whose the records of an app serving customer organisations are, read and set
 * outside any organisation: for the operator's command line and the start.
 */
export class OrganizationRecordsRepository extends Context.Service<
  OrganizationRecordsRepository,
  {
    /** The tables holding records of no organisation, and how many each; none when all have one. */
    readonly countUnassigned: (
      app: App
    ) => Effect.Effect<readonly TableRecordCount[], OrganizationRecordsDatabaseError>
    /**
     * Give every record of no organisation to one, with what the engine filed
     * under it: comments, history, files. A record that has one is never
     * touched. It runs in batches, so running it again finishes a run cut short.
     */
    readonly assign: (
      app: App,
      organizationId: string
    ) => Effect.Effect<OrganizationAssignment, OrganizationRecordsDatabaseError>
    /** Compare the organisations with the records of `auth.organizations.table`; `undefined` without one. */
    readonly findMismatches: (
      app: App
    ) => Effect.Effect<OrganizationMismatches | undefined, OrganizationRecordsDatabaseError>
  }
>()('OrganizationRecordsRepository') {}
