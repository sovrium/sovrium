/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The second half of the link target check: a link whose field declares a
 * `selection` accepts only the records that selection offers.
 *
 * It runs AFTER the read check (`refuseUnreadableLinkTargets`), which has
 * already refused a target the writer may not read exactly as a missing one.
 * So the refusal here — `400`, `<field>: the linked record is not one this
 * field offers` — is only ever said about a record she may read, and never
 * tells a hidden record from a missing one: a key that does not exist is still
 * answered as missing.
 *
 * - **Only the keys a write ADDS are judged.** A key the record already holds
 *   (its many-to-one value, or one of its many-to-many links) is kept, even
 *   when its target has since left the selection.
 * - **`$record.<field>` is read on the record as the write leaves it**: the
 *   stored row with the write's values over it, so one write that changes a
 *   deal's company and its contact judges the contact on the new company.
 *   The value is bound as a parameter by the filter compiler.
 * - **What is offered is the one answer the picker reads too**
 *   (`offeredConditionsFor`, `link-selection-offer.ts`): the view as its
 *   records read applies it, the filter, every condition rewritten as the
 *   records list rewrites a filter for her, read through `listFilterForReader`.
 * - **Whose writes**: every write that names a person (a `LinkReader`). A
 *   write with none (a seed, a command-line import, an automation nobody
 *   started) and a run marked `writesAsApp` (an automation) write as the app
 *   and are not judged.
 *
 * Cost: nothing at all for a table whose links declare no selection, or a
 * write naming none of them. Otherwise one `id IN (…)` read per selection field
 * and per distinct `$record` value set, over at most {@link KEY_CHUNK} keys a
 * read; the rows a batch update holds are read in chunks of the same size, and
 * the many-to-many links they hold in one read. A refusal costs one more read,
 * to answer a key that does not exist as missing.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ForeignKeyViolationError, ValidationError } from '@/domain/errors'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import {
  addedKeys,
  selectionOf,
  type LinkSelection,
} from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { offeredConditionsFor, offerReaderFacts } from './link-selection-offer'
import { listFilterForReader } from './list-filter-for-reader'
import { readManyToManyLinks } from './to-many-link-reads'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  QueryFilterNode,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** The sentence a refused link is answered with, after its field's name. */
export const UNOFFERED_LINK = 'the linked record is not one this field offers'

/** How many keys one read names, far below both engines' parameter ceilings. */
const KEY_CHUNK = 500

/** One record a write proposes, as this check reads it. */
export interface SelectionWrite {
  readonly fields: Readonly<Record<string, unknown>>
  /** The record an update changes, read in bulk when the check needs it. */
  readonly recordId?: string
  /** The row as it stands, when the write cannot name it by id (an upsert). */
  readonly held?: Effect.Effect<
    Readonly<Record<string, unknown>> | null | undefined,
    TableReadError,
    OrganizationBoundary
  >
}

/** A link field that declares a selection. */
export interface SelectedField {
  readonly name: string
  readonly related: Table
  readonly many: boolean
  readonly selection: LinkSelection
}

/** One field a write adds keys to, and the record its `$record` values are read on. */
interface Ask {
  readonly field: SelectedField
  readonly record: Readonly<Record<string, unknown>>
  readonly keys: readonly string[]
}

/** One read to make: the keys a field's offered conditions, made concrete, are asked about. */
export interface Probe {
  readonly field: SelectedField
  /** `undefined` when the selection offers her nothing at all. */
  readonly conditions: readonly QueryFilterNode[] | undefined
  readonly keys: readonly string[]
}

/** The link fields of `tableName` that declare a selection and store keys. */
export const selectedFieldsOf = (app: App, tableName: string): readonly SelectedField[] =>
  (findTableByName(app.tables, tableName)?.fields ?? []).flatMap((field) => {
    const loose = field as { readonly relatedTable?: unknown; readonly relationType?: unknown }
    if (field.type !== 'relationship' || loose.relationType === 'one-to-many') return []
    const selection = selectionOf(field)
    const related =
      typeof loose.relatedTable === 'string'
        ? findTableByName(app.tables, loose.relatedTable)
        : undefined
    if (selection === undefined || related === undefined) return []
    if (selection.view === undefined && selection.filter === undefined) return []
    const many = loose.relationType === 'many-to-many'
    return [{ name: field.name, related, many, selection }]
  })

/** The keys a relationship value names; blanks name nothing. */
export const keysOf = (value: unknown): readonly string[] =>
  (Array.isArray(value) ? value : [value])
    .filter((key): key is string | number => typeof key === 'string' || typeof key === 'number')
    .map(String)
    .filter((key) => key !== '')

