/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every piece of configuration SQL an app holds, read as its engine reads it
 * (`readConfigSql`): a view's `query`, a table's `constraints[].check`, a
 * unique rule's `where`, and, on PostgreSQL, a domain's `check` in the `postgres`
 * block. The first refusal is told as `<object> <clause>`.
 *
 * Called where the config is read with the engine `DATABASE_URL` names
 * (`sovrium validate`, a start, a reload, a `--watch` save), and on every boot
 * before the migration's fast path, so all of them refuse for one reason with
 * one sentence. A root file: it reads the `tables` and `postgres` properties.
 */

import {
  configSqlClause,
  readConfigSql,
  type SqlEngine,
  type SqlPieceKind,
} from '@/domain/kernel/sql/config-sql-reading'
import type { Postgres } from './postgres'

/** A piece of configuration SQL, with the object a sentence names it by. */
interface ConfigSqlPiece {
  readonly object: string
  readonly text: string
  readonly kind: SqlPieceKind
}

/** A table as the reading reads it. */
interface TableLike {
  readonly name: string
  readonly views?: ReadonlyArray<{ readonly id: string | number; readonly query?: string }>
  readonly constraints?: ReadonlyArray<{ readonly name: string; readonly check: string }>
  readonly unique?: ReadonlyArray<{
    readonly fields: ReadonlyArray<string>
    readonly where?: string | undefined
  }>
}

const tablePieces = (table: TableLike): readonly ConfigSqlPiece[] => [
  ...(table.views ?? []).flatMap((view) =>
    view.query === undefined
      ? []
      : [
          {
            object: `The query of the view "${String(view.id)}" of table "${table.name}"`,
            text: view.query,
            kind: 'query' as const,
          },
        ]
  ),
  ...(table.constraints ?? []).map((constraint) => ({
    object: `The check of the constraint "${constraint.name}" of table "${table.name}"`,
    text: constraint.check,
    kind: 'condition' as const,
  })),
  ...(table.unique ?? []).flatMap((rule) =>
    rule.where === undefined
      ? []
      : [
          {
            object: `The where condition of the unique rule over ${rule.fields.join(', ')} of table "${table.name}"`,
            text: rule.where,
            kind: 'condition' as const,
          },
        ]
  ),
]

const domainPieces = (postgres: Postgres | undefined): readonly ConfigSqlPiece[] =>
  (postgres?.types ?? []).flatMap((type) =>
    type.kind === 'domain' && type.check !== undefined
      ? [
          {
            object: `The check of the domain "${type.name}" in postgres.types`,
            text: type.check,
            kind: 'condition' as const,
          },
        ]
      : []
  )

/** An app as the reading reads it. */
interface AppLike {
  readonly tables?: ReadonlyArray<TableLike> | undefined
  readonly postgres?: Postgres | undefined
}

const appPieces = (app: AppLike): readonly ConfigSqlPiece[] => [
  ...(app.tables ?? []).flatMap(tablePieces),
  ...domainPieces(app.postgres),
]

/** A piece's sentence as `engine` reads it, or `undefined` when it reads as one statement. */
const pieceRefusal = (piece: ConfigSqlPiece, engine: SqlEngine): string | undefined => {
  const reading = readConfigSql(piece.text, engine, piece.kind)
  return reading.ok ? undefined : `${piece.object} ${configSqlClause(reading.refusal)}`
}

/**
 * The first piece of an app's configuration SQL that `engine` would read
 * differently than its text says, or that holds a second statement, as its
 * sentence; `undefined` when every piece reads as one.
 */
export const configSqlRefusal = (app: AppLike, engine: SqlEngine): string | undefined =>
  appPieces(app)
    .map((piece) => pieceRefusal(piece, engine))
    .find((sentence) => sentence !== undefined)

/**
 * For an app read with SQLite's rules, each piece SQLite accepts and a start
 * on PostgreSQL would refuse, as a warning naming the object and PostgreSQL's
 * clause: `sovrium validate` prints them for an app that names no engine.
 */
export const postgresOnlyRefusalWarnings = (app: AppLike): readonly string[] =>
  appPieces(app).flatMap((piece) => {
    if (pieceRefusal(piece, 'sqlite') !== undefined) return []
    const refusal = pieceRefusal(piece, 'postgres')
    return refusal === undefined
      ? []
      : [`a start on PostgreSQL refuses this, though SQLite accepts it: ${refusal}`]
  })
