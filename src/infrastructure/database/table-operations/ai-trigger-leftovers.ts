/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI-field triggers and trigger functions installed on a PostgreSQL table
 * that the config no longer generates: a field removed, renamed, switched to
 * `computeOn: manual` or changed to another type keeps them otherwise, and a
 * function reading a column that is gone refuses every write to the table.
 * The schema step drops them on each table it applies, and the schema fast path
 * declines when one is left, so an instance an earlier release left with one is
 * repaired at its next start. PostgreSQL only: SQLite has no AI-field triggers.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { createdFunctionName } from '@/infrastructure/database/ai-compute-trigger-payload'
import { executeSQLStatements, SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

/**
 * The kind slugs an AI-field trigger name ends with (`trigger_<table>_<field>_ai_<kind>`),
 * as `buildAiComputeTriggerStatements` writes them.
 */
const AI_TRIGGER_KIND_SLUGS = [
  'categorize',
  'summary',
  'tag',
  'translate',
  'extract',
  'sentiment',
  'generate',
] as const

/** The slugs an AI-field function name ends with (`compute_<table>_<field>_<slug>`); categorize keeps `category`. */
const AI_FUNCTION_SLUGS = [...AI_TRIGGER_KIND_SLUGS, 'category'] as const

/** A trigger that calls a function: the oid of the relation it is on, and its name. */
export interface AiFunctionCaller {
  readonly relationOid: number
  readonly trigger: string
}

/** A trigger function named for the table, with every trigger, on any relation, that calls it. */
export interface LiveAiFunction {
  readonly name: string
  readonly calledBy: readonly AiFunctionCaller[]
}

/** What the catalog holds for one table, and what the config generates for it. */
export interface AiTriggerInventory {
  /** The physical table, as the generators name it. */
  readonly relation: string
  /**
   * The catalog oid of that table, the one the triggers are read on: what
   * tells its triggers from a same-named table's in another schema.
   * `undefined` when the table is not in the catalog.
   */
  readonly relationOid: number | undefined
  /** The statements the AI-field generators produce for the table. */
  readonly generated: readonly string[]
  /** Every non-internal trigger on the table. */
  readonly triggers: readonly string[]
  /**
   * Every argument-less trigger function whose name starts with `compute_<relation>_`:
   * the only shape the generators write and the only one `DROP FUNCTION <name>()`
   * removes. An overload of another shape is never ours, and kept in the
   * inventory it would send every start down the full migration.
   */
  readonly functions: readonly LiveAiFunction[]
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The trigger a `CREATE TRIGGER` statement writes, as the catalog stores its name. */
const createdTriggerName = (statement: string): string | undefined => {
  const name = /^CREATE TRIGGER ([A-Za-z0-9_]+)\b/.exec(statement)?.[1]
  return name === undefined ? undefined : name.toLowerCase().slice(0, 63)
}

/**
 * The statements that drop the table's AI-field triggers and functions the
 * config does not generate. A function is dropped only when every trigger that
 * calls it is one this plan drops on the table's own relation, matched by oid:
 * one named for a table whose name merely starts like this one's, or called by
 * a same-named table's trigger in another schema, is left alone. Pure.
 */
export const planAiTriggerLeftoverDrops = (inventory: AiTriggerInventory): readonly string[] => {
  const { relation } = inventory
  const generatedTriggers = new Set(inventory.generated.flatMap((s) => createdTriggerName(s) ?? []))
  const generatedFunctions = new Set(
    inventory.generated.flatMap((s) => createdFunctionName(s) ?? [])
  )
  const triggerPattern = new RegExp(
    `^trigger_${escapeRegex(relation)}_.+_ai_(?:${AI_TRIGGER_KIND_SLUGS.join('|')})$`
  )
  const functionPattern = new RegExp(
    `^compute_${escapeRegex(relation)}_.+_(?:${AI_FUNCTION_SLUGS.join('|')})$`
  )
  const leftoverTriggers = inventory.triggers.filter(
    (name) => triggerPattern.test(name) && !generatedTriggers.has(name)
  )
  const dropped = new Set(leftoverTriggers)
  const isDropped = (caller: AiFunctionCaller): boolean =>
    inventory.relationOid !== undefined &&
    caller.relationOid === inventory.relationOid &&
    dropped.has(caller.trigger)
  const leftoverFunctions = inventory.functions.filter(
    (fn) =>
      functionPattern.test(fn.name) &&
      !generatedFunctions.has(fn.name) &&
      fn.calledBy.every(isDropped)
  )
  return [
    ...leftoverTriggers.map(
      (name) =>
        `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(name)} ON ${quoteSqlIdentifier(relation)}`
    ),
    ...leftoverFunctions.map((fn) => `DROP FUNCTION IF EXISTS ${quoteSqlIdentifier(fn.name)}()`),
  ]
}

/** The table's own oid, under the visibility rule its triggers are read with; read even when it has none. */
const TABLE_OID_SQL = `SELECT c.oid::bigint AS oid
  FROM pg_class c
 WHERE c.relname = $1 AND pg_table_is_visible(c.oid) AND c.relkind IN ('r', 'p')`

const TRIGGERS_ON_TABLE_SQL = `SELECT t.tgname AS name
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
 WHERE c.relname = $1 AND pg_table_is_visible(c.oid) AND NOT t.tgisinternal`

/** Each caller as its relation's oid with the trigger name, never the relation's name. */
const FUNCTIONS_NAMED_FOR_TABLE_SQL = `SELECT p.proname AS name,
       COALESCE(
         json_agg(json_build_object('relationOid', t.tgrelid::bigint, 'trigger', t.tgname))
           FILTER (WHERE t.oid IS NOT NULL),
         '[]'::json
       )::text AS called_by
  FROM pg_proc p
  LEFT JOIN pg_trigger t ON t.tgfoid = p.oid
 WHERE p.proname LIKE $1 AND pg_function_is_visible(p.oid)
   AND p.pronargs = 0 AND p.prorettype = 'trigger'::regtype
 GROUP BY p.proname`

/**
 * The callers the catalog read returns, as JSON text. A shape it cannot read
 * is a caller no plan drops, so the function is kept.
 */
const callersOf = (json: string): readonly AiFunctionCaller[] => {
  const parsed: unknown = JSON.parse(json)
  if (!Array.isArray(parsed)) return [{ relationOid: -1, trigger: '' }]
  return parsed.map((entry: unknown) => {
    const { relationOid, trigger } = (entry ?? {}) as Record<string, unknown>
    return {
      relationOid: Number(relationOid),
      trigger: typeof trigger === 'string' ? trigger : '',
    }
  })
}

/**
 * The drops {@link planAiTriggerLeftoverDrops} plans for `physicalTable`, read
 * from the live catalog. `generate` produces the table's AI-field statements
 * (the schema step's own generator list). Empty on SQLite.
 */
export const aiTriggerLeftoverDrops = async (
  tx: TransactionLike,
  physicalTable: Table,
  generate: (table: Table) => readonly string[]
): Promise<readonly string[]> => {
  if (tx.dialect === 'sqlite') return []
  const relation = sanitizeTableName(physicalTable.name)
  const oidRows = (await tx.unsafe(TABLE_OID_SQL, [relation])) as readonly {
    readonly oid: number | string | bigint
  }[]
  const triggerRows = (await tx.unsafe(TRIGGERS_ON_TABLE_SQL, [relation])) as readonly {
    readonly name: string
  }[]
  const functionRows = (await tx.unsafe(FUNCTIONS_NAMED_FOR_TABLE_SQL, [
    `compute_${relation}_%`,
  ])) as readonly { readonly name: string; readonly called_by: string }[]
  const ownOid = oidRows[0]?.oid
  return planAiTriggerLeftoverDrops({
    relation,
    relationOid: ownOid === undefined ? undefined : Number(ownOid),
    generated: generate(physicalTable),
    triggers: triggerRows.map((row) => String(row.name)),
    functions: functionRows.map((row) => ({
      name: String(row.name),
      calledBy: callersOf(String(row.called_by)),
    })),
  })
}

/** Drop the table's AI-field triggers and functions the config no longer generates (PostgreSQL). */
export const dropAiTriggerLeftovers = (
  tx: TransactionLike,
  physicalTable: Table,
  generate: (table: Table) => readonly string[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.tryPromise({
    try: () => aiTriggerLeftoverDrops(tx, physicalTable, generate),
    catch: (error) =>
      new SQLExecutionError({
        message: `AI-field trigger inventory failed for ${physicalTable.name}: ${String(error)}`,
        cause: error,
      }),
  }).pipe(Effect.flatMap((statements) => executeSQLStatements(tx, statements)))
