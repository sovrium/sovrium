/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  driverErrorCodeOf,
  classifyDriverFailure,
  CONSTRAINT_MESSAGES,
  findConstraintFieldName,
  findConstraintViolation,
  findStillReferencingTable,
  findViolatedIndexName,
  isDatabaseRefusal,
  isDriverOriginatedFailure,
} from './driver-failure'

/**
 * SQLite cases run against a REAL `bun:sqlite` database rather than hand-built
 * fakes: the markers must match what the driver emits, not what a fake assumes.
 * PostgreSQL cases use literal SQLSTATE codes (no container in unit tests); the
 * wire mapping is additionally pinned end-to-end by
 * `specs/api/error-response-contract.spec.ts`.
 */
function captureSqliteError(setup: readonly string[], failing: string): unknown {
  const db = new Database(':memory:')
  setup.forEach((statement) => db.run(statement))
  try {
    db.run(failing)
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * A `bun:sql` PostgreSQL driver error, reproduced from a MEASURED shape
 * (postgres:16-alpine):
 *
 * ```
 * PostgresError { code: 'ERR_POSTGRES_SERVER_ERROR', errno: '23505', constraint: 'idx_tasks_code' }
 * ```
 *
 * The SQLSTATE is on `errno`, NOT on `code`.
 */
const bunSqlError = (sqlState: string, extra: Record<string, unknown> = {}): Error =>
  Object.assign(new Error('driver failure'), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno: sqlState,
    ...extra,
  })

/** A `pg` / `postgres.js` style error, which puts the SQLSTATE on `code`. */
const pgError = (code: string, extra: Record<string, unknown> = {}): Error =>
  Object.assign(new Error('driver failure'), { code, ...extra })

const TASKS_DDL = [
  `CREATE TABLE tasks (id INTEGER PRIMARY KEY, code TEXT, status TEXT CHECK (status IN ('todo','doing')), title TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX idx_tasks_code ON tasks(code)`,
  `INSERT INTO tasks (code, status, title) VALUES ('Q1','todo','seed')`,
] as const

/** A unique refusal as PostgreSQL's driver reports it. */
const pgRefusal = (detail: string) => ({ code: '23505', detail })

describe('classifyDriverFailure — SQLite (real bun:sqlite errors)', () => {
  test('a duplicate key is classified as a uniqueness conflict', () => {
    const error = captureSqliteError(
      TASKS_DDL,
      `INSERT INTO tasks (code, status, title) VALUES ('Q1','todo','dup')`
    )
    expect(classifyDriverFailure(error)).toEqual({ origin: 'constraint', violation: 'unique' })
  })

  test('a CHECK failure is NOT reported as a uniqueness conflict', () => {
    const error = captureSqliteError(
      TASKS_DDL,
      `INSERT INTO tasks (code, status, title) VALUES ('Q2','nope','x')`
    )
    expect(classifyDriverFailure(error)).toEqual({ origin: 'constraint', violation: 'check' })
  })

  test('a NOT NULL failure is classified on its own merits', () => {
    const error = captureSqliteError(
      TASKS_DDL,
      `INSERT INTO tasks (code, status, title) VALUES ('Q3','todo',NULL)`
    )
    expect(classifyDriverFailure(error)).toEqual({ origin: 'constraint', violation: 'not-null' })
  })

  test('a foreign-key failure is classified on its own merits', () => {
    const error = captureSqliteError(
      [
        'PRAGMA foreign_keys = ON',
        'CREATE TABLE parent (id INTEGER PRIMARY KEY)',
        'CREATE TABLE child (id INTEGER PRIMARY KEY, p INTEGER REFERENCES parent(id))',
      ],
      'INSERT INTO child (p) VALUES (99)'
    )
    expect(classifyDriverFailure(error)).toEqual({
      origin: 'constraint',
      violation: 'foreign-key',
    })
  })

  test('a dropped table is an OPERATOR fault, not a constraint or an application outcome', () => {
    const error = captureSqliteError(TASKS_DDL, 'SELECT * FROM gone')
    expect(classifyDriverFailure(error)).toEqual({ origin: 'operator' })
    expect(isDriverOriginatedFailure(error)).toBe(true)
  })

  test('a datatype mismatch is caller input, not an operator fault', () => {
    const error = captureSqliteError(TASKS_DDL, `INSERT INTO tasks (id, title) VALUES ('abc','x')`)
    expect(classifyDriverFailure(error)).toEqual({
      origin: 'caller-input',
      rejection: 'data-exception',
    })
  })

  test('a STRICT-table type violation is caller input', () => {
    const error = captureSqliteError(
      ['CREATE TABLE s (id INTEGER PRIMARY KEY, n INTEGER) STRICT'],
      `INSERT INTO s (n) VALUES ('abc')`
    )
    expect(classifyDriverFailure(error)).toEqual({
      origin: 'caller-input',
      rejection: 'data-exception',
    })
  })

  test('undefined-column stays on the OPERATOR side on SQLite (documented asymmetry)', () => {
    // SQLite reports `no such table` and `no such column` identically —
    // `SQLiteError`, errno 1, NO code — so they cannot be separated by result
    // code. Undefined-column therefore keeps the safe, alertable default rather
    // than being split off by message text, which would risk demoting a dropped
    // table to a 400.
    const missingColumn = captureSqliteError(TASKS_DDL, `UPDATE tasks SET nope = 'x'`)
    const missingTable = captureSqliteError(TASKS_DDL, 'SELECT * FROM gone')
    expect(classifyDriverFailure(missingColumn)).toEqual({ origin: 'operator' })
    expect(classifyDriverFailure(missingTable)).toEqual({ origin: 'operator' })
  })
})

describe('classifyDriverFailure — PostgreSQL SQLSTATE', () => {
  test.each([
    ['23505', 'unique'],
    ['23514', 'check'],
    ['23503', 'foreign-key'],
    ['23502', 'not-null'],
  ] as const)('bun:sql SQLSTATE %s (on errno) maps to %s', (sqlState, violation) => {
    expect(classifyDriverFailure(bunSqlError(sqlState))).toEqual({
      origin: 'constraint',
      violation,
    })
  })

  test.each([
    ['23505', 'unique'],
    ['23514', 'check'],
  ] as const)('pg/postgres.js SQLSTATE %s (on code) maps to %s', (code, violation) => {
    expect(classifyDriverFailure(pgError(code))).toEqual({ origin: 'constraint', violation })
  })

  test('a CHECK violation carrying a constraint NAME is still a check, not a conflict', () => {
    // PostgreSQL attaches `constraint` to CHECK and FK violations too, so its
    // presence alone does not make a uniqueness conflict.
    const error = bunSqlError('23514', { constraint: 'check_status_enum' })
    expect(findConstraintViolation(error)).toBe('check')
  })

  test('a uniqueness conflict is still a conflict without reading `constraint`', () => {
    const error = bunSqlError('23505', { constraint: 'idx_tasks_code' })
    expect(findConstraintViolation(error)).toBe('unique')
  })

  test('bun:sql `code` is NOT mistaken for a SQLSTATE', () => {
    // `ERR_POSTGRES_SERVER_ERROR` must not be read as a result code, and its
    // presence alone must not classify a constraint.
    const error = Object.assign(new Error('boom'), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
    })
    expect(classifyDriverFailure(error)).toEqual({ origin: 'operator' })
  })
})

