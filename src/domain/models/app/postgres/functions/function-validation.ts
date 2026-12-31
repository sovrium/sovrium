/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium validate`, a start and a reload refuse in `postgres.functions`
 * from the file alone: a name PostgreSQL reserves or the engine keeps, a NUL in
 * a body, a type outside the grammar or one no function may take or return,
 * `call` on a volatile function and a role `call` names that the app does not
 * declare. What needs the server (a type it does not know, a name `pg_catalog`
 * holds, a body it refuses) is checked at boot.
 */

import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import type { PostgresFunction } from './function'

/**
 * The words PostgreSQL 16 reserves outright (the `RESERVED_KEYWORD` rows of
 * its keyword list): none of them can name a function, an argument or a
 * result column without quoting, so none is accepted.
 */
export const POSTGRES_RESERVED_WORDS: ReadonlySet<string> = new Set([
  'all',
  'analyse',
  'analyze',
  'and',
  'any',
  'array',
  'as',
  'asc',
  'asymmetric',
  'both',
  'case',
  'cast',
  'check',
  'collate',
  'column',
  'constraint',
  'create',
  'current_catalog',
  'current_date',
  'current_role',
  'current_time',
  'current_timestamp',
  'current_user',
  'default',
  'deferrable',
  'desc',
  'distinct',
  'do',
  'else',
  'end',
  'except',
  'false',
  'fetch',
  'for',
  'foreign',
  'from',
  'grant',
  'group',
  'having',
  'in',
  'initially',
  'intersect',
  'into',
  'lateral',
  'leading',
  'limit',
  'localtime',
  'localtimestamp',
  'not',
  'null',
  'offset',
  'on',
  'only',
  'or',
  'order',
  'placing',
  'primary',
  'references',
  'returning',
  'select',
  'session_user',
  'some',
  'symmetric',
  'system_user',
  'table',
  'then',
  'to',
  'trailing',
  'true',
  'union',
  'unique',
  'user',
  'using',
  'variadic',
  'when',
  'where',
  'window',
  'with',
])

const PSEUDO = 'a pseudo-type'
const OBJECT_IDENTIFIER = 'an object identifier type'

/** Pseudo-types and object identifier types: no function the API calls takes or returns one. */
const NOT_A_VALUE_TYPE: Readonly<Record<string, string>> = {
  void: PSEUDO,
  record: PSEUDO,
  any: PSEUDO,
  anyelement: PSEUDO,
  anyarray: PSEUDO,
  anynonarray: PSEUDO,
  anyenum: PSEUDO,
  anyrange: PSEUDO,
  anymultirange: PSEUDO,
  anycompatible: PSEUDO,
  anycompatiblearray: PSEUDO,
  anycompatiblenonarray: PSEUDO,
  anycompatiblerange: PSEUDO,
  anycompatiblemultirange: PSEUDO,
  cstring: PSEUDO,
  internal: PSEUDO,
  language_handler: PSEUDO,
  fdw_handler: PSEUDO,
  table_am_handler: PSEUDO,
  index_am_handler: PSEUDO,
  tsm_handler: PSEUDO,
  event_trigger: PSEUDO,
  pg_ddl_command: PSEUDO,
  unknown: PSEUDO,
  oid: OBJECT_IDENTIFIER,
  regclass: OBJECT_IDENTIFIER,
  regcollation: OBJECT_IDENTIFIER,
  regconfig: OBJECT_IDENTIFIER,
  regdictionary: OBJECT_IDENTIFIER,
  regnamespace: OBJECT_IDENTIFIER,
  regoper: OBJECT_IDENTIFIER,
  regoperator: OBJECT_IDENTIFIER,
  regproc: OBJECT_IDENTIFIER,
  regprocedure: OBJECT_IDENTIFIER,
  regrole: OBJECT_IDENTIFIER,
  regtype: OBJECT_IDENTIFIER,
}

/** What the function checks read of an app: its declared roles. */
export interface FunctionAppLike {
  readonly auth?:
    { readonly roles?: ReadonlyArray<{ readonly name: string }> | undefined } | undefined
}

/** Every role an app declares: the built-in three and the app's own. */
export const declaredRoleNames = (app: FunctionAppLike): readonly string[] => [
  ...new Set([...BUILT_IN_ROLES, ...(app.auth?.roles ?? []).map((role) => role.name)]),
]

/**
 * The app roles a function's `call` names: every declared role for
 * `authenticated`, none without `call`.
 */
export const callerRolesOf = (
  declared: Pick<PostgresFunction, 'call'>,
  app: FunctionAppLike
): readonly string[] => {
  if (declared.call === undefined) return []
  return declared.call === 'authenticated' ? declaredRoleNames(app) : declared.call
}

/** Whether a type follows the grammar `postgres.columns` writes types in. */
export type TypeSpelling = (type: string) => boolean

type Named = 'a function' | 'a function argument' | 'a result column'

/** The refusal of a reserved word naming `what`, or `undefined`. */
const reservedRefusal = (name: string, what: Named): string | undefined =>
  POSTGRES_RESERVED_WORDS.has(name)
    ? `postgres.functions: "${name}" is a word PostgreSQL reserves, so it cannot name ${what}: choose another name.`
    : undefined

/** The position, counted in characters from 1, of the first NUL in `text`, or `undefined`. */
const nulPosition = (text: string): number | undefined => {
  const index = [...text].indexOf('\u0000')
  return index === -1 ? undefined : index + 1
}

/** The columns a function returning rows names, or none. */
export const resultColumnsOf = (
  declared: Pick<PostgresFunction, 'returns'>
): ReadonlyArray<{ readonly name: string; readonly type: string }> =>
  typeof declared.returns === 'string' ? [] : declared.returns.table

/** The refusals of the names a function declares, in order. */
const nameRefusals = (declared: PostgresFunction): ReadonlyArray<string | undefined> => [
  reservedRefusal(declared.name, 'a function'),
  declared.name.startsWith('sovrium')
    ? 'postgres.functions: names starting with sovrium are kept for the engine: choose another name.'
    : undefined,
  ...(declared.arguments ?? []).map((argument) =>
    reservedRefusal(argument.name, 'a function argument')
  ),
  ...resultColumnsOf(declared).map((column) => reservedRefusal(column.name, 'a result column')),
]

/** The refusal of one type a function writes, or `undefined`. */
const typeRefusal = (
  name: string,
  type: string,
  isTypeSpelling: TypeSpelling
): string | undefined => {
  if (!isTypeSpelling(type)) {
    return `postgres.functions cannot use "${type}" for the function "${name}": a type is written as one type name, maybe with numbers in parentheses or [] after it, such as integer, numeric(12,2) or text[], and nothing after it.`
  }
  const kind = NOT_A_VALUE_TYPE[type.replace(/(?:\[\])+$/, '')]
  return kind === undefined
    ? undefined
    : `The PostgreSQL type "${type}", which the function "${name}" uses, is ${kind}: a function takes and returns a base, enum, domain or range type.`
}

/**
 * The refusal of a trigger function declaring a volatility other than
 * `volatile`: Sovrium always creates one volatile, since PostgreSQL holds a
 * stable or immutable one to statements that read, which would stand in front
 * of the fence the trigger role and its guard are.
 */
const triggerVolatilityRefusal = (declared: PostgresFunction): string | undefined =>
  declared.volatility === 'stable' || declared.volatility === 'immutable'
    ? `The function "${declared.name}" runs a trigger, which Sovrium always creates volatile: remove volatility, or declare it volatile.`
    : undefined

/**
 * The refusals of the types a function writes, `returns: trigger` first: a
 * function returning a trigger is accepted only when a declared trigger runs
 * it, which checks it in its turn.
 */
const typeRefusals = (
  declared: PostgresFunction,
  isTypeSpelling: TypeSpelling,
  triggerFunctions: ReadonlySet<string>
): ReadonlyArray<string | undefined> => {
  if (declared.returns === 'trigger') {
    return triggerFunctions.has(declared.name)
      ? [triggerVolatilityRefusal(declared)]
      : [
          `The function "${declared.name}" returns a trigger, but no entry of postgres.triggers names it: declare the trigger, or remove the function.`,
        ]
  }
  const types = [
    ...(declared.arguments ?? []).map((argument) => argument.type),
    ...(typeof declared.returns === 'string' ? [declared.returns] : []),
    ...resultColumnsOf(declared).map((column) => column.type),
  ]
  return types.map((type) => typeRefusal(declared.name, type, isTypeSpelling))
}

/** The refusals of who may call a function. */
const callRefusals = (
  declared: PostgresFunction,
  app: FunctionAppLike
): ReadonlyArray<string | undefined> => {
  if (declared.call === undefined) return []
  if ((declared.volatility ?? 'stable') === 'volatile') {
    return [
      `The function "${declared.name}" is volatile, so it cannot be called over HTTP: a function the API calls only reads. Declare it stable or immutable, or remove call.`,
    ]
  }
  const roles = new Set(declaredRoleNames(app))
  return callerRolesOf(declared, app).map((role) =>
    roles.has(role)
      ? undefined
      : `The function "${declared.name}" names the role "${role}" in call, which this app does not declare.`
  )
}

/** The first refusal of one declared function, or `undefined`. */
const functionRefusal = (
  declared: PostgresFunction,
  app: FunctionAppLike,
  isTypeSpelling: TypeSpelling,
  triggerFunctions: ReadonlySet<string>
): string | undefined => {
  const nul = nulPosition(declared.body)
  const refusals = [
    ...nameRefusals(declared),
    nul === undefined
      ? undefined
      : `The body of the function "${declared.name}" holds a NUL character at position ${String(nul)}: remove it instead.`,
    ...typeRefusals(declared, isTypeSpelling, triggerFunctions),
    ...callRefusals(declared, app),
  ]
  return refusals.find((refusal) => refusal !== undefined)
}

/**
 * The first refusal of `postgres.functions`, in the order the functions are
 * declared, or `undefined`. `triggerFunctions` names the functions a declared
 * trigger runs.
 */
export const functionsRefusal = (
  functions: readonly PostgresFunction[],
  app: FunctionAppLike,
  isTypeSpelling: TypeSpelling,
  triggerFunctions: ReadonlySet<string> = new Set()
): string | undefined =>
  functions
    .map((declared) => functionRefusal(declared, app, isTypeSpelling, triggerFunctions))
    .find((refusal) => refusal !== undefined)
