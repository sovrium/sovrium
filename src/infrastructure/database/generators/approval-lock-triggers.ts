/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { APPROVAL_LOCK_REFUSAL, APPROVAL_LOCK_SQLSTATE } from '@/domain/errors/approval-lock-error'
import { escapeSqlString, quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * A record frozen by a waiting approval (`approval/request` with
 * `props.record.lock`), enforced by the database: an update or a deletion of
 * the record is refused whichever road it came through (the records API, a
 * batch, an upsert, an import, a restore, a form, an automation step, an agent
 * or MCP tool), because the check runs in the write's own statement, and it
 * refuses an admin as it refuses anyone.
 *
 * Only the tables a locking request names carry the trigger: the boot puts it
 * there and takes it from every other table (`approval-locks-step.ts`), so a
 * table no request locks pays nothing on its writes.
 *
 * The record is locked while a request raised on it is `pending`, declares
 * `record_lock`, and its run still waits on it (`waiting-approval`): a request
 * decided, expired, or whose run was cancelled or failed locks nothing. The
 * check is one read of the composite index on (`record_table`, `record_id`,
 * `status`).
 *
 * A table a request raised on whole tables freezes (`props.tables.lock`)
 * carries the same lock, which then also refuses a new record: the table is
 * frozen while a request naming it in `automation_approval_tables` is
 * `pending`, declares `lock`, and its run still waits on it. A table no
 * request can lock a record of, nor freeze whole, carries nothing.
 *
 * In an app serving several customer organisations, a freeze on a table whose
 * records each belong to one holds the records of the organisation that asked
 * (`freeze_scope`), and the others go on.
 *
 * The engine's own writes keeping a value derived (an AI field's write-back)
 * are not refused: on PostgreSQL the function reads the transaction-local
 * setting {@link ENGINE_WRITE_SETTING} such a write sets; on SQLite the write
 * sets the triggers aside inside its transaction.
 *
 * Refusal: the vocabulary of `approval-lock-error.ts`, which the driver
 * classifier reads back as the `approval-lock` constraint class, answered 409.
 */

/** The transaction-local PostgreSQL setting an engine write sets to `on`. */
export const ENGINE_WRITE_SETTING = 'sovrium.engine_write'

/** The SQL string literal of a value. */
export const literal = (value: string): string => `'${escapeSqlString(value)}'`

/** The condition that a waiting request locks the record whose id is `oldId`. */
export const lockedCondition = (tableName: string, oldId: string, names: LockRelations): string =>
  `EXISTS (SELECT 1 FROM ${names.requests} a JOIN ${names.runs} r ON r.id = a.run_id WHERE a.record_table = ${literal(tableName)} AND a.record_id = ${oldId} AND a.status = 'pending' AND a.record_lock = ${names.lockedValue} AND r.status = 'waiting-approval')`

/** What a relation's lock enforces: a record lock, a table freeze, or both. */
export interface ApprovalLockKinds {
  /** A `props.record.lock` request may freeze a record of the table. */
  readonly record: boolean
  /** A `props.tables.lock` request may freeze the whole table. */
  readonly table: boolean
  /** Whether each record belongs to one organisation: a freeze then holds hers alone. */
  readonly owned?: true
}

/** The record lock alone: the lock as it was before a request could freeze a whole table. */
const RECORD_LOCK_ONLY: ApprovalLockKinds = { record: true, table: false }

/** The catalogue names of the approval tables and runs, as the trigger reads them. */
export interface LockRelations {
  readonly requests: string
  readonly tables: string
  readonly runs: string
  readonly lockedValue: string
}

/**
 * The condition that a waiting locking request raised on whole tables
 * freezes the table `tableName`: one read of the index on the requests'
 * tables by name, joined to the request and its run. With `owner`, the
 * organisation of the record written, a freeze another one asked for is not hers.
 */
export const frozenCondition = (tableName: string, names: LockRelations, owner?: string): string =>
  `EXISTS (SELECT 1 FROM ${names.tables} t JOIN ${names.requests} a ON a.id = t.request_id JOIN ${names.runs} r ON r.id = a.run_id WHERE t.table_name = ${literal(tableName)} AND t.lock = ${names.lockedValue}${owner === undefined ? '' : ` AND t.freeze_scope IN ('', ${owner})`} AND a.status = 'pending' AND r.status = 'waiting-approval')`