describe('operator fault vs caller-input rejection (the 500/400 split)', () => {
  test.each([
    ['42703', 'undefined-column'],
    ['22P02', 'data-exception'],
    ['22003', 'data-exception'],
    ['22007', 'data-exception'],
  ] as const)('SQLSTATE %s is a CALLER-INPUT rejection (400)', (sqlState, rejection) => {
    expect(classifyDriverFailure(bunSqlError(sqlState))).toEqual({
      origin: 'caller-input',
      rejection,
    })
  })

  test.each([
    ['42P01', 'undefined_table — the dropped-table fault injected by the E2E contract spec'],
    ['08006', 'connection_failure'],
    ['08003', 'connection_does_not_exist'],
    ['53300', 'too_many_connections'],
    ['53100', 'disk_full'],
    ['57P01', 'admin_shutdown'],
    ['XX000', 'internal_error'],
    ['99999', 'a code nobody has classified — the unmatched default'],
  ] as const)('SQLSTATE %s stays an OPERATOR fault (500, alertable) — %s', (sqlState) => {
    expect(classifyDriverFailure(bunSqlError(sqlState))).toEqual({ origin: 'operator' })
  })

  test('caller-input is still driver-originated, so it can never fall back to a 404', () => {
    // `isAuthorizationError` excludes everything this predicate accepts, so an
    // unparseable id is answered as caller input, never as an authorization
    // failure.
    expect(isDriverOriginatedFailure(bunSqlError('22P02'))).toBe(true)
    expect(isDriverOriginatedFailure(bunSqlError('42703'))).toBe(true)
  })

  test('a declared-rule violation outranks the data-exception prefix', () => {
    // Class 23 is checked before class 22, so a constraint keeps its own class.
    expect(classifyDriverFailure(bunSqlError('23514'))).toEqual({
      origin: 'constraint',
      violation: 'check',
    })
  })
})

