/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APPROVAL_LOCK_SQLSTATE, triggerAbortClassOf } from './approval-lock-error'
import { declaredTriggerOriginOf } from './declared-trigger-error'
import { LINK_CAPACITY_SQLSTATE, namesLinkCapacityColumn } from './link-capacity-error'
import type {
  CallerInputRejectionClass,
  ConstraintViolationClass,
  DriverFailure,
} from './constraint-violation-error'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

export {
  CONSTRAINT_MESSAGES,
  type CallerInputRejectionClass,
  type ConstraintViolationClass,
  type DriverFailure,
} from './constraint-violation-error'

/** Structural view of any error-like node in a `cause` chain. */
interface DriverErrorLike {
  readonly name?: unknown
  readonly code?: unknown
  readonly errno?: unknown
  readonly query?: unknown
  readonly params?: unknown
  readonly cause?: unknown
  /** PostgreSQL names the violated constraint here; SQLite never does. */
  readonly constraint?: unknown
  /** SQLite carries the constraint name in its wire text instead. */
  readonly message?: unknown
  /** PostgreSQL FK detail: `Key (col)=(value) is not present in table "ref".` */
  readonly detail?: unknown
}

/**
 * PostgreSQL SQLSTATE → constraint class.
 *
 * All four are integrity-constraint-violation (class 23) codes. `23514`
 * (check_violation) is the member the previous heuristic got wrong: Postgres
 * attaches a `constraint` NAME to CHECK and FK violations too, not only to
 * unique violations, so `!!error.constraint` reported a CHECK failure as a
 * uniqueness conflict ("Resource already exists" — false on both halves).
 */
const POSTGRES_SQLSTATE_CONSTRAINTS = {
  '23502': 'not-null',
  '23503': 'foreign-key',
  '23505': 'unique',
  '23514': 'check',
  [LINK_CAPACITY_SQLSTATE]: 'link-capacity', // a relationship's `maxPerTarget` trigger
  [APPROVAL_LOCK_SQLSTATE]: 'approval-lock', // a record frozen by a waiting approval
} satisfies Record<string, ConstraintViolationClass>

/**
 * SQLite extended result code → constraint class.
 *
 * Measured against `bun:sqlite`: every constraint failure carries
 * a `SQLITE_CONSTRAINT_*` string on `code` and an `errno`, and carries NO
 * `constraint` field. Its wire text is upper-case (`UNIQUE constraint failed:
 * t.c`), which is why the previous case-SENSITIVE `message.includes('unique
 * constraint')` test missed every real conflict on the zero-config default
 * engine and answered 500 where the contract says 409.
 */
const SQLITE_RESULT_CODE_CONSTRAINTS = {
  SQLITE_CONSTRAINT_CHECK: 'check',
  SQLITE_CONSTRAINT_FOREIGNKEY: 'foreign-key',
  SQLITE_CONSTRAINT_NOTNULL: 'not-null',
  SQLITE_CONSTRAINT_PRIMARYKEY: 'unique',
  SQLITE_CONSTRAINT_UNIQUE: 'unique',
  // Every trigger abort carries this code; only a `maxPerTarget` message is a link-capacity one.
  SQLITE_CONSTRAINT_TRIGGER: 'link-capacity',
} satisfies Record<string, ConstraintViolationClass>

/**
 * A foreign key refuses in two directions, and only one of them is about the
 * caller's value. A write naming a row that does not exist is `foreign-key`; a
 * DELETE of a row other rows still point at is `still-referenced` — nothing was
 * submitted, the record exists, and the refusal is a clash with existing state.
 *
 * PostgreSQL says which in its detail (`Key (id)=(100) is still referenced from
 * table "legal_holds".`). SQLite raises the same `SQLITE_CONSTRAINT_FOREIGNKEY`
 * either way, so there the statement that failed decides: drizzle carries it on
 * its query wrapper, and a DELETE can only be refused as the referenced side.
 */
const STILL_REFERENCED_DETAIL = /is still referenced from table "([^"]+)"/
const DELETE_STATEMENT = /^\s*delete\s/i

const isStillReferenced = (chain: readonly DriverErrorLike[]): boolean =>
  chain.some(
    (node) =>
      (typeof node.detail === 'string' && STILL_REFERENCED_DETAIL.test(node.detail)) ||
      (typeof node.query === 'string' && DELETE_STATEMENT.test(node.query))
  )