/** The prefix of every lock trigger's and lock function's name. */
const LOCK_PREFIX = 'approval_lock_'

/**
 * Whether `name` is one of the lock's own catalogue objects: on SQLite a
 * trigger `approval_lock_<16 hex>_update` or `_delete`, on PostgreSQL a
 * trigger or function `approval_lock_<16 hex>`. Anchored, so a table's own
 * triggers (a formula's on a table named `approval_locks`) never match.
 */
export const isApprovalLockObjectName = (dialect: DatabaseDialect, name: string): boolean =>
  dialect === 'sqlite'
    ? /^approval_lock_[0-9a-f]{16}_(update|delete|insert)$/.test(name)
    : /^approval_lock_[0-9a-f]{16}$/.test(name)

/** The name stem `approval_lock_<16 hex>` over everything the lock's statements depend on. */
export const lockStem = (parts: readonly string[]): string =>
  `${LOCK_PREFIX}${createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16)}`

/** One relation's lock: its catalogue names and the statements installing it. */
export interface ApprovalLockInstall {
  /** The physical relation the triggers sit on. */
  readonly relation: string
  /** The trigger names on `relation`. */
  readonly triggerNames: readonly string[]
  /** PostgreSQL: the trigger function names (empty on SQLite). */
  readonly functionNames: readonly string[]
  /** The statements (re)installing the lock, each idempotent. */
  readonly statements: readonly string[]
}

export const SQLITE_RELATIONS: LockRelations = {
  requests: quoteSqlIdentifier('system_automation_approval_requests'),
  tables: quoteSqlIdentifier('system_automation_approval_tables'),
  runs: quoteSqlIdentifier('system_automation_runs'),
  lockedValue: '1',
}

/** The organisation of the row a trigger reads, when each record belongs to one. */
const ownerOf = (kinds: ApprovalLockKinds, row: 'NEW' | 'OLD'): string | undefined =>
  kinds.owned === true ? `${row}.${quoteSqlIdentifier(ORGANIZATION_COLUMN)}` : undefined

/** SQLite: the trigger events of a lock, each with the condition refusing it. */
const sqliteEvents = (
  tableName: string,
  kinds: ApprovalLockKinds
): readonly { readonly event: 'update' | 'delete' | 'insert'; readonly when: string }[] => {
  const locked = lockedCondition(tableName, 'CAST(OLD.id AS TEXT)', SQLITE_RELATIONS)
  const frozenFor = (row: 'NEW' | 'OLD') =>
    frozenCondition(tableName, SQLITE_RELATIONS, ownerOf(kinds, row))
  const frozen = frozenFor('OLD')
  const onExisting =
    kinds.record && kinds.table ? `(${locked} OR ${frozen})` : kinds.table ? frozen : locked
  return [
    { event: 'update', when: onExisting },
    { event: 'delete', when: onExisting },
    ...(kinds.table ? [{ event: 'insert' as const, when: frozenFor('NEW') }] : []),
  ]
}

/**
 * SQLite: a `BEFORE UPDATE` and a `BEFORE DELETE` trigger, and a
 * `BEFORE INSERT` one on a table a request may freeze whole. The record lock
 * alone keeps the names and statements it always had.
 */
const sqliteInstall = (
  relation: string,
  tableName: string,
  kinds: ApprovalLockKinds
): ApprovalLockInstall => {
  const body = `BEGIN\n  SELECT RAISE(ABORT, ${literal(APPROVAL_LOCK_REFUSAL)});\nEND`
  const events = sqliteEvents(tableName, kinds)
  const stem = kinds.table
    ? lockStem(['sqlite', relation, tableName, ...events.map((event) => event.when), body])
    : lockStem(['sqlite', relation, tableName, events[0]?.when ?? '', body])
  const table = quoteSqlIdentifier(relation)
  return {
    relation,
    triggerNames: events.map(({ event }) => `${stem}_${event}`),
    functionNames: [],
    statements: events.flatMap(({ event, when }) => {
      const name = quoteSqlIdentifier(`${stem}_${event}`)
      return [
        `DROP TRIGGER IF EXISTS ${name}`,
        `CREATE TRIGGER ${name}\nBEFORE ${event.toUpperCase()} ON ${table}\nFOR EACH ROW\nWHEN ${when}\n${body}`,
      ]
    }),
  }
}

export const POSTGRES_RELATIONS: LockRelations = {
  requests: '"system"."automation_approval_requests"',
  tables: '"system"."automation_approval_tables"',
  runs: '"system"."automation_runs"',
  lockedValue: 'true',
}