describe('classifyDriverFailure — wrapping and chains', () => {
  test('classification survives the wrapper chain the API actually receives', () => {
    // DatabaseError → DrizzleQueryError → PostgresError: the three-deep chain
    // of the create-record path.
    const driver = bunSqlError('23505', { constraint: 'idx_tasks_code' })
    const drizzle = Object.assign(new Error('Failed query: INSERT INTO "tasks" …'), {
      query: 'INSERT INTO "tasks" …',
      params: [],
      cause: driver,
    })
    const wrapper = Object.assign(new Error('Failed to create record in tasks'), { cause: drizzle })
    expect(findConstraintViolation(wrapper)).toBe('unique')
  })

  test('a real SQLite CHECK failure under the DatabaseError → DrizzleQueryError chain is a check violation', () => {
    // A value outside a select column's options that reaches the INSERT on
    // SQLite: the column's enum CHECK, rethrown by drizzle, wrapped by Sovrium.
    const driver = captureSqliteError(
      [
        `CREATE TABLE tasks (priority TEXT CONSTRAINT check_priority_enum CHECK (priority IN ('low', 'high')))`,
      ],
      `INSERT INTO tasks (priority) VALUES ('test')`
    )
    const drizzle = Object.assign(new Error('Failed query: INSERT INTO "tasks" …'), {
      query: 'INSERT INTO "tasks" …',
      params: ['test'],
      cause: driver,
    })
    const wrapper = Object.assign(new Error('Failed to create record in tasks'), {
      name: 'DatabaseError',
      cause: drizzle,
    })
    expect(classifyDriverFailure(wrapper)).toEqual({ origin: 'constraint', violation: 'check' })
  })

  test('a drizzle wrapper with an unclassified cause is still infrastructure', () => {
    const drizzle = Object.assign(new Error('Failed query: SELECT id FROM "tasks"'), {
      query: 'SELECT id FROM "tasks"',
      params: [],
      cause: new Error('connection terminated'),
    })
    const wrapper = Object.assign(new Error('Validation failed: …'), { cause: drizzle })
    expect(classifyDriverFailure(wrapper)).toEqual({ origin: 'operator' })
  })

  test('a drizzle wrapper carrying no bound values is still infrastructure', () => {
    // drizzle >= 1.0.0-rc.5 leaves `params` undefined unless `paramsInErrors` is set.
    const drizzle = Object.assign(new Error('Failed query: SELECT id FROM "tasks"'), {
      query: 'SELECT id FROM "tasks"',
      params: undefined,
      cause: new Error('connection terminated'),
    })
    const wrapper = Object.assign(new Error('Validation failed: …'), { cause: drizzle })
    expect(classifyDriverFailure(wrapper)).toEqual({ origin: 'operator' })
  })

  test("Sovrium's own semantic failures are NOT driver-originated", () => {
    expect(classifyDriverFailure(new Error('Record not found'))).toEqual({ origin: 'application' })
    expect(classifyDriverFailure(new Error('Forbidden'))).toEqual({ origin: 'application' })
    expect(isDriverOriginatedFailure(new Error('Record 99999 not found'))).toBe(false)
  })

  test('non-object throwables are application-origin, never driver', () => {
    expect(classifyDriverFailure(undefined)).toEqual({ origin: 'application' })
    expect(classifyDriverFailure('boom')).toEqual({ origin: 'application' })
  })

  test('a self-referential cause chain terminates', () => {
    const looped: { cause?: unknown } = {}
    looped.cause = looped
    expect(classifyDriverFailure(looped)).toEqual({ origin: 'application' })
  })
})

