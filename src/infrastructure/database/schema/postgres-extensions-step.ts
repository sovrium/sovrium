/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { executeBlockDdl, refuseBoot } from '../sql/single-statement-execution'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import {
  forgetPostgresObject,
  recordPostgresObject,
  recordedOfKind,
  type PostgresObjectRow,
} from './postgres-objects-record'
import type { App } from '@/domain/models/app'

type DeclaredExtension = NonNullable<NonNullable<App['postgres']>['extensions']>[number]

/** What the server offers of one extension, and what is installed. */
interface ExtensionOnServer {
  readonly versions: readonly string[]
  readonly installed: string | undefined
}

/** Versions sorted as people read them: 1.4, 1.5, 1.10. */
const byVersion = (left: string, right: string): number =>
  left.localeCompare(right, 'en', { numeric: true })

/** What the server offers of each named extension, and which are installed. */
const readExtensionsOnServer = (
  tx: TransactionLike,
  names: readonly string[]
): Effect.Effect<ReadonlyMap<string, ExtensionOnServer>, SQLExecutionError> =>
  Effect.gen(function* () {
    if (names.length === 0) return new Map()
    const available = (yield* executeSQL(
      tx,
      `SELECT name, version FROM pg_available_extension_versions WHERE name = ANY($1::text[])`,
      [names]
    )) as ReadonlyArray<{ readonly name: string; readonly version: string }>
    const installed = (yield* executeSQL(
      tx,
      `SELECT extname AS name, extversion AS version FROM pg_extension WHERE extname = ANY($1::text[])`,
      [names]
    )) as ReadonlyArray<{ readonly name: string; readonly version: string }>
    return new Map(
      names.map((name) => [
        name,
        {
          versions: available
            .filter((row) => row.name === name)
            .map((row) => row.version)
            .toSorted(byVersion),
          installed: installed.find((row) => row.name === name)?.version,
        },
      ])
    )
  })

const versionRefusal = (name: string, versions: readonly string[], version: string): string =>
  `The PostgreSQL server provides the extension "${name}" at versions ${versions.join(', ')}, not at "${version}" that this app declares.`

