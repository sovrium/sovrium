/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium validate`, a start and a reload refuse in a `postgres` block
 * from the file alone: the database engine, the extensions an app may declare,
 * and the column types against the tables and fields they name. What needs the
 * server (a provided extension or version, a type the database knows, a table
 * access method) is checked at boot, before anything is migrated.
 *
 * Pure, and free of any other slug: the tables are read in the minimal shape
 * below, so this module imports nothing from `tables/`.
 */

import {
  callerRolesOf,
  declaredRoleNames,
  functionsRefusal,
  type FunctionAppLike,
} from './functions/function-validation'
import { secretsRefusal, type SecretEnvLike } from './secrets/secret-validation'
import { triggerFunctionNames, triggersRefusal } from './triggers/trigger-validation'
import type { Postgres } from './postgres'

/** The sentence a validate or a start gives a `postgres` block on another engine. */
export const POSTGRES_BLOCK_NEEDS_POSTGRES =
  'This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.'

/**
 * The extensions an app may declare. An extension is installed only when it is
 * on this list AND the server provides it; widening the list is a product
 * decision, never a config's.
 */
export const DECLARABLE_POSTGRES_EXTENSIONS: ReadonlySet<string> = new Set([
  'address_standardizer',
  'address_standardizer_data_us',
  'autoinc',
  'bloom',
  'btree_gin',
  'btree_gist',
  'citext',
  'cube',
  'dict_int',
  'dict_xsyn',
  'earthdistance',
  'fuzzystrmatch',
  'h3',
  'h3_postgis',
  'hstore',
  'hypopg',
  'index_advisor',
  'insert_username',
  'intagg',
  'intarray',
  'isn',
  'lo',
  'ltree',
  'moddatetime',
  'pg_hashids',
  'pg_jsonschema',
  'pg_trgm',
  'pg_uuidv7',
  'pgcrypto',
  'pgroonga',
  'pgrouting',
  'plpgsql',
  'postgis',
  'postgis_raster',
  'postgis_sfcgal',
  'postgis_topology',
  'refint',
  'rum',
  'seg',
  'tablefunc',
  'tcn',
  'timescaledb',
  'tsm_system_rows',
  'tsm_system_time',
  'unaccent',
  'uuid-ossp',
  'vector',
])

const FILE_SYSTEM = "the server's file system"
const OTHER_DATABASES = 'other databases'
const UNSANDBOXED = 'programs in a language the database does not sandbox'

/** What a refused extension reaches, by name. */
const REFUSED_REACH: Readonly<Record<string, string>> = {
  file_fdw: FILE_SYSTEM,
  adminpack: FILE_SYSTEM,
  http: 'the network',
  pg_net: 'the network',
  dblink: OTHER_DATABASES,
  postgres_fdw: OTHER_DATABASES,
  wrappers: OTHER_DATABASES,
  plpython3u: UNSANDBOXED,
  plperlu: UNSANDBOXED,
  pltclu: UNSANDBOXED,
  pg_cron: 'jobs the server runs on its own schedule',
  pg_background: 'jobs the server runs on its own schedule',
  pageinspect: "the server's storage below the tables",
  pg_surgery: "the server's storage below the tables",
  pg_walinspect: "the server's storage below the tables",
  pg_stat_statements: 'the statements other sessions run',
}

/** What an extension reaches when it is refused outright, or `undefined`. */
const reachOf = (name: string): string | undefined =>
  REFUSED_REACH[name] ??
  (name.endsWith('_fdw') ? OTHER_DATABASES : undefined) ??
  (/^pl[a-z0-9_]*u$/.test(name) ? UNSANDBOXED : undefined)

/** The refusal of one declared extension, or `undefined` when an app may declare it. */
export const extensionRefusal = (name: string): string | undefined => {
  const reach = reachOf(name)
  if (reach !== undefined) {
    return `The PostgreSQL extension "${name}" is refused: it gives SQL access to ${reach}, which an app's configuration may not grant.`
  }
  return DECLARABLE_POSTGRES_EXTENSIONS.has(name)
    ? undefined
    : `The PostgreSQL extension "${name}" is not on the list of extensions an app may declare.`
}