/**
 * The table whose rows still point at the record a DELETE was refused for, when
 * the driver names it — PostgreSQL does in its detail, SQLite never does.
 */
export function findStillReferencingTable(error: unknown): string | undefined {
  return collectCauseChain(error)
    .map((node) =>
      typeof node.detail === 'string' ? STILL_REFERENCED_DETAIL.exec(node.detail)?.[1] : undefined
    )
    .find((table): table is string => table !== undefined)
}

/** A SQLSTATE is exactly five upper-case alphanumerics (e.g. `23505`, `42P01`). */
const SQLSTATE_PATTERN = /^[\dA-Z]{5}$/

/**
 * Read the PostgreSQL SQLSTATE off a driver error, whichever property the
 * driver in use puts it on.
 *
 * MEASURED against `bun:sql`, because this is the detail a message-matching
 * heuristic gets wrong and nothing catches:
 *
 * ```
 * PostgresError { code: 'ERR_POSTGRES_SERVER_ERROR', errno: '23505', constraint: 'idx_tasks_code' }
 * ```
 *
 * `code` carries a BUN error code there, not the SQLSTATE. `code` is still consulted second so `pg` / `postgres.js` — which do put the
 * SQLSTATE on `code` — keep working if a driver is ever swapped in. A system error
 * has its name there (`EPIPE`, `E2BIG`), numbers its `errno`, and is never one: every
 * system name starts with `E`, and no SQLSTATE class of PostgreSQL does.
 */
export const readSqlState = (node: DriverErrorLike): string | undefined => {
  const isSystemError = typeof node.errno === 'number' || String(node.code).startsWith('E')
  return [node.errno, isSystemError ? undefined : node.code].find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && SQLSTATE_PATTERN.test(candidate)
  )
}

/**
 * The database's code for a failure, for a log line naming nothing the statement carried:
 * the SQLSTATE on PostgreSQL, the result code name on SQLite (`SQLITE_CONSTRAINT_CHECK`).
 */
export const driverErrorCodeOf = (error: unknown): string | undefined => {
  const chain = collectCauseChain(error)
  const sqlState = chain.map(readSqlState).find((code) => code !== undefined)
  return sqlState ?? chain.map(sqliteResultCode).find((code) => code !== undefined)
}
const sqliteResultCode = (node: DriverErrorLike): string | undefined =>
  typeof node.code === 'string' && node.code.startsWith('SQLITE_') ? node.code : undefined

/**
 * `true` when the database REFUSED a write, which retrying would not change: a
 * constraint (SQLSTATE class `23`), an operator's own `RAISE` (`P0001`), or a SQLite
 * constraint or trigger abort (`SQLITE_CONSTRAINT*`). A lost connection, a deadlock,
 * a serialization failure or `SQLITE_BUSY` is transient, and is not one.
 */
export const isDatabaseRefusal = (error: unknown): boolean => {
  const code = driverErrorCodeOf(error) ?? ''
  return code.startsWith('23') || code === 'P0001' || code.startsWith('SQLITE_CONSTRAINT')
}

/**
 * PostgreSQL SQLSTATEs that mean "the CALLER sent this".
 *
 * Deliberately an ALLOWLIST rather than a "not an operator code" test: that
 * shape structurally guarantees the operator classes — `42P01` undefined_table,
 * class `08` connection exceptions, class `53` insufficient resources, and every
 * code nobody has classified yet — keep falling through to `operator`/500. A
 * denylist would silently demote a new operator fault to a 400 the day Postgres
 * adds a code.
 *
 * Class `22` (data exception) is matched by PREFIX because it is uniformly
 * caller-input: `22P02` invalid_text_representation (`'abc'` into an integer
 * column — the scanner-traffic case), `22003` numeric_value_out_of_range,
 * `22007` invalid_datetime_format, and so on.
 */
const POSTGRES_CALLER_INPUT_SQLSTATES = {
  '42703': 'undefined-column',
} satisfies Record<string, CallerInputRejectionClass>

const POSTGRES_DATA_EXCEPTION_CLASS = '22'

/**
 * SQLite result codes that mean "the CALLER sent this".
 *
 * DELIBERATE DIALECT ASYMMETRY, measured: SQLite reports BOTH
 * `no such table: x` and `no such column: x` as `SQLiteError` with `errno: 1`
 * and NO `code` at all — they are indistinguishable by result code. So SQLite's
 * undefined-column stays on the `operator` default rather than being separated
 * by message text. That is the safe side (an alertable 500 rather than a 400
 * that could swallow a dropped table), and it is the reason this map is smaller
 * than its Postgres counterpart.
 *
 * The Postgres-only operational problem does not arise on SQLite anyway: a
 * `WHERE id = 'test-record-id'` against an INTEGER key returns zero ROWS on
 * SQLite instead of raising, because SQLite is dynamically typed.
 */