/** `items` in slices of {@link KEY_CHUNK}. */
const chunksOf = <T>(items: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / KEY_CHUNK) }, (_, index) =>
    items.slice(index * KEY_CHUNK, (index + 1) * KEY_CHUNK)
  )

/** The rows `ids` of `tableName` as they stand, by id, read in chunks. */
const rowsById = (
  session: Readonly<UserSession>,
  tableName: string,
  ids: readonly string[]
): Effect.Effect<
  ReadonlyMap<string, Readonly<Record<string, unknown>>>,
  TableReadError,
  TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (ids.length === 0) return new Map()
    const repo = yield* TableRepository
    const pages = yield* Effect.forEach(chunksOf([...new Set(ids)]), (chunk) =>
      repo.listRecords({
        session,
        tableName,
        filter: { and: [{ field: 'id', operator: 'in', value: [...chunk] }] },
      })
    )
    return new Map(pages.flat().map((row) => [String(row['id']), row] as const))
  })

/** What the check needs of the record each write changes: its stored row and its links. */
interface Held {
  readonly rows: ReadonlyMap<string, Readonly<Record<string, unknown>>>
  readonly links: Readonly<Record<string, Readonly<Record<string, readonly (string | number)[]>>>>
}

/** The rows and many-to-many links the updates among `writes` hold. */
const heldOf = (
  context: CheckContext,
  writes: readonly SelectionWrite[]
): Effect.Effect<
  Held,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, session, tableName, fields } = context
    const ids = writes.flatMap((write) => (write.recordId === undefined ? [] : [write.recordId]))
    const rows = yield* rowsById(session, tableName, ids)
    const many = fields.filter((field) => field.many).map((field) => field.name)
    const links =
      many.length === 0 || ids.length === 0
        ? {}
        : yield* readManyToManyLinks(app, tableName, ids, { fields: many.join(',') })
    return { rows, links }
  })

/** Who is writing and where: what every step below reads. */
export interface CheckContext {
  readonly app: App
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly reader: LinkReader
  readonly fields: readonly SelectedField[]
}

/** The row an update holds, read in bulk by id or through its own read. */
const heldRowOf = (
  write: SelectionWrite,
  held: Held
): Effect.Effect<
  Readonly<Record<string, unknown>> | undefined,
  TableReadError,
  OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (write.recordId !== undefined) return held.rows.get(write.recordId)
    if (write.held === undefined) return undefined
    return (yield* write.held) ?? undefined
  })

/** The keys `field` already holds on the record `write` changes. */
const heldKeys = (
  field: SelectedField,
  write: SelectionWrite,
  row: Readonly<Record<string, unknown>> | undefined,
  held: Held
): readonly string[] => {
  if (!field.many) return row === undefined ? [] : keysOf(row[field.name])
  const id = write.recordId ?? (row === undefined ? undefined : String(row['id']))
  return id === undefined ? [] : (held.links[id]?.[field.name] ?? []).map(String)
}

/** The asks one write makes: each selection field it adds keys to. */
const asksOf = (
  context: CheckContext,
  write: SelectionWrite,
  held: Held
): Effect.Effect<readonly Ask[], TableReadError, OrganizationBoundary> =>
  Effect.gen(function* () {
    const named = context.fields.filter((field) => Object.hasOwn(write.fields, field.name))
    if (named.length === 0) return []
    const row = yield* heldRowOf(write, held)
    const record = recordAsReaderSees(context.app, context.tableName, context.reader, {
      ...(row ?? {}),
      ...write.fields,
    })
    return named.flatMap((field) => {
      const keys = addedKeys(keysOf(write.fields[field.name]), heldKeys(field, write, row, held))
      return keys.length === 0 ? [] : [{ field, record, keys }]
    })
  })

/**
 * The record as a link's selection reads `$record.<field>` from it for
 * `reader`: a field she reads masked is left out, so a condition reading it is
 * blank and matches no record. The load rule refuses a selection reading a
 * field a writer reads masked; this holds whatever the config.
 */
export const recordAsReaderSees = (
  app: App,
  tableName: string,
  reader: LinkReader,
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const caller = { role: reader.role, groups: reader.groups ?? [] }
  const masked = maskedFieldNamesFor(app, tableName, [caller])
  if (masked.size === 0) return record
  return Object.fromEntries(Object.entries(record).filter(([name]) => !masked.has(name)))
}

/** Whether a write needs the row it changes: it adds keys, or reads `$record`. */
const needsHeld = (context: CheckContext, write: SelectionWrite): boolean =>
  context.fields.some((field) => Object.hasOwn(write.fields, field.name)) &&
  (write.recordId !== undefined || write.held !== undefined)

