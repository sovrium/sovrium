/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium validate`, a start and a reload refuse in `postgres.triggers`
 * from the file alone, beyond the shape: a name the engine keeps, a table the
 * app does not declare or whose records live in another database, and a
 * function `postgres.functions` does not declare, that does not return a
 * trigger, is written in sql, or takes arguments or a call.
 *
 * Pure, and free of any other slug: the tables and functions are read in the
 * minimal shapes below.
 */

/** A table as the trigger checks read it. */
export interface TriggerTableLike {
  readonly name: string
  readonly source?: unknown
}

/** A function as the trigger checks read it. */
export interface TriggerFunctionLike {
  readonly name: string
  readonly returns: unknown
  readonly language: string
  readonly arguments?: ReadonlyArray<unknown> | undefined
  readonly call?: unknown
}

/** A declared trigger as the checks read it. */
export interface TriggerLike {
  readonly name: string
  readonly table: string
  readonly function: string
}

/** The sentence for a trigger function that takes arguments or a call. */
export const triggerFunctionSignatureRefusal = (name: string): string =>
  `The function "${name}" returns a trigger, so it takes no arguments and no call: a trigger passes it the record instead.`

/** The names of the functions some declared trigger runs. */
export const triggerFunctionNames = (
  triggers: ReadonlyArray<Pick<TriggerLike, 'function'>>
): ReadonlySet<string> => new Set(triggers.map((trigger) => trigger.function))

/** The refusal of the table a trigger fires on, or `undefined`. */
const tableRefusal = (
  trigger: TriggerLike,
  tables: ReadonlyArray<TriggerTableLike>
): string | undefined => {
  const table = tables.find((candidate) => candidate.name === trigger.table)
  if (table === undefined) {
    return `postgres.triggers: the trigger "${trigger.name}" fires on "${trigger.table}", which this app does not declare.`
  }
  return table.source === undefined
    ? undefined
    : `postgres.triggers: the trigger "${trigger.name}" fires on "${trigger.table}", whose records live in another database: a trigger runs on a table of this database.`
}

/** The refusal of the function a trigger runs, or `undefined`. */
const functionRefusal = (
  trigger: TriggerLike,
  functions: ReadonlyArray<TriggerFunctionLike>
): string | undefined => {
  const declared = functions.find((candidate) => candidate.name === trigger.function)
  const runs = `postgres.triggers: the trigger "${trigger.name}" runs the function "${trigger.function}"`
  if (declared === undefined) return `${runs}, which postgres.functions does not declare.`
  if (declared.returns !== 'trigger') return `${runs}, which does not return a trigger.`
  if (declared.language !== 'plpgsql') {
    return `${runs}, which is written in ${declared.language}: a trigger function is written in plpgsql.`
  }
  return (declared.arguments ?? []).length > 0 || declared.call !== undefined
    ? triggerFunctionSignatureRefusal(declared.name)
    : undefined
}

/** The first refusal of one declared trigger, or `undefined`. */
const triggerRefusal = (
  trigger: TriggerLike,
  tables: ReadonlyArray<TriggerTableLike>,
  functions: ReadonlyArray<TriggerFunctionLike>
): string | undefined =>
  trigger.name.startsWith('sovrium')
    ? 'postgres.triggers: names starting with sovrium are kept for the engine: choose another name.'
    : (tableRefusal(trigger, tables) ?? functionRefusal(trigger, functions))

/** The first refusal of `postgres.triggers`, in the order the triggers are declared, or `undefined`. */
export const triggersRefusal = (
  triggers: ReadonlyArray<TriggerLike>,
  tables: ReadonlyArray<TriggerTableLike>,
  functions: ReadonlyArray<TriggerFunctionLike>
): string | undefined =>
  triggers
    .map((trigger) => triggerRefusal(trigger, tables, functions))
    .find((refusal) => refusal !== undefined)