const SQLITE_CALLER_INPUT_RESULT_CODES = {
  SQLITE_MISMATCH: 'data-exception',
  SQLITE_CONSTRAINT_DATATYPE: 'data-exception',
} satisfies Record<string, CallerInputRejectionClass>

/** How a single dialect's driver identifies itself and classifies its failures. */
interface DialectDriverMarkers {
  /** True when this node is an error object raised by THIS dialect's driver. */
  readonly isDriverError: (node: DriverErrorLike) => boolean
  /** The constraint class this node denotes, or `undefined` if it denotes none. */
  readonly constraintOf: (node: DriverErrorLike) => ConstraintViolationClass | undefined
  /** The caller-input rejection this node denotes, or `undefined` if it denotes none. */
  readonly callerInputOf: (node: DriverErrorLike) => CallerInputRejectionClass | undefined
}

const asCode = (node: DriverErrorLike): string | undefined =>
  typeof node.code === 'string' ? node.code : undefined

/**
 * TOTAL per-dialect marker table.
 *
 * `satisfies Record<DatabaseDialect, DialectDriverMarkers>` is load-bearing:
 * adding an engine to `DatabaseDialectType` breaks THIS file at compile time,
 * so a new dialect cannot silently inherit Postgres-shaped assumptions the way
 * SQLite did when it became the default engine.
 *
 * The vocabularies are mutually exclusive (five-char SQLSTATE vs `SQLITE_*`),
 * so classification does not need to know which engine is live — which keeps
 * it correct in mixed-dialect test harnesses and on any future read replica.
 */
const DIALECT_DRIVER_MARKERS = {
  postgres: {
    isDriverError: (node) => node.name === 'PostgresError' || readSqlState(node) !== undefined,
    constraintOf: (node) => {
      const sqlState = readSqlState(node)
      return sqlState === undefined
        ? undefined
        : (POSTGRES_SQLSTATE_CONSTRAINTS as Record<string, ConstraintViolationClass | undefined>)[
            sqlState
          ]
    },
    callerInputOf: (node) => {
      const sqlState = readSqlState(node)
      if (sqlState === undefined) return undefined
      if (sqlState.startsWith(POSTGRES_DATA_EXCEPTION_CLASS)) return 'data-exception'
      return (
        POSTGRES_CALLER_INPUT_SQLSTATES as Record<string, CallerInputRejectionClass | undefined>
      )[sqlState]
    },
  },
  sqlite: {
    isDriverError: (node) =>
      node.name === 'SQLiteError' || (asCode(node)?.startsWith('SQLITE_') ?? false),
    constraintOf: (node) => {
      const code = asCode(node)
      const violation =
        code === undefined
          ? undefined
          : (
              SQLITE_RESULT_CODE_CONSTRAINTS as Record<string, ConstraintViolationClass | undefined>
            )[code]
      // A trigger abort is ours only when its message is one of ours.
      return violation === 'link-capacity' ? triggerAbortClassOf(node.message) : violation
    },
    callerInputOf: (node) => {
      const code = asCode(node)
      return code === undefined
        ? undefined
        : (
            SQLITE_CALLER_INPUT_RESULT_CODES as Record<
              string,
              CallerInputRejectionClass | undefined
            >
          )[code]
    },
  },
} satisfies Record<DatabaseDialect, DialectDriverMarkers>

const DRIVER_MARKERS: readonly DialectDriverMarkers[] = Object.values(DIALECT_DRIVER_MARKERS)

/**
 * Drizzle's own query wrappers, used as a dialect-independent BACKSTOP.
 *
 * Drizzle rethrows as `DrizzleQueryError` (`query` + `params`; `params` undefined
 * unless `paramsInErrors` is set) or `DrizzleError`, the driver error on `cause`.
 * Recognising it keeps a driver failure classified as infrastructure even if a
 * driver stops exposing a result code — the safe direction (an alertable 500).
 */
const isOrmQueryWrapper = (node: DriverErrorLike): boolean =>
  node.name === 'DrizzleError' ||
  node.name === 'DrizzleQueryError' ||
  (typeof node.query === 'string' && 'params' in node)