/** The PostgreSQL refusal statement. */
export const POSTGRES_RAISE = `RAISE EXCEPTION USING MESSAGE = ${literal(APPROVAL_LOCK_REFUSAL)}, ERRCODE = '${APPROVAL_LOCK_SQLSTATE}';`

/** The PostgreSQL setting test an engine write passes. */
export const NOT_ENGINE_WRITE = `coalesce(current_setting(${literal(ENGINE_WRITE_SETTING)}, true), '') <> 'on'`

/**
 * The PostgreSQL function body. The record lock alone keeps the body it
 * always had; a table a request may freeze whole also refuses an insertion,
 * and reads `OLD` only when the row exists.
 */
const postgresBody = (tableName: string, kinds: ApprovalLockKinds): string => {
  const locked = lockedCondition(tableName, 'OLD.id::text', POSTGRES_RELATIONS)
  const tail = `  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;`
  if (!kinds.table) {
    return `BEGIN
  IF ${NOT_ENGINE_WRITE} AND ${locked} THEN
    ${POSTGRES_RAISE}
  END IF;
${tail}`
  }
  const recordCheck = kinds.record
    ? `
    IF TG_OP <> 'INSERT' THEN
      IF ${locked} THEN
        ${POSTGRES_RAISE}
      END IF;
    END IF;`
    : ''
  return `BEGIN
  IF ${NOT_ENGINE_WRITE} THEN${recordCheck}
${postgresFreezeCheck(tableName, kinds)}
  END IF;
${tail}`
}

/**
 * The PostgreSQL refusal of a frozen table. Where each record belongs to an
 * organisation, it reads the one of the row written: `NEW` or `OLD`, each only
 * where it exists.
 */
const postgresFreezeCheck = (tableName: string, kinds: ApprovalLockKinds): string => {
  const refusedFor = (row: 'NEW' | 'OLD') =>
    `IF ${frozenCondition(tableName, POSTGRES_RELATIONS, ownerOf(kinds, row))} THEN`
  return kinds.owned === true
    ? `    IF TG_OP = 'INSERT' THEN
      ${refusedFor('NEW')}
        ${POSTGRES_RAISE}
      END IF;
    ELSE
      ${refusedFor('OLD')}
        ${POSTGRES_RAISE}
      END IF;
    END IF;`
    : `    ${refusedFor('OLD')}
      ${POSTGRES_RAISE}
    END IF;`
}

/**
 * PostgreSQL: one trigger function per relation, before every update and
 * deletion, and before every insertion on a table a request may freeze whole.
 */
const postgresInstall = (
  relation: string,
  tableName: string,
  kinds: ApprovalLockKinds
): ApprovalLockInstall => {
  const body = postgresBody(tableName, kinds)
  const events = kinds.table ? 'INSERT OR UPDATE OR DELETE' : 'UPDATE OR DELETE'
  const stem = lockStem(['postgres', relation, tableName, body])
  const name = quoteSqlIdentifier(stem)
  const table = quoteSqlIdentifier(relation)
  return {
    relation,
    triggerNames: [stem],
    functionNames: [stem],
    statements: [
      `CREATE OR REPLACE FUNCTION ${name}()
RETURNS TRIGGER AS $$
${body}
$$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS ${name} ON ${table}`,
      `CREATE TRIGGER ${name}
BEFORE ${events} ON ${table}
FOR EACH ROW
EXECUTE FUNCTION ${name}()`,
    ],
  }
}

/**
 * The lock of the relation `relation`, the physical table of the app table
 * `tableName` (the name a request's `record.table` holds). Its names carry a
 * hash of the relation, the table and the trigger body, so a changed body is a
 * changed name, which the reconciliation sees as one lock to drop and one to
 * install.
 */
export const approvalLockInstall = (
  relation: string,
  tableName: string,
  dialect: DatabaseDialect,
  kinds: ApprovalLockKinds = RECORD_LOCK_ONLY
): ApprovalLockInstall =>
  dialect === 'sqlite'
    ? sqliteInstall(relation, tableName, kinds)
    : postgresInstall(relation, tableName, kinds)