/**
 * A type as the block may write it into a table's definition: ONE type name,
 * maybe schema-qualified (`extensions.citext`) or one of PostgreSQL's
 * several-word names, then maybe one modifier of one or two numbers of one to
 * four digits (`vector(3)`, `numeric(12,2)`; after the first word for `time`
 * and `timestamp`), then maybe `[]`. Nothing after it: words there would reach
 * the definition as column clauses.
 */
const TYPE_GRAMMAR =
  /^(?:(?!double$)[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?(?:\(\d{1,4}(?:, ?\d{1,4})?\))?|(?:double precision|character varying|bit varying)(?:\(\d{1,4}(?:, ?\d{1,4})?\))?|(?:time|timestamp)(?:\(\d{1,4}(?:, ?\d{1,4})?\))? with(?:out)? time zone)(?:\[\])*$/

/** Whether `type` follows the grammar a column or domain base type is written in. */
export const isPostgresTypeSpelling = (type: string): boolean => TYPE_GRAMMAR.test(type)

/** The field kinds whose column the block may give another type. */
const TEXT_KINDS: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
])
const NUMBER_KINDS: ReadonlySet<string> = new Set(['integer', 'decimal'])

/** The base types a domain on an integer or decimal field may narrow. */
const NUMERIC_BASES: ReadonlySet<string> = new Set([
  'numeric',
  'decimal',
  'integer',
  'int',
  'int2',
  'int4',
  'int8',
  'smallint',
  'bigint',
  'real',
  'float4',
  'float8',
  'double precision',
])

/** A field as the block's checks read it. */
interface PostgresFieldLike {
  readonly name: string
  readonly type: string
  readonly options?: ReadonlyArray<unknown>
  readonly translatable?: unknown
}

/** A table as the block's checks read it. */
export interface PostgresTableLike {
  readonly name: string
  readonly fields: ReadonlyArray<PostgresFieldLike>
  readonly source?: unknown
}

/** What the block's checks read of an app. */
export interface PostgresAppLike extends FunctionAppLike {
  readonly postgres?: Postgres | undefined
  readonly tables?: ReadonlyArray<PostgresTableLike> | undefined
  readonly env?: ReadonlyArray<SecretEnvLike> | undefined
}

type DeclaredType = NonNullable<Postgres['types']>[number]

const optionValue = (option: unknown): string =>
  typeof option === 'string' ? option : String((option as { readonly value?: unknown }).value)

/** The base type of a domain, without its numbers in parentheses. */
const baseName = (base: string): string => base.replace(/ ?\(.*$/, '').trim()

/** Whether two value lists hold the same values, in any order. */
const sameValues = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value) => right.includes(value))

/** The refusal of a column type on an integer or decimal field, or `undefined`. */
const numberColumnRefusal = (
  key: string,
  type: string,
  declared: DeclaredType | undefined
): string | undefined =>
  declared?.kind === 'domain' && NUMERIC_BASES.has(baseName(declared.base))
    ? undefined
    : `postgres.columns cannot store "${key}" as "${type}": an integer or decimal field takes only a declared domain over a numeric type.`

/** The refusal of an enum column whose values differ from the single-select's options. */
const enumColumnRefusal = (
  key: string,
  field: PostgresFieldLike,
  declared: DeclaredType | undefined
): string | undefined => {
  if (declared?.kind !== 'enum' || field.type !== 'single-select') return undefined
  const options = (field.options ?? []).map(optionValue)
  return sameValues(declared.values, options)
    ? undefined
    : `The enum type "${declared.name}" lists ${declared.values.join(', ')}, but the field "${key}" offers ${options.join(', ')}: an enum column needs the same values as the field's options.`
}

/** The refusal of the field a column type is set on, or `undefined`. */
const fieldKindRefusal = (
  key: string,
  table: PostgresTableLike,
  field: PostgresFieldLike
): string | undefined => {
  if (table.source !== undefined) {
    return `postgres.columns cannot change the column of "${key}": the table "${table.name}" reads its rows from another database, which keeps its own column types.`
  }
  const typed = TEXT_KINDS.has(field.type) || field.type === 'single-select'
  if (!typed && !NUMBER_KINDS.has(field.type)) {
    return `postgres.columns cannot change the column of "${key}": a ${field.type} field keeps its own column type.`
  }
  return field.translatable === true
    ? `postgres.columns cannot change the column of "${key}": a translatable ${field.type} field keeps its translations in a column of its own type.`
    : undefined
}