/** Guard against a self-referential `cause` chain. */
const MAX_CAUSE_DEPTH = 8

/**
 * Flatten `error` and its transitive `cause` chain into error-like nodes.
 *
 * The chain matters: the class that reaches the API is a Sovrium wrapper
 * (`DatabaseError`), the drizzle wrapper sits under it, and the real
 * driver error — the only node carrying the result code — sits under that.
 */
export function collectCauseChain(error: unknown, depth = 0): readonly DriverErrorLike[] {
  if (depth >= MAX_CAUSE_DEPTH || error === null || typeof error !== 'object') return []
  const node = error as DriverErrorLike
  return [node, ...collectCauseChain(node.cause, depth + 1)]
}

/** First non-undefined result of applying `pick` across every node × dialect. */
function firstMarkerHit<T>(
  chain: readonly DriverErrorLike[],
  pick: (markers: DialectDriverMarkers, node: DriverErrorLike) => T | undefined
): T | undefined {
  return chain
    .flatMap((node) => DRIVER_MARKERS.map((markers) => pick(markers, node)))
    .find((candidate): candidate is T => candidate !== undefined)
}

/**
 * Classify any thrown value against the database driver.
 *
 * TOTAL by construction: every input lands in exactly one `DriverFailure` arm.
 *
 * Order is the contract: a declared trigger's failure first (`declared-trigger-error.ts`), then
 * a recognised constraint over a caller-input rejection (a CHECK failure breaks a declared rule),
 * both over the bare "came from a driver" test. Unrecognised driver codes fall to `operator`, an
 * alertable 500, never a guessed class: misreporting a fault either way is what this prevents.
 */
export function classifyDriverFailure(error: unknown): DriverFailure {
  const chain = collectCauseChain(error)
  const inTrigger = declaredTriggerOriginOf(error, readSqlState)
  if (inTrigger !== undefined) return inTrigger
  const violation = firstMarkerHit(chain, (markers, node) => markers.constraintOf(node))
  if (violation === 'foreign-key' && isStillReferenced(chain)) {
    return { origin: 'constraint', violation: 'still-referenced' }
  }
  if (violation !== undefined) return { origin: 'constraint', violation }

  const rejection = firstMarkerHit(chain, (markers, node) => markers.callerInputOf(node))
  if (rejection !== undefined) return { origin: 'caller-input', rejection }

  const raisedByDriver = chain.some(
    (node) =>
      isOrmQueryWrapper(node) || DRIVER_MARKERS.some((markers) => markers.isDriverError(node))
  )
  return raisedByDriver ? { origin: 'operator' } : { origin: 'application' }
}

/**
 * Suffixes Sovrium's own CHECK-constraint generator appends to a column name.
 *
 * Every generated constraint is `check_<column>_<suffix>`
 * (`sql-check-constraints.ts`), which is the whole reason a column name can be
 * recovered from a rejection at all: the name is OURS, not the driver's.
 *
 * `satisfies readonly string[]` is not enough to keep this honest, so the list
 * is asserted against the generator by unit test rather than by the compiler —
 * adding a constraint family without adding it here silently stops naming that
 * family's column, which degrades the message but breaks nothing.
 */
const CHECK_CONSTRAINT_SUFFIXES = [
  'enum',
  'format',
  'range',
  'max_length',
  'max_items',
  'max_files',
] as const

/**
 * Ways each dialect names the refused column in prose rather than in a
 * constraint name. Each captures the column in group 1.
 */
const NULL_COLUMN_PATTERNS: readonly RegExp[] = [
  // SQLite: `NOT NULL constraint failed: tasks.title`
  /NOT NULL constraint failed: [^\s.]+\.(\w+)/,
  // SQLite: `UNIQUE constraint failed: tasks.code` — one field only, a composite naming none,
  // save the organisation a rule holding inside each one closes with. PostgreSQL
  // carries the same answer in its `Key (code)=` detail, matched below.
  /UNIQUE constraint failed: [^\s.]+\.(\w+)(?:, [^\s.]+\.organization_id)?$/,
  // PostgreSQL: `null value in column "title" of relation "tasks" …`
  /null value in column "([^"]+)"/,
  // PostgreSQL FK detail: `Key (owner_id)=(7) is not present in table "users".`
  /Key \(([^)]+?)(?:, organization_id)?\)=/,
]

