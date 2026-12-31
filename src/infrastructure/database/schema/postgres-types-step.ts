/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { refusedTypeKind, type CatalogueType } from '@/domain/models/app/postgres/type-kind-service'
import {
  executeBlockDdl,
  executeSingleStatement,
  refuseBoot,
} from '../sql/single-statement-execution'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { escapeSqlString } from '../sql/sql-utils'
import { domainCheckRefusal } from './config-sql-statements'
import {
  forgetPostgresObject,
  recordPostgresObject,
  recordedOfKind,
  type PostgresObjectRow,
} from './postgres-objects-record'
import type { App } from '@/domain/models/app'

type Block = NonNullable<App['postgres']>
type DeclaredType = NonNullable<Block['types']>[number]
type EnumType = Extract<DeclaredType, { readonly kind: 'enum' }>
type DomainType = Extract<DeclaredType, { readonly kind: 'domain' }>

/** A domain's statement, run as one statement; a second one in its check refuses the boot. */
const oneStatement = (
  tx: TransactionLike,
  sql: string,
  typeName: string
): Effect.Effect<void, SQLExecutionError> =>
  executeSingleStatement(tx, sql).pipe(
    Effect.asVoid,
    Effect.catchTag('SeveralStatementsError', () =>
      Effect.fail(refuseBoot(domainCheckRefusal(typeName)))
    )
  )

/** The name a domain's own check constraint carries, so a changed check replaces it. */
const domainCheckName = (domain: DomainType): string => quoteSqlIdentifier(`${domain.name}_check`)

/** The labels of an enum installed on the database, in their sort order; `undefined` when absent. */
const installedEnumLabels = (
  tx: TransactionLike,
  name: string
): Effect.Effect<readonly string[] | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    const exists = yield* executeSQL(
      tx,
      `SELECT 1 FROM pg_type WHERE typname = $1 AND typnamespace = 'public'::regnamespace`,
      [name]
    )
    if (exists.length === 0) return undefined
    const rows = (yield* executeSQL(
      tx,
      `SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = $1 AND t.typnamespace = 'public'::regnamespace ORDER BY e.enumsortorder`,
      [name]
    )) as ReadonlyArray<{ readonly label: string }>
    return rows.map((row) => row.label)
  })

/**
 * Create an enum, or append the values declared since: PostgreSQL adds a value
 * (`ALTER TYPE … ADD VALUE`, allowed in a transaction since PostgreSQL 12) but
 * cannot remove one, so a value no longer declared refuses the boot.
 */
const applyEnum = (tx: TransactionLike, type: EnumType): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const name = quoteSqlIdentifier(type.name)
    const installed = yield* installedEnumLabels(tx, type.name)
    if (installed === undefined) {
      const values = type.values
        // sql-literal: ddl -- an enum label is a literal of CREATE TYPE, which takes no parameter
        .map((value) => `'${escapeSqlString(value)}'`)
        .join(', ')
      yield* executeBlockDdl(tx, `CREATE TYPE ${name} AS ENUM (${values})`)
      return
    }
    const removed = installed.filter((label) => !type.values.includes(label))
    if (removed.length > 0) {
      return yield* refuseBoot(
        `The enum type "${type.name}" no longer lists ${removed.join(', ')}, and PostgreSQL cannot remove a value from an enum: keep the value, or declare a new type for the field.`
      )
    }
    for (const [index, value] of type.values.entries()) {
      if (installed.includes(value)) continue
      const previous = type.values[index - 1]
      const position =
        // sql-literal: ddl -- an enum label is a literal of ALTER TYPE, which takes no parameter
        previous === undefined ? '' : ` AFTER '${escapeSqlString(previous)}'`
      // sql-literal: ddl -- an enum label is a literal of ALTER TYPE, which takes no parameter
      const added = `'${escapeSqlString(value)}'`
      yield* executeBlockDdl(tx, `ALTER TYPE ${name} ADD VALUE IF NOT EXISTS ${added}${position}`)
    }
  })

/**
 * Create a domain, or bring its check in line with the declaration. The check
 * is operator-written SQL over `VALUE`, as a table's `constraints[].check` is;
 * the base type is a type spelling the config schema already restricted.
 */
