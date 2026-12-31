/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  LINK_CAPACITY_SQLSTATE,
  linkCapacityRefusalMessage,
} from '@/domain/errors/link-capacity-error'
import { escapeSqlString, quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { INTRINSIC_DELETED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * A relationship field's `maxPerTarget`, enforced by the database: a write that
 * would link one more record to a related record already holding its limit is
 * refused, whichever door it came through (the records API, a batch, an
 * upsert, a form, an automation, MCP, a seed), because the check runs in the
 * write's own statement.
 *
 * A write is checked when it LINKS: an insert naming a related record, an
 * update pointing the record at another one, and a restore from the trash. A
 * write that leaves the link alone is never refused, so lowering a limit below
 * the current count keeps every existing link. A linking record in the trash
 * frees its place. A limit read from a field of the related record is read
 * when the link is written; an empty value means no limit.
 *
 * Concurrency. PostgreSQL: the trigger takes a transaction-scoped advisory lock
 * keyed by the related record before it counts, so two writes for the last
 * place are serialised and the second counts the first once it commits (a
 * PL/pgSQL statement reads a fresh snapshot). SQLite: one writer at a time, and
 * the trigger runs inside the inserting statement.
 *
 * Refusal: the vocabulary of `link-capacity-error.ts` — a SQLSTATE of our own on
 * PostgreSQL, a message naming the column on both — which the driver classifier
 * reads back as a `link-capacity` constraint, answered 409.
 *
 * Only `many-to-one` links are columns of this table; a `many-to-many` link is
 * a row of its link table, checked by `max-per-target-junction-triggers.ts`.
 */

/** One capped link column, as the trigger reads it. */
export type CappedLink = {
  readonly column: string
  readonly relatedTable: string
  readonly relatedField: string
  readonly limit: number | { readonly field: string }
}

/** The structural shape read off a relationship field. */
type LooseRelationship = {
  readonly name: string
  readonly type: string
  readonly relatedTable?: string
  readonly relatedField?: string
  readonly relationType?: string
  readonly maxPerTarget?: number | { readonly field: string }
}

/** Every `many-to-one` relationship column of `table` declaring a `maxPerTarget`. */
const cappedLinksOf = (table: Table): readonly CappedLink[] =>
  (table.fields as readonly LooseRelationship[]).flatMap((field) =>
    field.type === 'relationship' &&
    field.maxPerTarget !== undefined &&
    field.relatedTable !== undefined &&
    (field.relationType ?? 'many-to-one') === 'many-to-one'
      ? [
          {
            column: field.name,
            relatedTable: field.relatedTable,
            relatedField: field.relatedField ?? 'id',
            limit: field.maxPerTarget,
          },
        ]
      : []
  )

/** The names of every relationship column of `table`, capped or not. */
const relationshipColumnsOf = (table: Table): readonly string[] =>
  table.fields.filter((field) => field.type === 'relationship').map((field) => field.name)

/** The SQL expression of a link's limit, read on the related record `NEW.<column>` names. */
export const limitExpression = (link: CappedLink): string =>
  typeof link.limit === 'number'
    ? String(link.limit)
    : `(SELECT ${quoteSqlIdentifier(link.limit.field)} FROM ${quoteSqlIdentifier(sanitizeTableName(link.relatedTable))} WHERE ${quoteSqlIdentifier(link.relatedField)} = NEW.${quoteSqlIdentifier(link.column)})`

/**
 * PostgreSQL: the statement taking the advisory lock of the related record
 * `NEW.<column>` names, the one every write linking to that record takes.
 */
export const relatedRecordLock = (link: CappedLink): string => {
  const prefix = `sovrium:max-per-target:${sanitizeTableName(link.relatedTable)}:`
  const key = `'${escapeSqlString(prefix)}' || NEW.${quoteSqlIdentifier(link.column)}::text`
  return `PERFORM pg_advisory_xact_lock(hashtextextended(${key}, 0));`
}

/** How many live records other than `NEW` already link to the related record `NEW` points at. */
const linkCountExpression = (relation: string, link: CappedLink, otherThanNew: string): string =>
  `(SELECT COUNT(*) FROM ${quoteSqlIdentifier(relation)} WHERE ${quoteSqlIdentifier(link.column)} = NEW.${quoteSqlIdentifier(link.column)} AND ${INTRINSIC_DELETED_AT_COLUMN} IS NULL AND ${otherThanNew})`

/** The refusal a trigger raises for `link`, as a SQL string literal. */
export const refusalLiteral = (link: CappedLink): string =>
  `'${escapeSqlString(linkCapacityRefusalMessage(link.column, link.limit))}'`

/** The SQLite trigger name of one capped column and event. */
const sqliteTriggerName = (relation: string, column: string, event: 'insert' | 'update') =>
  quoteSqlIdentifier(`trigger_${relation}_max_per_target_${column}_${event}`)

/** SQLite: a `BEFORE INSERT` and a `BEFORE UPDATE` trigger per capped column. */
const sqliteLinkTriggers = (relation: string, link: CappedLink): readonly string[] => {
  const column = `NEW.${quoteSqlIdentifier(link.column)}`
  const live = `${column} IS NOT NULL AND NEW.${INTRINSIC_DELETED_AT_COLUMN} IS NULL`
  const full = `${linkCountExpression(relation, link, 'id IS NOT NEW.id')} >= ${limitExpression(link)}`
  const relinks = `(${column} IS NOT OLD.${quoteSqlIdentifier(link.column)} OR OLD.${INTRINSIC_DELETED_AT_COLUMN} IS NOT NULL)`
  const body = `BEGIN\n  SELECT RAISE(ABORT, ${refusalLiteral(link)});\nEND`
  const table = quoteSqlIdentifier(relation)
  return [
    `CREATE TRIGGER ${sqliteTriggerName(relation, link.column, 'insert')}\nBEFORE INSERT ON ${table}\nFOR EACH ROW\nWHEN ${live} AND ${full}\n${body}`,
    `CREATE TRIGGER ${sqliteTriggerName(relation, link.column, 'update')}\nBEFORE UPDATE ON ${table}\nFOR EACH ROW\nWHEN ${live} AND ${relinks} AND ${full}\n${body}`,
  ]
}

/** PostgreSQL: the check of one capped column, inside the table's trigger function. */
const postgresLinkCheck = (relation: string, link: CappedLink): string => {
  const column = `NEW.${quoteSqlIdentifier(link.column)}`
  return `  IF ${column} IS NOT NULL AND NEW.${INTRINSIC_DELETED_AT_COLUMN} IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      relinks := true;
    ELSE
      relinks := ${column} IS DISTINCT FROM OLD.${quoteSqlIdentifier(link.column)} OR OLD.${INTRINSIC_DELETED_AT_COLUMN} IS NOT NULL;
    END IF;
    IF relinks THEN
      ${relatedRecordLock(link)}
      link_limit := ${limitExpression(link)};
      IF link_limit IS NOT NULL AND ${linkCountExpression(relation, link, 'id IS DISTINCT FROM NEW.id')} >= link_limit THEN
        RAISE EXCEPTION USING MESSAGE = ${refusalLiteral(link)}, ERRCODE = '${LINK_CAPACITY_SQLSTATE}';
      END IF;
    END IF;
  END IF;`
}

/** PostgreSQL: one trigger function per table checking every capped column. */
const postgresTriggers = (relation: string, links: readonly CappedLink[]): readonly string[] => {
  const functionName = quoteSqlIdentifier(`trigger_${relation}_max_per_target`)
  const triggerName = quoteSqlIdentifier(`trigger_${relation}_max_per_target`)
  const table = quoteSqlIdentifier(relation)
  const drop = `DROP TRIGGER IF EXISTS ${triggerName} ON ${table}`
  if (links.length === 0) return [drop]
  return [
    `CREATE OR REPLACE FUNCTION ${functionName}()
RETURNS TRIGGER AS $$
DECLARE
  relinks boolean;
  link_limit numeric;
BEGIN
${links.map((link) => postgresLinkCheck(relation, link)).join('\n')}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    drop,
    `CREATE TRIGGER ${triggerName}
BEFORE INSERT OR UPDATE ON ${table}
FOR EACH ROW
EXECUTE FUNCTION ${functionName}()`,
  ]
}

/**
 * The statements that (re)install the `maxPerTarget` triggers of `table`, its
 * physical relation named by `table.name`. Every relationship column's triggers
 * are dropped first, so a limit removed from the config stops being enforced.
 */
export const generateMaxPerTargetTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const relation = sanitizeTableName(table.name)
  const links = cappedLinksOf(table)
  if (dialect === 'sqlite') {
    const drops = relationshipColumnsOf(table).flatMap((column) =>
      (['insert', 'update'] as const).map(
        (event) => `DROP TRIGGER IF EXISTS ${sqliteTriggerName(relation, column, event)}`
      )
    )
    return [...drops, ...links.flatMap((link) => sqliteLinkTriggers(relation, link))]
  }
  return postgresTriggers(relation, links)
}
