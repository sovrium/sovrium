/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APPROVAL_LOCK_REFUSAL } from '@/domain/errors/approval-lock-error'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  frozenCondition,
  literal,
  lockedCondition,
  lockStem,
  NOT_ENGINE_WRITE,
  POSTGRES_RAISE,
  POSTGRES_RELATIONS,
  SQLITE_RELATIONS,
  type ApprovalLockInstall,
  type ApprovalLockKinds,
} from './approval-lock-triggers'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The approval lock on a many-to-many link table: a link is a write to both
 * records it joins (`approval-lock-triggers.ts` holds the lock of a table).
 */

/**
 * One end of a link table whose table a lock covers: the config name of the
 * table, the link table's key column naming its record, and what the lock
 * enforces there.
 */
export interface LockedLinkEnd {
  readonly tableName: string
  readonly column: string
  readonly kinds: ApprovalLockKinds
  /** The relation holding its records, where each belongs to one organisation. */
  readonly owner?: string
}

/** The condition that the record `row` names at `end` is frozen, or its table is. */
const linkEndCondition = (
  end: LockedLinkEnd,
  row: 'NEW' | 'OLD',
  dialect: DatabaseDialect
): string => {
  const names = dialect === 'sqlite' ? SQLITE_RELATIONS : POSTGRES_RELATIONS
  const column = `${row}.${quoteSqlIdentifier(end.column)}`
  // A link names no organisation: its record does, read only when a request waits.
  const owner =
    end.owner === undefined
      ? undefined
      : `(SELECT o.${quoteSqlIdentifier(ORGANIZATION_COLUMN)} FROM ${quoteSqlIdentifier(end.owner)} o WHERE o.id = ${column})`
  const id = dialect === 'sqlite' ? `CAST(${column} AS TEXT)` : `${column}::text`
  return [
    ...(end.kinds.record ? [lockedCondition(end.tableName, id, names)] : []),
    ...(end.kinds.table ? [frozenCondition(end.tableName, names, owner)] : []),
  ].join(' OR ')
}

/** The condition over every locked end, for the row `row` of the link table. */
const linkRowCondition = (
  ends: readonly LockedLinkEnd[],
  row: 'NEW' | 'OLD',
  dialect: DatabaseDialect
): string => `(${ends.map((end) => linkEndCondition(end, row, dialect)).join(' OR ')})`

/** SQLite: a link table's lock, one trigger per event. */
const sqliteLinkInstall = (
  relation: string,
  ends: readonly LockedLinkEnd[],
  signature: readonly string[]
): ApprovalLockInstall => {
  const body = `BEGIN\n  SELECT RAISE(ABORT, ${literal(APPROVAL_LOCK_REFUSAL)});\nEND`
  const events = [
    { event: 'insert', when: linkRowCondition(ends, 'NEW', 'sqlite') },
    {
      event: 'update',
      when: `${linkRowCondition(ends, 'OLD', 'sqlite')} OR ${linkRowCondition(ends, 'NEW', 'sqlite')}`,
    },
    { event: 'delete', when: linkRowCondition(ends, 'OLD', 'sqlite') },
  ] as const
  const stem = lockStem(['sqlite-link', relation, ...signature, body])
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

/** PostgreSQL: a link table's lock function, reading `OLD` and `NEW` only where they exist. */
const postgresLinkBody = (ends: readonly LockedLinkEnd[]): string => `BEGIN
  IF ${NOT_ENGINE_WRITE} THEN
    IF TG_OP <> 'INSERT' THEN
      IF ${linkRowCondition(ends, 'OLD', 'postgres')} THEN
        ${POSTGRES_RAISE}
      END IF;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      IF ${linkRowCondition(ends, 'NEW', 'postgres')} THEN
        ${POSTGRES_RAISE}
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;`

/** PostgreSQL: a link table's lock, one function and one trigger. */
const postgresLinkInstall = (
  relation: string,
  ends: readonly LockedLinkEnd[],
  signature: readonly string[]
): ApprovalLockInstall => {
  const body = postgresLinkBody(ends)
  const stem = lockStem(['postgres-link', relation, ...signature, body])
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
BEFORE INSERT OR UPDATE OR DELETE ON ${table}
FOR EACH ROW
EXECUTE FUNCTION ${name}()`,
    ],
  }
}

/**
 * The lock of a many-to-many link table one or both of whose tables a lock
 * covers: a link added, changed or removed is a write to both records it
 * joins, so it is refused while either record is locked or its table frozen,
 * whichever record's field the change is made on (each side's own link table
 * and the reciprocal mirror carry the same lock). Same refusal and engine-write
 * exemption as a table's lock, and names that change with what it depends on,
 * since the start compares names alone: a table whose records have come to
 * belong to an organisation, or no longer do, gets another lock.
 */
export const approvalLinkLockInstall = (
  relation: string,
  ends: readonly LockedLinkEnd[],
  dialect: DatabaseDialect
): ApprovalLockInstall => {
  const signature = ends.map(({ tableName, column, kinds, owner }) =>
    [tableName, column, kinds.record, kinds.table, ...(owner === undefined ? [] : [owner])].join(
      ':'
    )
  )
  return dialect === 'sqlite'
    ? sqliteLinkInstall(relation, ends, signature)
    : postgresLinkInstall(relation, ends, signature)
}