describe('CONSTRAINT_MESSAGES — the single client-safe wording table', () => {
  /**
   * Every substring a driver puts in a constraint message, and that a client
   * must therefore never receive. Sourced from the shapes measured in this
   * file: SQLite's `NOT NULL constraint failed: <table>.<column>` and drizzle's
   * `Failed query: <SQL>` / `params: <bound values>` wrapper.
   */
  const DRIVER_DISCLOSURE =
    /constraint failed|violates|null value in column|Failed query|params:|INSERT INTO|UPDATE |SELECT /i

  test('no wording echoes driver text, SQL, or a schema identifier', () => {
    Object.values(CONSTRAINT_MESSAGES).forEach((message) => {
      expect(message).not.toMatch(DRIVER_DISCLOSURE)
      // A constraint NAME or a `<table>.<column>` reference would disclose the
      // schema just as effectively as the driver's own sentence.
      expect(message).not.toMatch(/[a-z_]+\.[a-z_]+|_base\b/i)
    })
  })

  test('every constraint class the classifier can report has wording', () => {
    const violations = [
      captureSqliteError(['CREATE TABLE t (c TEXT NOT NULL)'], `INSERT INTO t (c) VALUES (NULL)`),
      captureSqliteError(
        ['CREATE TABLE t (c TEXT UNIQUE)', `INSERT INTO t (c) VALUES ('x')`],
        `INSERT INTO t (c) VALUES ('x')`
      ),
    ].map((error) => findConstraintViolation(error))

    // Guards the real risk: a class the classifier can produce but the table
    // has no entry for would surface as `undefined` on the wire.
    violations.forEach((violation) => {
      expect(violation).toBeDefined()
      expect(CONSTRAINT_MESSAGES[violation!]).toBeTruthy()
    })
  })
})

/**
 * Sovrium-shaped DDL: the constraints carry the names the CHECK generator emits
 * (`check_<column>_<suffix>`), because that naming is the ONLY reason a column
 * is recoverable from a rejection at all. Fabricating the error text instead
 * would assert against a format nothing produces.
 */
const PRODUCTS_DDL = [
  `CREATE TABLE products (
     id INTEGER PRIMARY KEY,
     title TEXT NOT NULL,
     status TEXT CONSTRAINT check_status_enum CHECK (status IN ('todo','doing')),
     ean TEXT CONSTRAINT check_ean_format CHECK (LENGTH(ean) = 13)
   )`,
] as const

