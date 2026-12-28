/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A copy of a record (a duplicate) and a link's `selection`: a copy adds every
 * link it carries, so each is judged, with the one answer the picker and the
 * write check ask (`offeredConditionsFor`), `$record` read on the copy itself.
 */

import { Effect } from 'effect'
import {
  keysOf,
  mergedProbes,
  offeredKeys,
  probeKey,
  recordAsReaderSees,
  selectedFieldsOf,
  type CheckContext,
  type Probe,
  type SelectedField,
} from './link-selection-check'
import { offeredConditionsFor, offerReaderFacts } from './link-selection-offer'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** `row` with each key of `field` the selection did not offer taken out. */
const withoutUnofferedKeys = (
  row: Readonly<Record<string, unknown>>,
  field: SelectedField,
  offered: ReadonlySet<string>
): Readonly<Record<string, unknown>> => {
  if (!Object.hasOwn(row, field.name)) return row
  const kept = keysOf(row[field.name]).filter((key) => offered.has(key))
  if (field.many) return { ...row, [field.name]: kept }
  if (kept.length > 0) return row
  // A single key the selection does not offer is left out, as an unreadable one is.
  return Object.fromEntries(Object.entries(row).filter(([name]) => name !== field.name))
}

/**
 * The rows a copy carries (a duplicate) with every link key its field's
 * selection no longer offers the writer taken out, as a key she may not read
 * is (`keepReadableLinkTargets`): a copy adds every link it carries, so each
 * is judged, and the copy is written with every other value. `$record` is read
 * on the copy itself. Run after the read pass, on keys she may read.
 */
export const keepOfferedLinkTargets = (input: {
  readonly app: App
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly reader: LinkReader | undefined
}): Effect.Effect<
  readonly Readonly<Record<string, unknown>>[],
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, session, tableName, rows, reader } = input
    if (reader === undefined || reader.writesAsApp === true) return rows
    const fields = selectedFieldsOf(app, tableName)
    if (fields.length === 0) return rows
    const context: CheckContext = { app, session, tableName, reader, fields }
    const facts = yield* offerReaderFacts(app, reader)
    const perRow = rows.map((record) =>
      fields.flatMap((field): readonly Probe[] => {
        const keys = Object.hasOwn(record, field.name) ? keysOf(record[field.name]) : []
        if (keys.length === 0) return []
        const link = field
        const seen = recordAsReaderSees(app, tableName, reader, record)
        const conditions = offeredConditionsFor({
          app,
          tableName,
          link,
          reader,
          facts,
          record: seen,
        })
        return [{ field, keys, conditions }]
      })
    )
    const offered = new Map(
      yield* Effect.forEach(mergedProbes(perRow), (probe) =>
        offeredKeys(context, probe).pipe(Effect.map((keys) => [probeKey(probe), keys] as const))
      )
    )
    return rows.map((row, index) =>
      (perRow[index] ?? []).reduce(
        (kept, probe) =>
          withoutUnofferedKeys(kept, probe.field, offered.get(probeKey(probe)) ?? new Set()),
        row
      )
    )
  }).pipe(Effect.withSpan('tables.keep-offered-link-targets'))