/** The keys among a probe's the selection offers her, read as her records list reads them. */
export const offeredKeys = (
  context: CheckContext,
  probe: Probe
): Effect.Effect<
  ReadonlySet<string>,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { conditions } = probe
    if (conditions === undefined) return new Set<string>()
    const [repo, tableName] = [yield* TableRepository, probe.field.related.name]
    const pages = yield* Effect.forEach(chunksOf(probe.keys), (chunk) =>
      Effect.gen(function* () {
        const asked = { and: [...conditions, { field: 'id', operator: 'in', value: [...chunk] }] }
        const filter = yield* listFilterForReader(
          { app: context.app, tableName, filter: asked as QueryFilter },
          context.reader
        )
        return yield* repo.listRecords({
          session: context.session,
          tableName,
          ...(filter && { filter }),
        })
      })
    )
    return new Set(pages.flat().map((row) => String(row['id'])))
  }).pipe(Effect.withSpan('tables.offered-keys'))

/** A probe's identity: its field and its filter, made concrete. */
export const probeKey = (probe: Probe): string =>
  `${probe.field.name}\u0000${JSON.stringify(probe.conditions ?? null)}`

/** The probes of every write, the same field and filter asked once for all their keys. */
export const mergedProbes = (perWrite: readonly (readonly Probe[])[]): readonly Probe[] => {
  const byKey = perWrite.flat().reduce((merged, probe) => {
    const previous = merged.get(probeKey(probe))
    const keys = [...new Set([...(previous?.keys ?? []), ...probe.keys])]
    return new Map([...merged, [probeKey(probe), { ...probe, keys }]])
  }, new Map<string, Probe>())
  return [...byKey.values()]
}

/**
 * The answer to a probe some of whose keys are not offered: a key that does
 * not exist is answered as missing, as the read check answers it; otherwise
 * the keys are records the writer may read, and the refusal says so.
 */
const refusalOf = (
  context: CheckContext,
  refused: Probe,
  offered: ReadonlySet<string> | undefined
): Effect.Effect<
  never,
  ValidationError | ForeignKeyViolationError | TableReadError,
  TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { name, related } = refused.field
    const unoffered = refused.keys.filter((key) => offered?.has(key) !== true)
    const existing = yield* rowsById(context.session, related.name, unoffered)
    if (unoffered.some((key) => !existing.has(key))) {
      return yield* Effect.fail(
        new ForeignKeyViolationError(`referenced ${name} does not exist`, name)
      )
    }
    return yield* Effect.fail(new ValidationError(`${name}: ${UNOFFERED_LINK}`))
  })

/**
 * Refuse a write that ADDS a link key its field's `selection` does not offer.
 * A key that does not exist is answered as missing, as the read check answers
 * it; every other refused key is one the writer may read, answered `400`.
 */
export const refuseUnofferedLinkTargets = (input: {
  readonly app: App
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly writes: readonly SelectionWrite[]
  readonly reader: LinkReader | undefined
}): Effect.Effect<
  void,
  ValidationError | ForeignKeyViolationError | TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, session, tableName, writes, reader } = input
    // A write no person makes (a seed, an import, an automation) is not judged.
    if (reader === undefined || reader.writesAsApp === true) return
    const fields = selectedFieldsOf(app, tableName)
    if (fields.length === 0) return
    const context: CheckContext = { app, session, tableName, reader, fields }
    const judged = writes.filter((write) => fields.some((f) => Object.hasOwn(write.fields, f.name)))
    if (judged.length === 0) return
    const held = yield* heldOf(
      context,
      judged.filter((write) => needsHeld(context, write))
    )
    const asks = yield* Effect.forEach(judged, (write) => asksOf(context, write, held))
    if (asks.every((ask) => ask.length === 0)) return
    const facts = yield* offerReaderFacts(app, reader)
    const perWrite = asks.map((ask) =>
      ask.map(({ field, record, keys }): Probe => ({
        field,
        keys,
        conditions: offeredConditionsFor({ app, tableName, link: field, reader, facts, record }),
      }))
    )
    const probes = mergedProbes(perWrite)
    const offered = new Map(
      yield* Effect.forEach(probes, (probe) =>
        offeredKeys(context, probe).pipe(Effect.map((keys) => [probeKey(probe), keys] as const))
      )
    )
    const refused = perWrite
      .flat()
      .find((probe) => probe.keys.some((key) => !offered.get(probeKey(probe))?.has(key)))
    if (refused === undefined) return
    return yield* refusalOf(context, refused, offered.get(probeKey(refused)))
  }).pipe(Effect.withSpan('tables.refuse-unoffered-link-targets'))