const applyDomain = (
  tx: TransactionLike,
  type: DomainType,
  recorded: string | null | undefined
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const name = quoteSqlIdentifier(type.name)
    const exists = yield* executeSQL(
      tx,
      `SELECT 1 FROM pg_type WHERE typname = $1 AND typnamespace = 'public'::regnamespace`,
      [type.name]
    )
    const check =
      type.check === undefined ? '' : ` CONSTRAINT ${domainCheckName(type)} CHECK (${type.check})`
    if (exists.length === 0) {
      yield* oneStatement(tx, `CREATE DOMAIN ${name} AS ${type.base}${check}`, type.name)
      return
    }
    if (recorded === JSON.stringify(type)) return
    yield* executeBlockDdl(
      tx,
      `ALTER DOMAIN ${name} DROP CONSTRAINT IF EXISTS ${domainCheckName(type)}`
    )
    if (type.check !== undefined) {
      yield* oneStatement(
        tx,
        `ALTER DOMAIN ${name} ADD CONSTRAINT ${domainCheckName(type)} CHECK (${type.check})`,
        type.name
      )
    }
  })

/** Create or bring forward every declared type, recording each as the engine's own. */
export const applyDeclaredTypes = (
  tx: TransactionLike,
  types: readonly DeclaredType[],
  recorded: readonly PostgresObjectRow[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const known = recordedOfKind(recorded, 'type')
    for (const type of types) {
      yield* type.kind === 'enum'
        ? applyEnum(tx, type)
        : applyDomain(tx, type, known.get(type.name))
      yield* recordPostgresObject(tx, {
        kind: 'type',
        name: type.name,
        detail: JSON.stringify(type),
      })
    }
  })

/** What the catalogue says of a type spelling (of its element, for an array), or `undefined` when unknown. */
const catalogueTypeOf = (
  tx: TransactionLike,
  spelling: string
): Effect.Effect<CatalogueType | undefined, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT e.typtype AS "kind", e.typname AS "name",
            (e.typrelid <> 0 AND EXISTS (
              SELECT 1 FROM pg_class c WHERE c.oid = e.typrelid AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
            )) AS "tableRow"
       FROM pg_type b
       JOIN pg_type e ON e.oid = CASE WHEN b.typcategory = 'A' AND b.typelem <> 0 THEN b.typelem ELSE b.oid END
      WHERE b.oid = to_regtype($1)`,
    [spelling]
  ).pipe(Effect.map((rows) => rows[0] as CatalogueType | undefined))

/**
 * Refuse, before any table is touched, a column type the database does not
 * know once the declared extensions and types exist, or one a column may not
 * hold (a composite, a pseudo- or an object identifier type), naming the field.
 */
export const preflightColumnTypes = (
  tx: TransactionLike,
  columns: Readonly<Record<string, string>>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    for (const [key, type] of Object.entries(columns)) {
      const [table = '', field = ''] = key.split('.')
      const found = yield* catalogueTypeOf(tx, type)
      if (found === undefined) {
        return yield* refuseBoot(
          `The PostgreSQL database has no type "${type}", which this app declares for the field "${field}" of the table "${table}".`
        )
      }
      const kind = refusedTypeKind(found)
      if (kind !== undefined) {
        return yield* refuseBoot(
          `The PostgreSQL type "${type}", which this app declares for the field "${field}" of the table "${table}", is ${kind}: a column takes a base, enum, domain or range type.`
        )
      }
    }
  })

/**
 * Refuse, before the declared types are created, a domain whose base a domain
 * may not narrow (a composite, a pseudo- or an object identifier type).
 */
export const preflightDomainBases = (
  tx: TransactionLike,
  types: readonly DeclaredType[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    for (const type of types) {
      if (type.kind !== 'domain') continue
      const found = yield* catalogueTypeOf(tx, type.base)
      const kind = found === undefined ? undefined : refusedTypeKind(found)
      if (kind !== undefined) {
        return yield* refuseBoot(
          `The PostgreSQL type "${type.base}", the base of the domain "${type.name}", is ${kind}: a domain takes a base, enum, domain or range type.`
        )
      }
    }
  })

/**
 * Drop each type the engine created that the config no longer declares, once
 * no column uses it any more. A type something still uses is kept.
 */
export const dropUndeclaredTypes = (
  tx: TransactionLike,
  types: readonly DeclaredType[],
  recorded: readonly PostgresObjectRow[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const declared = new Set(types.map((type) => type.name))
    const created = [...recordedOfKind(recorded, 'type').keys()]
    for (const name of created.filter((candidate) => !declared.has(candidate))) {
      const used = yield* executeSQL(
        tx,
        `SELECT 1 FROM pg_depend d JOIN pg_type t ON t.oid = d.refobjid
          WHERE d.refclassid = 'pg_type'::regclass AND t.typname = $1
            AND t.typnamespace = 'public'::regnamespace AND d.classid = 'pg_class'::regclass`,
        [name]
      )
      if (used.length === 0) {
        yield* executeBlockDdl(tx, `DROP TYPE IF EXISTS ${quoteSqlIdentifier(name)} RESTRICT`)
        yield* forgetPostgresObject(tx, 'type', name)
      }
    }
  })