/** The statements that (re)install the lock of `relation` (see {@link approvalLockInstall}). */
export const generateApprovalLockTriggers = (
  relation: string,
  tableName: string,
  dialect: DatabaseDialect,
  kinds: ApprovalLockKinds = RECORD_LOCK_ONLY
): readonly string[] => approvalLockInstall(relation, tableName, dialect, kinds).statements

/**
 * The catalogue read of the candidate lock triggers, each row
 * `{ name, relation, schema }` (`schema` is `main` on SQLite). The read narrows
 * by prefix only: keep a row only when {@link isApprovalLockObjectName} holds.
 * PostgreSQL reads the current schema alone, where the boot installs them.
 */
export const listApprovalLockTriggersSql = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite'
    ? `SELECT name, tbl_name AS relation, 'main' AS schema FROM sqlite_master WHERE type = 'trigger' AND substr(name, 1, ${LOCK_PREFIX.length}) = '${LOCK_PREFIX}'`
    : `SELECT t.tgname AS name, c.relname AS relation, n.nspname AS schema FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE NOT t.tgisinternal AND n.nspname = current_schema() AND left(t.tgname, ${LOCK_PREFIX.length}) = '${LOCK_PREFIX}'`

/**
 * PostgreSQL: the catalogue read of the candidate lock functions of the
 * current schema, each row `{ name, schema }`: trigger functions taking no
 * argument. Keep a row only when {@link isApprovalLockObjectName} holds.
 */
export const LIST_APPROVAL_LOCK_FUNCTIONS_SQL = `SELECT p.proname AS name, n.nspname AS schema FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = current_schema() AND p.pronargs = 0 AND p.prorettype = 'trigger'::regtype AND left(p.proname, ${LOCK_PREFIX.length}) = '${LOCK_PREFIX}'`

/** One lock trigger or function as the catalogue lists it. */
export interface InstalledLockObject {
  readonly name: string
  readonly relation?: string
  readonly schema: string
}

/** The statements dropping the given lock triggers, then (PostgreSQL) the given lock functions. */
export const dropApprovalLockStatements = (
  dialect: DatabaseDialect,
  triggers: readonly InstalledLockObject[],
  functions: readonly InstalledLockObject[] = []
): readonly string[] =>
  dialect === 'sqlite'
    ? triggers.map((trigger) => `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(trigger.name)}`)
    : [
        ...triggers.map(
          (trigger) =>
            `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(trigger.name)} ON ${quoteSqlIdentifier(trigger.schema)}.${quoteSqlIdentifier(trigger.relation ?? '')}`
        ),
        ...functions.map(
          (fn) =>
            `DROP FUNCTION IF EXISTS ${quoteSqlIdentifier(fn.schema)}.${quoteSqlIdentifier(fn.name)}()`
        ),
      ]

/** The lock objects installed, as the catalogue reads list them. */
export interface InstalledLocks {
  readonly triggers: readonly InstalledLockObject[]
  readonly functions: readonly InstalledLockObject[]
}

/**
 * The statements bringing `installed` to `desired`: drop every installed lock
 * trigger and function no desired lock names, then install every desired lock
 * one of whose names is missing. Empty when the two already agree, both empty
 * included: the caller then opens no transaction at all.
 */
export const approvalLockPlan = (
  dialect: DatabaseDialect,
  installed: InstalledLocks,
  desired: readonly ApprovalLockInstall[]
): readonly string[] => {
  const wantedTriggers = new Set(
    desired.flatMap((lock) => lock.triggerNames.map((name) => `${lock.relation}\u0000${name}`))
  )
  const wantedFunctions = new Set(desired.flatMap((lock) => lock.functionNames))
  const haveTriggers = new Set(
    installed.triggers.map((trigger) => `${trigger.relation ?? ''}\u0000${trigger.name}`)
  )
  const haveFunctions = new Set(installed.functions.map((fn) => fn.name))
  const surplusTriggers = installed.triggers.filter(
    (trigger) => !wantedTriggers.has(`${trigger.relation ?? ''}\u0000${trigger.name}`)
  )
  const surplusFunctions = installed.functions.filter((fn) => !wantedFunctions.has(fn.name))
  const missing = desired.filter(
    (lock) =>
      lock.triggerNames.some((name) => !haveTriggers.has(`${lock.relation}\u0000${name}`)) ||
      lock.functionNames.some((name) => !haveFunctions.has(name))
  )
  return [
    ...dropApprovalLockStatements(dialect, surplusTriggers, surplusFunctions),
    ...missing.flatMap((lock) => lock.statements),
  ]
}