/** True when `source` — a constraint name or driver message — names `column`. */
function sourceNamesColumn(source: string, column: string): boolean {
  return (
    CHECK_CONSTRAINT_SUFFIXES.some((suffix) => source.includes(`check_${column}_${suffix}`)) ||
    source.includes(`_${column}_fkey`) ||
    source.endsWith(`_${column}_fk`) ||
    namesLinkCapacityColumn(source, column) ||
    NULL_COLUMN_PATTERNS.some((pattern) => pattern.exec(source)?.[1] === column)
  )
}

/**
 * Recover the COLUMN a constraint rejection was about, restricted to columns
 * the caller actually submitted.
 *
 * Recovery is by TRANSLATION, never by re-validating the payload ahead of the
 * write: the column's own constraint stays the single decider, and this only
 * reads back which one fired. The driver hands the name over on `constraint`
 * under PostgreSQL and inside the message text under SQLite, so both are
 * searched across the whole `cause` chain — the real driver error sits two
 * wrappers below the class that reaches the API.
 *
 * `submittedFields` is the S4 guard and is NOT optional. Two things depend on
 * it. First, echoing a column the caller never sent turns an error answer into
 * schema discovery, while naming one they DID send only replays their own
 * input back at them. Second, it is what makes recovery UNAMBIGUOUS: column
 * names may contain underscores, so `check_max_length_enum` cannot be parsed
 * apart on its own — but testing each submitted name against the templates has
 * exactly one answer. Longest candidate first, so a table with both `id` and
 * `user_id` attributes `orders_user_id_fkey` to `user_id`.
 *
 * Returns `undefined` when nothing can be attributed confidently — the caller
 * then answers with the class-level wording and names no field at all, which
 * is the safe direction in both the disclosure and the correctness sense.
 */
export function findConstraintFieldName(
  error: unknown,
  submittedFields: readonly string[]
): string | undefined {
  const sources = collectCauseChain(error).flatMap((node) =>
    [node.constraint, node.message, node.detail].filter(
      (candidate): candidate is string => typeof candidate === 'string'
    )
  )
  if (sources.length === 0) return undefined
  return submittedFields
    .toSorted((a, b) => b.length - a.length)
    .find((column) => sources.some((source) => sourceNamesColumn(source, column)))
}

/** SQLite's wording for a unique EXPRESSION index, which names the index and no column. */
const SQLITE_UNIQUE_INDEX = /UNIQUE constraint failed: index '([^']+)'/

/**
 * The name of the unique index a refused write violated, as the driver hands it
 * over: on `constraint` under PostgreSQL, inside the message under SQLite (for
 * an expression index, the only case that names no column). A name the ENGINE
 * gave, never shown to a client: callers read it back to a field of their own
 * config (a reverse lookup), and name only a field the caller submitted.
 */
export function findViolatedIndexName(error: unknown): string | undefined {
  return collectCauseChain(error)
    .flatMap((node) => [
      typeof node.constraint === 'string' ? node.constraint : undefined,
      typeof node.message === 'string' ? SQLITE_UNIQUE_INDEX.exec(node.message)?.[1] : undefined,
    ])
    .find((name): name is string => name !== undefined)
}

/**
 * The constraint class `error` denotes, or `undefined` when it denotes none.
 * Convenience over {@link classifyDriverFailure} for the two call sites that
 * only care about one class.
 */
export function findConstraintViolation(error: unknown): ConstraintViolationClass | undefined {
  const failure = classifyDriverFailure(error)
  return failure.origin === 'constraint' ? failure.violation : undefined
}

/**
 * True when `error` was raised by the database driver at all — an operator
 * fault, a constraint rejection, OR a caller-input rejection — and never one of
 * Sovrium's own semantic outcomes.
 *
 * This is the discriminator the API layer was missing. `DatabaseError`
 * is currently overloaded: application programs construct it to mean "absent"
 * or "forbidden", while `wrapDatabaseError` constructs it to wrap a driver
 * failure. Matching on the CLASS NAME therefore read a dropped table as an
 * authorization denial and answered 404. Excluding driver-raised failures
 * first makes the remaining name check sound.
 *
 * Note this spans `caller-input` TOO, on purpose. A malformed id is a 400, not
 * a 404: narrowing this to operator faults alone would let an unparseable id
 * fall back into the authorization branch and re-create the disguise.
 */
export function isDriverOriginatedFailure(error: unknown): boolean {
  return classifyDriverFailure(error).origin !== 'application'
}
