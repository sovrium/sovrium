/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The link target check for the keys an author declared on a customer table: a
 * `foreignKeys` entry, or a relationship naming its target by another column
 * than `id`. The database's constraint finds a target in any organisation, so
 * here each key is looked up within what the write reaches, and judged by the
 * writer's read rules like a link's. One naming no record she could link to is
 * refused as a missing one, before anything is written.
 *
 * - A key the record already holds is not a new link, and is kept.
 * - A key of several columns a change writes in part is judged whole, the other
 *   parts read on the record.
 *
 * Cost: nothing on a table declaring none, so nothing in an app serving no
 * organisations. Otherwise one read per declared key the write names, and one
 * more where the related table states a row-level read rule.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ForeignKeyViolationError } from '@/domain/errors'
import {
  declaredKeysOf,
  isSameKey,
  keyPartsOf,
  writesKey,
  writesKeyInPart,
  type DeclaredKey,
} from '@/domain/models/app/tables/link-key-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { admittedByReadRules } from './link-key-admission'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

type Values = Readonly<Record<string, unknown>>
type KeyParts = readonly string[]
type Needs = TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary

/** One record a write proposes, and the row it changes when it is an update. */
interface KeyedWrite {
  readonly fields: Values
  readonly held?: Effect.Effect<Values | null | undefined, TableReadError, OrganizationBoundary>
}

interface KeyWriter {
  readonly app: App
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly reader: LinkReader | undefined
}

/** Those among `asked` that name a record the writer may link to. */
const admittedParts = (
  { app, session, reader }: KeyWriter,
  key: DeclaredKey,
  asked: readonly KeyParts[]
): Effect.Effect<readonly KeyParts[], TableReadError, Needs> =>
  Effect.gen(function* () {
    const related = findTableByName(app.tables, key.relatedTable)
    if (related === undefined || asked.length === 0) return []
    const rows = yield* (yield* TableRepository).listRecords({
      session,
      tableName: related.name,
      filter: {
        and: key.columns.map((field, index) => ({
          field,
          operator: 'in',
          value: [...new Set(asked.map((parts) => parts[index]))],
        })),
      },
      columns: ['id', ...key.columns],
      primaryKey: related.primaryKey,
    })
    const targets = rows.flatMap((row) => {
      const parts = keyPartsOf(row, key.columns)
      return parts !== undefined && asked.some((one) => isSameKey(one, parts))
        ? [{ id: String(row['id']), parts }]
        : []
    })
    const readable = yield* admittedByReadRules(
      app,
      related,
      targets.map(({ id }) => id),
      reader
    )
    return targets
      .filter(({ id }) => readable === 'all' || readable.has(id))
      .map(({ parts }) => parts)
  })

/** The key `values` name, whole, or `undefined` when they write none of it or leave it empty. */
const askedOf = (values: Values, key: DeclaredKey): KeyParts | undefined =>
  writesKey(values, key) ? keyPartsOf(values, key.fields) : undefined

const isAmong = (admitted: readonly KeyParts[], parts: KeyParts): boolean =>
  admitted.some((one) => isSameKey(one, parts))

/** The values `write` leaves on the record under `key`, the parts it does not write read there. */
const valuesUnder = (
  { fields, held }: KeyedWrite,
  key: DeclaredKey
): Effect.Effect<Values, TableReadError, OrganizationBoundary> =>
  held === undefined || !writesKeyInPart(fields, key)
    ? Effect.succeed(fields)
    : Effect.map(held, (row) => ({ ...row, ...fields }))

/** Refuse the write when it changes `key` to one naming no record the writer may link to. */
const refuseKey = (
  writer: KeyWriter,
  key: DeclaredKey,
  writes: readonly KeyedWrite[]
): Effect.Effect<void, ForeignKeyViolationError | TableReadError, Needs> =>
  Effect.gen(function* () {
    const asked = yield* Effect.forEach(
      writes.filter(({ fields }) => writesKey(fields, key)),
      (write) =>
        Effect.map(valuesUnder(write, key), (values) => ({ write, parts: askedOf(values, key) }))
    )
    const named = asked.flatMap(({ write, parts }) =>
      parts === undefined ? [] : [{ write, parts }]
    )
    const admitted = yield* admittedParts(
      writer,
      key,
      named.map(({ parts }) => parts)
    )
    yield* Effect.forEach(
      named.filter(({ parts }) => !isAmong(admitted, parts)),
      ({ write, parts }) =>
        Effect.gen(function* () {
          const held = write.held === undefined ? undefined : yield* write.held
          if (held && isSameKey(keyPartsOf(held, key.fields), parts)) return
          return yield* Effect.fail(
            new ForeignKeyViolationError(`referenced ${key.name} does not exist`, key.name)
          )
        }),
      { discard: true }
    )
  })

/** Refuse the write when a declared key names a record its writer could not link to. */
export const refuseUnreachedKeys = (
  input: KeyWriter & { readonly writes: readonly KeyedWrite[] }
): Effect.Effect<void, ForeignKeyViolationError | TableReadError, Needs> =>
  Effect.forEach(
    declaredKeysOf(input.app, input.tableName),
    (key) => refuseKey(input, key, input.writes),
    { discard: true }
  ).pipe(Effect.withSpan('tables.refuse-unreached-keys'))

/**
 * The rows with every declared key {@link refuseUnreachedKeys} would refuse
 * taken out, all its columns at once: what a copy may carry.
 */
export const keepReachedKeys = (
  input: KeyWriter & { readonly rows: readonly Values[] }
): Effect.Effect<readonly Values[], TableReadError, Needs> =>
  Effect.gen(function* () {
    const { app, tableName, rows } = input
    const verdicts = yield* Effect.forEach(declaredKeysOf(app, tableName), (key) =>
      admittedParts(
        input,
        key,
        rows.map((row) => askedOf(row, key)).filter((parts) => parts !== undefined)
      ).pipe(Effect.map((admitted) => ({ key, admitted })))
    )
    if (verdicts.length === 0) return rows
    return rows.map((row) => {
      const dropped = verdicts.flatMap(({ key, admitted }) => {
        const parts = askedOf(row, key)
        return parts === undefined || isAmong(admitted, parts) ? [] : key.fields
      })
      return dropped.length === 0
        ? row
        : Object.fromEntries(Object.entries(row).filter(([name]) => !dropped.includes(name)))
    })
  }).pipe(Effect.withSpan('tables.keep-reached-keys'))