describe('findConstraintFieldName', () => {
  test('recovers the column a real SQLite CHECK rejection was about', () => {
    const error = captureSqliteError(
      PRODUCTS_DDL,
      `INSERT INTO products (title, status) VALUES ('x','Pending')`
    )
    expect(findConstraintFieldName(error, ['title', 'status'])).toBe('status')
  })

  test('names the field of a unique rule holding inside one organisation, and none of two fields', () => {
    const ddl = [
      'CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, year INTEGER, organization_id TEXT)',
      'CREATE UNIQUE INDEX projects_name_key ON projects (name, organization_id)',
      'CREATE UNIQUE INDEX projects_pair ON projects (name, year, organization_id)',
      `INSERT INTO projects (name, year, organization_id) VALUES ('website', 1, 'a')`,
    ]
    const error = captureSqliteError(
      ddl,
      `INSERT INTO projects (name, year, organization_id) VALUES ('website', 2, 'a')`
    )
    expect(findConstraintFieldName(error, ['name', 'year'])).toBe('name')
    const fields = ['name', 'year']
    expect(
      findConstraintFieldName(
        pgRefusal('Key (name, organization_id)=(website, a) already exists.'),
        fields
      )
    ).toBe('name')
    expect(
      findConstraintFieldName(
        pgRefusal('Key (name, year, organization_id)=(website, 1, a) already exists.'),
        fields
      )
    ).toBeUndefined()
  })

  test('spans the whole generated-constraint vocabulary, not one suffix', () => {
    // `_enum` and `_format` are produced by different generators; matching only
    // the first would name the column for single-selects and silently stop at
    // every other constrained type.
    const error = captureSqliteError(
      PRODUCTS_DDL,
      `INSERT INTO products (title, ean) VALUES ('x','123')`
    )
    expect(findConstraintFieldName(error, ['title', 'ean'])).toBe('ean')

    const suffixes = ['range', 'max_length', 'max_items', 'max_files']
    suffixes.forEach((suffix) => {
      const rejection = bunSqlError('23514', { constraint: `check_quantity_${suffix}` })
      expect(findConstraintFieldName(rejection, ['quantity'])).toBe('quantity')
    })
  })

  test('reads the constraint name off the PostgreSQL `constraint` property', () => {
    // The two dialects hide the name in different places — SQLite in the wire
    // text, PostgreSQL on a property — and both must resolve to one answer.
    const error = bunSqlError('23514', { constraint: 'check_barcode_format' })
    expect(findConstraintFieldName(error, ['label', 'barcode'])).toBe('barcode')
  })

  test('never names a column the caller did not submit', () => {
    // The S4 guard, and the reason the payload keys are a required argument:
    // echoing an unsubmitted column turns an error answer into schema
    // discovery. Naming nothing is the correct answer here, not a fallback.
    const error = captureSqliteError(
      PRODUCTS_DDL,
      `INSERT INTO products (title, status) VALUES ('x','Pending')`
    )
    expect(findConstraintFieldName(error, ['title', 'priority'])).toBeUndefined()
  })

  test('recovers the NOT NULL column on both dialects', () => {
    const sqlite = captureSqliteError(PRODUCTS_DDL, `INSERT INTO products (title) VALUES (NULL)`)
    expect(findConstraintFieldName(sqlite, ['title'])).toBe('title')

    const postgres = bunSqlError('23502', {
      message: 'null value in column "title" of relation "products" violates not-null constraint',
    })
    expect(findConstraintFieldName(postgres, ['title'])).toBe('title')
  })

  test('recovers the unique column on both dialects, never the value it clashed with', () => {
    const sqlite = captureSqliteError(
      TASKS_DDL,
      `INSERT INTO tasks (code, status, title) VALUES ('Q1','todo','dup')`
    )
    expect(findConstraintFieldName(sqlite, ['code', 'status', 'title'])).toBe('code')

    const postgres = bunSqlError('23505', {
      constraint: 'tasks_code_key',
      detail: 'Key (code)=(Q1) already exists.',
    })
    expect(findConstraintFieldName(postgres, ['code', 'title'])).toBe('code')
  })

  test('names no field for a composite unique index', () => {
    const error = captureSqliteError(
      [
        `CREATE TABLE pairs (a TEXT, b TEXT)`,
        `CREATE UNIQUE INDEX idx_pairs_ab ON pairs(a, b)`,
        `INSERT INTO pairs (a, b) VALUES ('x','y')`,
      ],
      `INSERT INTO pairs (a, b) VALUES ('x','y')`
    )
    expect(findConstraintFieldName(error, ['a', 'b'])).toBeUndefined()
  })

  test('recovers the foreign-key column from the name and from the detail', () => {
    expect(
      findConstraintFieldName(bunSqlError('23503', { constraint: 'orders_owner_fkey' }), ['owner'])
    ).toBe('owner')
    expect(
      findConstraintFieldName(
        bunSqlError('23503', { detail: 'Key (owner)=(7) is not present in table "users".' }),
        ['owner']
      )
    ).toBe('owner')
  })

  test('prefers the longest candidate, so a suffix column cannot steal the match', () => {
    // `_id_fkey` is a substring of `orders_user_id_fkey`, so a table carrying
    // both `id` and `user_id` would otherwise attribute the failure to `id`.
    const error = bunSqlError('23503', { constraint: 'orders_user_id_fkey' })
    expect(findConstraintFieldName(error, ['id', 'user_id'])).toBe('user_id')
  })

  test('resolves a column name that itself contains a constraint suffix', () => {
    // `check_max_length_enum` cannot be split apart on its own — `max` and
    // `max_length` are both readable as the column. Testing the SUBMITTED names
    // against the template is what makes the answer unambiguous, rather than
    // parsing the name and guessing where the column ends.
    const error = bunSqlError('23514', { constraint: 'check_max_length_enum' })
    expect(findConstraintFieldName(error, ['max_length'])).toBe('max_length')
  })

  test('names nothing for a failure that carries no constraint at all', () => {
    expect(findConstraintFieldName(new Error('boom'), ['title'])).toBeUndefined()
    expect(findConstraintFieldName(undefined, ['title'])).toBeUndefined()
  })
})