/** The refusal of the type a column is given, on a field that may take one, or `undefined`. */
const columnTypeRefusal = (
  key: string,
  type: string,
  field: PostgresFieldLike,
  app: PostgresAppLike
): string | undefined => {
  if (!isPostgresTypeSpelling(type)) {
    return `postgres.columns cannot use "${type}" for "${key}": a type is written as one type name, maybe with numbers in parentheses or [] after it, such as citext, vector(3), numeric(12,2) or text[], and nothing after it.`
  }
  const declared = (app.postgres?.types ?? []).find((candidate) => candidate.name === type)
  return NUMBER_KINDS.has(field.type)
    ? numberColumnRefusal(key, type, declared)
    : enumColumnRefusal(key, field, declared)
}

/** The refusal of one `postgres.columns` entry, or `undefined`. */
const columnRefusal = (key: string, type: string, app: PostgresAppLike): string | undefined => {
  const [tableName = '', fieldName = ''] = key.split('.')
  const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
  if (table === undefined) {
    return `postgres.columns names the table "${tableName}", which this app does not declare.`
  }
  const field = table.fields.find((candidate) => candidate.name === fieldName)
  if (field === undefined) {
    return `postgres.columns names "${key}", but the table "${tableName}" has no field "${fieldName}".`
  }
  return fieldKindRefusal(key, table, field) ?? columnTypeRefusal(key, type, field, app)
}

/** The refusal of a declared domain whose base type is not written as a type. */
const typeRefusal = (declared: DeclaredType): string | undefined =>
  declared.kind === 'domain' && !isPostgresTypeSpelling(declared.base)
    ? `postgres.types cannot use "${declared.base}" as the base of the domain "${declared.name}": a type is written as one type name, maybe with numbers in parentheses or [] after it, such as text, numeric(12,2) or text[], and nothing after it.`
    : undefined

/** The first refusal of the triggers, then of the functions (the triggers lift a refusal of a function they name). */
const routinesRefusal = (block: Postgres, app: PostgresAppLike): string | undefined => {
  const triggers = block.triggers ?? []
  const functions = block.functions ?? []
  return (
    triggersRefusal(triggers, app.tables ?? [], functions) ??
    functionsRefusal(functions, app, isPostgresTypeSpelling, triggerFunctionNames(triggers))
  )
}

/** The first refusal of the secrets, against the variables, roles and routines of the app. */
const declaredSecretsRefusal = (block: Postgres, app: PostgresAppLike): string | undefined =>
  secretsRefusal(block.secrets ?? [], {
    env: app.env,
    declaredRoles: declaredRoleNames(app),
    callerRoles: [
      ...new Set((block.functions ?? []).flatMap((declared) => callerRolesOf(declared, app))),
    ],
    declaresTriggers: (block.triggers ?? []).length > 0,
  })

/**
 * The first refusal of an app's `postgres` block that the file alone can tell,
 * in the order: extensions, declared types, column types, triggers, functions (a trigger is checked first, so a function it names is
 * refused with what the trigger needs of it), secrets.
 * `true` when the block passes or is absent.
 */
export const validatePostgresDeclarations = (app: PostgresAppLike): true | string => {
  const block = app.postgres
  if (block === undefined) return true
  const refusals = [
    ...(block.extensions ?? []).map((extension) => extensionRefusal(extension.name)),
    ...(block.types ?? []).map(typeRefusal),
    ...Object.entries(block.columns ?? {}).map(([key, type]) => columnRefusal(key, type, app)),
    routinesRefusal(block, app),
    declaredSecretsRefusal(block, app),
  ]
  return refusals.find((refusal) => refusal !== undefined) ?? true
}

/**
 * Why an app's `postgres` block cannot run on `dialect`, or `undefined`. The
 * block, even empty, needs PostgreSQL: `validate` reads `DATABASE_URL` to learn
 * the engine, and a start refuses before any table is migrated.
 */
export const postgresBlockEngineRefusal = (
  app: Pick<PostgresAppLike, 'postgres'>,
  dialect: 'postgres' | 'sqlite'
): string | undefined =>
  app.postgres !== undefined && dialect !== 'postgres' ? POSTGRES_BLOCK_NEEDS_POSTGRES : undefined