/** Whether PostgreSQL can update an installed extension from one version to another. */
const canUpdate = (
  tx: TransactionLike,
  name: string,
  from: string,
  to: string
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT 1 FROM pg_extension_update_paths($1) WHERE source = $2 AND target = $3 AND path IS NOT NULL`,
    [name, from, to]
  ).pipe(Effect.map((rows) => rows.length > 0))

/**
 * Refuse, before anything changes, an extension the server does not provide,
 * a version it does not offer, or one it cannot reach from the installed one.
 */
const preflightExtension = (
  tx: TransactionLike,
  extension: DeclaredExtension,
  onServer: ExtensionOnServer | undefined
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { name, version } = extension
    if (onServer === undefined || onServer.versions.length === 0) {
      return yield* refuseBoot(
        `The PostgreSQL server does not provide the extension "${name}" that this app declares: install it on the server, or remove it from postgres.extensions.`
      )
    }
    if (version === undefined || version === onServer.installed) return
    const reachable = onServer.versions.includes(version)
      ? onServer.installed === undefined ||
        (yield* canUpdate(tx, name, onServer.installed, version))
      : false
    if (!reachable) return yield* refuseBoot(versionRefusal(name, onServer.versions, version))
  })

/** The `CREATE EXTENSION` of a declared extension, its schema and version as identifiers. */
const createExtensionStatement = (extension: DeclaredExtension): string =>
  [
    `CREATE EXTENSION ${quoteSqlIdentifier(extension.name)}`,
    extension.schema === undefined ? '' : ` WITH SCHEMA ${quoteSqlIdentifier(extension.schema)}`,
    extension.version === undefined ? '' : ` VERSION ${quoteSqlIdentifier(extension.version)}`,
  ].join('')

/**
 * Check every declared extension against the server, before any table is
 * touched: each refusal names the extension and what to do.
 */
export const preflightExtensions = (
  tx: TransactionLike,
  extensions: readonly DeclaredExtension[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const onServer = yield* readExtensionsOnServer(
      tx,
      extensions.map((extension) => extension.name)
    )
    for (const extension of extensions) {
      yield* preflightExtension(tx, extension, onServer.get(extension.name))
    }
  })

/**
 * Install each declared extension that is missing, recording it as the
 * engine's own; update an installed one only to a declared version. An
 * extension found installed (by hand, by the host, by the engine for its own
 * use) is adopted: never recorded, so never dropped.
 */
export const applyExtensions = (
  tx: TransactionLike,
  extensions: readonly DeclaredExtension[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const onServer = yield* readExtensionsOnServer(
      tx,
      extensions.map((extension) => extension.name)
    )
    for (const extension of extensions) {
      const installed = onServer.get(extension.name)?.installed
      if (installed === undefined) {
        if (extension.schema !== undefined) {
          yield* executeBlockDdl(
            tx,
            `CREATE SCHEMA IF NOT EXISTS ${quoteSqlIdentifier(extension.schema)}`
          )
        }
        yield* executeBlockDdl(tx, createExtensionStatement(extension))
        yield* recordPostgresObject(tx, { kind: 'extension', name: extension.name, detail: null })
      } else if (extension.version !== undefined && extension.version !== installed) {
        yield* executeBlockDdl(
          tx,
          `ALTER EXTENSION ${quoteSqlIdentifier(extension.name)} UPDATE TO ${quoteSqlIdentifier(extension.version)}`
        )
      }
    }
  })

/** One object that still uses an extension, and the relation it belongs to, if any. */
interface ExtensionUser {
  readonly object: string
  readonly relation: string | null
}

/**
 * What still uses an extension, as PostgreSQL describes it (`column login of
 * table legacy_logins`): every object depending on one of the extension's own
 * members, the members themselves (and their array types and operator-family
 * entries) left out.
 */
const dependentsOf = (
  tx: TransactionLike,
  name: string
): Effect.Effect<readonly ExtensionUser[], SQLExecutionError> =>
  executeSQL(
    tx,
    `WITH members AS (
       SELECT d.classid, d.objid FROM pg_depend d
         JOIN pg_extension e ON e.oid = d.refobjid
        WHERE d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e' AND e.extname = $1
     )
     SELECT DISTINCT pg_describe_object(d.classid, d.objid, d.objsubid) AS "object",
            CASE WHEN d.classid = 'pg_class'::regclass
                 THEN (SELECT c.relname FROM pg_class c
                        WHERE c.oid = d.objid AND c.relnamespace = 'public'::regnamespace)
            END AS "relation"
       FROM pg_depend d JOIN members m ON m.classid = d.refclassid AND m.objid = d.refobjid
      WHERE d.deptype = 'n'
        AND d.classid NOT IN ('pg_amop'::regclass, 'pg_amproc'::regclass)
        AND NOT EXISTS (SELECT 1 FROM members o WHERE o.classid = d.classid AND o.objid = d.objid)
        AND NOT (d.classid = 'pg_type'::regclass AND EXISTS (
          SELECT 1 FROM pg_type t JOIN members o ON o.objid = t.typelem
           WHERE t.oid = d.objid AND o.classid = 'pg_type'::regclass))
      ORDER BY 1`,
    [name]
  ).pipe(Effect.map((rows) => rows as readonly ExtensionUser[]))

const stillUsedRefusal = (name: string, users: readonly ExtensionUser[]): string =>
  `The extension "${name}" is no longer declared, but ${users.map((user) => user.object).join(', ')} still uses it: remove that first, or keep the extension.`

/** The extensions the engine created that the config no longer declares. */
const undeclaredCreated = (
  extensions: readonly DeclaredExtension[],
  recorded: readonly PostgresObjectRow[]
): readonly string[] => {
  const declared = new Set(extensions.map((extension) => extension.name))
  return [...recordedOfKind(recorded, 'extension').keys()].filter((name) => !declared.has(name))
}

/**
 * Refuse, before any table is touched, removing an extension the engine
 * created while something outside the app's own tables still uses it: the
 * app's own columns are converted back by the migration itself.
 */
export const refuseExtensionsStillUsed = (
  tx: TransactionLike,
  extensions: readonly DeclaredExtension[],
  recorded: readonly PostgresObjectRow[],
  appRelations: ReadonlySet<string>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    for (const name of undeclaredCreated(extensions, recorded)) {
      const users = (yield* dependentsOf(tx, name)).filter(
        (user) => user.relation === null || !appRelations.has(user.relation)
      )
      if (users.length > 0) return yield* refuseBoot(stillUsedRefusal(name, users))
    }
  })

/**
 * Drop each extension the engine created that the config no longer declares,
 * with `RESTRICT`, once the app's columns are converted back: an extension
 * anything still uses refuses the boot, naming both, and data is never dropped
 * with an extension.
 */
export const dropUndeclaredExtensions = (
  tx: TransactionLike,
  extensions: readonly DeclaredExtension[],
  recorded: readonly PostgresObjectRow[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    for (const name of undeclaredCreated(extensions, recorded)) {
      const present = yield* executeSQL(tx, `SELECT 1 FROM pg_extension WHERE extname = $1`, [name])
      if (present.length > 0) {
        const users = yield* dependentsOf(tx, name)
        if (users.length > 0) return yield* refuseBoot(stillUsedRefusal(name, users))
        yield* executeBlockDdl(tx, `DROP EXTENSION ${quoteSqlIdentifier(name)} RESTRICT`)
      }
      yield* forgetPostgresObject(tx, 'extension', name)
    }
  })