/**
 * `isDatabaseUnreachable` answers "could we REACH the database", which the CLI
 * turns into a "set DATABASE_URL" diagnostic. The two cases that can be raised
 * for real on a loopback interface are raised for real, as in the rest of this
 * file.
 */
describe('a foreign key refusing in each direction', () => {
  const HOLDS_DDL = [
    'PRAGMA foreign_keys = ON',
    'CREATE TABLE documents (id INTEGER PRIMARY KEY)',
    'CREATE TABLE legal_holds (id INTEGER PRIMARY KEY, document INTEGER REFERENCES documents(id))',
    'INSERT INTO documents (id) VALUES (100)',
    'INSERT INTO legal_holds (id, document) VALUES (1, 100)',
  ] as const

  test('a write naming a missing row stays foreign-key', () => {
    const error = captureSqliteError(HOLDS_DDL, 'INSERT INTO legal_holds (document) VALUES (999)')
    expect(findConstraintViolation(error)).toBe('foreign-key')
  })

  test('a SQLite DELETE of a still-linked row, as drizzle wraps it, is still-referenced', () => {
    const DELETE = 'DELETE FROM documents WHERE id = 100'
    const driverError = captureSqliteError(HOLDS_DDL, DELETE)
    const wrapped = { name: 'DrizzleQueryError', query: DELETE, params: [], cause: driverError }
    expect(findConstraintViolation(driverError)).toBe('foreign-key')
    expect(findConstraintViolation(wrapped)).toBe('still-referenced')
    expect(findStillReferencingTable(wrapped)).toBeUndefined()
  })

  test("PostgreSQL's still-referenced detail is still-referenced, and names the table", () => {
    const error = bunSqlError('23503', {
      detail: 'Key (id)=(100) is still referenced from table "legal_holds".',
    })
    expect(findConstraintViolation(error)).toBe('still-referenced')
    expect(findStillReferencingTable(error)).toBe('legal_holds')
  })

  test('a PostgreSQL missing-row detail stays foreign-key', () => {
    const error = bunSqlError('23503', {
      detail: 'Key (document)=(999) is not present in table "documents".',
    })
    expect(findConstraintViolation(error)).toBe('foreign-key')
    expect(findStillReferencingTable(error)).toBeUndefined()
  })
})

describe('findViolatedIndexName', () => {
  test('reads the index SQLite names for an expression index', () => {
    const db = new Database(':memory:')
    db.run(`CREATE TABLE places (id INTEGER PRIMARY KEY, slug TEXT)`)
    db.run(`CREATE UNIQUE INDEX places_slug_fr_key ON places (json_extract(slug, '$."fr"'))`)
    db.run(`INSERT INTO places (slug) VALUES ('{"fr":"menu"}')`)
    const refusal = (() => {
      try {
        db.run(`INSERT INTO places (slug) VALUES ('{"fr":"menu"}')`)
        return undefined
      } catch (error) {
        return error
      }
    })()
    expect(findViolatedIndexName({ cause: refusal })).toBe('places_slug_fr_key')
  })

  test('reads the constraint PostgreSQL names', () => {
    const error = { errno: '23505', constraint: 'places_slug_fr_key', message: 'duplicate key' }
    expect(findViolatedIndexName({ message: 'wrapped', cause: error })).toBe('places_slug_fr_key')
  })

  test('is undefined when no index is named', () => {
    expect(
      findViolatedIndexName(new Error('UNIQUE constraint failed: places.slug'))
    ).toBeUndefined()
  })
})

describe('driverErrorCodeOf', () => {
  test('reads the SQLSTATE under the wrappers, never the Bun error code', () => {
    const pg = Object.assign(new Error('violates check constraint'), {
      code: 'ERR_POSTGRES_SERVER_ERROR',
      errno: '23514',
    })
    const wrapped = { name: 'DrizzleQueryError', cause: pg }
    expect(driverErrorCodeOf({ _tag: 'AiComputeStoreError', cause: wrapped })).toBe('23514')
  })

  test('reads the SQLite result code name', () => {
    const sqlite = Object.assign(new Error('refined summaries are refused'), {
      code: 'SQLITE_CONSTRAINT_TRIGGER',
      errno: 1811,
    })
    expect(driverErrorCodeOf({ cause: sqlite })).toBe('SQLITE_CONSTRAINT_TRIGGER')
  })

  test('is not the code of a system error, which may be five characters long too', () => {
    for (const code of ['EPIPE', 'EBADF', 'EBUSY', 'EPERM', 'E2BIG']) {
      expect(driverErrorCodeOf({ cause: { code, errno: -32, syscall: 'write' } })).toBeUndefined()
      expect(driverErrorCodeOf({ code })).toBeUndefined()
    }
    // A driver that puts the SQLSTATE on `code` is still read.
    expect(driverErrorCodeOf({ code: '23505' })).toBe('23505')
  })

  test('answers undefined for an error no driver raised', () => {
    expect(driverErrorCodeOf(new Error('nothing here'))).toBeUndefined()
    expect(driverErrorCodeOf(undefined)).toBeUndefined()
  })
})

/** A PostgreSQL driver error carrying `sqlState`, as Bun reports one. */
const pg = (sqlState: string) =>
  Object.assign(new Error('refused'), { code: 'ERR_POSTGRES_SERVER_ERROR', errno: sqlState })

describe('isDatabaseRefusal', () => {
  test('a constraint, an operator RAISE and a SQLite constraint or trigger are refusals', () => {
    for (const sqlState of ['23505', '23514', '23P01', 'P0001']) {
      expect(isDatabaseRefusal({ cause: { name: 'DrizzleQueryError', cause: pg(sqlState) } })).toBe(
        true
      )
    }
    for (const code of ['SQLITE_CONSTRAINT_TRIGGER', 'SQLITE_CONSTRAINT_CHECK']) {
      expect(isDatabaseRefusal({ cause: Object.assign(new Error('refused'), { code }) })).toBe(true)
    }
  })

  test('a deadlock, a serialization failure, a lost connection or a busy SQLite is not', () => {
    for (const sqlState of ['40P01', '40001', '08006', '57P01']) {
      expect(isDatabaseRefusal({ cause: pg(sqlState) })).toBe(false)
    }
    expect(
      isDatabaseRefusal({ cause: Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' }) })
    ).toBe(false)
    expect(isDatabaseRefusal(new Error('Connection closed'))).toBe(false)
  })
})
